using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>Outcome of a job claim attempt.</summary>
public enum ClaimOutcome
{
    /// <summary>Server accepted our claim — we own the job.</summary>
    Claimed,
    /// <summary>Another agent already claimed it — abandon silently.</summary>
    Skipped,
    /// <summary>Network/server error — the poll loop will retry later.</summary>
    Failed
}

/// <summary>
/// Typed HTTP client for the Printelyx device API. Every call is
/// fault-tolerated: a return value indicates failure, never an exception
/// (the orchestrator treats offline as a normal state, not a crash).
/// </summary>
public sealed class ApiClient
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly HttpClient _http;

    public string ApiBaseUrl { get; set; } = "https://printshop-saas-three.vercel.app";

    public string? DeviceToken { get; set; }

    public ApiClient()
    {
        // The polling cadence is 3s; a tight, well-bounded timeout keeps the
        // UI state honest when the network is half-broken (e.g. café Wi-Fi
        // captive portals that black-hole requests).
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd(
            "PrintelyxCompanion/1.0.0 (+https://printshop-saas-three.vercel.app)");
    }

    private HttpRequestMessage Request(HttpMethod method, string path, object? body = null, bool withAuth = true)
    {
        var url = ApiBaseUrl.TrimEnd('/') + path;
        var req = new HttpRequestMessage(method, url);
        if (withAuth && !string.IsNullOrEmpty(DeviceToken))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", DeviceToken);
        }
        if (body is not null)
        {
            req.Content = new StringContent(
                JsonSerializer.Serialize(body, JsonOpts), Encoding.UTF8, "application/json");
        }
        return req;
    }

    // ── Heartbeat ────────────────────────────────────────────────────────

    /// <summary>POST /api/v1/agents/heartbeat — also used to validate a pasted token.</summary>
    public async Task<bool> HeartbeatAsync(AppConfig config, CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Post, "/api/v1/agents/heartbeat", new
            {
                version = config.Version,
                appVersion = config.Version,
                os = "windows",
                platform = "windows",
                printerName = NullIfEmpty(config.PrinterName),
                agentName = NullIfEmpty(config.AgentName),
                connectionState = config.Paused ? "degraded" : "connected",
                updateState = config.Paused ? "paused" : "idle",
            });
            using var res = await _http.SendAsync(req, ct);
            return res.IsSuccessStatusCode;
        }
        catch (Exception ex)
        {
            Log.Error("heartbeat failed", ex);
            return false;
        }
    }

    // ── Jobs ─────────────────────────────────────────────────────────────

    /// <summary>GET /api/v1/agents/jobs/pending.</summary>
    public async Task<List<PendingJob>> GetPendingJobsAsync(CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Get, "/api/v1/agents/jobs/pending");
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return new List<PendingJob>();
            var body = await res.Content.ReadAsStringAsync(ct);
            var envelope = JsonSerializer.Deserialize<JobsEnvelope>(body, JsonOpts);
            return envelope?.Data?.Jobs ?? new List<PendingJob>();
        }
        catch (Exception ex)
        {
            Log.Error("jobs/pending failed", ex);
            return new List<PendingJob>();
        }
    }

    /// <summary>POST /api/v1/agents/jobs/{id}/status — the atomic claim (status=printing).</summary>
    public async Task<ClaimOutcome> ClaimJobAsync(string jobId, string? printerName, CancellationToken ct)
    {
        var body = new Dictionary<string, object?> { ["status"] = "printing", ["printerName"] = printerName };
        var (ok, skipped) = await PostStatusAsync(jobId, body, ct);
        if (!ok) return ClaimOutcome.Failed;
        return skipped == true ? ClaimOutcome.Skipped : ClaimOutcome.Claimed;
    }

    public Task<bool> ReportCompletedAsync(string jobId, string? printerName, CancellationToken ct) =>
        PostStatusOkAsync(jobId, new Dictionary<string, object?>
        {
            ["status"] = "completed",
            ["printerName"] = printerName,
        }, ct);

    public Task<bool> ReportFailedAsync(string jobId, string lastError, CancellationToken ct) =>
        PostStatusOkAsync(jobId, new Dictionary<string, object?>
        {
            ["status"] = "failed",
            ["lastError"] = lastError,
        }, ct);

    private async Task<bool> PostStatusOkAsync(string jobId, Dictionary<string, object?> body, CancellationToken ct)
    {
        var (ok, _) = await PostStatusAsync(jobId, body, ct);
        return ok;
    }

    private async Task<(bool Ok, bool? Skipped)> PostStatusAsync(
        string jobId, Dictionary<string, object?> body, CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Post, $"/api/v1/agents/jobs/{jobId}/status", body);
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return (false, null);
            var text = await res.Content.ReadAsStringAsync(ct);
            var envelope = JsonSerializer.Deserialize<StatusEnvelope>(text, JsonOpts);
            return (true, envelope?.Data?.Skipped);
        }
        catch (Exception ex)
        {
            Log.Error($"job status report failed for {jobId[..Math.Min(8, jobId.Length)]}", ex);
            return (false, null);
        }
    }

    // ── Device commands (web → exe remote control) ──────────────────────

    /// <summary>GET /api/v1/companion/commands.</summary>
    public async Task<List<PendingCommand>> GetCommandsAsync(CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Get, "/api/v1/companion/commands");
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return new List<PendingCommand>();
            var body = await res.Content.ReadAsStringAsync(ct);
            var envelope = JsonSerializer.Deserialize<CommandsEnvelope>(body, JsonOpts);
            return envelope?.Data?.Commands ?? new List<PendingCommand>();
        }
        catch (Exception ex)
        {
            Log.Error("commands poll failed", ex);
            return new List<PendingCommand>();
        }
    }

    /// <summary>POST /api/v1/companion/commands — report accepted / succeeded / failed / rejected.</summary>
    public async Task<bool> ReportCommandAsync(
        string commandId, string status, string? note = null, string? error = null,
        string? reason = null, CancellationToken ct = default)
    {
        try
        {
            var result = new Dictionary<string, object?>();
            if (note is not null) result["note"] = note;
            if (error is not null) result["error"] = error;
            if (reason is not null) result["reason"] = reason;

            var body = new Dictionary<string, object?>
            {
                ["commandId"] = commandId,
                ["status"] = status,
            };
            if (result.Count > 0) body["result"] = result;

            using var req = Request(HttpMethod.Post, "/api/v1/companion/commands", body);
            using var res = await _http.SendAsync(req, ct);
            return res.IsSuccessStatusCode;
        }
        catch (Exception ex)
        {
            Log.Error("command report failed", ex);
            return false;
        }
    }

    // ── Identity ─────────────────────────────────────────────────────────

    /// <summary>GET /api/v1/agents/me — device identity + shop name. Null when unreachable/rejected.</summary>
    public async Task<AgentInfo?> GetMeAsync(CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Get, "/api/v1/agents/me");
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return null;
            var body = await res.Content.ReadAsStringAsync(ct);
            var envelope = JsonSerializer.Deserialize<MeEnvelope>(body, JsonOpts);
            return envelope?.Data;
        }
        catch (Exception ex)
        {
            Log.Error("agents/me failed", ex);
            return null;
        }
    }

    // ── Envelopes (API responses are wrapped in { data: ... }) ───────────

    private sealed class JobsEnvelope
    {
        public JobsData? Data { get; set; }
    }

    private sealed class JobsData
    {
        public List<PendingJob>? Jobs { get; set; }
    }

    private sealed class StatusEnvelope
    {
        public StatusData? Data { get; set; }
    }

    private sealed class StatusData
    {
        public bool? Skipped { get; set; }
    }

    private sealed class CommandsEnvelope
    {
        public CommandsData? Data { get; set; }
    }

    private sealed class CommandsData
    {
        public List<PendingCommand>? Commands { get; set; }
    }

    private sealed class MeEnvelope
    {
        public AgentInfo? Data { get; set; }
    }

    private static string? NullIfEmpty(string? s) =>
        string.IsNullOrWhiteSpace(s) ? null : s;
}

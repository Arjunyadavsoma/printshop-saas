using System.Diagnostics;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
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
/// Result of a successful pairing exchange: the long-lived device token
/// (returned ONCE by the server) plus the shop identity it is bound to.
/// </summary>
public sealed class PairResult
{
    public string? AgentId { get; set; }
    public string? DeviceToken { get; set; }
    public string? ShopId { get; set; }
    public string? ShopName { get; set; }
}

/// <summary>
/// Outcome of <see cref="ApiClient.PairAsync"/> — carries either the minted
/// device token (success) or a precise HTTP status code for the UI to surface
/// (401 = invalid/expired ticket, 409 = already consumed, 402 = quota exceeded,
/// 0 = transport/network error).
/// </summary>
public sealed class PairOutcome
{
    public bool Success { get; init; }
    public int StatusCode { get; init; }
    public string? Error { get; init; }
    public PairResult? Data { get; init; }

    public static PairOutcome Ok(PairResult data) => new() { Success = true, Data = data };
    public static PairOutcome Fail(int status, string? error) =>
        new() { Success = false, StatusCode = status, Error = error };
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
        // The server's Zod schemas use `.optional()` for nullable fields
        // (printerName, agentName, lastError, …) — they accept a MISSING key
        // but REJECT an explicit JSON `null` ("expected string, received
        // null"). Omitting null values at the serializer level makes every
        // request body conform: a null property simply never hits the wire.
        // This mirrors JSON.stringify's drop-undefined behavior used by the
        // Node clients (print-agent, native-printer).
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private readonly HttpClient _http;

    public string ApiBaseUrl { get; set; } = "https://printelyx.cc.cd";

    public string? DeviceToken { get; set; }

    public ApiClient()
    {
        // The polling cadence is 3s; a tight, well-bounded timeout keeps the
        // UI state honest when the network is half-broken (e.g. café Wi-Fi
        // captive portals that black-hole requests).
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd(
            "PrintelyxCompanion/1.1.0 (+https://printelyx.cc.cd)");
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
    public Task<bool> HeartbeatAsync(AppConfig config, CancellationToken ct) =>
        HeartbeatAsync(config, telemetry: null, ct);

    /// <summary>
    /// POST /api/v1/agents/heartbeat with local-storage telemetry. The server
    /// surfaces it on the shop dashboard's Devices page ("PC storage: …").
    /// </summary>
    public async Task<bool> HeartbeatAsync(AppConfig config, StorageTelemetry? telemetry, CancellationToken ct)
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
                storage = telemetry is null
                    ? null
                    : new
                    {
                        usedBytes = telemetry.UsedBytes,
                        fileCount = telemetry.FileCount,
                        quotaMb = telemetry.QuotaMb,
                        freeDiskBytes = telemetry.FreeDiskBytes,
                    },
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

    // ── Pairing (ticket → device token exchange) ────────────────────────

    /// <summary>
    /// POST /api/v1/companion/pair — exchange a single-use pairing ticket for
    /// a long-lived device token. UNAUTHENTICATED: the ticket IS the credential.
    /// On success <see cref="PairOutcome.Data"/>.DeviceToken is the credential
    /// to persist; on failure <see cref="PairOutcome.StatusCode"/> lets the UI
    /// give a precise message (401 = invalid/expired, 409 = already consumed,
    /// 402 = quota exceeded, 0 = network/transport error).
    /// </summary>
    public async Task<PairOutcome> PairAsync(
        string ticket, string deviceName, AppConfig config, CancellationToken ct)
    {
        try
        {
            var body = new
            {
                ticket,
                deviceName,
                version = config.Version,
                os = "windows",
                printerName = NullIfEmpty(config.PrinterName),
            };
            using var req = Request(HttpMethod.Post, "/api/v1/companion/pair", body, withAuth: false);
            using var res = await _http.SendAsync(req, ct);
            var text = await res.Content.ReadAsStringAsync(ct);
            if (!res.IsSuccessStatusCode)
            {
                string? serverMsg = null;
                try
                {
                    var errEnv = JsonSerializer.Deserialize<ErrorEnvelope>(text, JsonOpts);
                    serverMsg = errEnv?.Error?.Message;
                }
                catch { /* malformed body — fall back to a generic message */ }
                Log.Error($"pair failed: HTTP {(int)res.StatusCode} {serverMsg ?? ""}");
                return PairOutcome.Fail((int)res.StatusCode, serverMsg);
            }
            var envelope = JsonSerializer.Deserialize<PairEnvelope>(text, JsonOpts);
            if (string.IsNullOrEmpty(envelope?.Data?.DeviceToken))
            {
                return PairOutcome.Fail((int)res.StatusCode, "Server did not return a device token.");
            }
            return PairOutcome.Ok(envelope!.Data!);
        }
        catch (Exception ex)
        {
            Log.Error("pair request failed", ex);
            return PairOutcome.Fail(0, ex.Message);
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

    /// <summary>
    /// POST /api/v1/agents/jobs/{id}/status with status=uncertain — the print
    /// outcome could not be confirmed (spooler watchdog timeout, ambiguous
    /// engine exit code). The operator later resolves it from the History
    /// page (Yes → completed, No/Partially → failed).
    /// </summary>
    public Task<bool> ReportUncertainAsync(string jobId, string lastError, CancellationToken ct) =>
        PostStatusOkAsync(jobId, new Dictionary<string, object?>
        {
            ["status"] = "uncertain",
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
            // Dictionary bodies (claim/complete/fail) can carry null values
            // (e.g. printerName when no printer is selected) — strip them for
            // the same reason as WhenWritingNull above: the server's
            // `.optional()` schema fields must be ABSENT, not null.
            foreach (var key in body.Where(kv => kv.Value is null).Select(kv => kv.Key).ToList())
            {
                body.Remove(key);
            }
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

    // ── Fleet app config (public) ─────────────────────────────────────────

    /// <summary>
    /// GET /api/v1/app/config — UNAUTHENTICATED fleet rollout info
    /// (latest / minimum agent version + download URL). Null when the
    /// endpoint is unreachable or does not answer a usable envelope.
    /// </summary>
    public async Task<AppUpdateInfo?> GetAppConfigAsync(CancellationToken ct)
    {
        try
        {
            using var req = Request(HttpMethod.Get, "/api/v1/app/config", withAuth: false);
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return null;
            var body = await res.Content.ReadAsStringAsync(ct);
            var envelope = JsonSerializer.Deserialize<AppConfigEnvelope>(body, JsonOpts);
            return envelope?.Data;
        }
        catch (Exception ex)
        {
            Log.Error("app/config failed", ex);
            return null;
        }
    }

    // ── Server probe (Diagnostics) ─────────────────────────────────────────

    /// <summary>
    /// Result of a HEAD probe against the API host: any HTTP answer at all
    /// proves reachability; the latency and the server's Date header feed the
    /// Diagnostics page (server reachable + clock skew).
    /// </summary>
    public sealed record ServerProbe(bool Reachable, int LatencyMs, DateTime? ServerTimeUtc, string? Error);

    /// <summary>
    /// HEAD {ApiBaseUrl}/ — liveness, round-trip latency and the server clock.
    /// A 404/401 answer still counts as "reachable": the host responded.
    /// </summary>
    public async Task<ServerProbe> ProbeServerAsync(CancellationToken ct)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Head, ApiBaseUrl.TrimEnd('/') + "/");
            var sw = Stopwatch.StartNew();
            using var res = await _http.SendAsync(req, ct);
            sw.Stop();
            return new ServerProbe(true, (int)sw.ElapsedMilliseconds, res.Headers.Date?.UtcDateTime, null);
        }
        catch (Exception ex)
        {
            Log.Error("server probe failed", ex);
            return new ServerProbe(false, 0, null, ex.Message);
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

    private sealed class AppConfigEnvelope
    {
        public AppUpdateInfo? Data { get; set; }
    }

    // ── Pairing response envelopes ───────────────────────────────────────

    private sealed class PairEnvelope
    {
        public PairResult? Data { get; set; }
    }

    private sealed class ErrorEnvelope
    {
        public ErrorBody? Error { get; set; }
    }

    private sealed class ErrorBody
    {
        public string? Code { get; set; }
        public string? Message { get; set; }
    }

    private static string? NullIfEmpty(string? s) =>
        string.IsNullOrWhiteSpace(s) ? null : s;
}

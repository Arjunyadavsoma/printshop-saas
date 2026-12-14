using System.IO;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>
/// Aggregated job statistics computed from the persisted history — shared by
/// the Statistics page and the mini server's /stats endpoint so both always
/// agree.
/// </summary>
public sealed record JobStats(
    int TodayPrinted,
    int TodayFailed,
    int TotalPrinted,
    int TotalFailed,
    int TotalUncertain,
    double SuccessRate,
    DateTime? LastFinishedUtc)
{
    public static JobStats Compute(IReadOnlyList<JobHistoryEntry> entries)
    {
        var today = DateTime.UtcNow.Date;
        int todayPrinted = 0, todayFailed = 0, totalPrinted = 0, totalFailed = 0, totalUncertain = 0;
        DateTime? last = null;
        foreach (var e in entries)
        {
            if (e.Outcome == "succeeded") { totalPrinted++; if (e.FinishedAtUtc.Date == today) todayPrinted++; }
            else if (e.Outcome == "failed") { totalFailed++; if (e.FinishedAtUtc.Date == today) todayFailed++; }
            else { totalUncertain++; }
            if (last is null || e.FinishedAtUtc > last) last = e.FinishedAtUtc;
        }
        // Uncertain jobs are undecided: they count in neither bucket (nor in
        // the success-rate denominator) until the operator resolves them.
        var decided = totalPrinted + totalFailed;
        var rate = decided == 0 ? 100.0 : Math.Round(totalPrinted * 100.0 / decided, 1);
        return new JobStats(todayPrinted, todayFailed, totalPrinted, totalFailed, totalUncertain, rate, last);
    }
}

/// <summary>
/// The companion's mini HTTP server — the "local server with storage" half
/// of the PC-first delivery model.
///
/// Binds <c>http://localhost:{port}/</c> always, and additionally
/// <c>http://+:{port}/</c> (whole machine, reachable from the shop LAN) when
/// EnableLanAccess is on. The wide binding needs a Windows URLACL (or an
/// elevated run); if it is denied the server degrades to localhost-only and
/// says so in /stats — never crashes.
///
/// Endpoints (JSON, CORS-open for the future mobile app):
///   GET  /health        — liveness + one-line storage summary
///   GET  /stats         — full statistics (storage + jobs + config, no secrets)
///   GET  /files         — list of stored files
///   GET  /files/{id}    — serve a stored PDF
///   POST /files?filename=report.pdf — LAN upload, kept in local storage
///   OPTIONS *           — CORS preflight
/// </summary>
public sealed class MiniServer : IDisposable
{
    private const int MaxUploadBytes = 50 * 1024 * 1024;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private readonly StorageService _storage;
    private readonly HistoryStore _history;
    private readonly AppConfig _config;
    private readonly Func<bool> _isOnline;
    private HttpListener? _listener;
    private CancellationTokenSource? _cts;

    /// <summary>True when the LAN-wide binding is live (vs localhost-only).</summary>
    public bool LanActive { get; private set; }

    public MiniServer(StorageService storage, HistoryStore history, AppConfig config, Func<bool> isOnline)
    {
        _storage = storage;
        _history = history;
        _config = config;
        _isOnline = isOnline;
    }

    /// <summary>Urls the server answers on (for the Statistics page).</summary>
    public string Describe()
    {
        var port = _config.LanPort;
        return LanActive
            ? $"http://<this-pc>:{port} (LAN + localhost)"
            : $"http://localhost:{port}";
    }

    public void Start()
    {
        var port = Math.Clamp(_config.LanPort, 1024, 65535);
        try
        {
            var listener = new HttpListener();
            listener.Prefixes.Add($"http://localhost:{port}/");
            if (_config.EnableLanAccess)
            {
                try
                {
                    listener.Prefixes.Add($"http://+:{port}/");
                }
                catch (Exception ex)
                {
                    Log.Error("mini server: LAN prefix refused — staying localhost-only", ex);
                }
            }
            try
            {
                listener.Start();
                _listener = listener;
                LanActive = listener.Prefixes.Contains($"http://+:{port}/");
            }
            catch (HttpListenerException wideFail) when (_config.EnableLanAccess)
            {
                // Typical cause: no URLACL for http://+:port (non-admin user).
                // Degrade to localhost-only instead of dying.
                Log.Error("mini server: wide bind denied — falling back to localhost-only", wideFail);
                var fallback = new HttpListener();
                fallback.Prefixes.Add($"http://localhost:{port}/");
                fallback.Start();
                _listener = fallback;
                LanActive = false;
            }

            _cts = new CancellationTokenSource();
            _ = Task.Run(() => AcceptLoopAsync(_cts.Token));
            Log.Info($"mini server listening: {Describe()}");
        }
        catch (Exception ex)
        {
            // The mini server is an enhancement, never a dependency.
            Log.Error("mini server could not start — continuing without it", ex);
        }
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        var listener = _listener;
        if (listener is null) return;
        while (!ct.IsCancellationRequested && listener.IsListening)
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await listener.GetContextAsync();
            }
            catch (Exception) when (ct.IsCancellationRequested || !listener.IsListening)
            {
                break;
            }
            catch (Exception ex)
            {
                Log.Error("mini server accept failed", ex);
                continue;
            }
            // Handle each request off the accept loop.
            _ = Task.Run(() => HandleSafeAsync(ctx), ct);
        }
    }

    private async Task HandleSafeAsync(HttpListenerContext ctx)
    {
        try
        {
            await HandleAsync(ctx);
        }
        catch (Exception ex)
        {
            Log.Error("mini server request failed", ex);
            try { Respond(ctx, 500, new { ok = false, error = "internal error" }); }
            catch { /* socket already gone */ }
        }
    }

    private async Task HandleAsync(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        AddCors(res);

        if (req.HttpMethod == "OPTIONS")
        {
            res.StatusCode = 204;
            res.Close();
            return;
        }

        var path = req.Url?.AbsolutePath ?? "/";
        var method = req.HttpMethod;

        if (path == "/health" && method == "GET") { Respond(ctx, 200, HealthPayload()); return; }
        if (path == "/stats" && method == "GET") { Respond(ctx, 200, StatsPayload()); return; }
        if (path == "/files" && method == "GET") { Respond(ctx, 200, new { ok = true, files = _storage.ListFiles() }); return; }
        if (path == "/files" && method == "POST") { await UploadAsync(ctx); return; }

        if (path.StartsWith("/files/", StringComparison.OrdinalIgnoreCase) && method == "GET")
        {
            var id = path["/files/".Length..];
            var filePath = _storage.GetFilePath(id);
            if (filePath is null) { Respond(ctx, 404, new { ok = false, error = "not found" }); return; }
            var bytes = await File.ReadAllBytesAsync(filePath);
            res.StatusCode = 200;
            res.ContentType = "application/pdf";
            res.ContentLength64 = bytes.Length;
            res.Headers["Content-Disposition"] = $"inline; filename=\"{Path.GetFileName(filePath)}\"";
            await res.OutputStream.WriteAsync(bytes);
            res.Close();
            return;
        }

        Respond(ctx, 404, new { ok = false, error = "unknown endpoint" });
    }

    private async Task UploadAsync(HttpListenerContext ctx)
    {
        // Reachability is the gate: with LAN access off only loopback can even
        // reach this endpoint; with it on, the shopkeeper explicitly opted in
        // to direct uploads from the shop network (the whole point of the
        // mini server). The quota + retention policies bound disk usage.
        var req = ctx.Request;
        var filename = req.QueryString["filename"];
        if (string.IsNullOrWhiteSpace(filename)) filename = "upload.pdf";
        if (!filename.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)) filename += ".pdf";
        filename = Path.GetFileName(filename); // strip any path traversal

        if (req.ContentLength64 > MaxUploadBytes)
        {
            Respond(ctx, 413, new { ok = false, error = "file exceeds the 50 MB limit" });
            return;
        }

        using var ms = new MemoryStream();
        await req.InputStream.CopyToAsync(ms);
        if (ms.Length == 0 || ms.Length > MaxUploadBytes)
        {
            Respond(ctx, 400, new { ok = false, error = "empty or oversized upload" });
            return;
        }

        var stored = _storage.StoreLanFile(filename, ms.ToArray());
        if (stored is null)
        {
            Respond(ctx, 500, new { ok = false, error = "could not store the file" });
            return;
        }
        Respond(ctx, 201, new { ok = true, id = stored.Id, filename = stored.Filename, bytes = stored.Bytes });
    }

    // ── Payloads ─────────────────────────────────────────────────────────

    private object HealthPayload()
    {
        var t = _storage.GetTelemetry(_config);
        return new
        {
            ok = true,
            online = _isOnline(),
            paused = _config.Paused,
            storage = new { usedBytes = t.UsedBytes, fileCount = t.FileCount, quotaMb = t.QuotaMb },
        };
    }

    private object StatsPayload()
    {
        var t = _storage.GetTelemetry(_config);
        var stats = JobStats.Compute(_history.Load());
        return new
        {
            ok = true,
            agent = _config.AgentName,
            online = _isOnline(),
            paused = _config.Paused,
            storage = new
            {
                usedBytes = t.UsedBytes,
                fileCount = t.FileCount,
                quotaMb = t.QuotaMb,
                freeDiskBytes = t.FreeDiskBytes,
                retentionDays = _config.StorageRetentionDays,
                evictedCount = _storage.EvictedCount,
                rootPath = _storage.RootPath,
            },
            jobs = new
            {
                todayPrinted = stats.TodayPrinted,
                todayFailed = stats.TodayFailed,
                totalPrinted = stats.TotalPrinted,
                totalFailed = stats.TotalFailed,
                uncertain = stats.TotalUncertain,
                successRate = stats.SuccessRate,
                lastFinishedAt = stats.LastFinishedUtc,
            },
            miniServer = new
            {
                url = Describe(),
                lan = LanActive,
                lanEnabled = _config.EnableLanAccess,
                uploads = LanActive ? "lan" : "localhost",
            },
            generatedAtUtc = DateTime.UtcNow,
        };
    }

    // ── Plumbing ─────────────────────────────────────────────────────────

    private static void AddCors(HttpListenerResponse res)
    {
        res.Headers["Access-Control-Allow-Origin"] = "*";
        res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        res.Headers["Access-Control-Allow-Headers"] = "Content-Type";
    }

    private static void Respond(HttpListenerContext ctx, int status, object payload)
    {
        var res = ctx.Response;
        res.StatusCode = status;
        res.ContentType = "application/json; charset=utf-8";
        var body = JsonSerializer.Serialize(payload, JsonOpts);
        var bytes = Encoding.UTF8.GetBytes(body);
        res.ContentLength64 = bytes.Length;
        res.OutputStream.Write(bytes, 0, bytes.Length);
        res.Close();
    }

    public void Dispose()
    {
        try
        {
            _cts?.Cancel();
            if (_listener is not null && _listener.IsListening) _listener.Stop();
            _listener?.Close();
        }
        catch { /* shutting down */ }
        _cts?.Dispose();
    }
}

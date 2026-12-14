using System.Net.Http;
using System.IO;
using System.Security.Cryptography;
using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>
/// The daemon heart of the companion: heartbeat loop, job poll loop
/// (claim → download → verify → print → report), device-command loop,
/// pause/resume, and offline resilience. Mirrors the protocol semantics of
/// the reference Bun agent (mini-services/print-agent) exactly.
/// </summary>
public sealed class JobOrchestrator : IDisposable
{
    private readonly ApiClient _api;
    private readonly PrinterService _printer;
    private readonly HistoryStore _history;
    private readonly StorageService _storage;
    private readonly AppConfig _config;

    private readonly CancellationTokenSource _cts = new();
    private readonly SemaphoreSlim _jobGate = new(1, 1);
    private readonly List<Task> _loops = new();

    /// <summary>UI-visible state, raised on the dispatcher thread by the view model wrapper.</summary>
    public event Action<OrchestratorEvent>? EventRaised;

    public JobOrchestrator(ApiClient api, PrinterService printer, HistoryStore history,
        StorageService storage, AppConfig config)
    {
        _api = api;
        _printer = printer;
        _history = history;
        _storage = storage;
        _config = config;
    }

    /// <summary>Storage stats for the Statistics page / mini server / heartbeat.</summary>
    public StorageService Storage => _storage;

    public void Start()
    {
        Log.Info("orchestrator starting");
        _loops.Add(Task.Run(() => HeartbeatLoopAsync(_cts.Token)));
        _loops.Add(Task.Run(() => JobPollLoopAsync(_cts.Token)));
        _loops.Add(Task.Run(() => CommandLoopAsync(_cts.Token)));
    }

    public void Stop()
    {
        Log.Info("orchestrator stopping");
        _cts.Cancel();
    }

    // ── Loops ────────────────────────────────────────────────────────────

    private async Task HeartbeatLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            var ok = await SafeHeartbeatAsync(ct);
            Raise(new OrchestratorEvent(OrchestratorEventKind.Heartbeat, ok ? "online" : "offline"));
            await DelaySafe(TimeSpan.FromSeconds(15), ct);
        }
    }

    private async Task<bool> SafeHeartbeatAsync(CancellationToken ct)
    {
        try
        {
            // Storage telemetry rides the heartbeat so the shop dashboard can
            // show "PC storage: …". Best-effort — a failure is never fatal.
            var telemetry = _storage.GetTelemetry(_config);
            return await _api.HeartbeatAsync(_config, telemetry, ct);
        }
        catch
        {
            return false;
        }
    }

    private async Task JobPollLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (!_config.Paused)
                {
                    var jobs = await _api.GetPendingJobsAsync(ct);
                    foreach (var job in jobs)
                    {
                        if (ct.IsCancellationRequested) break;
                        // Serial execution: one job at a time keeps the printer
                        // queue ordered and the claim/download/report sequence
                        // deterministic.
                        await HandleJobAsync(job, ct);
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Error("job poll loop iteration failed", ex);
            }
            await DelaySafe(TimeSpan.FromSeconds(3), ct);
        }
    }

    private async Task CommandLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var commands = await _api.GetCommandsAsync(ct);
                foreach (var cmd in commands)
                {
                    if (ct.IsCancellationRequested) break;
                    if (cmd.IsExpired) continue;
                    await HandleCommandAsync(cmd, ct);
                }
            }
            catch (Exception ex)
            {
                Log.Error("command loop iteration failed", ex);
            }
            await DelaySafe(TimeSpan.FromSeconds(10), ct);
        }
    }

    private static Task DelaySafe(TimeSpan delay, CancellationToken ct)
    {
        try
        {
            return Task.Delay(delay, ct);
        }
        catch (TaskCanceledException)
        {
            return Task.CompletedTask;
        }
    }

    // ── Job execution: claim → (pause guard) → download → verify → print → report ──

    public async Task HandleJobAsync(PendingJob job, CancellationToken ct)
    {
        // One job at a time across poll + any future push path.
        await _jobGate.WaitAsync(ct);
        try
        {
            var claim = await _api.ClaimJobAsync(job.JobId, _config.PrinterName, ct);
            if (claim != ClaimOutcome.Claimed)
            {
                if (claim == ClaimOutcome.Skipped) Log.Info($"job {Short(job.JobId)} skipped (already claimed)");
                return;
            }

            // v1.2: prefer the planner's imposed task PDF + truthful settings.
            var useTask = !string.IsNullOrEmpty(job.TaskDownloadUrl);
            var downloadUrl = useTask ? job.TaskDownloadUrl! : job.DownloadUrl;
            var expectedSha = useTask ? job.TaskPdfSha256 : job.PdfSha256;
            var settings = new PrintSettings(
                job.Task?.Copies ?? job.Copies,
                job.Task?.ColorMode ?? job.ColorMode,
                job.Task?.Duplex ?? job.Duplex,
                job.Task?.PaperSize ?? job.PaperSize,
                ResolveDuplexEdge(job));

            Log.Info($"job {Short(job.JobId)} claimed: {job.Filename}" +
                     (useTask ? $" [task {job.Task?.Kind ?? ""}{(!string.IsNullOrEmpty(job.Task?.SetLabel) ? $"/{job.Task.SetLabel}" : "")}]" : "") +
                     $" ({settings.Copies}x {settings.ColorMode}{(settings.Duplex ? $"/duplex-{settings.DuplexEdge.ToString().ToLowerInvariant()}" : "")})");
            Raise(new OrchestratorEvent(OrchestratorEventKind.JobStarted, job.JobId, job.Filename));

            if (_config.Paused)
            {
                // Job is claimed; report failure so it returns to review
                // instead of stalling the queue while paused.
                await TryReportFailed(job.JobId, "agent paused", ct);
                Raise(new OrchestratorEvent(OrchestratorEventKind.JobFailed, job.JobId, job.Filename, "Agent is paused"));
                return;
            }

            try
            {
                var (bytes, downloadError) = await DownloadAsync(downloadUrl, ct);
                if (downloadError is not null)
                {
                    await FailAsync(job, settings, downloadError, ct);
                    return;
                }

                // Integrity: a truncated or corrupted download must never
                // reach the printer.
                if (!string.IsNullOrEmpty(expectedSha))
                {
                    var actual = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
                    if (!string.Equals(actual, expectedSha, StringComparison.OrdinalIgnoreCase))
                    {
                        await FailAsync(job, settings, $"checksum mismatch (expected {expectedSha[..Math.Min(12, expectedSha.Length)]}…)", ct);
                        return;
                    }
                    Log.Info($"job {Short(job.JobId)} checksum verified ({actual[..12]}…)");
                }

                // ── PC-first delivery: keep the file in the shop PC's own
                // storage and print from the LOCAL copy. The cloud keeps its
                // bytes as the backup. A storage failure (disk full, perms)
                // degrades to the temp-file path so the print still happens.
                var storedPath = _storage.StoreJobFile(job.JobId, job.Filename, bytes, ct);
                var printPath = storedPath;
                if (printPath is null)
                {
                    printPath = Path.Combine(Path.GetTempPath(), $"printelyx-{SanitizeFilename(job.Filename)}");
                    await File.WriteAllBytesAsync(printPath, bytes, ct);
                }
                Log.Info($"job {Short(job.JobId)} downloaded {bytes.Length} bytes" +
                          (storedPath is not null ? " (kept in PC storage)" : " (temp copy — storage unavailable)"));

                var result = await _printer.PrintPdfAsync(printPath, settings, _config.PrinterName, ct);
                if (!result.Ok)
                {
                    if (PrintFailureIsAmbiguous(result))
                    {
                        // The physical outcome is UNKNOWN (spooler may still
                        // drain, engine exit was soft): reporting "failed"
                        // would be a lie the queue cannot undo — "uncertain"
                        // defers the answer to the operator.
                        await UncertainAsync(job, settings, result.Error ?? "print outcome could not be confirmed", ct);
                        return;
                    }
                    await FailAsync(job, settings, result.Error ?? "print failed", ct);
                    return;
                }

                var reported = await _api.ReportCompletedAsync(job.JobId, result.PrinterName, ct);
                if (!reported) await PersistPendingReportAsync(job.JobId, "completed", result.PrinterName);

                // The file printed from local storage — start its retention
                // clock and apply quota/age eviction.
                _storage.MarkPrinted(job.JobId);
                _storage.EnforcePolicy(_config);

                _history.Add(new JobHistoryEntry
                {
                    JobId = job.JobId,
                    Filename = job.Filename,
                    Outcome = "succeeded",
                    Status = "completed",
                    Copies = settings.Copies,
                    ColorMode = settings.ColorMode,
                    Duplex = settings.Duplex,
                    DuplexEdge = settings.Duplex ? settings.DuplexEdge.ToString() : null,
                    TaskKind = job.Task?.Kind,
                    SetLabel = job.Task?.SetLabel,
                    PrinterName = result.PrinterName,
                    FinishedAtUtc = DateTime.UtcNow,
                    DownloadUrl = job.DownloadUrl,
                    TaskDownloadUrl = job.TaskDownloadUrl,
                    TaskPdfSha256 = job.TaskPdfSha256,
                    PdfSha256 = job.PdfSha256,
                    StoragePath = storedPath,
                });

                Log.Info($"job {Short(job.JobId)} completed ({result.PrinterName})");
                Raise(new OrchestratorEvent(OrchestratorEventKind.JobCompleted, job.JobId, job.Filename, result.PrinterName));
            }
            catch (Exception ex)
            {
                Log.Error($"job {Short(job.JobId)} failed", ex);
                await FailAsync(job, settings, ex.Message, ct);
            }
        }
        finally
        {
            _jobGate.Release();
        }
    }

    private async Task FailAsync(PendingJob job, PrintSettings settings, string error, CancellationToken ct)
    {
        Log.Error($"job {Short(job.JobId)} failed: {error}");
        await TryReportFailed(job.JobId, error, ct);
        _history.Add(new JobHistoryEntry
        {
            JobId = job.JobId,
            Filename = job.Filename,
            Outcome = "failed",
            Status = "failed",
            Copies = settings.Copies,
            ColorMode = settings.ColorMode,
            Duplex = settings.Duplex,
            DuplexEdge = settings.Duplex ? settings.DuplexEdge.ToString() : null,
            TaskKind = job.Task?.Kind,
            SetLabel = job.Task?.SetLabel,
            Error = error,
            FinishedAtUtc = DateTime.UtcNow,
            DownloadUrl = job.DownloadUrl,
            TaskDownloadUrl = job.TaskDownloadUrl,
            TaskPdfSha256 = job.TaskPdfSha256,
            PdfSha256 = job.PdfSha256,
            // If the file made it into local storage before the failure it
            // stays there (unprinted files are never evicted) for a reprint.
            StoragePath = _storage.GetFilePath(job.JobId),
        });
        Raise(new OrchestratorEvent(OrchestratorEventKind.JobFailed, job.JobId, job.Filename, error));
    }

    // ── Uncertain outcomes (print not confirmed) ─────────────────────────

    /// <summary>
    /// Honest ambiguity triggers: the spooler watchdog timed out (the job
    /// may still drain and print after we stopped watching), SumatraPDF
    /// exited with a code that does not definitively say "nothing printed",
    /// or the error text itself names the spooler/timeout. In those states
    /// "failed" would be a guess — "uncertain" asks the operator instead.
    /// </summary>
    private static bool PrintFailureIsAmbiguous(PrintResult result)
    {
        if (result.Uncertain) return true;
        var text = result.Error ?? string.Empty;
        return text.Contains("spooler", StringComparison.OrdinalIgnoreCase) ||
               text.Contains("timeout", StringComparison.OrdinalIgnoreCase);
    }

    private async Task UncertainAsync(PendingJob job, PrintSettings settings, string error, CancellationToken ct)
    {
        Log.Warn($"job {Short(job.JobId)} uncertain: {error}");
        var reported = await _api.ReportUncertainAsync(job.JobId, error, ct);
        if (!reported) await PersistPendingReportAsync(job.JobId, "uncertain", _config.PrinterName, error);
        _history.Add(new JobHistoryEntry
        {
            JobId = job.JobId,
            Filename = job.Filename,
            Outcome = "uncertain",
            Status = "uncertain",
            Copies = settings.Copies,
            ColorMode = settings.ColorMode,
            Duplex = settings.Duplex,
            DuplexEdge = settings.Duplex ? settings.DuplexEdge.ToString() : null,
            TaskKind = job.Task?.Kind,
            SetLabel = job.Task?.SetLabel,
            Error = error,
            FinishedAtUtc = DateTime.UtcNow,
            DownloadUrl = job.DownloadUrl,
            TaskDownloadUrl = job.TaskDownloadUrl,
            TaskPdfSha256 = job.TaskPdfSha256,
            PdfSha256 = job.PdfSha256,
            // The file may have printed: it stays in local storage, never
            // evicted, until the operator resolves the outcome.
            StoragePath = _storage.GetFilePath(job.JobId),
        });
        Raise(new OrchestratorEvent(OrchestratorEventKind.JobUncertain, job.JobId, job.Filename, error));
    }

    private async Task TryReportFailed(string jobId, string error, CancellationToken ct)
    {
        var reported = await _api.ReportFailedAsync(jobId, error, ct);
        if (!reported) await PersistPendingReportAsync(jobId, "failed", null, error);
    }

    // ── Duplex edge resolution ────────────────────────────────────────────

    /// <summary>
    /// Effective duplex edge for a job: the planner's task hint wins, then
    /// the job-level hint, else Long when duplex is on (the Windows/spooler
    /// historical default) and None when it is off.
    /// </summary>
    private static DuplexEdge ResolveDuplexEdge(PendingJob job)
    {
        var duplex = job.Task?.Duplex ?? job.Duplex;
        if (!duplex) return DuplexEdge.None;
        var hint = job.Task?.DuplexEdge ?? job.DuplexEdge;
        return ParseDuplexEdge(hint);
    }

    private static DuplexEdge ParseDuplexEdge(string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return DuplexEdge.Long;
        return hint.Trim().ToLowerInvariant() switch
        {
            "short" or "shortedge" or "duplexshort" or "flipshort" => DuplexEdge.Short,
            _ => DuplexEdge.Long,
        };
    }

    // ── Device commands ─────────────────────────────────────────────────

    private async Task HandleCommandAsync(PendingCommand cmd, CancellationToken ct)
    {
        Log.Info($"command {cmd.CommandType} ({Short(cmd.CommandId)})");
        await _api.ReportCommandAsync(cmd.CommandId, "accepted", ct: ct);

        try
        {
            switch (cmd.CommandType)
            {
                case "test_print":
                    await TestPrintAsync(ct);
                    await _api.ReportCommandAsync(cmd.CommandId, "succeeded", note: "test page sent", ct: ct);
                    break;

                case "pause":
                    _config.Paused = true;
                    Raise(new OrchestratorEvent(OrchestratorEventKind.PausedChanged, "paused"));
                    await _api.ReportCommandAsync(cmd.CommandId, "succeeded", note: "agent paused (held jobs stay queued)", ct: ct);
                    break;

                case "resume":
                    _config.Paused = false;
                    Raise(new OrchestratorEvent(OrchestratorEventKind.PausedChanged, "resumed"));
                    await _api.ReportCommandAsync(cmd.CommandId, "succeeded", note: "agent resumed", ct: ct);
                    break;

                case "heartbeat":
                case "refresh_printers":
                case "restart_agent":
                    // restart_agent: loops keep running; the acknowledge is the observable.
                    Raise(new OrchestratorEvent(OrchestratorEventKind.RefreshRequested, cmd.CommandType));
                    await _api.ReportCommandAsync(cmd.CommandId, "succeeded", note: $"{cmd.CommandType} acknowledged", ct: ct);
                    break;

                default:
                    await _api.ReportCommandAsync(cmd.CommandId, "rejected",
                        reason: $"command type '{cmd.CommandType}' not supported by this agent", ct: ct);
                    break;
            }
        }
        catch (Exception ex)
        {
            Log.Error($"command {cmd.CommandType} failed", ex);
            await _api.ReportCommandAsync(cmd.CommandId, "failed", error: ex.Message, ct: ct);
        }
    }

    /// <summary>Print the built-in test page through the exact production path.</summary>
    public async Task<PrintResult> TestPrintAsync(CancellationToken ct = default)
    {
        var path = TestPdf.WriteToTemp();
        try
        {
            var result = await _printer.PrintPdfAsync(
                path, new PrintSettings(1, "bw", false, "a4"), _config.PrinterName, ct);
            Log.Info($"test print → {(result.Ok ? "ok" : $"failed: {result.Error}")}");
            return result;
        }
        finally
        {
            try { File.Delete(path); } catch { /* temp file */ }
        }
    }

    public void SetPaused(bool paused)
    {
        _config.Paused = paused;
        Raise(new OrchestratorEvent(OrchestratorEventKind.PausedChanged, paused ? "paused" : "resumed"));
    }

    // ── Pending-report replay (claimed-but-unreported jobs) ──────────────

    private string PendingReportPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx", "pendingReport.json");

    private async Task PersistPendingReportAsync(string jobId, string status, string? printerName, string? error = null)
    {
        try
        {
            var list = ReadPendingReports();
            list.RemoveAll(r => r.JobId == jobId);
            list.Add(new PendingReport { JobId = jobId, Status = status, PrinterName = printerName, Error = error });
            await WritePendingReportsAsync(list);
        }
        catch (Exception ex)
        {
            Log.Error("could not persist pending report", ex);
        }
    }

    /// <summary>
    /// Best-effort one-shot replay of reports lost to a crash or offline
    /// window. Runs at startup (MainViewModel.Start). An entry that fails to
    /// deliver again stays in the file for the next start — only entries the
    /// server actually accepted are dropped. "uncertain" replays as
    /// uncertain: the operator resolves it from History exactly like a live
    /// uncertain outcome.
    /// </summary>
    public async Task ReplayPendingReportsAsync(CancellationToken ct)
    {
        try
        {
            var list = ReadPendingReports();
            if (list.Count == 0) return;
            Log.Info($"replaying {list.Count} pending status report(s)");
            var remaining = new List<PendingReport>();
            foreach (var r in list)
            {
                var ok = r.Status switch
                {
                    "completed" => await _api.ReportCompletedAsync(r.JobId, r.PrinterName, ct),
                    "uncertain" => await _api.ReportUncertainAsync(r.JobId, r.Error ?? "print outcome was ambiguous", ct),
                    _ => await _api.ReportFailedAsync(r.JobId, r.Error ?? "unknown error", ct),
                };
                if (!ok) remaining.Add(r);
            }
            if (remaining.Count == 0) File.Delete(PendingReportPath);
            else await WritePendingReportsAsync(remaining);
        }
        catch (Exception ex)
        {
            Log.Error("pending report replay failed (will retry next start)", ex);
        }
    }

    private async Task WritePendingReportsAsync(List<PendingReport> list)
    {
        try
        {
            var dir = Path.GetDirectoryName(PendingReportPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            await File.WriteAllTextAsync(PendingReportPath,
                System.Text.Json.JsonSerializer.Serialize(list), CancellationToken.None);
        }
        catch (Exception ex)
        {
            Log.Error("could not persist pending report", ex);
        }
    }

    private List<PendingReport> ReadPendingReports()
    {
        try
        {
            if (!File.Exists(PendingReportPath)) return new List<PendingReport>();
            return System.Text.Json.JsonSerializer.Deserialize<List<PendingReport>>(
                File.ReadAllText(PendingReportPath)) ?? new List<PendingReport>();
        }
        catch
        {
            return new List<PendingReport>();
        }
    }

    private sealed class PendingReport
    {
        public string JobId { get; set; } = string.Empty;
        public string Status { get; set; } = "completed";
        public string? PrinterName { get; set; }
        public string? Error { get; set; }
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private static async Task<(byte[] Bytes, string? Error)> DownloadAsync(string url, CancellationToken ct)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
            using var res = await http.GetAsync(url, HttpCompletionOption.ResponseContentRead, ct);
            if (!res.IsSuccessStatusCode)
            {
                return (Array.Empty<byte>(), $"download failed: HTTP {(int)res.StatusCode}");
            }
            var bytes = await res.Content.ReadAsByteArrayAsync(ct);
            if (bytes.Length == 0) return (Array.Empty<byte>(), "downloaded file is empty");
            return (bytes, null);
        }
        catch (Exception ex)
        {
            return (Array.Empty<byte>(), $"download failed: {ex.Message}");
        }
    }

    private static string Short(string id) => id.Length <= 8 ? id : id[..8];

    private static string SanitizeFilename(string name)
    {
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        return name;
    }

    private void Raise(OrchestratorEvent evt) => EventRaised?.Invoke(evt);

    public void Dispose()
    {
        Stop();
        _jobGate.Dispose();
        _cts.Dispose();
    }
}

/// <summary>Something the UI should know about (marshalled to the UI thread by the view model).</summary>
public sealed record OrchestratorEvent(OrchestratorEventKind Kind, string? Id = null, string? Filename = null, string? Detail = null);

public enum OrchestratorEventKind
{
    Heartbeat,
    JobStarted,
    JobCompleted,
    JobFailed,
    /// <summary>Print outcome could not be confirmed — History shows a resolution row.</summary>
    JobUncertain,
    PausedChanged,
    RefreshRequested,
}

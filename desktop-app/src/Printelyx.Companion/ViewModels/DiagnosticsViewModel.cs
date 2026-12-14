using System.Collections.ObjectModel;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>One row of the health checklist (pass / warn / fail per item).</summary>
public sealed partial class DiagnosticItemViewModel : ObservableObject
{
    public string Title { get; init; } = string.Empty;

    /// <summary>pending | running | pass | warn | fail — drives the pill brush.</summary>
    [ObservableProperty] private string _status = "pending";

    [ObservableProperty] private string _detail = string.Empty;

    /// <summary>Display text for the status pill ("Pass" / "Warn" / …).</summary>
    public string StatusText => Status switch
    {
        "pass" => "Pass",
        "warn" => "Warn",
        "fail" => "Fail",
        "running" => "Running…",
        _ => "—",
    };

    partial void OnStatusChanged(string value) => OnPropertyChanged(nameof(StatusText));
}

/// <summary>
/// Diagnostics page: a one-click health checklist of everything this PC
/// needs to print reliably (network, server, device token, printers, print
/// engine, disk, clock), a live tail of the log, and a copy-to-clipboard
/// summary for support conversations. No secrets ever leave this page: the
/// summary is token-free by construction and long credential-looking runs
/// are masked defensively.
/// </summary>
public sealed partial class DiagnosticsViewModel : ObservableObject, IDisposable
{
    /// <summary>
    /// Windows' own connectivity probe (NCSI) — deliberately NOT the
    /// Printelyx server so this check isolates general internet access
    /// from Printelyx-specific reachability.
    /// </summary>
    private const string ConnectivityProbeUrl = "https://www.msftconnecttest.com/connecttest.txt";

    private static readonly HttpClient ProbeHttp = new() { Timeout = TimeSpan.FromSeconds(5) };

    private readonly ApiClient _api;
    private readonly PrinterService _printer;
    private readonly AppConfig _config;
    private readonly StorageService _storage;
    private readonly System.Windows.Threading.DispatcherTimer? _logTimer;

    /// <summary>Anything 24+ chars of token alphabet is reduced to its first characters in the copy summary.</summary>
    private static readonly Regex SecretLike = new("[A-Za-z0-9_\\-]{24,}", RegexOptions.Compiled);

    public ObservableCollection<DiagnosticItemViewModel> Checks { get; } = new();

    [ObservableProperty] private bool _isRunning;
    [ObservableProperty] private string _lastRunText = "Not run yet";
    [ObservableProperty] private string _logTail = "No log lines recorded yet.";
    [ObservableProperty] private string _copyFeedback = string.Empty;

    /// <summary>%APPDATA%\Printelyx — where config, storage and logs live.</summary>
    public string AppDataRoot { get; }

    public DiagnosticsViewModel(ApiClient api, PrinterService printer, AppConfig config, StorageService storage)
    {
        _api = api;
        _printer = printer;
        _config = config;
        _storage = storage;
        AppDataRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx");

        Checks.Add(new DiagnosticItemViewModel { Title = "Internet reachable" });
        Checks.Add(new DiagnosticItemViewModel { Title = "Printelyx server reachable" });
        Checks.Add(new DiagnosticItemViewModel { Title = "Device token valid" });
        Checks.Add(new DiagnosticItemViewModel { Title = "Windows printers found" });
        Checks.Add(new DiagnosticItemViewModel { Title = "SumatraPDF print engine present" });
        Checks.Add(new DiagnosticItemViewModel { Title = "Free disk space (app data drive)" });
        Checks.Add(new DiagnosticItemViewModel { Title = "Clock sync with server" });

        // Auto-run once at startup so the page shows real data the first
        // time it is opened; Run checks re-runs everything on demand.
        _ = AutoRunSafeAsync();

        _logTimer = new System.Windows.Threading.DispatcherTimer
        {
            Interval = TimeSpan.FromSeconds(2),
        };
        _logTimer.Tick += (_, _) => RefreshLogTail();
        _logTimer.Start();
    }

    // ── Run checks ───────────────────────────────────────────────────────

    private async Task AutoRunSafeAsync()
    {
        try
        {
            await RunChecksAsync();
        }
        catch (Exception ex)
        {
            Log.Error("diagnostics startup check failed", ex);
        }
    }

    [RelayCommand]
    public async Task RunChecksAsync()
    {
        if (IsRunning) return;
        IsRunning = true;
        try
        {
            foreach (var c in Checks)
            {
                c.Status = "running";
                c.Detail = string.Empty;
            }

            await CheckInternetAsync(Checks[0]);
            var probe = await CheckServerAsync(Checks[1]);
            await CheckTokenAsync(Checks[2]);
            CheckPrinters(Checks[3]);
            CheckSumatra(Checks[4]);
            CheckDisk(Checks[5]);
            CheckClock(Checks[6], probe);

            var passed = Checks.Count(c => c.Status == "pass");
            var warned = Checks.Count(c => c.Status == "warn");
            LastRunText = $"Ran {DateTime.Now:HH:mm} · {passed}/{Checks.Count} passed" +
                          (warned > 0 ? $" · {warned} warning{(warned == 1 ? "" : "s")}" : "");
        }
        finally
        {
            IsRunning = false;
        }
    }

    private async Task CheckInternetAsync(DiagnosticItemViewModel item)
    {
        try
        {
            using var res = await ProbeHttp.GetAsync(ConnectivityProbeUrl);
            // ANY response (even an error status) proves the network path works.
            item.Status = "pass";
            item.Detail = $"Connectivity probe answered HTTP {(int)res.StatusCode}";
        }
        catch (Exception ex)
        {
            item.Status = "fail";
            item.Detail = $"No internet response: {ex.Message}";
        }
    }

    private async Task<ApiClient.ServerProbe> CheckServerAsync(DiagnosticItemViewModel item)
    {
        var probe = await _api.ProbeServerAsync(CancellationToken.None);
        if (!probe.Reachable)
        {
            item.Status = "fail";
            item.Detail = $"{_config.ApiBaseUrl} did not answer ({probe.Error ?? "no response"})";
            return probe;
        }
        item.Status = "pass";
        item.Detail = $"Answered in {probe.LatencyMs} ms";
        return probe;
    }

    private async Task CheckTokenAsync(DiagnosticItemViewModel item)
    {
        var me = await _api.GetMeAsync(CancellationToken.None);
        if (me is null)
        {
            item.Status = "fail";
            item.Detail = "GET /api/v1/agents/me did not answer — the device token may be revoked, or the server is unreachable.";
            return;
        }
        if (me.IsEnabled == false)
        {
            item.Status = "fail";
            item.Detail = $"Token is valid but this device is disabled on the dashboard ({me.ShopName ?? "shop unknown"}).";
            return;
        }
        item.Status = "pass";
        item.Detail = $"Token accepted · agent: {me.Name ?? "—"} · shop: {me.ShopName ?? "—"}";
    }

    private void CheckPrinters(DiagnosticItemViewModel item)
    {
        var printers = PrinterService.GetInstalledPrinters();
        if (printers.Count == 0)
        {
            item.Status = "fail";
            item.Detail = "No printers installed — install one in Windows (Settings → Printers & scanners).";
            return;
        }
        item.Status = "pass";
        var names = string.Join(", ", printers.Take(4));
        item.Detail = $"{printers.Count} found: {names}{(printers.Count > 4 ? "…" : "")}";
    }

    private void CheckSumatra(DiagnosticItemViewModel item)
    {
        var path = _printer.ResolveSumatra();
        if (path is null)
        {
            item.Status = "fail";
            item.Detail = "sumatra\\SumatraPDF.exe not found next to the app (or on PATH). Re-download the Printelyx zip and unzip it completely, then restart.";
            return;
        }
        item.Status = "pass";
        item.Detail = path;
    }

    private void CheckDisk(DiagnosticItemViewModel item)
    {
        try
        {
            var root = Path.GetPathRoot(AppDataRoot) ?? AppDataRoot;
            var drive = new DriveInfo(root);
            if (!drive.IsReady)
            {
                item.Status = "warn";
                item.Detail = $"Drive {root} is not ready.";
                return;
            }
            var freeGb = drive.AvailableFreeSpace / 1024.0 / 1024 / 1024;
            item.Status = freeGb < 0.5 ? "fail" : freeGb < 2 ? "warn" : "pass";
            var usedMb = _storage.GetTelemetry(_config).UsedBytes / 1024 / 1024;
            item.Detail = $"{freeGb:0.#} GB free on {root.TrimEnd('\\')} · job storage currently holds {usedMb} MB";
        }
        catch (Exception ex)
        {
            item.Status = "warn";
            item.Detail = $"Could not read disk info: {ex.Message}";
        }
    }

    private void CheckClock(DiagnosticItemViewModel item, ApiClient.ServerProbe probe)
    {
        if (probe.ServerTimeUtc is not { } serverTime)
        {
            item.Status = "warn";
            item.Detail = probe.Reachable
                ? "Server did not return a Date header — clock skew not measurable."
                : "Skipped — the server was unreachable.";
            return;
        }
        var skew = DateTime.UtcNow - serverTime;
        var abs = Math.Abs(skew.TotalSeconds);
        if (abs > 90)
        {
            item.Status = "warn";
            item.Detail = $"Local clock is {abs:0}s {(skew > TimeSpan.Zero ? "ahead of" : "behind")} the server — downloads and signed URLs can fail. Sync Windows time.";
        }
        else
        {
            item.Status = "pass";
            item.Detail = $"{abs:0.#} s skew — in sync.";
        }
    }

    // ── Log tail ─────────────────────────────────────────────────────────

    private void RefreshLogTail()
    {
        var lines = Log.Tail(200);
        LogTail = lines.Count == 0
            ? "No log lines recorded yet."
            : string.Join(Environment.NewLine, lines);
    }

    // ── Copy diagnostics ──────────────────────────────────────────────────

    [RelayCommand]
    private void CopyDiagnostics()
    {
        try
        {
            Clipboard.SetText(BuildSummary());
            CopyFeedback = "Copied — paste it to support if asked.";
        }
        catch (Exception ex)
        {
            CopyFeedback = $"Copy failed: {ex.Message}";
        }
    }

    /// <summary>Plain-text summary for support: check results + log tail, secrets masked.</summary>
    private string BuildSummary()
    {
        var sb = new StringBuilder();
        sb.AppendLine($"Printelyx PrintEXE diagnostics — {DateTime.Now:yyyy-MM-dd HH:mm} (local)");
        sb.AppendLine($"App version: {_config.Version}");
        sb.AppendLine($"API: {_config.ApiBaseUrl}");
        sb.AppendLine($"Agent name: {(string.IsNullOrEmpty(_config.AgentName) ? "(unnamed)" : _config.AgentName)}");
        sb.AppendLine($"Paused: {(_config.Paused ? "yes" : "no")}");
        sb.AppendLine($"Last online (local): {(_config.LastOnlineUtc is { } last ? last.ToLocalTime().ToString("yyyy-MM-dd HH:mm") : "unknown")}");
        sb.AppendLine($"App data: {AppDataRoot}");
        sb.AppendLine();
        sb.AppendLine("HEALTH CHECKS");
        foreach (var c in Checks)
        {
            var detail = string.IsNullOrEmpty(c.Detail) ? string.Empty : $" — {c.Detail}";
            sb.AppendLine($"- {c.Title}: {c.StatusText}{detail}");
        }
        sb.AppendLine();
        sb.AppendLine("RECENT LOG (last 200 lines, secrets masked)");
        var lines = Log.Tail(200);
        if (lines.Count == 0)
        {
            sb.AppendLine("(no log lines recorded yet)");
        }
        else
        {
            foreach (var line in lines) sb.AppendLine(Mask(line));
        }
        return sb.ToString();
    }

    /// <summary>
    /// Defensive masking: the device token never enters this page by
    /// construction, but anything that looks like a bearer token, ticket or
    /// long machine identifier is reduced to its first characters before it
    /// reaches the clipboard (long paths can be partially masked — that is
    /// the safe direction to err in).
    /// </summary>
    private static string Mask(string line) =>
        SecretLike.Replace(line, m => m.Value.Length <= 8 ? m.Value : m.Value[..4] + "…(masked)");

    public void Dispose()
    {
        _logTimer?.Stop();
    }
}

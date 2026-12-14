using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>
/// Root view model: owns the services, the orchestrator, the tray icon and
/// the six pages. Created via <see cref="Create"/> after a device token is
/// available.
/// </summary>
public sealed partial class MainViewModel : ObservableObject, IDisposable
{
    public AppConfig Config { get; }
    private readonly ApiClient _api;
    private readonly PrinterService _printer;
    private readonly HistoryStore _history;
    private readonly TokenStore _tokens;
    private readonly JobOrchestrator _orchestrator;
    private readonly ConfigStore _configStore;
    private readonly StorageService _storage;
    private readonly MiniServer _miniServer;
    private readonly UpdateChecker _updateChecker;
    private System.Windows.Forms.NotifyIcon? _tray;

    public DashboardViewModel Dashboard { get; }
    public JobsViewModel Jobs { get; }
    public HistoryViewModel History { get; }
    public DiagnosticsViewModel Diagnostics { get; }
    public SettingsViewModel Settings { get; }
    public StatsViewModel Stats { get; }

    [ObservableProperty] private object? _currentPage;
    [ObservableProperty] private string _currentPageTitle = "Dashboard";
    [ObservableProperty] private bool _isOnline;
    [ObservableProperty] private bool _isPaused;
    [ObservableProperty] private string _statusText = "Connecting…";

    // ── Update banner (UpdateChecker state, marshalled here) ──
    [ObservableProperty] private bool _updateAvailable;
    [ObservableProperty] private bool _updateCritical;
    [ObservableProperty] private string _updateBannerText = string.Empty;
    [ObservableProperty] private bool _updateDismissed;

    // ── Last-online persistence (offline banners) ──
    private bool _wasOnline;
    private DateTime _lastOnlineFlushUtc = DateTime.MinValue;

    public bool UpdateBannerVisible =>
        UpdateAvailable && !UpdateDismissed && !string.IsNullOrEmpty(UpdateBannerText);

    private MainViewModel(AppConfig config, string deviceToken)
    {
        Config = config;
        _tokens = new TokenStore();
        _configStore = new ConfigStore();
        _api = new ApiClient { ApiBaseUrl = config.ApiBaseUrl, DeviceToken = deviceToken };
        _printer = new PrinterService();
        _history = new HistoryStore();
        _storage = new StorageService();
        _orchestrator = new JobOrchestrator(_api, _printer, _history, _storage, config);
        _miniServer = new MiniServer(_storage, _history, config, () => IsOnline);
        _updateChecker = new UpdateChecker(_api, config);

        Dashboard = new DashboardViewModel(_api, _printer, _orchestrator, config, _history);
        Jobs = new JobsViewModel();
        History = new HistoryViewModel(_history, _printer, config, _api);
        Diagnostics = new DiagnosticsViewModel(_api, _printer, config, _storage);
        Settings = new SettingsViewModel(config, _configStore, _tokens, _api, _updateChecker);
        Stats = new StatsViewModel(_storage, _history, config, _miniServer);

        Dashboard.PauseChanged += paused => Application.Current?.Dispatcher.BeginInvoke(() =>
        {
            IsPaused = paused;
            Jobs.AddSystemRow(paused ? "Agent paused — new jobs stay in the cloud queue" : "Agent resumed");
        });

        _orchestrator.EventRaised += evt => Application.Current?.Dispatcher.BeginInvoke(() => HandleEvent(evt));

        // The checker may poll on a background thread — marshal to the UI one.
        _updateChecker.StateChanged += () => Application.Current?.Dispatcher.BeginInvoke(() => SyncUpdateState());

        CurrentPage = Dashboard;
        IsPaused = config.Paused;
    }

    /// <summary>Factory: construct, wire the tray, start the daemon.</summary>
    public static MainViewModel Create(AppConfig config, string deviceToken)
    {
        var vm = new MainViewModel(config, deviceToken);
        vm.Start();
        return vm;
    }

    private async void Start()
    {
        await _orchestrator.ReplayPendingReportsAsync(CancellationToken.None);
        _orchestrator.Start();
        _updateChecker.Start();
        _miniServer.Start();
        CreateTrayIcon();
        await Dashboard.RefreshIdentityAsync();
        Jobs.AddSystemRow("Connected — listening for jobs");
        Jobs.AddSystemRow($"Mini server on {_miniServer.Describe()}");
    }

    // ── Navigation ───────────────────────────────────────────────────────

    [RelayCommand]
    private void Navigate(string page)
    {
        CurrentPage = page switch
        {
            "jobs" => Jobs,
            "history" => History,
            "stats" => Stats,
            "diagnostics" => Diagnostics,
            "settings" => Settings,
            _ => Dashboard,
        };
        CurrentPageTitle = page switch
        {
            "jobs" => "Jobs",
            "history" => "History",
            "stats" => "Statistics",
            "diagnostics" => "Diagnostics",
            "settings" => "Settings",
            _ => "Dashboard",
        };
        if (page == "stats") Stats.Refresh();
    }

    [RelayCommand]
    private void TogglePause()
    {
        var paused = !IsPaused;
        _orchestrator.SetPaused(paused);
        Config.Paused = paused;
        _configStore.Save(Config);
    }

    // ── Orchestrator events → UI state ──────────────────────────────────

    private void HandleEvent(OrchestratorEvent evt)
    {
        switch (evt.Kind)
        {
            case OrchestratorEventKind.Heartbeat:
                IsOnline = evt.Id == "online";
                StatusText = IsOnline ? "Connected" : "Reconnecting…";
                TrackLastOnline(IsOnline);
                var lastOnline = Config.LastOnlineUtc?.ToLocalTime().ToString("HH:mm");
                Dashboard.SetConnection(IsOnline, lastOnline);
                Jobs.SetConnection(IsOnline, lastOnline);
                break;

            case OrchestratorEventKind.JobStarted:
                Jobs.StartRow(evt.Id!, evt.Filename ?? "document.pdf");
                Dashboard.JobStarted();
                break;

            case OrchestratorEventKind.JobCompleted:
                Jobs.FinishRow(evt.Id!, succeeded: true, evt.Detail);
                Dashboard.JobFinished(succeeded: true);
                History.Reload();
                Stats.Refresh();
                Notify("Print job completed", evt.Filename ?? "Document", success: true);
                break;

            case OrchestratorEventKind.JobFailed:
                Jobs.FinishRow(evt.Id!, succeeded: false, evt.Detail);
                Dashboard.JobFinished(succeeded: false);
                History.Reload();
                Stats.Refresh();
                Notify("Print job failed", $"{evt.Filename ?? "Document"} — {evt.Detail}", success: false);
                break;

            case OrchestratorEventKind.JobUncertain:
                // Neither a success nor a failure: the History page shows the
                // "Did it print fully?" resolution row until the operator answers.
                Jobs.FinishUncertain(evt.Id!, evt.Detail);
                History.Reload();
                Stats.Refresh();
                Notify("Print outcome uncertain",
                    $"{evt.Filename ?? "Document"} — {evt.Detail ?? "check the printer, then resolve it in History"}", success: false);
                break;

            case OrchestratorEventKind.PausedChanged:
                IsPaused = evt.Id == "paused";
                Dashboard.SetPaused(IsPaused);
                break;

            case OrchestratorEventKind.RefreshRequested:
                Dashboard.RefreshIdentityCommand.Execute(null);
                break;
        }
    }

    /// <summary>
    /// Keep a persisted last-online stamp (AppConfig.LastOnlineUtc) so the
    /// offline banners can honestly say "Last connected HH:MM" even across a
    /// crash or a long outage. Writes are throttled: on the offline→online
    /// transition, on the online→offline drop, and at most every 5 minutes
    /// while online (heartbeats arrive every 15 s).
    /// </summary>
    private void TrackLastOnline(bool online)
    {
        if (online)
        {
            Config.LastOnlineUtc = DateTime.UtcNow;
            var stale = (DateTime.UtcNow - _lastOnlineFlushUtc).TotalMinutes >= 5;
            if (!_wasOnline || stale)
            {
                _lastOnlineFlushUtc = DateTime.UtcNow;
                _configStore.Save(Config);
            }
        }
        else if (_wasOnline && Config.LastOnlineUtc is not null)
        {
            // Just dropped: write the last-known-good stamp once per outage so
            // a crash during the outage still leaves an honest value on disk.
            _lastOnlineFlushUtc = DateTime.MinValue;
            _configStore.Save(Config);
        }
        _wasOnline = online;
    }

    // ── Update banner ──────────────────────────────────────────────────────

    private void SyncUpdateState()
    {
        UpdateAvailable = _updateChecker.Outdated;
        UpdateCritical = _updateChecker.IsBelowMinimum;
        UpdateBannerText = UpdateCritical
            ? $"This version (v{_updateChecker.CurrentVersion}) is below the required minimum (v{_updateChecker.MinVersion ?? "?"}). Update now to keep receiving jobs."
            : $"Update available — v{_updateChecker.LatestVersion ?? "?"}.";
    }

    partial void OnUpdateAvailableChanged(bool value) => OnPropertyChanged(nameof(UpdateBannerVisible));

    partial void OnUpdateDismissedChanged(bool value) => OnPropertyChanged(nameof(UpdateBannerVisible));

    [RelayCommand]
    private void OpenUpdateDownload() => OpenUrl(_updateChecker.DownloadUrl, "update download");

    [RelayCommand]
    private void DismissUpdateBanner() => UpdateDismissed = true;

    /// <summary>Open an https URL in the default browser; anything else is refused and logged.</summary>
    private static void OpenUrl(string? url, string what)
    {
        if (string.IsNullOrEmpty(url)) return;
        try
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            {
                Log.Warn($"refusing to open non-https {what} URL");
                return;
            }
            Process.Start(new ProcessStartInfo(uri.ToString()) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            Log.Error($"could not open the {what} URL", ex);
        }
    }

    private void Notify(string title, string body, bool success)
    {
        if (!Config.NotificationsEnabled || _tray is null) return;
        try
        {
            _tray.BalloonTipTitle = title;
            _tray.BalloonTipText = body;
            _tray.BalloonTipIcon = success
                ? System.Windows.Forms.ToolTipIcon.Info
                : System.Windows.Forms.ToolTipIcon.Error;
            _tray.ShowBalloonTip(4000);
        }
        catch (Exception ex)
        {
            Log.Error("balloon notification failed", ex);
        }
    }

    // ── Tray ────────────────────────────────────────────────────────────

    private void CreateTrayIcon()
    {
        if (_tray is not null) return;
        try
        {
            var menu = new System.Windows.Forms.ContextMenuStrip();
            menu.Items.Add("Open Printelyx", null, (s, e) => ShowMainWindow());
            menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
            menu.Items.Add(IsPaused ? "Resume printing" : "Pause printing", null, (s, e) => TogglePause());
            menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
            menu.Items.Add("Exit", null, (s, e) =>
            {
                _orchestrator.Stop();
                Application.Current.Shutdown();
            });

            _tray = new System.Windows.Forms.NotifyIcon
            {
                Icon = BuildTrayIcon(),
                Text = "Printelyx PrintEXE",
                ContextMenuStrip = menu,
                Visible = true,
            };
            _tray.DoubleClick += (s, e) => ShowMainWindow();
        }
        catch (Exception ex)
        {
            Log.Error("tray icon unavailable", ex);
        }
    }

    private static void ShowMainWindow()
    {
        if (Application.Current?.MainWindow is { } win)
        {
            win.Show();
            win.WindowState = WindowState.Normal;
            win.Activate();
        }
    }

    /// <summary>Draw the brand mark (green dot on white) as a runtime icon.</summary>
    private static System.Drawing.Icon BuildTrayIcon()
    {
        using var bmp = new System.Drawing.Bitmap(32, 32);
        using (var g = System.Drawing.Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.Clear(System.Drawing.Color.White);
            using var brush = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(22, 163, 74));
            g.FillEllipse(brush, 6, 6, 20, 20);
        }
        return System.Drawing.Icon.FromHandle(bmp.GetHicon());
    }

    /// <summary>Called by MainWindow when the user closes the window — hide to tray.</summary>
    public void HideToTray(Window window)
    {
        window.Hide();
        try
        {
            if (_tray is not null)
            {
                _tray.BalloonTipTitle = "Printelyx PrintEXE";
                _tray.BalloonTipText = "Still running in the background — double-click the tray icon to reopen.";
                _tray.BalloonTipIcon = System.Windows.Forms.ToolTipIcon.Info;
                _tray.ShowBalloonTip(3000);
            }
        }
        catch { /* non-fatal */ }
    }

    public void Dispose()
    {
        _orchestrator.Dispose();
        _miniServer.Dispose();
        _updateChecker.Dispose();
        Stats.Dispose();
        Diagnostics.Dispose();
        try { _tray?.Dispose(); } catch { /* gone */ }
    }
}

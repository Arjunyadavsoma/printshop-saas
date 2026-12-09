using System.Collections.ObjectModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>
/// Root view model: owns the services, the orchestrator, the tray icon and
/// the four pages. Created via <see cref="Create"/> after a device token is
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
    private System.Windows.Forms.NotifyIcon? _tray;

    public DashboardViewModel Dashboard { get; }
    public JobsViewModel Jobs { get; }
    public HistoryViewModel History { get; }
    public SettingsViewModel Settings { get; }
    public StatsViewModel Stats { get; }

    [ObservableProperty] private object? _currentPage;
    [ObservableProperty] private string _currentPageTitle = "Dashboard";
    [ObservableProperty] private bool _isOnline;
    [ObservableProperty] private bool _isPaused;
    [ObservableProperty] private string _statusText = "Connecting…";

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

        Dashboard = new DashboardViewModel(_api, _printer, _orchestrator, config, _history);
        Jobs = new JobsViewModel();
        History = new HistoryViewModel(_history, _printer, config);
        Settings = new SettingsViewModel(config, _configStore, _tokens, _api);
        Stats = new StatsViewModel(_storage, _history, config, _miniServer);

        Dashboard.PauseChanged += paused => Application.Current?.Dispatcher.BeginInvoke(() =>
        {
            IsPaused = paused;
            Jobs.AddSystemRow(paused ? "Agent paused — new jobs stay in the cloud queue" : "Agent resumed");
        });

        _orchestrator.EventRaised += evt => Application.Current?.Dispatcher.BeginInvoke(() => HandleEvent(evt));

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
            "settings" => Settings,
            _ => Dashboard,
        };
        CurrentPageTitle = page switch
        {
            "jobs" => "Jobs",
            "history" => "History",
            "stats" => "Statistics",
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
                Dashboard.SetConnection(IsOnline);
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

            case OrchestratorEventKind.PausedChanged:
                IsPaused = evt.Id == "paused";
                Dashboard.SetPaused(IsPaused);
                break;

            case OrchestratorEventKind.RefreshRequested:
                Dashboard.RefreshIdentityCommand.Execute(null);
                break;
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
                Text = "Printelyx Print Companion",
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
                _tray.BalloonTipTitle = "Printelyx Companion";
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
        Stats.Dispose();
        try { _tray?.Dispose(); } catch { /* gone */ }
    }
}

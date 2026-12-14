using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>Dashboard page: connection, printer, today's stats, pause toggle.</summary>
public sealed partial class DashboardViewModel : ObservableObject
{
    private readonly ApiClient _api;
    private readonly PrinterService _printer;
    private readonly JobOrchestrator _orchestrator;
    private readonly AppConfig _config;
    private readonly HistoryStore _history;

    public ObservableCollection<string> Printers { get; } = new();

    [ObservableProperty] private bool _isOnline;
    [ObservableProperty] private string _connectionText = "Connecting…";
    [ObservableProperty] private string _offlineText = string.Empty;
    [ObservableProperty] private string _shopName = "Linked shop";
    [ObservableProperty] private string _agentName = "";
    [ObservableProperty] private string? _selectedPrinter;
    [ObservableProperty] private int _todayPrinted;
    [ObservableProperty] private int _todayFailed;
    [ObservableProperty] private bool _isPaused;
    [ObservableProperty] private string _testPrintFeedback = string.Empty;
    [ObservableProperty] private bool _sumatraMissing;

    /// <summary>Raised when pause state changes (any source) so MainViewModel can sync.</summary>
    public event Action<bool>? PauseChanged;

    public DashboardViewModel(ApiClient api, PrinterService printer, JobOrchestrator orchestrator,
        AppConfig config, HistoryStore history)
    {
        _api = api;
        _printer = printer;
        _orchestrator = orchestrator;
        _config = config;
        _history = history;

        AgentName = config.AgentName;
        LoadPrinters();
        RecountToday();
    }

    public void LoadPrinters()
    {
        Printers.Clear();
        foreach (var name in PrinterService.GetInstalledPrinters()) Printers.Add(name);
        SelectedPrinter = !string.IsNullOrEmpty(_config.PrinterName) && Printers.Contains(_config.PrinterName)
            ? _config.PrinterName
            : PrinterService.GetDefaultPrinter(Printers.ToList());
        _config.PrinterName = SelectedPrinter ?? string.Empty;
        SumatraMissing = _printer.ResolveSumatra() is null;
    }

    partial void OnSelectedPrinterChanged(string? value)
    {
        if (string.IsNullOrEmpty(value)) return;
        _config.PrinterName = value;
        new ConfigStore().Save(_config);
    }

    public void SetConnection(bool online, string? lastOnlineText = null)
    {
        IsOnline = online;
        ConnectionText = online ? "Connected to Printelyx" : "Reconnecting…";
        // The banner text (not the card) carries the persisted last-online
        // stamp so the shop can tell "down for 2 min" from "down since morning".
        OfflineText = online
            ? string.Empty
            : $"Offline — can't reach Printelyx. Last connected {lastOnlineText ?? "unknown"}. Jobs stay queued in the cloud and print when the connection returns.";
    }

    public void SetPaused(bool paused) => IsPaused = paused;

    public void JobStarted()
    {
        // The live counter ticks on completion; nothing to do here yet.
    }

    public void JobFinished(bool succeeded)
    {
        if (succeeded) TodayPrinted++; else TodayFailed++;
    }

    private void RecountToday()
    {
        var today = DateTime.UtcNow.Date;
        var printed = 0;
        var failed = 0;
        foreach (var e in _history.Load())
        {
            if (e.FinishedAtUtc.Date != today) continue;
            // "uncertain" is undecided — it counts in neither live bucket
            // until the operator resolves it in History.
            if (e.Outcome == "succeeded") printed++;
            else if (e.Outcome == "failed") failed++;
        }
        TodayPrinted = printed;
        TodayFailed = failed;
    }

    [RelayCommand]
    public async Task RefreshIdentityAsync()
    {
        var me = await _api.GetMeAsync(CancellationToken.None);
        if (me is null) return;
        if (!string.IsNullOrEmpty(me.ShopName)) ShopName = me.ShopName;
        if (!string.IsNullOrEmpty(me.Name)) AgentName = me.Name;
        if (me.IsEnabled == false)
        {
            ConnectionText = "This device was disabled on the dashboard";
            IsOnline = false;
        }
    }

    [RelayCommand]
    private void RefreshPrinters()
    {
        LoadPrinters();
        TestPrintFeedback = "Printer list refreshed.";
    }

    [RelayCommand]
    private async Task TestPrintAsync()
    {
        TestPrintFeedback = "Sending test page…";
        var result = await _orchestrator.TestPrintAsync();
        TestPrintFeedback = result.Ok
            ? $"Test page sent to {result.PrinterName}."
            : (result.Error ?? "Test print failed.");
        SumatraMissing = _printer.ResolveSumatra() is null;
    }

    [RelayCommand]
    private void TogglePause()
    {
        var paused = !IsPaused;
        _orchestrator.SetPaused(paused);
        _config.Paused = paused;
        new ConfigStore().Save(_config);
        PauseChanged?.Invoke(paused);
    }
}

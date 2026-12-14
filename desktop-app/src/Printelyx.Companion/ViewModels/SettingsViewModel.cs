using System.IO;
using System.Diagnostics;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>Settings page: API endpoint, printer, startup, notifications, updates, unlink.</summary>
public sealed partial class SettingsViewModel : ObservableObject
{
    private readonly AppConfig _config;
    private readonly ConfigStore _configStore;
    private readonly TokenStore _tokens;
    private readonly ApiClient _api;
    private readonly UpdateChecker _updates;

    [ObservableProperty] private string _apiBaseUrl;
    [ObservableProperty] private bool _startWithWindows;
    [ObservableProperty] private bool _notificationsEnabled;
    [ObservableProperty] private string _agentName;
    [ObservableProperty] private string _saveFeedback = string.Empty;

    // ── Local storage & mini server ──
    [ObservableProperty] private int _storageQuotaMb;
    [ObservableProperty] private int _storageRetentionDays;
    [ObservableProperty] private int _lanPort;
    [ObservableProperty] private bool _enableLanAccess;

    // ── Updates (fleet rollout state from UpdateChecker) ──
    [ObservableProperty] private string _updateCurrentVersion = "—";
    [ObservableProperty] private string _updateLatestVersion = "—";
    [ObservableProperty] private string _updateMinimumVersion = "—";
    [ObservableProperty] private string _updateStatusText = "Not checked yet.";
    [ObservableProperty] private string _updateFeedback = string.Empty;
    [ObservableProperty] private bool _updateIsOutdated;
    [ObservableProperty] private bool _updateIsBelowMinimum;

    public string Version => _config.Version;

    public SettingsViewModel(AppConfig config, ConfigStore configStore, TokenStore tokens, ApiClient api, UpdateChecker updates)
    {
        _config = config;
        _configStore = configStore;
        _tokens = tokens;
        _api = api;
        _updates = updates;
        _apiBaseUrl = config.ApiBaseUrl;
        _startWithWindows = AutoStart.IsEnabled();
        _notificationsEnabled = config.NotificationsEnabled;
        _agentName = config.AgentName;
        _storageQuotaMb = config.StorageQuotaMb;
        _storageRetentionDays = config.StorageRetentionDays;
        _lanPort = config.LanPort;
        _enableLanAccess = config.EnableLanAccess;
        SyncUpdateState();
    }

    [RelayCommand]
    private void Save()
    {
        var url = ApiBaseUrl.Trim().TrimEnd('/');
        if (!Uri.TryCreate(url, UriKind.Absolute, out var parsed) ||
            (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
        {
            SaveFeedback = "That API URL doesn't look right (it should start with https://).";
            return;
        }

        _config.ApiBaseUrl = url;
        _api.ApiBaseUrl = url;
        _config.NotificationsEnabled = NotificationsEnabled;
        _config.AgentName = AgentName.Trim();
        _config.StorageQuotaMb = Math.Clamp(StorageQuotaMb, 64, 100_000);
        _config.StorageRetentionDays = Math.Clamp(StorageRetentionDays, 1, 365);
        _config.LanPort = Math.Clamp(LanPort, 1024, 65535);
        _config.EnableLanAccess = EnableLanAccess;
        _configStore.Save(_config);
        AutoStart.SetEnabled(StartWithWindows);
        SaveFeedback = EnableLanAccess
            ? "Saved. Restart the companion to apply the mini server port / LAN setting."
            : "Saved.";
        Log.Info($"settings saved (api={url}, autostart={StartWithWindows}, quota={_config.StorageQuotaMb}MB, " +
                  $"retention={_config.StorageRetentionDays}d, port={_config.LanPort}, lan={_config.EnableLanAccess})");
    }

    partial void OnStartWithWindowsChanged(bool value)
    {
        // Keep the registry honest even if the user never presses Save.
        AutoStart.SetEnabled(value);
    }

    // ── Updates ───────────────────────────────────────────────────────────

    /// <summary>Mirror the checker's state into bindable properties.</summary>
    private void SyncUpdateState()
    {
        UpdateCurrentVersion = _updates.CurrentVersion;
        UpdateLatestVersion = _updates.LatestVersion ?? "—";
        UpdateMinimumVersion = _updates.MinVersion ?? "—";
        UpdateIsOutdated = _updates.Outdated;
        UpdateIsBelowMinimum = _updates.IsBelowMinimum;
        UpdateStatusText = _updates.LastCheckedUtc is null
            ? "Not checked yet — the app checks automatically at startup and every 6 hours."
            : _updates.IsBelowMinimum
                ? $"This version is below the required minimum (v{_updates.MinVersion ?? "?"}) — update to keep receiving jobs."
                : _updates.Outdated
                    ? $"An update is available (v{_updates.LatestVersion ?? "?"})."
                    : "This PC is up to date.";
    }

    [RelayCommand]
    private async Task CheckForUpdatesAsync()
    {
        UpdateFeedback = "Checking…";
        await _updates.CheckNowAsync(CancellationToken.None);
        SyncUpdateState();
        UpdateFeedback = _updates.LastError is null
            ? "Checked just now."
            : $"Check failed: {_updates.LastError}";
    }

    [RelayCommand]
    private void OpenUpdateDownload()
    {
        var url = _updates.DownloadUrl;
        if (string.IsNullOrEmpty(url)) return;
        try
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            {
                Log.Warn("refusing to open non-https update download URL");
                return;
            }
            Process.Start(new ProcessStartInfo(uri.ToString()) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            Log.Error("could not open the update download URL", ex);
        }
    }

    [RelayCommand]
    private void Unlink()
    {
        var confirmed = MessageBox.Show(
            "Unlink this PC from your shop?\n\nThe web dashboard will show this device as offline and you'll need a fresh token to link it again.",
            "Unlink this PC", MessageBoxButton.YesNo, MessageBoxImage.Question);
        if (confirmed != MessageBoxResult.Yes) return;

        Log.Info("device unlinked by user");
        _tokens.Clear();
        _config.Paused = false;
        _configStore.Save(_config);

        // Clean restart into the pairing window (same process boundary the
        // single-instance guard expects).
        var exe = Environment.ProcessPath;
        if (!string.IsNullOrEmpty(exe))
        {
            Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
        }
        Application.Current.Shutdown();
    }

    [RelayCommand]
    private void OpenLogs()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx", "logs");
        try
        {
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            Process.Start(new ProcessStartInfo("explorer.exe", dir) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            Log.Error("could not open the logs folder", ex);
        }
    }
}

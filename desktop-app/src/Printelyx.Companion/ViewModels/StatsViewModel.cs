using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>One row of the "kept on this PC" file list.</summary>
public sealed partial class StoredFileRow : ObservableObject
{
    public string Id { get; init; } = string.Empty;
    public string Filename { get; init; } = "document.pdf";
    public string Size { get; init; } = "—";
    public string KeptAt { get; init; } = "";
    public string Origin { get; init; } = "Cloud";
    [ObservableProperty] private string _state = "Printed";
}

/// <summary>
/// Statistics page: full, live numbers for the shop PC — local storage
/// (used / quota / files / free disk / evictions), job throughput (today +
/// all time + success rate), and the mini server status. One source of
/// truth: StorageService + HistoryStore + the same JobStats calculator the
/// mini server serves.
/// </summary>
public sealed partial class StatsViewModel : ObservableObject, IDisposable
{
    private readonly StorageService _storage;
    private readonly HistoryStore _history;
    private readonly AppConfig _config;
    private readonly MiniServer? _server;
    private readonly System.Windows.Threading.DispatcherTimer? _timer;

    public ObservableCollection<StoredFileRow> Files { get; } = new();

    // ── Storage ──
    [ObservableProperty] private string _storageUsed = "0 B";
    [ObservableProperty] private string _storageQuota = "512 MB";
    [ObservableProperty] private double _storageUsedPct;
    [ObservableProperty] private string _storageFileCount = "0";
    [ObservableProperty] private string _freeDisk = "—";
    [ObservableProperty] private string _retention = "7 days";
    [ObservableProperty] private string _evicted = "0";
    [ObservableProperty] private string _storagePath = "";

    // ── Jobs ──
    [ObservableProperty] private string _todayPrinted = "0";
    [ObservableProperty] private string _todayFailed = "0";
    [ObservableProperty] private string _totalPrinted = "0";
    [ObservableProperty] private string _totalFailed = "0";
    [ObservableProperty] private string _successRate = "100%";
    [ObservableProperty] private string _lastJob = "—";

    // ── Mini server ──
    [ObservableProperty] private string _serverUrl = "http://localhost:8751";
    [ObservableProperty] private string _serverLanText = "localhost only";

    public StatsViewModel(StorageService storage, HistoryStore history, AppConfig config, MiniServer? server)
    {
        _storage = storage;
        _history = history;
        _config = config;
        _server = server;

        Refresh();

        // Keep the numbers live while the page is open. Cheap: everything
        // comes from the in-memory manifest + history list.
        _timer = new System.Windows.Threading.DispatcherTimer
        {
            Interval = TimeSpan.FromSeconds(10),
        };
        _timer.Tick += (_, _) => Refresh();
        _timer.Start();
    }

    /// <summary>Recompute everything (also called by MainViewModel after each job event).</summary>
    public void Refresh()
    {
        var t = _storage.GetTelemetry(_config);
        StorageUsed = HumanBytes(t.UsedBytes);
        StorageQuota = $"{t.QuotaMb} MB";
        StorageUsedPct = Math.Min(100, Math.Round(t.UsedBytes * 100.0 / Math.Max(1, (long)t.QuotaMb * 1024 * 1024), 1));
        StorageFileCount = t.FileCount.ToString();
        FreeDisk = t.FreeDiskBytes > 0 ? HumanBytes(t.FreeDiskBytes) : "—";
        Retention = $"{Math.Max(1, _config.StorageRetentionDays)} day{( _config.StorageRetentionDays == 1 ? "" : "s")}";
        Evicted = _storage.EvictedCount.ToString();
        StoragePath = _storage.RootPath;

        var stats = JobStats.Compute(_history.Load());
        TodayPrinted = stats.TodayPrinted.ToString();
        TodayFailed = stats.TodayFailed.ToString();
        TotalPrinted = stats.TotalPrinted.ToString();
        TotalFailed = stats.TotalFailed.ToString();
        SuccessRate = $"{stats.SuccessRate:0.#}%";
        LastJob = stats.LastFinishedUtc is null
            ? "—"
            : stats.LastFinishedUtc.Value.ToLocalTime().ToString("HH:mm");

        Files.Clear();
        foreach (var f in _storage.ListFiles().Take(8))
        {
            Files.Add(new StoredFileRow
            {
                Id = f.Id,
                Filename = f.Filename,
                Size = HumanBytes(f.Bytes),
                KeptAt = f.StoredAtUtc.ToLocalTime().ToString("HH:mm"),
                Origin = f.Source == "lan" ? "LAN upload" : "Cloud",
                State = f.PrintedAtUtc is null ? "Awaiting print" : "Printed",
            });
        }

        if (_server is not null)
        {
            ServerUrl = _server.Describe();
            ServerLanText = _server.LanActive
                ? "shop LAN + localhost"
                : "localhost only (turn on LAN access for phones on the shop network)";
        }
    }

    [RelayCommand]
    private void OpenStorageFolder()
    {
        try
        {
            Directory.CreateDirectory(_storage.RootPath);
            Process.Start(new ProcessStartInfo
            {
                FileName = _storage.RootPath,
                UseShellExecute = true,
            });
        }
        catch (Exception ex)
        {
            Log.Error("could not open the storage folder", ex);
        }
    }

    [RelayCommand]
    private void RefreshStats() => Refresh();

    private static string HumanBytes(long bytes) => bytes switch
    {
        < 1024 => $"{bytes} B",
        < 1024 * 1024 => $"{bytes / 1024.0:0.#} KB",
        < 1024L * 1024 * 1024 => $"{bytes / 1024.0 / 1024.0:0.#} MB",
        _ => $"{bytes / 1024.0 / 1024.0 / 1024.0:0.#} GB",
    };

    public void Dispose()
    {
        _timer?.Stop();
    }
}

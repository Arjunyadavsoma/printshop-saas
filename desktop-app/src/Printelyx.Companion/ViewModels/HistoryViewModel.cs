using System.IO;
using System.Net.Http;
using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>History page: persisted job results with filter and re-print.</summary>
public sealed partial class HistoryViewModel : ObservableObject
{
    private readonly HistoryStore _history;
    private readonly PrinterService _printer;
    private readonly AppConfig _config;

    public ObservableCollection<JobHistoryEntry> Entries { get; } = new();

    [ObservableProperty] private string _filter = "all"; // all | succeeded | failed
    [ObservableProperty] private string _reprintFeedback = string.Empty;

    public HistoryViewModel(HistoryStore history, PrinterService printer, AppConfig config)
    {
        _history = history;
        _printer = printer;
        _config = config;
        Reload();
    }

    public void Reload()
    {
        Entries.Clear();
        var entries = _history.Load();
        foreach (var e in entries)
        {
            if (Filter == "succeeded" && e.Outcome != "succeeded") continue;
            if (Filter == "failed" && e.Outcome == "succeeded") continue;
            Entries.Add(e);
        }
    }

    partial void OnFilterChanged(string value) => Reload();

    [RelayCommand]
    private void ShowAll() { Filter = "all"; }

    [RelayCommand]
    private void ShowSucceeded() { Filter = "succeeded"; }

    [RelayCommand]
    private void ShowFailed() { Filter = "failed"; }

    [RelayCommand]
    private async Task ReprintAsync(JobHistoryEntry? entry)
    {
        if (entry is null) return;
        var url = entry.TaskDownloadUrl ?? entry.DownloadUrl;
        if (string.IsNullOrEmpty(url))
        {
            ReprintFeedback = "This job's download link has expired — ask the customer to resubmit.";
            return;
        }

        ReprintFeedback = "Downloading…";
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
            var bytes = await http.GetByteArrayAsync(url);
            var temp = Path.Combine(Path.GetTempPath(), $"printelyx-reprint-{Sanitize(entry.Filename)}");
            await File.WriteAllBytesAsync(temp, bytes);

            var settings = new PrintSettings(entry.Copies, entry.ColorMode, entry.Duplex, "a4");
            var result = await _printer.PrintPdfAsync(temp, settings, _config.PrinterName, CancellationToken.None);
            ReprintFeedback = result.Ok
                ? $"Re-printed on {result.PrinterName}."
                : (result.Error ?? "Re-print failed.");
        }
        catch (Exception ex)
        {
            ReprintFeedback = $"Re-print failed: {ex.Message}";
        }
    }

    private static string Sanitize(string name)
    {
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        return name;
    }
}

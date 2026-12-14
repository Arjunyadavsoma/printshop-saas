using System.IO;
using System.Net.Http;
using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>
/// History page: persisted job results with filter, re-print, and the
/// operator resolution flow for "uncertain" outcomes ("Did it print fully?"
/// → Yes / No / Partially).
/// </summary>
public sealed partial class HistoryViewModel : ObservableObject
{
    private readonly HistoryStore _history;
    private readonly PrinterService _printer;
    private readonly AppConfig _config;
    private readonly ApiClient _api;

    public ObservableCollection<JobHistoryEntry> Entries { get; } = new();

    [ObservableProperty] private string _filter = "all"; // all | succeeded | failed | uncertain
    [ObservableProperty] private string _reprintFeedback = string.Empty;

    public HistoryViewModel(HistoryStore history, PrinterService printer, AppConfig config, ApiClient api)
    {
        _history = history;
        _printer = printer;
        _config = config;
        _api = api;
        Reload();
    }

    public void Reload()
    {
        Entries.Clear();
        var entries = _history.Load();
        foreach (var e in entries)
        {
            if (Filter == "succeeded" && e.Outcome != "succeeded") continue;
            if (Filter == "failed" && e.Outcome != "failed") continue;
            if (Filter == "uncertain" && e.Outcome != "uncertain") continue;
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
    private void ShowUncertain() { Filter = "uncertain"; }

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

            // Reprint with the settings recorded at the time — including the
            // duplex edge, so a short-edge job reprints short-edge.
            var edge = entry.Duplex
                ? (string.Equals(entry.DuplexEdge, "Short", StringComparison.OrdinalIgnoreCase)
                    ? DuplexEdge.Short
                    : DuplexEdge.Long)
                : DuplexEdge.None;
            var settings = new PrintSettings(entry.Copies, entry.ColorMode, entry.Duplex, "a4", edge);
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

    // ── Uncertain-outcome resolution ──────────────────────────────────────

    /// <summary>Yes, it printed fully → report completed and mark resolved.</summary>
    [RelayCommand]
    private Task ResolveYesAsync(JobHistoryEntry? entry) => ResolveAsync(entry, "yes");

    /// <summary>No, nothing came out → report failed and mark resolved.</summary>
    [RelayCommand]
    private Task ResolveNoAsync(JobHistoryEntry? entry) => ResolveAsync(entry, "no");

    /// <summary>Partially printed → report failed (customer may need a reprint) and mark resolved.</summary>
    [RelayCommand]
    private Task ResolvePartialAsync(JobHistoryEntry? entry) => ResolveAsync(entry, "partial");

    private async Task ResolveAsync(JobHistoryEntry? entry, string resolution)
    {
        if (entry is null) return;
        ReprintFeedback = "Reporting your answer to Printelyx…";
        try
        {
            var reported = resolution switch
            {
                "yes" => await _api.ReportCompletedAsync(entry.JobId, null, CancellationToken.None),
                "no" => await _api.ReportFailedAsync(entry.JobId, "resolved: did not print", CancellationToken.None),
                _ => await _api.ReportFailedAsync(entry.JobId,
                    "resolved: partially printed — customer may need reprint", CancellationToken.None),
            };
            _history.MarkResolved(entry.JobId, resolution);
            ReprintFeedback = reported
                ? "Thanks — resolution recorded."
                : "Saved locally, but the server was unreachable — the cloud job still shows uncertain.";
        }
        catch (Exception ex)
        {
            ReprintFeedback = $"Could not report the resolution: {ex.Message}";
        }
        // Reload so the resolution buttons disappear for this row.
        Reload();
    }

    private static string Sanitize(string name)
    {
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        return name;
    }
}

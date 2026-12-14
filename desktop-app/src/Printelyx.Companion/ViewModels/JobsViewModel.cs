using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;

namespace Printelyx.Companion.ViewModels;

/// <summary>One row of the live jobs board.</summary>
public sealed partial class JobRow : ObservableObject
{
    public string JobId { get; init; } = string.Empty;

    [ObservableProperty] private string _filename = "document.pdf";
    [ObservableProperty] private string _status = "Printing…";
    [ObservableProperty] private string? _detail;
    [ObservableProperty] private bool _succeeded;
    [ObservableProperty] private bool _failed;
    [ObservableProperty] private bool _uncertain;
    [ObservableProperty] private bool _inProgress = true;
    [ObservableProperty] private string _time = DateTime.Now.ToString("HH:mm:ss");
}

/// <summary>Jobs page: live board of claim → print → result for this session.</summary>
public sealed partial class JobsViewModel : ObservableObject
{
    public ObservableCollection<JobRow> Rows { get; } = new();

    private const int MaxRows = 200;

    // ── Connection banner state (driven by the orchestrator heartbeat) ──

    [ObservableProperty] private bool _isOnline = true;
    [ObservableProperty] private string _offlineText = string.Empty;

    /// <summary>Heartbeat-driven banner: "Offline … Last connected HH:MM".</summary>
    public void SetConnection(bool online, string? lastOnlineText)
    {
        IsOnline = online;
        OfflineText = online
            ? string.Empty
            : $"Offline — can't reach Printelyx. Last connected {lastOnlineText ?? "unknown"}. New jobs stay queued in the cloud and sync when the connection returns.";
    }

    public void StartRow(string jobId, string filename)
    {
        var existing = Rows.FirstOrDefault(r => r.JobId == jobId);
        if (existing is not null)
        {
            existing.InProgress = true;
            existing.Succeeded = false;
            existing.Failed = false;
            existing.Uncertain = false;
            existing.Status = "Printing…";
            existing.Detail = null;
            existing.Time = DateTime.Now.ToString("HH:mm:ss");
            return;
        }
        Insert(new JobRow { JobId = jobId, Filename = filename });
    }

    public void FinishRow(string jobId, bool succeeded, string? detail)
    {
        var row = Rows.FirstOrDefault(r => r.JobId == jobId);
        if (row is null)
        {
            Insert(new JobRow
            {
                JobId = jobId,
                Filename = "document.pdf",
                InProgress = false,
                Succeeded = succeeded,
                Failed = !succeeded,
                Status = succeeded ? "Completed" : "Failed",
                Detail = detail,
            });
            return;
        }
        row.InProgress = false;
        row.Succeeded = succeeded;
        row.Failed = !succeeded;
        row.Uncertain = false;
        row.Status = succeeded ? "Completed" : "Failed";
        row.Detail = detail;
        row.Time = DateTime.Now.ToString("HH:mm:ss");
    }

    /// <summary>Mark a row as uncertain — the outcome could not be confirmed.</summary>
    public void FinishUncertain(string jobId, string? detail)
    {
        var row = Rows.FirstOrDefault(r => r.JobId == jobId);
        if (row is null)
        {
            Insert(new JobRow
            {
                JobId = jobId,
                Filename = "document.pdf",
                InProgress = false,
                Succeeded = false,
                Failed = false,
                Uncertain = true,
                Status = "Uncertain",
                Detail = detail,
            });
            return;
        }
        row.InProgress = false;
        row.Succeeded = false;
        row.Failed = false;
        row.Uncertain = true;
        row.Status = "Uncertain";
        row.Detail = detail;
        row.Time = DateTime.Now.ToString("HH:mm:ss");
    }

    public void AddSystemRow(string message)
    {
        Insert(new JobRow
        {
            JobId = Guid.NewGuid().ToString("N"),
            Filename = message,
            InProgress = false,
            Succeeded = false,
            Failed = false,
            Status = "Info",
        });
    }

    private void Insert(JobRow row)
    {
        Rows.Insert(0, row);
        while (Rows.Count > MaxRows)
        {
            Rows.RemoveAt(Rows.Count - 1);
        }
    }
}

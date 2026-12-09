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
    [ObservableProperty] private bool _inProgress = true;
    [ObservableProperty] private string _time = DateTime.Now.ToString("HH:mm:ss");
}

/// <summary>Jobs page: live board of claim → print → result for this session.</summary>
public sealed partial class JobsViewModel : ObservableObject
{
    public ObservableCollection<JobRow> Rows { get; } = new();

    private const int MaxRows = 200;

    public void StartRow(string jobId, string filename)
    {
        var existing = Rows.FirstOrDefault(r => r.JobId == jobId);
        if (existing is not null)
        {
            existing.InProgress = true;
            existing.Succeeded = false;
            existing.Failed = false;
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
        row.Status = succeeded ? "Completed" : "Failed";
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

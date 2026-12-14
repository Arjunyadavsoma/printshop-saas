using System.IO;
using System.Text.Json;
using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>
/// Appends job results to <c>%APPDATA%\Printelyx\history.json</c> (max 500
/// entries, oldest dropped). Corrupt file = fresh history, never a crash.
/// </summary>
public sealed class HistoryStore
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };
    private readonly object _gate = new();
    private readonly string _path;
    private List<JobHistoryEntry> _entries = new();

    public HistoryStore()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx");
        _path = Path.Combine(dir, "history.json");
    }

    public IReadOnlyList<JobHistoryEntry> Load()
    {
        lock (_gate)
        {
            try
            {
                if (!File.Exists(_path)) return _entries;
                var json = File.ReadAllText(_path);
                _entries = JsonSerializer.Deserialize<List<JobHistoryEntry>>(json, JsonOpts) ?? new List<JobHistoryEntry>();
            }
            catch (Exception ex)
            {
                Log.Error("history.json unreadable — starting fresh", ex);
                _entries = new List<JobHistoryEntry>();
            }
            return _entries.OrderByDescending(e => e.FinishedAtUtc).ToList();
        }
    }

    public void Add(JobHistoryEntry entry)
    {
        lock (_gate)
        {
            _entries.Add(entry);
            if (_entries.Count > 500)
            {
                _entries = _entries
                    .OrderByDescending(e => e.FinishedAtUtc)
                    .Take(500)
                    .ToList();
            }
            Persist();
        }
    }

    /// <summary>
    /// Record the operator's resolution of an "uncertain" job ("yes" |
    /// "no" | "partial") and persist it — the History row's resolution
    /// buttons disappear once this is set.
    /// </summary>
    public void MarkResolved(string jobId, string resolution)
    {
        lock (_gate)
        {
            var entry = _entries.FirstOrDefault(e => e.JobId == jobId);
            if (entry is null || entry.Resolution is not null) return;
            entry.Resolution = resolution;
            Persist();
        }
    }

    private void Persist()
    {
        try
        {
            var dir = Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(_path, JsonSerializer.Serialize(_entries, JsonOpts));
        }
        catch (Exception ex)
        {
            Log.Error("could not save history.json", ex);
        }
    }
}

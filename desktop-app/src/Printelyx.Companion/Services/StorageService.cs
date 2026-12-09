using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>
/// Snapshot of the local print-file store, for the Statistics page, the
/// mini server's /stats endpoint and the heartbeat telemetry.
/// </summary>
public sealed record StorageTelemetry(long UsedBytes, int FileCount, int QuotaMb, long FreeDiskBytes);

/// <summary>One file kept in the PC's local print storage.</summary>
public sealed class StoredFile
{
    [JsonPropertyName("id")] public string Id { get; set; } = string.Empty;

    [JsonPropertyName("filename")] public string Filename { get; set; } = "document.pdf";

    [JsonPropertyName("bytes")] public long Bytes { get; set; }

    [JsonPropertyName("storedAtUtc")] public DateTime StoredAtUtc { get; set; } = DateTime.UtcNow;

    /// <summary>When the file was successfully printed from this PC (null until then).</summary>
    [JsonPropertyName("printedAtUtc")] public DateTime? PrintedAtUtc { get; set; }

    /// <summary>cloud = pulled from the Printelyx queue; lan = pushed by a device on the shop network.</summary>
    [JsonPropertyName("source")] public string Source { get; set; } = "cloud";
}

/// <summary>
/// The shop PC's own document store: <c>%APPDATA%\Printelyx\storage</c>.
///
/// This is the "mini server storage" half of the PC-first delivery model:
/// when the companion is connected, every job's PDF is downloaded once,
/// KEPT on this PC (not a temp file), and printed from the local copy —
/// the cloud keeps its copy purely as backup/recovery. Files are evicted
/// oldest-printed-first under two policies: age (retention days after the
/// print) and a size quota. Unprinted files are never evicted — they are
/// still needed for a reprint.
///
/// A small manifest (index.json) is the source of truth; the PDF bytes live
/// next to it as {id}.pdf. All operations are fault-tolerated: a failure
/// logs and degrades (returns null / skips) — storage trouble must never
/// stop a print job.
/// </summary>
public sealed class StorageService
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };

    private readonly object _gate = new();
    private readonly string _root;
    private readonly string _manifestPath;
    private List<StoredFile> _files = new();
    private int _evictedCount;
    private bool _loaded;

    public StorageService()
    {
        _root = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx", "storage");
        _manifestPath = Path.Combine(_root, "index.json");
    }

    /// <summary>The storage folder shown in the UI / opened by "Open folder".</summary>
    public string RootPath => _root;

    // ── Writing ──────────────────────────────────────────────────────────

    /// <summary>
    /// Persist a downloaded job PDF as the local print copy. Returns the file
    /// path to print from, or null when the write failed (caller falls back to
    /// a temp file so the job still prints — storage is an enhancement, not a
    /// dependency).
    /// </summary>
    public string? StoreJobFile(string jobId, string filename, byte[] bytes, CancellationToken ct)
    {
        lock (_gate)
        {
            try
            {
                LoadManifestLocked();
                Directory.CreateDirectory(_root);
                var path = Path.Combine(_root, $"{SanitizeId(jobId)}.pdf");
                File.WriteAllBytes(path, bytes);
                _files.RemoveAll(f => f.Id == jobId);
                _files.Add(new StoredFile
                {
                    Id = jobId,
                    Filename = filename,
                    Bytes = bytes.Length,
                    StoredAtUtc = DateTime.UtcNow,
                    Source = "cloud",
                });
                SaveManifestLocked();
                Log.Info($"storage: kept local copy of {Short(jobId)} ({bytes.Length} bytes)");
                return path;
            }
            catch (Exception ex)
            {
                Log.Error($"storage: could not keep local copy of {Short(jobId)} (printing from temp instead)", ex);
                return null;
            }
        }
    }

    /// <summary>Store a file pushed by a LAN device (mini server upload). Null on failure.</summary>
    public StoredFile? StoreLanFile(string filename, byte[] bytes)
    {
        lock (_gate)
        {
            try
            {
                LoadManifestLocked();
                Directory.CreateDirectory(_root);
                var id = "local-" + Guid.NewGuid().ToString("N");
                var path = Path.Combine(_root, $"{SanitizeId(id)}.pdf");
                File.WriteAllBytes(path, bytes);
                var file = new StoredFile
                {
                    Id = id,
                    Filename = filename,
                    Bytes = bytes.Length,
                    StoredAtUtc = DateTime.UtcNow,
                    Source = "lan",
                };
                _files.Add(file);
                SaveManifestLocked();
                Log.Info($"storage: LAN upload kept as {Short(id)} ({bytes.Length} bytes)");
                return file;
            }
            catch (Exception ex)
            {
                Log.Error("storage: LAN upload rejected (write failed)", ex);
                return null;
            }
        }
    }

    /// <summary>Mark a stored file as printed — starts its retention clock.</summary>
    public void MarkPrinted(string jobId)
    {
        lock (_gate)
        {
            try
            {
                LoadManifestLocked();
                var file = _files.FirstOrDefault(f => f.Id == jobId);
                if (file is null || file.PrintedAtUtc is not null) return;
                file.PrintedAtUtc = DateTime.UtcNow;
                SaveManifestLocked();
            }
            catch (Exception ex)
            {
                Log.Error("storage: could not mark printed", ex);
            }
        }
    }

    /// <summary>Path of a stored file (for the mini server). Null when unknown.</summary>
    public string? GetFilePath(string id)
    {
        lock (_gate)
        {
            LoadManifestLocked();
            var path = Path.Combine(_root, $"{SanitizeId(id)}.pdf");
            return File.Exists(path) ? path : null;
        }
    }

    // ── Retention / quota ────────────────────────────────────────────────

    /// <summary>
    /// Apply the retention + quota policies. Files that printed are evictable
    /// (oldest print first); files that never printed are never evicted.
    /// Returns the number of files removed.
    /// </summary>
    public int EnforcePolicy(AppConfig config)
    {
        lock (_gate)
        {
            try
            {
                LoadManifestLocked();
                var now = DateTime.UtcNow;
                var retention = TimeSpan.FromDays(Math.Max(1, config.StorageRetentionDays));
                var quotaBytes = (long)Math.Max(64, config.StorageQuotaMb) * 1024 * 1024;

                var removed = 0;

                // 1) Age: anything printed before the retention horizon goes.
                var expired = _files
                    .Where(f => f.PrintedAtUtc is not null && now - f.PrintedAtUtc.Value > retention)
                    .OrderBy(f => f.PrintedAtUtc)
                    .ToList();
                foreach (var f in expired) RemoveLocked(f, ref removed);

                // 2) Quota: while still over quota, drop the oldest PRINTED
                //    file (never an unprinted one — it may be awaiting reprint).
                while (UsedBytesLocked() > quotaBytes)
                {
                    var victim = _files
                        .Where(f => f.PrintedAtUtc is not null)
                        .OrderBy(f => f.PrintedAtUtc)
                        .FirstOrDefault();
                    if (victim is null) break; // only unprinted files left — they stay
                    RemoveLocked(victim, ref removed);
                }

                if (removed > 0)
                {
                    SaveManifestLocked();
                    Log.Info($"storage: evicted {removed} file(s) (retention {config.StorageRetentionDays}d, quota {config.StorageQuotaMb} MB)");
                }
                return removed;
            }
            catch (Exception ex)
            {
                Log.Error("storage: policy sweep failed", ex);
                return 0;
            }
        }
    }

    private void RemoveLocked(StoredFile f, ref int removed)
    {
        try
        {
            var path = Path.Combine(_root, $"{SanitizeId(f.Id)}.pdf");
            if (File.Exists(path)) File.Delete(path);
        }
        catch (Exception ex)
        {
            Log.Error($"storage: could not delete {Short(f.Id)}", ex);
        }
        _files.Remove(f);
        _evictedCount++;
        removed++;
    }

    // ── Reading ──────────────────────────────────────────────────────────

    /// <summary>All stored files, newest first (capped — manifest only keeps the last 500).</summary>
    public IReadOnlyList<StoredFile> ListFiles()
    {
        lock (_gate)
        {
            LoadManifestLocked();
            return _files.OrderByDescending(f => f.StoredAtUtc).ToList();
        }
    }

    /// <summary>Telemetry for the heartbeat + Statistics page.</summary>
    public StorageTelemetry GetTelemetry(AppConfig config)
    {
        lock (_gate)
        {
            LoadManifestLocked();
            var used = UsedBytesLocked();
            long free = 0;
            try
            {
                var drive = new DriveInfo(Path.GetPathRoot(_root) ?? _root);
                free = drive.IsReady ? drive.AvailableFreeSpace : 0;
            }
            catch { /* free-disk is best-effort */ }
            return new StorageTelemetry(used, _files.Count, Math.Max(64, config.StorageQuotaMb), free);
        }
    }

    /// <summary>Lifetime eviction counter (survives restarts via the manifest).</summary>
    public int EvictedCount
    {
        get
        {
            lock (_gate)
            {
                LoadManifestLocked();
                return _evictedCount;
            }
        }
    }

    private long UsedBytesLocked() => _files.Sum(f => f.Bytes);

    // ── Manifest ─────────────────────────────────────────────────────────

    private sealed class Manifest
    {
        public List<StoredFile> Files { get; set; } = new();
        public int EvictedCount { get; set; }
    }

    private void LoadManifestLocked()
    {
        if (_loaded) return;
        _loaded = true;
        try
        {
            if (!File.Exists(_manifestPath)) return;
            var manifest = JsonSerializer.Deserialize<Manifest>(File.ReadAllText(_manifestPath), JsonOpts);
            if (manifest is null) return;
            _files = manifest.Files ?? new List<StoredFile>();
            _evictedCount = manifest.EvictedCount;
        }
        catch (Exception ex)
        {
            Log.Error("storage: index.json unreadable — starting a fresh manifest", ex);
            _files = new List<StoredFile>();
        }
    }

    private void SaveManifestLocked()
    {
        try
        {
            Directory.CreateDirectory(_root);
            // Cap the manifest: storage stats stay truthful, the list stays small.
            if (_files.Count > 500)
            {
                _files = _files.OrderByDescending(f => f.StoredAtUtc).Take(500).ToList();
            }
            File.WriteAllText(_manifestPath, JsonSerializer.Serialize(
                new Manifest { Files = _files, EvictedCount = _evictedCount }, JsonOpts));
        }
        catch (Exception ex)
        {
            Log.Error("storage: could not save index.json", ex);
        }
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private static string SanitizeId(string id)
    {
        var sb = new System.Text.StringBuilder(id.Length);
        foreach (var c in id)
        {
            sb.Append(char.IsLetterOrDigit(c) || c == '-' || c == '_' ? c : '_');
        }
        var safe = sb.ToString();
        return string.IsNullOrEmpty(safe) ? "file" : safe[..Math.Min(80, safe.Length)];
    }

    private static string Short(string id) => id.Length <= 10 ? id : id[..10];
}

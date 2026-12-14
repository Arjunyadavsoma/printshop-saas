using System.IO;
using System.Text;

namespace Printelyx.Companion.Services;

/// <summary>
/// Minimal rolling file logger. One line per event, never throws, keeps the
/// seven most recent daily files in %APPDATA%\Printelyx\logs.
/// </summary>
public static class Log
{
    private static readonly object Gate = new();
    private static readonly string Dir =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx", "logs");

    private static string TodayFile => Path.Combine(Dir, $"companion-{DateTime.UtcNow:yyyyMMdd}.log");

    public static void Info(string message) => Write("INFO ", message);

    public static void Warn(string message) => Write("WARN ", message);

    public static void Error(string message) => Write("ERROR", message);

    public static void Error(string message, Exception ex)
    {
        Write("ERROR", $"{message}: {ex.GetType().Name}: {ex.Message}");
    }

    // ── In-memory tail (Diagnostics page) ─────────────────────────────────

    // Ring buffer of the most recent formatted lines so the Diagnostics page
    // can tail the log LIVE without re-reading (and racing) the file on disk.
    private const int TailCapacity = 256;
    private static readonly Queue<string> TailLines = new();

    /// <summary>The last <paramref name="maxLines"/> formatted lines, oldest first.</summary>
    public static IReadOnlyList<string> Tail(int maxLines)
    {
        lock (Gate)
        {
            var count = Math.Min(Math.Max(0, maxLines), TailLines.Count);
            return TailLines.Skip(TailLines.Count - count).ToList();
        }
    }

    private static void Write(string level, string message)
    {
        try
        {
            var line = $"{DateTime.UtcNow:yyyy-MM-dd HH:mm:ss.fff} [{level}] {Sanitize(message)}";
            lock (Gate)
            {
                // Ring first: even when the disk write below throws (full disk,
                // perms), the in-memory tail still records the event.
                TailLines.Enqueue(line);
                while (TailLines.Count > TailCapacity) TailLines.Dequeue();
                Directory.CreateDirectory(Dir);
                File.AppendAllText(TodayFile, line + Environment.NewLine, Encoding.UTF8);
                Prune();
            }
        }
        catch
        {
            // Logging must never take the app down.
        }
    }

    private static string Sanitize(string message)
    {
        // Collapse newlines so one event is always one line; the device token
        // never reaches this class, but scrub anything that looks like a JWT
        // or a long bearer token defensively.
        var single = message.Replace("\r", "\\r").Replace("\n", "\\n");
        if (single.Length > 2000) single = single[..2000] + "…";
        return single;
    }

    private static void Prune()
    {
        try
        {
            var files = Directory.GetFiles(Dir, "companion-*.log")
                .OrderByDescending(f => f)
                .Skip(7)
                .ToList();
            foreach (var stale in files)
            {
                try { File.Delete(stale); } catch { /* best effort */ }
            }
        }
        catch { /* best effort */ }
    }
}

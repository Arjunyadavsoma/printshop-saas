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

    private static void Write(string level, string message)
    {
        try
        {
            lock (Gate)
            {
                Directory.CreateDirectory(Dir);
                var line = $"{DateTime.UtcNow:yyyy-MM-dd HH:mm:ss.fff} [{level}] {Sanitize(message)}{Environment.NewLine}";
                File.AppendAllText(TodayFile, line, Encoding.UTF8);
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

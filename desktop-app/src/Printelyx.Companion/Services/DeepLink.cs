using System.IO;

namespace Printelyx.Companion.Services;

/// <summary>
/// Cross-process handoff for <c>printelyx://pair?ticket=…</c> deep links.
///
/// The URI scheme is registered in HKCU\Software\Classes at runtime (no
/// installer needed). When Windows launches a SECOND process for a link,
/// that process writes the link to a well-known file, signals a named
/// event, and exits; the running instance picks it up and pre-fills the
/// pairing screen with the ticket.
///
/// The link carries a short-lived pairing TICKET (not a device token):
/// the companion exchanges it for a long-lived device token via
/// POST /api/v1/companion/pair.
/// </summary>
public static class DeepLink
{
    public const string Scheme = "printelyx";

    private static string HandoffFile => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "Printelyx", "deeplink.pending");

    private const string EventName = "PrintelyxCompanionDeepLink";

    /// <summary>Register printelyx:// for the current user (idempotent).</summary>
    public static void RegisterScheme()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (string.IsNullOrEmpty(exe)) return;
            using var key = Microsoft.Win32.Registry.CurrentUser.CreateSubKey($@"Software\Classes\{Scheme}");
            key.SetValue(string.Empty, "URL:Printelyx Protocol");
            key.SetValue("URL Protocol", string.Empty);
            using var cmd = key.CreateSubKey(@"shell\open\command");
            cmd.SetValue(string.Empty, $"\"{exe}\" \"%1\"");
            Log.Info("printelyx:// scheme registered");
        }
        catch (Exception ex)
        {
            Log.Error("could not register the printelyx:// scheme", ex);
        }
    }

    /// <summary>Extract the ticket from a printelyx://pair?ticket=… argument (null if absent).</summary>
    public static string? ExtractTicket(string[] args)
    {
        foreach (var arg in args)
        {
            if (!arg.StartsWith($"{Scheme}://", StringComparison.OrdinalIgnoreCase)) continue;
            var query = arg[(arg.IndexOf("://", StringComparison.Ordinal) + 3)..];
            var qm = query.IndexOf('?');
            if (qm < 0) return null;
            foreach (var pair in query[(qm + 1)..].Split('&'))
            {
                var kv = pair.Split('=', 2);
                if (kv.Length == 2 && kv[0].Equals("ticket", StringComparison.OrdinalIgnoreCase))
                {
                    return Uri.UnescapeDataString(kv[1]);
                }
            }
        }
        return null;
    }

    /// <summary>Called by the SECOND instance: leave the link for the running one, then signal it.</summary>
    public static void HandoffToRunningInstance(string link)
    {
        try
        {
            var dir = Path.GetDirectoryName(HandoffFile);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(HandoffFile, link);
            if (EventWaitHandle.TryOpenExisting(EventName, out var existing))
            {
                existing.Set();
                existing.Dispose();
            }
        }
        catch (Exception ex)
        {
            Log.Error("deep-link handoff failed", ex);
        }
    }

    /// <summary>Called by the FIRST instance: background wait for handoff signals.</summary>
    public static void StartListening(Action<string> onLink)
    {
        var thread = new Thread(() =>
        {
            try
            {
                while (true)
                {
                    using var evt = new EventWaitHandle(false, EventResetMode.AutoReset, EventName);
                    if (evt.WaitOne())
                    {
                        try
                        {
                            if (File.Exists(HandoffFile))
                            {
                                var link = File.ReadAllText(HandoffFile);
                                try { File.Delete(HandoffFile); } catch { /* racing */ }
                                if (!string.IsNullOrWhiteSpace(link))
                                {
                                    onLink(link);
                                }
                            }
                        }
                        catch (Exception ex)
                        {
                            Log.Error("deep-link receive failed", ex);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Error("deep-link listener stopped", ex);
            }
        })
        {
            IsBackground = true,
            Name = "PrintelyxDeepLinkListener",
        };
        thread.Start();
    }
}

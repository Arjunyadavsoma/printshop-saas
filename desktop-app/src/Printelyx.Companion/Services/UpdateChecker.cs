using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>
/// Fleet update state: polls the server's public app-config endpoint
/// (GET /api/v1/app/config via <see cref="ApiClient.GetAppConfigAsync"/>)
/// once at startup and then every 6 hours, compares the served version
/// strings to the running one, and exposes <see cref="Outdated"/> /
/// <see cref="IsBelowMinimum"/> for the MainWindow banner and the
/// Settings page's Updates section. The UI opens <see cref="DownloadUrl"/>
/// (https-only) when the user chooses to update.
/// </summary>
public sealed class UpdateChecker : IDisposable
{
    private readonly ApiClient _api;
    private readonly AppConfig _config;
    private readonly CancellationTokenSource _cts = new();

    /// <summary>Raised whenever the state refreshes — may fire on a background thread.</summary>
    public event Action? StateChanged;

    public string CurrentVersion => _config.Version;
    public string? LatestVersion { get; private set; }
    public string? MinVersion { get; private set; }
    public string? DownloadUrl { get; private set; }
    public bool Outdated { get; private set; }
    public bool IsBelowMinimum { get; private set; }
    public DateTime? LastCheckedUtc { get; private set; }
    public string? LastError { get; private set; }

    public UpdateChecker(ApiClient api, AppConfig config)
    {
        _api = api;
        _config = config;
    }

    /// <summary>Start the poll loop: one immediate check, then every 6 hours.</summary>
    public void Start()
    {
        _ = Task.Run(() => LoopAsync(_cts.Token));
    }

    private async Task LoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await CheckNowAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            await DelaySafe(TimeSpan.FromHours(6), ct);
        }
    }

    /// <summary>Fetch and compare now — also the Settings page's "Check now" action.</summary>
    public async Task CheckNowAsync(CancellationToken ct = default)
    {
        var info = await _api.GetAppConfigAsync(ct);
        LastCheckedUtc = DateTime.UtcNow;
        if (info is null)
        {
            LastError = "the server did not return an app config";
            Log.Error("update check: /api/v1/app/config returned nothing usable");
            StateChanged?.Invoke();
            return;
        }

        LatestVersion = info.LatestAgentVersion;
        MinVersion = info.MinAgentVersion;
        DownloadUrl = info.AgentDownloadUrl;
        Outdated = LatestVersion is not null && CompareVersions(_config.Version, LatestVersion) < 0;
        IsBelowMinimum = MinVersion is not null && CompareVersions(_config.Version, MinVersion) < 0;
        LastError = null;
        Log.Info($"update check: current={_config.Version} latest={LatestVersion ?? "?"} " +
                 $"min={MinVersion ?? "?"} outdated={Outdated} belowMinimum={IsBelowMinimum}");
        StateChanged?.Invoke();
    }

    // ── Version helpers ──────────────────────────────────────────────────

    /// <summary>
    /// Component-wise comparison of two "1.2.3" version strings; missing
    /// components count as 0. Negative when <paramref name="left"/> is older.
    /// </summary>
    public static int CompareVersions(string left, string right)
    {
        var a = ParseParts(left);
        var b = ParseParts(right);
        for (var i = 0; i < a.Length; i++)
        {
            var cmp = a[i].CompareTo(b[i]);
            if (cmp != 0) return cmp;
        }
        return 0;
    }

    private static int[] ParseParts(string version)
    {
        // Four fixed slots keeps "1.1" vs "1.1.0" comparisons honest instead
        // of failing on different lengths.
        var parts = new int[4];
        var idx = 0;
        foreach (var raw in (version ?? string.Empty).Split('.'))
        {
            if (idx >= parts.Length) break;
            if (int.TryParse(raw.Trim(), out var n)) parts[idx] = n;
            idx++;
        }
        return parts;
    }

    /// <summary>
    /// The running exe's version (csproj <c>&lt;Version&gt;</c>) with trailing
    /// zero components trimmed ("1.1.0.0" → "1.1.0"). This — not config.json —
    /// is the source of truth for what is actually running; App.OnStartup
    /// copies it into AppConfig.Version so heartbeats report it truthfully.
    /// </summary>
    public static string RunningVersionText()
    {
        var v = typeof(UpdateChecker).Assembly.GetName().Version;
        if (v is null) return "1.1.0";
        if (v.Build > 0) return $"{v.Major}.{v.Minor}.{v.Build}";
        return $"{v.Major}.{v.Minor}";
    }

    private static async Task DelaySafe(TimeSpan delay, CancellationToken ct)
    {
        try
        {
            await Task.Delay(delay, ct);
        }
        catch (TaskCanceledException)
        {
            // stopping — let the loop re-check the token
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _cts.Dispose();
    }
}

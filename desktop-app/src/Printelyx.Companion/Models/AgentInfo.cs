using System.Text.Json.Serialization;

namespace Printelyx.Companion.Models;

/// <summary>Response of GET /api/v1/agents/me — non-secret device identity.</summary>
public sealed class AgentInfo
{
    [JsonPropertyName("agentId")] public string? AgentId { get; set; }

    [JsonPropertyName("name")] public string? Name { get; set; }

    [JsonPropertyName("kind")] public string? Kind { get; set; }

    [JsonPropertyName("shopId")] public string? ShopId { get; set; }

    [JsonPropertyName("shopName")] public string? ShopName { get; set; }

    [JsonPropertyName("isEnabled")] public bool? IsEnabled { get; set; }

    /// <summary>fresh | stale | offline (server-clock derived).</summary>
    [JsonPropertyName("presence")] public string? Presence { get; set; }

    [JsonPropertyName("lastSeenAt")] public string? LastSeenAt { get; set; }

    [JsonPropertyName("registeredAt")] public string? RegisteredAt { get; set; }

    [JsonPropertyName("serverTime")] public string? ServerTime { get; set; }
}

/// <summary>User-visible app configuration (config.json). Secrets live in token.bin, never here.</summary>
public sealed class AppConfig
{
    /// <summary>Base URL of the Printelyx API. No trailing slash.</summary>
    public string ApiBaseUrl { get; set; } = "https://printelyx.cc.cd";

    /// <summary>Windows printer used for all jobs (empty = OS default).</summary>
    public string PrinterName { get; set; } = string.Empty;

    /// <summary>Friendly device name shown on the dashboard.</summary>
    public string AgentName { get; set; } = string.Empty;

    public bool StartWithWindows { get; set; }

    public bool NotificationsEnabled { get; set; } = true;

    /// <summary>When true the agent does not dispatch new jobs (remote pause or local pause).</summary>
    public bool Paused { get; set; }

    /// <summary>
    /// UTC timestamp of the last SUCCESSFUL heartbeat, persisted so the
    /// offline banner can honestly say "Last connected HH:MM" even across a
    /// crash or a long outage. Written by MainViewModel on heartbeat results.
    /// </summary>
    public DateTime? LastOnlineUtc { get; set; }

    // ── Local storage / mini server (PC-first delivery) ──

    /// <summary>Size cap for %APPDATA%\Printelyx\storage (oldest printed files evicted first).</summary>
    public int StorageQuotaMb { get; set; } = 512;

    /// <summary>Days a printed file is kept locally before eviction.</summary>
    public int StorageRetentionDays { get; set; } = 7;

    /// <summary>Port of the companion's mini HTTP server (health/stats/files).</summary>
    public int LanPort { get; set; } = 8751;

    /// <summary>Bind the mini server machine-wide (shop LAN) instead of localhost-only.
    /// Needs a URLACL (netsh) or an elevated run; degrades to localhost when denied.</summary>
    public bool EnableLanAccess { get; set; }

    public string Version { get; set; } = "1.1.0";
}

/// <summary>One entry of the persisted job history (history.json).</summary>
public sealed class JobHistoryEntry
{
    public string JobId { get; set; } = string.Empty;

    public string Filename { get; set; } = "document.pdf";

    public string Status { get; set; } = "completed";

    /// <summary>succeeded | failed | uncertain</summary>
    public string Outcome { get; set; } = "succeeded";

    public int Copies { get; set; } = 1;

    public string ColorMode { get; set; } = "bw";

    public bool Duplex { get; set; }

    /// <summary>"Long" | "Short" — the duplex flip direction actually printed (null on legacy entries).</summary>
    public string? DuplexEdge { get; set; }

    /// <summary>
    /// Operator resolution of an "uncertain" outcome: null = unresolved,
    /// "yes" = printed fully, "no" = did not print, "partial" = partially
    /// printed (customer may need a reprint). Set from the History page; the
    /// resolution buttons disappear once this is non-null.
    /// </summary>
    public string? Resolution { get; set; }

    public string? TaskKind { get; set; }

    public string? SetLabel { get; set; }

    public string? PrinterName { get; set; }

    public string? Error { get; set; }

    public DateTime FinishedAtUtc { get; set; } = DateTime.UtcNow;

    /// <summary>Presigned URL retained for the re-print action (may expire).</summary>
    public string? DownloadUrl { get; set; }

    public string? TaskDownloadUrl { get; set; }

    public string? TaskPdfSha256 { get; set; }

    public string? PdfSha256 { get; set; }

    /// <summary>Local storage copy kept on this PC (null when the write failed and a temp file was used).</summary>
    public string? StoragePath { get; set; }

    /// <summary>Pill text for the History row ("Duplex" / "Duplex · short edge"); empty when single-sided.</summary>
    [JsonIgnore]
    public string DuplexLabel => Duplex
        ? (string.Equals(DuplexEdge, "Short", StringComparison.OrdinalIgnoreCase) ? "Duplex · short edge" : "Duplex")
        : string.Empty;

    /// <summary>Human text of the operator's resolution of an uncertain outcome; empty while unresolved.</summary>
    [JsonIgnore]
    public string ResolutionLabel => Resolution switch
    {
        "yes" => "Resolved — printed fully",
        "no" => "Resolved — did not print",
        "partial" => "Resolved — partially printed",
        _ => string.Empty,
    };
}

using System.Text.Json.Serialization;

namespace Printelyx.Companion.Models;

/// <summary>A remote-control command issued from the web dashboard
/// (GET /api/v1/companion/commands).</summary>
public sealed class PendingCommand
{
    [JsonPropertyName("commandId")] public string CommandId { get; set; } = string.Empty;

    /// <summary>test_print | pause | resume | heartbeat | refresh_printers | restart_agent | …</summary>
    [JsonPropertyName("commandType")] public string CommandType { get; set; } = string.Empty;

    [JsonPropertyName("payload")] public Dictionary<string, object?>? Payload { get; set; }

    [JsonPropertyName("issuedAt")] public string? IssuedAt { get; set; }

    [JsonPropertyName("expiresAt")] public string? ExpiresAt { get; set; }

    /// <summary>True when <see cref="ExpiresAt"/> is in the past (defensive; the
    /// server sweeps expired commands, but the client double-checks).</summary>
    [JsonIgnore]
    public bool IsExpired
    {
        get
        {
            if (DateTimeOffset.TryParse(ExpiresAt, out var exp))
            {
                return exp.UtcDateTime < DateTimeOffset.UtcNow;
            }
            return false;
        }
    }
}

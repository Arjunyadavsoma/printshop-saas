using System.Text.Json.Serialization;

namespace Printelyx.Companion.Models;

/// <summary>
/// Fleet rollout fields served by the public GET /api/v1/app/config
/// endpoint: what the latest companion build is, the minimum version the
/// server still serves jobs to, and where the installer can be downloaded.
/// Consumed by <c>Services/UpdateChecker.cs</c>.
/// </summary>
public sealed class AppUpdateInfo
{
    /// <summary>Latest published agent version ("1.2.0" style).</summary>
    [JsonPropertyName("latestAgentVersion")] public string? LatestAgentVersion { get; set; }

    /// <summary>Minimum agent version the fleet still supports; below this is critical.</summary>
    [JsonPropertyName("minAgentVersion")] public string? MinAgentVersion { get; set; }

    /// <summary>https URL of the downloadable installer/zip.</summary>
    [JsonPropertyName("agentDownloadUrl")] public string? AgentDownloadUrl { get; set; }
}

using System.Text.Json.Serialization;

namespace Printelyx.Companion.Models;

/// <summary>A print job delivered by the cloud queue (GET /api/v1/agents/jobs/pending).</summary>
public sealed class PendingJob
{
    [JsonPropertyName("jobId")] public string JobId { get; set; } = string.Empty;

    [JsonPropertyName("fileId")] public string? FileId { get; set; }

    [JsonPropertyName("orderId")] public string? OrderId { get; set; }

    [JsonPropertyName("filename")] public string Filename { get; set; } = "document.pdf";

    [JsonPropertyName("downloadUrl")] public string DownloadUrl { get; set; } = string.Empty;

    [JsonPropertyName("copies")] public int Copies { get; set; } = 1;

    /// <summary>"bw" or "color".</summary>
    [JsonPropertyName("colorMode")] public string ColorMode { get; set; } = "bw";

    [JsonPropertyName("duplex")] public bool Duplex { get; set; }

    /// <summary>Planner duplex-edge hint ("long" | "short"); null on legacy jobs — the companion then defaults to long-edge when duplex is on.</summary>
    [JsonPropertyName("duplexEdge")] public string? DuplexEdge { get; set; }

    [JsonPropertyName("paperSize")] public string PaperSize { get; set; } = "a4";

    [JsonPropertyName("pageRange")] public string? PageRange { get; set; }

    // ── v1.2 task-aware fields (additive contract; null on legacy jobs) ──

    /// <summary>Truthful print settings for planner-built tasks (studio orders).</summary>
    [JsonPropertyName("task")] public TaskInfo? Task { get; set; }

    /// <summary>Presigned URL for the IMPOSED task PDF (duplex/n-up already baked in).</summary>
    [JsonPropertyName("taskDownloadUrl")] public string? TaskDownloadUrl { get; set; }

    /// <summary>SHA-256 hex of the imposed task PDF bytes.</summary>
    [JsonPropertyName("taskPdfSha256")] public string? TaskPdfSha256 { get; set; }

    /// <summary>SHA-256 hex of the original file bytes.</summary>
    [JsonPropertyName("pdfSha256")] public string? PdfSha256 { get; set; }
}

/// <summary>Planner-provided print settings embedded in a pending job.</summary>
public sealed class TaskInfo
{
    [JsonPropertyName("kind")] public string? Kind { get; set; }

    [JsonPropertyName("copies")] public int? Copies { get; set; }

    [JsonPropertyName("colorMode")] public string? ColorMode { get; set; }

    [JsonPropertyName("duplex")] public bool? Duplex { get; set; }

    /// <summary>Planner duplex-edge hint ("long" | "short"); null on legacy tasks — long-edge is the default when duplex is on.</summary>
    [JsonPropertyName("duplexEdge")] public string? DuplexEdge { get; set; }

    [JsonPropertyName("paperSize")] public string? PaperSize { get; set; }

    [JsonPropertyName("setLabel")] public string? SetLabel { get; set; }
}

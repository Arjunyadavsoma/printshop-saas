using System.IO;
using System.Text;

namespace Printelyx.Companion.Services;

/// <summary>
/// Builds a tiny valid one-page PDF ("Printelyx test page") entirely in
/// memory, with correct xref offsets computed at runtime — no external
/// files, no PDF library. Used by the Test print button and the remote
/// test_print command so diagnostics exercise the exact production path.
/// </summary>
public static class TestPdf
{
    public static byte[] Build()
    {
        var content =
            "BT\n" +
            "/F1 24 Tf\n" +
            "72 760 Td\n" +
            "(Printelyx test page) Tj\n" +
            "/F1 12 Tf\n" +
            "0 -28 Td\n" +
            "(If you can read this, printing works.) Tj\n" +
            "0 -20 Td\n" +
            "(Printelyx Print Companion 1.0) Tj\n" +
            "ET\n";

        var objects = new List<string>
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            $"<< /Length {Encoding.ASCII.GetByteCount(content)} >>\nstream\n{content}endstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        };

        var sb = new StringBuilder();
        sb.Append("%PDF-1.4\n");

        // Record the byte offset of every indirect object for the xref table.
        var offsets = new List<int>();
        foreach (var obj in objects)
        {
            offsets.Add(Encoding.ASCII.GetByteCount(sb.ToString()));
            sb.Append($"{offsets.Count} 0 obj\n{obj}\nendobj\n");
        }

        var xrefOffset = Encoding.ASCII.GetByteCount(sb.ToString());
        sb.Append($"xref\n0 {objects.Count + 1}\n");
        sb.Append("0000000000 65535 f \n");
        foreach (var off in offsets)
        {
            sb.Append($"{off:D10} 00000 n \n");
        }
        sb.Append($"trailer\n<< /Size {objects.Count + 1} /Root 1 0 R >>\n");
        sb.Append($"startxref\n{xrefOffset}\n%%EOF\n");

        return Encoding.ASCII.GetBytes(sb.ToString());
    }

    /// <summary>Write the test PDF to a temp file and return its path.</summary>
    public static string WriteToTemp()
    {
        var path = Path.Combine(Path.GetTempPath(), $"printelyx-test-{Guid.NewGuid():N}.pdf");
        File.WriteAllBytes(path, Build());
        return path;
    }
}

using System.Diagnostics;
using System.IO;

namespace Printelyx.Companion.Services;

/// <summary>Print settings resolved for one job (v1.2 semantics applied).</summary>
public sealed record PrintSettings(int Copies, string ColorMode, bool Duplex, string PaperSize);

/// <summary>Result of a print attempt.</summary>
public sealed record PrintResult(bool Ok, string? PrinterName, string? Error);

/// <summary>
/// Prints PDFs by shelling out to a bundled SumatraPDF portable binary
/// (<c>sumatra\SumatraPDF.exe</c> next to the app). This is the same
/// battle-tested approach used by print kiosks worldwide: SumatraPDF's
/// <c>-print-to -silent</c> mode handles the entire Windows print pipeline
/// (spooler, duplex, trays, scaling) reliably.
/// </summary>
public sealed class PrinterService
{
    private string? _sumatraPath;

    /// <summary>Printers installed on this machine (System.Drawing enumeration).</summary>
    public static List<string> GetInstalledPrinters()
    {
        var names = new List<string>();
        try
        {
            foreach (string name in System.Drawing.Printing.PrinterSettings.InstalledPrinters)
            {
                names.Add(name);
            }
        }
        catch (Exception ex)
        {
            Log.Error("could not enumerate printers", ex);
        }
        return names;
    }

    /// <summary>The OS default printer name, or the first installed one.</summary>
    public static string GetDefaultPrinter(IReadOnlyList<string> printers)
    {
        try
        {
            foreach (string name in System.Drawing.Printing.PrinterSettings.InstalledPrinters)
            {
                var ps = new System.Drawing.Printing.PrinterSettings { PrinterName = name };
                if (ps.IsDefaultPrinter) return name;
            }
        }
        catch
        {
            // fall through to first-installed
        }
        return printers.Count > 0 ? printers[0] : string.Empty;
    }

    /// <summary>
    /// Locate SumatraPDF: app directory → <c>sumatra\SumatraPDF.exe</c>.
    /// Returns an error result with a user-fixable message when missing.
    /// </summary>
    public string? ResolveSumatra()
    {
        if (_sumatraPath is not null && File.Exists(_sumatraPath)) return _sumatraPath;

        var baseDir = AppContext.BaseDirectory;
        var candidates = new[]
        {
            Path.Combine(baseDir, "sumatra", "SumatraPDF.exe"),
            Path.Combine(baseDir, "SumatraPDF.exe"),
        };
        foreach (var candidate in candidates)
        {
            if (File.Exists(candidate))
            {
                _sumatraPath = candidate;
                return candidate;
            }
        }
        return null;
    }

    /// <summary>Print a PDF file to the given printer. Blocking; run off the UI thread.</summary>
    public async Task<PrintResult> PrintPdfAsync(string pdfPath, PrintSettings settings, string printerName, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(printerName))
        {
            return new PrintResult(false, null, "No printer selected. Pick one in Settings.");
        }

        var sumatra = ResolveSumatra();
        if (sumatra is null)
        {
            return new PrintResult(false, printerName,
                "SumatraPDF is missing from the app folder (sumatra\\SumatraPDF.exe). Re-download the Printelyx Companion zip.");
        }

        var args =
            $"-print-to \"{printerName}\" " +
            $"-print-settings \"{BuildPrintSettings(settings)}\" " +
            $"-silent -exit-when-done \"{pdfPath}\"";

        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = sumatra,
                Arguments = args,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            using var proc = Process.Start(psi);
            if (proc is null)
            {
                return new PrintResult(false, printerName, "Could not start the print engine.");
            }

            // Bound the wait: a wedged spooler should not hold the queue forever.
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromMinutes(5));
            try
            {
                await proc.WaitForExitAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                try { proc.Kill(); } catch { /* already gone */ }
                return new PrintResult(false, printerName, "The printer took too long to respond (5 min timeout).");
            }

            if (proc.ExitCode != 0)
            {
                return new PrintResult(false, printerName,
                    $"Print engine exited with code {proc.ExitCode}. Check that the printer is online and has paper.");
            }
            return new PrintResult(true, printerName, null);
        }
        catch (Exception ex)
        {
            Log.Error("print failed", ex);
            return new PrintResult(false, printerName, ex.Message);
        }
    }

    /// <summary>
    /// Build the SumatraPDF <c>-print-settings</c> string:
    /// copies ("2x"), color mode, duplex, paper size.
    /// </summary>
    internal static string BuildPrintSettings(PrintSettings s)
    {
        var parts = new List<string>();

        var copies = Math.Max(1, s.Copies);
        if (copies > 1) parts.Add($"{copies}x");

        parts.Add(string.Equals(s.ColorMode, "color", StringComparison.OrdinalIgnoreCase) ? "color" : "monochrome");

        if (s.Duplex) parts.Add("duplex");

        var paper = NormalizePaper(s.PaperSize);
        if (!string.IsNullOrEmpty(paper)) parts.Add($"paper={paper}");

        return string.Join(",", parts);
    }

    private static string? NormalizePaper(string paper)
    {
        if (string.IsNullOrWhiteSpace(paper)) return null;
        return paper.Trim().ToLowerInvariant() switch
        {
            "a4" => "A4",
            "a3" => "A3",
            "a5" => "A5",
            "letter" => "Letter",
            "legal" => "Legal",
            _ => null,
        };
    }
}

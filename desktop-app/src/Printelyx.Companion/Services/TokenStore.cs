using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace Printelyx.Companion.Services;

/// <summary>
/// Stores the device token DPAPI-encrypted (CurrentUser scope) in
/// <c>%APPDATA%\Printelyx\token.bin</c>. The plaintext token never touches
/// disk; only the current Windows user on this machine can decrypt it.
/// </summary>
public sealed class TokenStore
{
    private readonly string _path;

    public TokenStore()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx");
        _path = Path.Combine(dir, "token.bin");
    }

    /// <summary>Returns the stored device token, or null when not linked.</summary>
    public string? Load()
    {
        try
        {
            if (!File.Exists(_path)) return null;
            var entropy = Encoding.UTF8.GetBytes("Printelyx.Companion.v1");
            var cipher = File.ReadAllBytes(_path);
            var plain = ProtectedData.Unprotect(cipher, entropy, DataProtectionScope.CurrentUser);
            var token = Encoding.UTF8.GetString(plain);
            return string.IsNullOrWhiteSpace(token) ? null : token;
        }
        catch (Exception ex)
        {
            Log.Error("token.bin unreadable — treating PC as unlinked", ex);
            return null;
        }
    }

    public void Save(string deviceToken)
    {
        try
        {
            var dir = Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var entropy = Encoding.UTF8.GetBytes("Printelyx.Companion.v1");
            var cipher = ProtectedData.Protect(
                Encoding.UTF8.GetBytes(deviceToken), entropy, DataProtectionScope.CurrentUser);
            File.WriteAllBytes(_path, cipher);
        }
        catch (Exception ex)
        {
            Log.Error("could not persist device token", ex);
        }
    }

    /// <summary>Unlinks this PC (called by Settings → Unlink this PC).</summary>
    public void Clear()
    {
        try
        {
            if (File.Exists(_path)) File.Delete(_path);
        }
        catch (Exception ex)
        {
            Log.Error("could not delete token.bin", ex);
        }
    }
}

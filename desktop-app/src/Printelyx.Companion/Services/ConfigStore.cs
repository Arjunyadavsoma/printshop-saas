using System.IO;
using System.Text.Json;
using Printelyx.Companion.Models;

namespace Printelyx.Companion.Services;

/// <summary>
/// Loads and saves <c>%APPDATA%\Printelyx\config.json</c>. Fail-safe: a
/// corrupt file is replaced by defaults rather than crashing the app.
/// </summary>
public sealed class ConfigStore
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };

    private readonly string _path;

    public ConfigStore()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Printelyx");
        _path = Path.Combine(dir, "config.json");
    }

    public AppConfig Load()
    {
        try
        {
            if (!File.Exists(_path)) return new AppConfig();
            var json = File.ReadAllText(_path);
            var cfg = JsonSerializer.Deserialize<AppConfig>(json, JsonOpts);
            return cfg ?? new AppConfig();
        }
        catch (Exception ex)
        {
            Log.Error("config.json unreadable — using defaults", ex);
            return new AppConfig();
        }
    }

    public void Save(AppConfig config)
    {
        try
        {
            var dir = Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(_path, JsonSerializer.Serialize(config, JsonOpts));
        }
        catch (Exception ex)
        {
            Log.Error("could not save config.json", ex);
        }
    }
}

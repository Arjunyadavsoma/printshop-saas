namespace Printelyx.Companion.Services;

/// <summary>
/// Single-instance guard via a named mutex. Returns false for every launch
/// after the first, so double-clicking the exe focuses the running app
/// instead of spawning a second tray icon.
/// </summary>
public sealed class SingleInstance : IDisposable
{
    private const string MutexName = "PrintelyxCompanion.SingleInstance";
    private Mutex? _mutex;

    /// <summary>Attempts to become the single instance. False when one is already running.</summary>
    public bool TryAcquire()
    {
        _mutex = new Mutex(initiallyOwned: true, MutexName, out var createdNew);
        if (createdNew) return true;
        try { _mutex.Dispose(); } catch { /* shutting down */ }
        _mutex = null;
        return false;
    }

    public void Dispose()
    {
        try
        {
            _mutex?.ReleaseMutex();
        }
        catch { /* not owned */ }
        try
        {
            _mutex?.Dispose();
        }
        catch { /* already disposed */ }
    }
}

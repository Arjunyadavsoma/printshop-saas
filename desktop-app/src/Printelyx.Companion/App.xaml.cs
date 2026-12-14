using System.Windows;
using Printelyx.Companion.Services;
using Printelyx.Companion.ViewModels;
using Printelyx.Companion.Views;

namespace Printelyx.Companion;

/// <summary>
/// Application entry: single-instance guard, deep-link handoff, crash
/// handlers, then Pairing (first run) or MainWindow (already linked).
/// </summary>
public partial class App : Application
{
    private SingleInstance? _singleInstance;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // ── Global crash safety: log everything, keep the process alive ──
        DispatcherUnhandledException += (s, args) =>
        {
            Log.Error("UI thread exception", args.Exception);
            MessageBox.Show(
                "Something went wrong, but the app kept running. Details were written to the log.\n" +
                $"({args.Exception.Message})",
                "Printelyx PrintEXE", MessageBoxButton.OK, MessageBoxImage.Warning);
            args.Handled = true;
        };
        AppDomain.CurrentDomain.UnhandledException += (s, args) =>
        {
            if (args.ExceptionObject is Exception ex) Log.Error("unhandled domain exception", ex);
        };
        TaskScheduler.UnobservedTaskException += (s, args) =>
        {
            Log.Error("unobserved task exception", args.Exception);
            args.SetObserved();
        };

        // ── Single instance ───────────────────────────────────────────────
        _singleInstance = new SingleInstance();
        if (!_singleInstance.TryAcquire())
        {
            // Second launch. Hand off any deep link and leave quietly.
            var link = e.Args.FirstOrDefault(a => a.StartsWith(DeepLink.Scheme + "://", StringComparison.OrdinalIgnoreCase));
            if (link is not null)
            {
                DeepLink.HandoffToRunningInstance(link);
            }
            else
            {
                // Focus signal for the already-running instance.
                DeepLink.HandoffToRunningInstance(DeepLink.Scheme + "://focus");
            }
            Shutdown();
            return;
        }

        DeepLink.RegisterScheme();

        var config = new ConfigStore().Load();
        // The assembly version (csproj <Version>) is the single source of truth
        // for the running version — config.json may carry a stale value written
        // by an older exe. Heartbeat, Settings and the update banner all read
        // AppConfig.Version, so it is set here, once, before any window opens.
        config.Version = UpdateChecker.RunningVersionText();
        var token = new TokenStore().Load();

        if (string.IsNullOrEmpty(token))
        {
            ShowPairing(e.Args, config, token: null);
        }
        else
        {
            ShowMain(config, token, startMinimized: e.Args.Contains("--minimized", StringComparer.OrdinalIgnoreCase));
        }
    }

    private void ShowPairing(string[] args, Models.AppConfig config, string? token)
    {
        // `token` is a persisted DEVICE token (already-paired relaunch). When
        // absent, a printelyx://pair?ticket=… deep link (or arg) pre-fills the
        // pairing screen with the TICKET the shopkeeper minted on the web.
        var prefill = token ?? DeepLink.ExtractTicket(args);
        var vm = new PairingViewModel(config, prefill);
        var win = new PairingWindow { DataContext = vm };
        MainWindow = win;

        // A deep link arriving while the pairing window is open pre-fills it.
        DeepLink.StartListening(link =>
        {
            Dispatcher.BeginInvoke(() =>
            {
                var t = DeepLink.ExtractTicket(new[] { link });
                if (t is not null) vm.PrefillToken(t);
            });
        });

        win.Show();
    }

    /// <summary>Called by PairingViewModel after a successful link: swap pairing → main window.</summary>
    internal void ShowMainWindowFromPairing(ViewModels.MainViewModel main)
    {
        if (MainWindow is Views.PairingWindow pairing)
        {
            pairing.IsHandoffInProgress = true; // suppress the "are you sure?" close handler
            pairing.Close();
        }
        var win = new Views.MainWindow { DataContext = main };
        MainWindow = win;
        win.Show();
        win.Activate();
    }

    internal void ShowMain(Models.AppConfig config, string token, bool startMinimized = false)
    {
        var main = MainViewModel.Create(config, token);
        var win = new MainWindow { DataContext = main };
        MainWindow = win;

        DeepLink.StartListening(link =>
        {
            Dispatcher.BeginInvoke(() =>
            {
                var t = DeepLink.ExtractTicket(new[] { link });
                if (t is not null)
                {
                    MessageBox.Show(
                        "This PC is already linked to a shop. Unlink it in Settings first if you want to pair a different shop.",
                        "Printelyx PrintEXE", MessageBoxButton.OK, MessageBoxImage.Information);
                }
                win.Show();
                win.WindowState = WindowState.Normal;
                win.Activate();
            });
        });

        if (startMinimized)
        {
            win.WindowState = WindowState.Minimized;
            win.Show();
            win.Hide();
        }
        else
        {
            win.Show();
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}

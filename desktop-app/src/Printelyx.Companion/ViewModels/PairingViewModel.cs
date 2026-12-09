using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>First-run screen: paste the pairing ticket minted on the web dashboard.</summary>
public sealed partial class PairingViewModel : ObservableObject
{
    private readonly AppConfig _config;

    [ObservableProperty] private string _token = string.Empty;
    [ObservableProperty] private string _error = string.Empty;
    [ObservableProperty] private bool _isBusy;

    public PairingViewModel(AppConfig config, string? prefillToken)
    {
        _config = config;
        if (!string.IsNullOrEmpty(prefillToken)) Token = prefillToken;
    }

    public void PrefillToken(string token)
    {
        Token = token;
        Error = string.Empty;
    }

    [RelayCommand(CanExecute = nameof(CanLink))]
    private async Task LinkAsync()
    {
        Error = string.Empty;
        IsBusy = true;
        LinkCommand.NotifyCanExecuteChanged();
        try
        {
            // The shopkeeper copies EITHER the bare 64-char ticket OR the full
            // pairing link (printelyx://pair?ticket=…) from the web dashboard.
            // Normalize both to the bare ticket value before sending it.
            var ticket = NormalizeTicket(Token.Trim());
            if (ticket.Length != 64)
            {
                Error = "That doesn't look like a valid pairing code. Copy the ticket code from the web dashboard (Devices → Pair a PrintEXE PC).";
                return;
            }

            var api = new ApiClient { ApiBaseUrl = _config.ApiBaseUrl };

            var deviceName = string.IsNullOrWhiteSpace(_config.AgentName)
                ? $"Windows PC · {Environment.MachineName}"
                : _config.AgentName;

            // Step 1 — exchange the single-use ticket for a long-lived device
            // token. /pair validates the ticket (SHA-256 hash lookup), enforces
            // the 5-minute expiry + single-use consume, checks the shop's
            // maxDevices quota, creates the PrintAgent row, and returns the
            // device token EXACTLY ONCE. The ticket never authenticates
            // anything else — this is the only call that accepts it.
            var outcome = await api.PairAsync(ticket, deviceName, _config, CancellationToken.None);
            if (!outcome.Success || string.IsNullOrEmpty(outcome.Data?.DeviceToken))
            {
                Error = outcome.StatusCode switch
                {
                    401 => "This pairing code is invalid or expired. Generate a new one in the web dashboard (Devices → Pair a PrintEXE PC).",
                    409 => "This pairing code was already used. Each code works once — generate a new one in the web dashboard.",
                    402 => "Your shop's plan has reached its device limit. Upgrade your subscription to connect more devices.",
                    0   => "Couldn't reach Printelyx. Check your internet connection and try again.",
                    _   => outcome.Error ?? $"Pairing failed (HTTP {outcome.StatusCode}). Try again or generate a new code.",
                };
                return;
            }

            var deviceToken = outcome.Data!.DeviceToken!;

            // Step 2 — persist the credential (DPAPI-protected) + agent name.
            new TokenStore().Save(deviceToken);
            if (string.IsNullOrWhiteSpace(_config.AgentName))
            {
                _config.AgentName = deviceName;
            }
            new ConfigStore().Save(_config);
            Log.Info("device linked successfully");

            if (outcome.Data.ShopName is { } shop) Log.Info($"linked to shop: {shop}");

            // Step 3 — confirm the credential authenticates end-to-end with a
            // heartbeat. Non-fatal: the token is valid (pair succeeded), so a
            // transient heartbeat miss just retries on the first poll loop.
            api.DeviceToken = deviceToken;
            var ok = await api.HeartbeatAsync(_config, CancellationToken.None);
            if (!ok) Log.Error("post-pair heartbeat failed (non-fatal — token is valid)");

            var app = (App)System.Windows.Application.Current;
            var main = MainViewModel.Create(_config, deviceToken);
            app.ShowMainWindowFromPairing(main);
        }
        catch (Exception ex)
        {
            Log.Error("linking failed", ex);
            Error = "Couldn't reach Printelyx. Check your internet connection and try again.";
        }
        finally
        {
            IsBusy = false;
            LinkCommand.NotifyCanExecuteChanged();
        }
    }

    private bool CanLink() => !IsBusy && Token.Trim().Length >= 8;

    /// <summary>
    /// Accept either a bare 64-char ticket or a full pairing link
    /// (<c>printelyx://pair?ticket=…</c> / <c>printshop://pair?ticket=…</c>)
    /// and return the bare ticket value. Matches both copy buttons on the web
    /// dashboard so the shopkeeper can paste whichever they copied.
    /// </summary>
    private static string NormalizeTicket(string input)
    {
        if (input.StartsWith("printelyx://", StringComparison.OrdinalIgnoreCase) ||
            input.StartsWith("printshop://", StringComparison.OrdinalIgnoreCase))
        {
            var qm = input.IndexOf('?');
            if (qm >= 0)
            {
                foreach (var pair in input[(qm + 1)..].Split('&'))
                {
                    var kv = pair.Split('=', 2);
                    if (kv.Length == 2 && kv[0].Equals("ticket", StringComparison.OrdinalIgnoreCase))
                        return Uri.UnescapeDataString(kv[1]).Trim();
                }
            }
            return string.Empty;
        }
        return input.Trim();
    }

    partial void OnTokenChanged(string value)
    {
        Error = string.Empty;
        LinkCommand.NotifyCanExecuteChanged();
    }

    partial void OnIsBusyChanged(bool value) => LinkCommand.NotifyCanExecuteChanged();
}

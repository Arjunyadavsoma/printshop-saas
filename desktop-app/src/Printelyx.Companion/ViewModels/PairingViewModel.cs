using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Printelyx.Companion.Models;
using Printelyx.Companion.Services;

namespace Printelyx.Companion.ViewModels;

/// <summary>First-run screen: paste the device token generated on the web dashboard.</summary>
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
            var token = Token.Trim();
            var api = new ApiClient { ApiBaseUrl = _config.ApiBaseUrl, DeviceToken = token };

            // Validate the credential before persisting it: a heartbeat with
            // the pasted token must succeed (validates the token-hash lookup
            // end-to-end against the real backend).
            var ok = await api.HeartbeatAsync(_config, CancellationToken.None);
            if (!ok)
            {
                Error = "That token didn't work. Double-check it in the web dashboard (Printer Setup) and try again.";
                return;
            }

            // Persist: DPAPI-protected token + default agent name.
            new TokenStore().Save(token);
            if (string.IsNullOrWhiteSpace(_config.AgentName))
            {
                _config.AgentName = $"Windows PC · {Environment.MachineName}";
            }
            new ConfigStore().Save(_config);
            Log.Info("device linked successfully");

            var me = await api.GetMeAsync(CancellationToken.None);
            if (me?.ShopName is { } shop) Log.Info($"linked to shop: {shop}");

            var app = (App)System.Windows.Application.Current;
            var main = MainViewModel.Create(_config, token);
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

    partial void OnTokenChanged(string value)
    {
        Error = string.Empty;
        LinkCommand.NotifyCanExecuteChanged();
    }

    partial void OnIsBusyChanged(bool value) => LinkCommand.NotifyCanExecuteChanged();
}

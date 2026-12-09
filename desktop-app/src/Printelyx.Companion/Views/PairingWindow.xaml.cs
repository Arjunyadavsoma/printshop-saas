using System.ComponentModel;
using System.Windows;
using Printelyx.Companion.ViewModels;

namespace Printelyx.Companion.Views;

/// <summary>
/// Pairing window code-behind: syncs the PasswordBox with the view model
/// (PasswordBox.Password is not bindable by design) and asks for
/// confirmation on manual close while unlinked.
/// </summary>
public partial class PairingWindow : Window
{
    /// <summary>Set when the app is swapping this window for MainWindow (skip the exit confirm).</summary>
    public bool IsHandoffInProgress { get; set; }

    private PairingViewModel Vm => (PairingViewModel)DataContext;

    public PairingWindow()
    {
        InitializeComponent();
        Loaded += OnLoaded;
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        // Prefill from a deep link / previous attempt.
        if (Vm is { } vm && !string.IsNullOrEmpty(vm.Token))
        {
            TokenBox.Password = vm.Token;
        }
        TokenBox.Focus();
    }

    private void TokenBox_PasswordChanged(object sender, System.Windows.RoutedEventArgs e)
    {
        if (Vm is { } vm)
        {
            vm.PrefillToken(TokenBox.Password);
        }
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (!IsHandoffInProgress && DialogResult != true)
        {
            var answer = MessageBox.Show(
                "Close without linking? This PC will not print your shop's queue.",
                "Printelyx Companion", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (answer == MessageBoxResult.No)
            {
                e.Cancel = true;
            }
            else
            {
                Application.Current.Shutdown();
            }
        }
    }
}

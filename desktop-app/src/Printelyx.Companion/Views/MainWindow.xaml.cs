using System.ComponentModel;
using System.Windows;
using Printelyx.Companion.ViewModels;

namespace Printelyx.Companion.Views;

/// <summary>
/// Main window: closing hides to tray (the daemon keeps printing). Real
/// exit goes through the sidebar Exit button or the tray menu.
/// </summary>
public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
    }

    private MainViewModel? Vm => DataContext as MainViewModel;

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (Vm is { } vm && !_isExiting)
        {
            e.Cancel = true;
            vm.HideToTray(this);
        }
    }

    private bool _isExiting;

    private void Exit_Click(object sender, RoutedEventArgs e)
    {
        _isExiting = true;
        Vm?.Dispose();
        Application.Current.Shutdown();
    }
}

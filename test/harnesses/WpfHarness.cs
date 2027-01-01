// Real WPF (HwndWrapper) Test Harness for DI Dive Zero-Pixel Cursor Integration Tests.
// Compiled on the fly with built-in .NET Framework 4.x csc.exe (C# 5 compatible).

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;

public static class WpfHarnessProgram
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [STAThread]
    public static void Main(string[] args)
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        string stateFile = args.Length >= 1 ? args[0] : Path.Combine(Path.GetTempPath(), "didive-wpf-state.json");
        Application app = new Application();
        int clicks = 0;
        int toggleCount = 0;
        int scrollChanges = 0;
        int textChanges = 0;

        Window win = new Window();
        win.Title = "DI Dive Zero-Cursor WPF Harness";
        win.WindowStartupLocation = WindowStartupLocation.Manual;
        win.Left = 780;
        win.Top = 100;
        win.Width = 500;
        win.Height = 440;
        win.Background = new SolidColorBrush(Color.FromRgb(15, 23, 42));

        StackPanel root = new StackPanel();
        root.Margin = new Thickness(16);

        TextBlock statusText = new TextBlock();
        statusText.Text = "WPF Ready (clicks=0)";
        statusText.Foreground = Brushes.White;
        statusText.Margin = new Thickness(0, 0, 0, 10);
        root.Children.Add(statusText);

        Button btn = new Button();
        btn.Content = "WPF Increment";
        btn.Height = 36;
        btn.Margin = new Thickness(0, 0, 0, 8);
        AutomationProperties.SetName(btn, "WPF Increment");
        AutomationProperties.SetAutomationId(btn, "WpfActionBtn");
        root.Children.Add(btn);

        CheckBox chk = new CheckBox();
        chk.Content = "WPF Toggle";
        chk.Foreground = Brushes.White;
        chk.Margin = new Thickness(0, 0, 0, 8);
        AutomationProperties.SetName(chk, "WPF Toggle");
        AutomationProperties.SetAutomationId(chk, "WpfToggleChk");
        root.Children.Add(chk);

        TextBox tb = new TextBox();
        tb.Height = 34;
        tb.Margin = new Thickness(0, 0, 0, 8);
        AutomationProperties.SetName(tb, "WPF Input");
        AutomationProperties.SetAutomationId(tb, "WpfInputBox");
        root.Children.Add(tb);

        ScrollViewer sv = new ScrollViewer();
        sv.Height = 190;
        sv.VerticalScrollBarVisibility = ScrollBarVisibility.Visible;
        AutomationProperties.SetName(sv, "WPF Scroll Area");
        AutomationProperties.SetAutomationId(sv, "WpfScroller");
        StackPanel listPanel = new StackPanel();
        for (int i = 1; i <= 60; i++)
        {
            TextBlock item = new TextBlock();
            item.Text = "WPF Row #" + i;
            item.Foreground = Brushes.LightGray;
            item.Height = 24;
            listPanel.Children.Add(item);
        }
        sv.Content = listPanel;
        root.Children.Add(sv);

        win.Content = root;

        Func<FrameworkElement, Dictionary<string, object>> rectOf = delegate(FrameworkElement fe)
        {
            Point tl = fe.PointToScreen(new Point(0, 0));
            Point br = fe.PointToScreen(new Point(fe.ActualWidth, fe.ActualHeight));
            int x = (int)Math.Round(tl.X);
            int y = (int)Math.Round(tl.Y);
            int w = Math.Max(1, (int)Math.Round(br.X - tl.X));
            int h = Math.Max(1, (int)Math.Round(br.Y - tl.Y));
            return new Dictionary<string, object>
            {
                { "x", x },
                { "y", y },
                { "width", w },
                { "height", h },
                { "cx", x + w / 2 },
                { "cy", y + h / 2 }
            };
        };

        Action writeState = delegate
        {
            try
            {
                IntPtr hwnd = new WindowInteropHelper(win).Handle;
                if (hwnd == IntPtr.Zero) return;
                statusText.Text = "WPF clicks=" + clicks + " chk=" + (chk.IsChecked == true) + " scroll=" + Math.Round(sv.VerticalOffset);
                Dictionary<string, object> data = new Dictionary<string, object>
                {
                    { "hwnd", hwnd.ToInt64() },
                    { "title", win.Title },
                    { "clicks", clicks },
                    { "toggleCount", toggleCount },
                    { "checked", chk.IsChecked == true },
                    { "text", tb.Text ?? "" },
                    { "textChanges", textChanges },
                    { "verticalOffset", Math.Round(sv.VerticalOffset, 2) },
                    { "scrollChanges", scrollChanges },
                    { "controls", new Dictionary<string, object> {
                        { "actionBtn", rectOf(btn) },
                        { "toggleChk", rectOf(chk) },
                        { "inputBox", rectOf(tb) },
                        { "scroller", rectOf(sv) }
                    } }
                };
                string tmp = stateFile + ".tmp";
                File.WriteAllText(tmp, Json.Serialize(data), new UTF8Encoding(false));
                if (File.Exists(stateFile)) File.Delete(stateFile);
                File.Move(tmp, stateFile);
            }
            catch { }
        };

        btn.Click += delegate { clicks++; writeState(); };
        chk.Checked += delegate { toggleCount++; writeState(); };
        chk.Unchecked += delegate { toggleCount++; writeState(); };
        tb.TextChanged += delegate { textChanges++; writeState(); };
        sv.ScrollChanged += delegate(object s, ScrollChangedEventArgs e)
        {
            if (Math.Abs(e.VerticalChange) > 0.1)
            {
                scrollChanges++;
                writeState();
            }
        };
        win.Loaded += delegate
        {
            IntPtr h = new WindowInteropHelper(win).Handle;
            if (h != IntPtr.Zero) ShowWindow(h, 4);
            writeState();
        };
        win.ContentRendered += delegate { writeState(); };

        app.Run(win);
    }
}

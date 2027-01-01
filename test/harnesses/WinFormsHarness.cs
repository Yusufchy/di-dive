// Real WinForms Test Harness for DI Dive Zero-Pixel Cursor Integration Tests.
// Compiled on the fly with built-in .NET Framework 4.x csc.exe (C# 5 compatible).

using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public static class WinFormsHarnessProgram
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [STAThread]
    public static void Main(string[] args)
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        if (args.Length >= 6 && args[0] == "--occluder")
        {
            RunOccluder(
                args[1],
                int.Parse(args[2]),
                int.Parse(args[3]),
                int.Parse(args[4]),
                int.Parse(args[5])
            );
            return;
        }

        string stateFile = args.Length >= 1 ? args[0] : Path.Combine(Path.GetTempPath(), "didive-winforms-state.json");
        RunMainHarness(stateFile);
    }

    private static void RunOccluder(string stateFile, int x, int y, int w, int h)
    {
        int strayClicks = 0;
        Form f = new Form();
        f.Text = "DI Dive Test Occluder";
        f.StartPosition = FormStartPosition.Manual;
        f.Bounds = new Rectangle(x, y, w, h);
        f.TopMost = true;
        f.BackColor = Color.FromArgb(255, 220, 38, 38);
        f.ShowInTaskbar = false;

        Action writeState = delegate
        {
            Dictionary<string, object> data = new Dictionary<string, object>
            {
                { "hwnd", f.Handle.ToInt64() },
                { "title", f.Text },
                { "occluderClicks", strayClicks }
            };
            File.WriteAllText(stateFile, Json.Serialize(data), new UTF8Encoding(false));
        };

        f.MouseDown += delegate { strayClicks++; writeState(); };
        f.Load += delegate { ShowWindow(f.Handle, 4); writeState(); };
        f.Shown += delegate { writeState(); };
        Application.Run(f);
    }

    private static void RunMainHarness(string stateFile)
    {
        int leftClicks = 0;
        int doubleClicks = 0;
        int toggleCount = 0;
        int rightClicks = 0;
        int middleClicks = 0;
        int contextMenuCount = 0;
        int dragStartCount = 0;
        int dragMoveCount = 0;
        int dragEndCount = 0;
        int dragsCompleted = 0;
        int wheelEvents = 0;
        int wheelDeltaTotal = 0;
        int textChanges = 0;
        int lastDragDx = 0;
        int lastDragDy = 0;
        bool dragging = false;
        Point dragStart = Point.Empty;

        Form f = new Form();
        f.Text = "DI Dive Zero-Cursor WinForms Harness";
        f.StartPosition = FormStartPosition.Manual;
        f.Location = new Point(100, 100);
        f.ClientSize = new Size(640, 440);
        f.BackColor = Color.FromArgb(255, 30, 41, 59);
        f.ForeColor = Color.White;

        Label statusLbl = new Label();
        statusLbl.Name = "StatusLabel";
        statusLbl.Text = "Ready (clicks=0)";
        statusLbl.Location = new Point(20, 16);
        statusLbl.Size = new Size(600, 28);
        statusLbl.ForeColor = Color.White;
        f.Controls.Add(statusLbl);

        Button actionBtn = new Button();
        actionBtn.Name = "ActionBtn";
        actionBtn.Text = "Increment Counter";
        actionBtn.Location = new Point(20, 56);
        actionBtn.Size = new Size(180, 42);
        actionBtn.BackColor = Color.FromArgb(255, 59, 130, 246);
        actionBtn.ForeColor = Color.White;
        f.Controls.Add(actionBtn);

        CheckBox toggleChk = new CheckBox();
        toggleChk.Name = "ToggleChk";
        toggleChk.Text = "Background Toggle";
        toggleChk.Location = new Point(220, 62);
        toggleChk.Size = new Size(180, 32);
        toggleChk.ForeColor = Color.White;
        f.Controls.Add(toggleChk);

        Panel rightPad = new Panel();
        rightPad.Name = "RightClickPad";
        rightPad.Location = new Point(20, 114);
        rightPad.Size = new Size(180, 90);
        rightPad.BackColor = Color.FromArgb(255, 16, 185, 129);
        f.Controls.Add(rightPad);

        Panel dragPad = new Panel();
        dragPad.Name = "DragPad";
        dragPad.Location = new Point(220, 114);
        dragPad.Size = new Size(200, 90);
        dragPad.BackColor = Color.FromArgb(255, 139, 92, 246);
        f.Controls.Add(dragPad);

        // Clean uniform solid dark-green capture swatch for WDA_EXCLUDEFROMCAPTURE test
        Panel captureSwatch = new Panel();
        captureSwatch.Name = "CaptureSwatch";
        captureSwatch.Location = new Point(440, 114);
        captureSwatch.Size = new Size(180, 90);
        captureSwatch.BackColor = Color.FromArgb(255, 12, 54, 24);
        f.Controls.Add(captureSwatch);

        TextBox inputBox = new TextBox();
        inputBox.Name = "InputBox";
        inputBox.AccessibleName = "WinForms Input";
        inputBox.Multiline = true;
        inputBox.Location = new Point(20, 220);
        inputBox.Size = new Size(290, 180);
        inputBox.Text = "";
        f.Controls.Add(inputBox);

        ListBox scrollBox = new ListBox();
        scrollBox.Name = "ScrollBox";
        scrollBox.AccessibleName = "WinForms Scroll List";
        scrollBox.Location = new Point(330, 220);
        scrollBox.Size = new Size(290, 180);
        for (int i = 1; i <= 80; i++)
        {
            scrollBox.Items.Add("Row Item #" + i);
        }
        f.Controls.Add(scrollBox);

        Func<Control, Dictionary<string, object>> rectOf = delegate(Control c)
        {
            Point tl = c.PointToScreen(Point.Empty);
            return new Dictionary<string, object>
            {
                { "x", tl.X },
                { "y", tl.Y },
                { "width", c.Width },
                { "height", c.Height },
                { "cx", tl.X + c.Width / 2 },
                { "cy", tl.Y + c.Height / 2 },
                { "hwnd", c.Handle.ToInt64() }
            };
        };

        Action writeState = delegate
        {
            try
            {
                statusLbl.Text = "clicks=" + leftClicks + " dbl=" + doubleClicks + " r=" + rightClicks + " drag=" + dragsCompleted + " wheel=" + wheelEvents + " top=" + scrollBox.TopIndex;
                Dictionary<string, object> data = new Dictionary<string, object>
                {
                    { "hwnd", f.Handle.ToInt64() },
                    { "title", f.Text },
                    { "leftClicks", leftClicks },
                    { "doubleClicks", doubleClicks },
                    { "toggleCount", toggleCount },
                    { "checked", toggleChk.Checked },
                    { "rightClicks", rightClicks },
                    { "middleClicks", middleClicks },
                    { "contextMenuCount", contextMenuCount },
                    { "dragStartCount", dragStartCount },
                    { "dragMoveCount", dragMoveCount },
                    { "dragEndCount", dragEndCount },
                    { "dragsCompleted", dragsCompleted },
                    { "lastDragDx", lastDragDx },
                    { "lastDragDy", lastDragDy },
                    { "wheelEvents", wheelEvents },
                    { "wheelDeltaTotal", wheelDeltaTotal },
                    { "scrollTopIndex", scrollBox.TopIndex },
                    { "text", inputBox.Text ?? "" },
                    { "textChanges", textChanges },
                    { "controls", new Dictionary<string, object> {
                        { "actionBtn", rectOf(actionBtn) },
                        { "toggleChk", rectOf(toggleChk) },
                        { "rightPad", rectOf(rightPad) },
                        { "dragPad", rectOf(dragPad) },
                        { "captureSwatch", rectOf(captureSwatch) },
                        { "inputBox", rectOf(inputBox) },
                        { "scrollBox", rectOf(scrollBox) },
                        { "statusLbl", rectOf(statusLbl) }
                    } }
                };
                string tmp = stateFile + ".tmp";
                File.WriteAllText(tmp, Json.Serialize(data), new UTF8Encoding(false));
                if (File.Exists(stateFile)) File.Delete(stateFile);
                File.Move(tmp, stateFile);
            }
            catch { }
        };

        actionBtn.Click += delegate { leftClicks++; writeState(); };
        actionBtn.MouseDoubleClick += delegate { doubleClicks++; writeState(); };
        toggleChk.CheckedChanged += delegate { toggleCount++; writeState(); };

        rightPad.MouseDown += delegate(object s, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right) rightClicks++;
            else if (e.Button == MouseButtons.Middle) middleClicks++;
            else if (e.Button == MouseButtons.Left && e.Clicks >= 2) doubleClicks++;
            writeState();
        };
        rightPad.DoubleClick += delegate { doubleClicks++; writeState(); };

        dragPad.MouseDown += delegate(object s, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                dragging = true;
                dragStart = e.Location;
                dragStartCount++;
                writeState();
            }
        };
        dragPad.MouseMove += delegate(object s, MouseEventArgs e)
        {
            if (dragging)
            {
                dragMoveCount++;
            }
        };
        dragPad.MouseUp += delegate(object s, MouseEventArgs e)
        {
            if (dragging && e.Button == MouseButtons.Left)
            {
                dragging = false;
                dragEndCount++;
                lastDragDx = e.X - dragStart.X;
                lastDragDy = e.Y - dragStart.Y;
                if (Math.Abs(lastDragDx) >= 15 || Math.Abs(lastDragDy) >= 15)
                {
                    dragsCompleted++;
                }
                writeState();
            }
        };

        inputBox.TextChanged += delegate { textChanges++; writeState(); };

        scrollBox.MouseWheel += delegate(object s, MouseEventArgs e)
        {
            wheelEvents++;
            wheelDeltaTotal += e.Delta;
            int step = e.Delta < 0 ? 3 : -3;
            int nextTop = Math.Max(0, Math.Min(scrollBox.Items.Count - 1, scrollBox.TopIndex + step));
            scrollBox.TopIndex = nextTop;
            writeState();
        };

        int lastObservedTopIndex = 0;
        string lastObservedText = "";
        Timer syncTimer = new Timer();
        syncTimer.Interval = 50;
        syncTimer.Tick += delegate
        {
            string curText = inputBox.Text ?? "";
            if (scrollBox.TopIndex != lastObservedTopIndex || curText != lastObservedText)
            {
                lastObservedTopIndex = scrollBox.TopIndex;
                lastObservedText = curText;
                writeState();
            }
        };
        syncTimer.Start();

        f.Load += delegate { ShowWindow(f.Handle, 4); writeState(); };
        f.Shown += delegate { writeState(); };
        f.LocationChanged += delegate { writeState(); };
        Application.Run(f);
    }
}

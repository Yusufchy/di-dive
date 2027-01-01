// Real Windows WinForms 100-Target Click Accuracy, Moving Target, Occlusion & Recording Backdrop Fixture
// Compiled with built-in .NET Framework 4.x csc.exe (zero mocks, real Win32/WinForms/UIA window).

using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace ClickAccuracyFixture
{
    internal sealed class FixtureForm : Form
    {
        private readonly string _statePath;
        private readonly string _cmdPath;
        private readonly Dictionary<string, int> _counts = new Dictionary<string, int>();
        private readonly Dictionary<string, Button> _buttons = new Dictionary<string, Button>();
        private readonly Button _blockerBtn;
        private readonly Button _partialBlockerBtn;
        private readonly Button _moverBtn;
        private readonly Button _vanishBtn;
        private readonly Panel _deadPanel;
        private readonly Panel _swatchPanel;
        private readonly Panel _backdropOverlay;
        private readonly Timer _cmdTimer;
        private int _totalClicks = 0;
        private int _blockerClicks = 0;
        private int _partialBlockerClicks = 0;
        private int _moverClicks = 0;
        private int _vanishClicks = 0;
        private string _lastClicked = "";
        private string _lastCmd = "";
        private bool _swatchChanged = false;
        private bool _shown = false;

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        public FixtureForm(string statePath, string cmdPath)
        {
            _statePath = statePath;
            _cmdPath = cmdPath;

            Text = "DI Dive Click Accuracy Fixture 100";
            Name = "ClickAccuracyFixtureForm";
            StartPosition = FormStartPosition.Manual;
            Location = new Point(70, 70);
            ClientSize = new Size(640, 500);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            BackColor = Color.FromArgb(11, 17, 32);
            ForeColor = Color.White;
            ShowInTaskbar = true;
            TopMost = true;

            // 100 real 16x16 small target buttons in a 10x10 grid (2px gap -> 18px pitch)
            int gridX = 20;
            int gridY = 20;
            for (int row = 0; row < 10; row++)
            {
                for (int col = 0; col < 10; col++)
                {
                    int idx = row * 10 + col;
                    string id = "T" + idx.ToString("D2");
                    Button btn = new Button();
                    btn.Name = id;
                    btn.Text = "";
                    btn.AccessibleName = id;
                    btn.FlatStyle = FlatStyle.Flat;
                    btn.FlatAppearance.BorderSize = 1;
                    btn.FlatAppearance.BorderColor = Color.FromArgb(71, 85, 105);
                    btn.BackColor = Color.FromArgb(30, 41, 59);
                    btn.ForeColor = Color.White;
                    btn.Location = new Point(gridX + col * 20, gridY + row * 20);
                    btn.Size = new Size(16, 16);
                    btn.TabStop = false;
                    string capturedId = id;
                    btn.Click += delegate
                    {
                        if (!_counts.ContainsKey(capturedId)) _counts[capturedId] = 0;
                        _counts[capturedId] = _counts[capturedId] + 1;
                        _totalClicks++;
                        _lastClicked = capturedId;
                        btn.BackColor = (_counts[capturedId] % 2 == 1)
                            ? Color.FromArgb(16, 185, 129)
                            : Color.FromArgb(56, 189, 248);
                        WriteState();
                    };
                    Controls.Add(btn);
                    _buttons[id] = btn;
                    _counts[id] = 0;
                }
            }

            // Full overlap blocker covering T12, T13, T22, T23 completely
            _blockerBtn = new Button();
            _blockerBtn.Name = "FullBlocker";
            _blockerBtn.Text = "Blocked";
            _blockerBtn.AccessibleName = "FullBlocker";
            _blockerBtn.FlatStyle = FlatStyle.Flat;
            _blockerBtn.BackColor = Color.FromArgb(185, 28, 28);
            _blockerBtn.ForeColor = Color.White;
            _blockerBtn.Location = new Point(gridX + 2 * 20 - 2, gridY + 1 * 20 - 2);
            _blockerBtn.Size = new Size(40, 40);
            _blockerBtn.Click += delegate
            {
                _blockerClicks++;
                _lastClicked = "FullBlocker";
                WriteState();
            };
            Controls.Add(_blockerBtn);
            _blockerBtn.BringToFront();

            // Partial overlap blocker covering the center & right half of T35 (row 3, col 5 -> x=120..136, y=80..96)
            // Leaves top-left corner of T35 uncovered so the 3x3 grid finds a valid point on T35!
            _partialBlockerBtn = new Button();
            _partialBlockerBtn.Name = "PartialBlocker";
            _partialBlockerBtn.Text = "";
            _partialBlockerBtn.AccessibleName = "PartialBlocker";
            _partialBlockerBtn.FlatStyle = FlatStyle.Flat;
            _partialBlockerBtn.BackColor = Color.FromArgb(217, 119, 6);
            _partialBlockerBtn.Location = new Point(gridX + 5 * 20 + 6, gridY + 3 * 20 + 6);
            _partialBlockerBtn.Size = new Size(12, 12);
            _partialBlockerBtn.Click += delegate
            {
                _partialBlockerClicks++;
                _lastClicked = "PartialBlocker";
                WriteState();
            };
            Controls.Add(_partialBlockerBtn);
            _partialBlockerBtn.BringToFront();

            // Moving target button (relocates after resolution via command file)
            _moverBtn = new Button();
            _moverBtn.Name = "MoverBtn";
            _moverBtn.Text = "MoverBtn";
            _moverBtn.AccessibleName = "MoverBtn";
            _moverBtn.FlatStyle = FlatStyle.Flat;
            _moverBtn.BackColor = Color.FromArgb(37, 99, 235);
            _moverBtn.ForeColor = Color.White;
            _moverBtn.Location = new Point(260, 40);
            _moverBtn.Size = new Size(92, 32);
            _moverBtn.Click += delegate
            {
                _moverClicks++;
                _lastClicked = "MoverBtn";
                _moverBtn.BackColor = Color.FromArgb(16, 185, 129);
                WriteState();
            };
            Controls.Add(_moverBtn);

            // Disappearing target button
            _vanishBtn = new Button();
            _vanishBtn.Name = "VanishBtn";
            _vanishBtn.Text = "VanishBtn";
            _vanishBtn.AccessibleName = "VanishBtn";
            _vanishBtn.FlatStyle = FlatStyle.Flat;
            _vanishBtn.BackColor = Color.FromArgb(124, 58, 237);
            _vanishBtn.ForeColor = Color.White;
            _vanishBtn.Location = new Point(260, 90);
            _vanishBtn.Size = new Size(92, 32);
            _vanishBtn.Click += delegate
            {
                _vanishClicks++;
                _lastClicked = "VanishBtn";
                WriteState();
            };
            Controls.Add(_vanishBtn);

            // Dead/no-op static panel for honest post-click unverified proof
            _deadPanel = new Panel();
            _deadPanel.Name = "DeadPanel";
            _deadPanel.AccessibleName = "DeadPanel";
            _deadPanel.BackColor = Color.FromArgb(24, 34, 52);
            _deadPanel.Location = new Point(260, 260);
            _deadPanel.Size = new Size(120, 60);
            Controls.Add(_deadPanel);

            // Swatch panel for pixel-staleness captureId verification
            _swatchPanel = new Panel();
            _swatchPanel.Name = "SwatchPanel";
            _swatchPanel.AccessibleName = "SwatchPanel";
            _swatchPanel.BackColor = Color.FromArgb(20, 40, 80);
            _swatchPanel.Location = new Point(420, 260);
            _swatchPanel.Size = new Size(140, 120);
            Controls.Add(_swatchPanel);

            // Full-client solid dark backdrop used during pointer-recording test (initially hidden)
            _backdropOverlay = new Panel();
            _backdropOverlay.Name = "RecordingBackdrop";
            _backdropOverlay.BackColor = Color.FromArgb(11, 17, 32);
            _backdropOverlay.Location = new Point(0, 0);
            _backdropOverlay.Size = new Size(640, 500);
            _backdropOverlay.Visible = false;
            Controls.Add(_backdropOverlay);

            _cmdTimer = new Timer();
            _cmdTimer.Interval = 20;
            _cmdTimer.Tick += delegate { PollCommandFile(); };
            _cmdTimer.Start();

            Load += delegate
            {
                ShowWindow(Handle, 4); // SW_SHOWNOACTIVATE
            };
            Shown += delegate
            {
                ShowWindow(Handle, 4);
                SetForegroundWindow(Handle);
                _shown = true;
                WriteState();
            };
            Move += delegate { WriteState(); };
            SizeChanged += delegate { WriteState(); };
        }

        private void PollCommandFile()
        {
            try
            {
                if (string.IsNullOrEmpty(_cmdPath) || !File.Exists(_cmdPath)) return;
                string raw = File.ReadAllText(_cmdPath, Encoding.UTF8).Trim();
                if (string.IsNullOrEmpty(raw) || raw == _lastCmd) return;
                _lastCmd = raw;

                if (raw.StartsWith("move_target"))
                {
                    _moverBtn.Location = new Point(440, 140);
                }
                else if (raw.StartsWith("hide_target"))
                {
                    _vanishBtn.Visible = false;
                }
                else if (raw.StartsWith("paint_change"))
                {
                    _swatchChanged = !_swatchChanged;
                    _swatchPanel.BackColor = _swatchChanged ? Color.FromArgb(250, 204, 21) : Color.FromArgb(20, 40, 80);
                    _swatchPanel.Refresh();
                }
                else if (raw.StartsWith("move_window"))
                {
                    Location = new Point(Location.X + 45, Location.Y + 25);
                }
                else if (raw.StartsWith("backdrop_on"))
                {
                    _backdropOverlay.Visible = true;
                    _backdropOverlay.BringToFront();
                    _backdropOverlay.Refresh();
                }
                else if (raw.StartsWith("backdrop_off"))
                {
                    _backdropOverlay.Visible = false;
                    Refresh();
                }
                else if (raw.StartsWith("quit"))
                {
                    Close();
                    return;
                }
                WriteState();
            }
            catch { }
        }

        private static string RectJson(Control c)
        {
            Rectangle r = c.RectangleToScreen(new Rectangle(0, 0, c.Width, c.Height));
            return "{\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + r.Width + ",\"h\":" + r.Height +
                   ",\"cx\":" + (r.Left + r.Width / 2) + ",\"cy\":" + (r.Top + r.Height / 2) + ",\"visible\":" + (c.Visible ? "true" : "false") + "}";
        }

        private void WriteState()
        {
            try
            {
                StringBuilder sb = new StringBuilder();
                sb.Append("{");
                sb.Append("\"hwnd\":").Append(Handle.ToInt64()).Append(",");
                sb.Append("\"shown\":").Append(_shown ? "true" : "false").Append(",");
                sb.Append("\"totalClicks\":").Append(_totalClicks).Append(",");
                sb.Append("\"blockerClicks\":").Append(_blockerClicks).Append(",");
                sb.Append("\"partialBlockerClicks\":").Append(_partialBlockerClicks).Append(",");
                sb.Append("\"moverClicks\":").Append(_moverClicks).Append(",");
                sb.Append("\"vanishClicks\":").Append(_vanishClicks).Append(",");
                sb.Append("\"lastClicked\":\"").Append(_lastClicked).Append("\",");
                sb.Append("\"lastCmd\":\"").Append(_lastCmd.Replace("\"", "")).Append("\",");
                sb.Append("\"moverRect\":").Append(RectJson(_moverBtn)).Append(",");
                sb.Append("\"vanishRect\":").Append(RectJson(_vanishBtn)).Append(",");
                sb.Append("\"deadPanelRect\":").Append(RectJson(_deadPanel)).Append(",");
                sb.Append("\"swatchRect\":").Append(RectJson(_swatchPanel)).Append(",");
                sb.Append("\"backdropRect\":").Append(RectJson(_backdropOverlay)).Append(",");
                sb.Append("\"counts\":{");
                bool first = true;
                foreach (KeyValuePair<string, int> kv in _counts)
                {
                    if (!first) sb.Append(",");
                    first = false;
                    sb.Append("\"").Append(kv.Key).Append("\":").Append(kv.Value);
                }
                sb.Append("},\"rects\":{");
                first = true;
                foreach (KeyValuePair<string, Button> kv in _buttons)
                {
                    if (!first) sb.Append(",");
                    first = false;
                    sb.Append("\"").Append(kv.Key).Append("\":").Append(RectJson(kv.Value));
                }
                sb.Append("}}");
                string tmp = _statePath + ".tmp";
                File.WriteAllText(tmp, sb.ToString(), new UTF8Encoding(false));
                File.Copy(tmp, _statePath, true);
                File.Delete(tmp);
            }
            catch { }
        }
    }

    internal static class Program
    {
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        public static void Main(string[] args)
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { SetProcessDPIAware(); }
            string statePath = args.Length > 0 ? args[0] : Path.Combine(Path.GetTempPath(), "click_acc_state.json");
            string cmdPath = args.Length > 1 ? args[1] : Path.Combine(Path.GetTempPath(), "click_acc_cmd.txt");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new FixtureForm(statePath, cmdPath));
        }
    }
}

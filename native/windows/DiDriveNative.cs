// DI Drive Native Windows Engine (v0.1.0)
// Compiled with Windows built-in .NET Framework 4.x csc.exe (C# 5 compatible, zero external SDK required).
// Capabilities:
//   - Per-Monitor DPI v2 Awareness (exact 1:1 physical coordinates on 100%-200% displays)
//   - Persistent newline-delimited JSON-RPC daemon over UTF-8 stdio
//   - Windows UI Automation (UIA) Semantic Tree + Ref Cache + Background-safe Invoke/Value/Toggle/Selection patterns
//   - Win32 SendInput Cubic-Bezier Smooth Pointer Motion + Human Mouse-Takeover Abort Guard + Unicode Keyboard
//   - DPI-Accurate Screen & PrintWindow Capture + 8x8 FNV-1a Tile Delta Diff + Set-of-Marks (SoM) Overlay
//   - Click-Through Transparent WS_EX_TOPMOST|WS_EX_TRANSPARENT|WS_EX_TOOLWINDOW Visual Guidance Overlay
//   - Hardware OS Kill-Switch (Ctrl+Alt+Shift+P via RegisterHotKey + Double-Escape monitor)

using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Forms;

namespace DiDriveNative
{
    internal static class NativeWin32
    {
        public const int SM_XVIRTUALSCREEN = 76;
        public const int SM_YVIRTUALSCREEN = 77;
        public const int SM_CXVIRTUALSCREEN = 78;
        public const int SM_CYVIRTUALSCREEN = 79;

        public const int SW_RESTORE = 9;
        public const int SW_MAXIMIZE = 3;
        public const int SW_MINIMIZE = 6;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_HIDE = 0;

        public const uint WM_CLOSE = 0x0010;
        public const int WM_HOTKEY = 0x0312;

        public const uint MOD_ALT = 0x0001;
        public const uint MOD_CONTROL = 0x0002;
        public const uint MOD_SHIFT = 0x0004;
        public const uint VK_P = 0x50;
        public const int VK_ESCAPE = 0x1B;

        public const int WS_EX_LAYERED = 0x80000;
        public const int WS_EX_TRANSPARENT = 0x20;
        public const int WS_EX_TOPMOST = 0x8;
        public const int WS_EX_TOOLWINDOW = 0x80;
        public const int WS_EX_NOACTIVATE = 0x08000000;

        public const byte AC_SRC_OVER = 0x00;
        public const byte AC_SRC_ALPHA = 0x01;
        public const int ULW_ALPHA = 0x00000002;

        public const uint PW_RENDERFULLCONTENT = 0x00000002;

        public const uint INPUT_MOUSE = 0;
        public const uint INPUT_KEYBOARD = 1;

        public const uint MOUSEEVENTF_MOVE = 0x0001;
        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP = 0x0004;
        public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        public const uint MOUSEEVENTF_WHEEL = 0x0800;
        public const uint MOUSEEVENTF_HWHEEL = 0x01000;
        public const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;
        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SIZE
        {
            public int cx;
            public int cy;
            public SIZE(int cx, int cy) { this.cx = cx; this.cy = cy; }
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        public struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
        [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
        [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)] public static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);
        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)] public static extern IntPtr GetDC(IntPtr hWnd);
        [DllImport("user32.dll", ExactSpelling = true)] public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)] public static extern IntPtr CreateCompatibleDC(IntPtr hDC);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)] public static extern bool DeleteDC(IntPtr hdc);
        [DllImport("gdi32.dll", ExactSpelling = true)] public static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)] public static extern bool DeleteObject(IntPtr hObject);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    }

    internal class RefEntry
    {
        public string RefId;
        public AutomationElement Element;
        public int X;
        public int Y;
        public int Width;
        public int Height;
        public string Name;
        public string ControlType;
        public string AutomationId;
        public string Value;
        public long Hwnd;
    }

    internal class AnnotationShape
    {
        public string Kind; // box, ring, banner
        public int X;
        public int Y;
        public int Width;
        public int Height;
        public string Label;
        public Color Color;
    }

    internal sealed class VisualOverlayForm : Form
    {
        private struct TrailPoint
        {
            public int X;
            public int Y;
            public long TimeMs;
            public TrailPoint(int x, int y, long timeMs) { X = x; Y = y; TimeMs = timeMs; }
        }

        private readonly List<AnnotationShape> _shapes = new List<AnnotationShape>();
        private readonly List<TrailPoint> _cursorTrail = new List<TrailPoint>();
        private readonly System.Diagnostics.Stopwatch _overlayClock = System.Diagnostics.Stopwatch.StartNew();
        private Rectangle _lastCursorDirtyRect = Rectangle.Empty;
        private readonly System.Windows.Forms.Timer _hideTimer = new System.Windows.Forms.Timer();
        private readonly System.Windows.Forms.Timer _cursorHideTimer = new System.Windows.Forms.Timer();
        private readonly System.Windows.Forms.Timer _captionTimer = new System.Windows.Forms.Timer();
        private readonly System.Windows.Forms.Timer _rippleTimer = new System.Windows.Forms.Timer();
        private long _captionStart;
        private Rectangle _captionArea = Rectangle.Empty;
        private readonly Color _keyColor = Color.FromArgb(255, 1, 2, 3);

        private bool _aiCursorVisible = false;
        private int _aiCursorX = 0;
        private int _aiCursorY = 0;
        private string _aiCursorBadge = "DI Dive";
        private bool _aiCursorClicking = false;
        private int _clickRippleRadius = 0;
        private Color _hostAccent = Color.FromArgb(255, 56, 189, 248);

        public static GraphicsPath CreateRoundedRect(int x, int y, int w, int h, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = Math.Max(2, Math.Min(radius * 2, Math.Min(w, h)));
            path.AddArc(x, y, d, d, 180, 90);
            path.AddArc(x + w - d, y, d, d, 270, 90);
            path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
            path.AddArc(x, y + h - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public void SetHostAccent(string hostId)
        {
            string h = (hostId ?? "").ToLowerInvariant();
            if (h.Contains("claude")) _hostAccent = Color.FromArgb(255, 245, 158, 11);
            else if (h.Contains("codex") || h.Contains("chatgpt")) _hostAccent = Color.FromArgb(255, 16, 185, 129);
            else if (h.Contains("deepseek")) _hostAccent = Color.FromArgb(255, 129, 140, 248);
            else _hostAccent = Color.FromArgb(255, 56, 189, 248);
        }

        public VisualOverlayForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = _keyColor;
            TransparencyKey = _keyColor;
            DoubleBuffered = true;

            _captionTimer.Interval = 32;
            _captionTimer.Tick += delegate
            {
                if (_overlayClock.ElapsedMilliseconds - _captionStart > 650 || _shapes.Count == 0) _captionTimer.Stop();
                if (!_captionArea.IsEmpty) Invalidate(_captionArea);
            };
            _rippleTimer.Interval = 16;
            _rippleTimer.Tick += delegate
            {
                if (!_aiCursorVisible || !_aiCursorClicking)
                {
                    _rippleTimer.Stop();
                    return;
                }
                _clickRippleRadius += 3;
                if (_clickRippleRadius >= 46)
                {
                    _rippleTimer.Stop();
                    _aiCursorClicking = false;
                    _clickRippleRadius = 0;
                }
                Rectangle nextRect = ComputeCursorBounds();
                Rectangle dirty = _lastCursorDirtyRect.IsEmpty ? nextRect : Rectangle.Union(_lastCursorDirtyRect, nextRect);
                _lastCursorDirtyRect = nextRect;
                if (!dirty.IsEmpty)
                {
                    Invalidate(dirty);
                    Update();
                }
            };
            _hideTimer.Tick += delegate
            {
                _hideTimer.Stop();
                _shapes.Clear();
                RefreshOverlayVisibility();
            };

            _cursorHideTimer.Tick += delegate
            {
                _cursorHideTimer.Stop();
                _rippleTimer.Stop();
                _aiCursorVisible = false;
                _aiCursorClicking = false;
                _clickRippleRadius = 0;
                _cursorTrail.Clear();
                RefreshOverlayVisibility();
            };
        }

        private void EnsureOverlayBoundsAndVisible()
        {
            int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            int vw = NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN);
            int vh = NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN);
            Rectangle targetBounds = new Rectangle(vx, vy, Math.Max(100, vw), Math.Max(100, vh));
            if (Bounds != targetBounds)
            {
                Bounds = targetBounds;
            }
            if (!Visible)
            {
                NativeWin32.ShowWindow(Handle, NativeWin32.SW_SHOWNOACTIVATE);
                Visible = true;
            }
            // Guarantee overlay always sits ABOVE maximized Chrome/Antigravity without stealing focus
            NativeWin32.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0013);
        }

        private void RefreshOverlayVisibility()
        {
            if (_shapes.Count == 0 && !_aiCursorVisible)
            {
                Invalidate();
                if (Visible)
                {
                    NativeWin32.ShowWindow(Handle, NativeWin32.SW_HIDE);
                    Visible = false;
                }
            }
            else
            {
                Invalidate();
            }
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeWin32.WS_EX_LAYERED | NativeWin32.WS_EX_TRANSPARENT | NativeWin32.WS_EX_TOPMOST | NativeWin32.WS_EX_TOOLWINDOW | NativeWin32.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        public void ShowAnnotations(List<AnnotationShape> shapes, int durationMs)
        {
            EnsureOverlayBoundsAndVisible();
            _shapes.Clear();
            _shapes.AddRange(shapes);
            _captionTimer.Stop();
            _captionStart = _overlayClock.ElapsedMilliseconds;
            if (shapes.Exists(delegate(AnnotationShape item) { return item.Kind == "banner"; })) _captionTimer.Start();
            _hideTimer.Stop();
            if (durationMs > 0)
            {
                _hideTimer.Interval = Math.Max(150, Math.Min(30000, durationMs));
                _hideTimer.Start();
            }
            Invalidate();
        }

        private Rectangle ComputeCursorBounds()
        {
            int vx = Left;
            int vy = Top;
            int padL = _aiCursorClicking ? Math.Max(48, _clickRippleRadius + 16) : 34;
            int padT = _aiCursorClicking ? Math.Max(48, _clickRippleRadius + 16) : 34;
            int minX = _aiCursorX - vx - padL;
            int minY = _aiCursorY - vy - padT;
            int maxX = _aiCursorX - vx + 260;
            int maxY = _aiCursorY - vy + 82;
            foreach (TrailPoint tp in _cursorTrail)
            {
                int tx = tp.X - vx;
                int ty = tp.Y - vy;
                if (tx - 14 < minX) minX = tx - 14;
                if (ty - 14 < minY) minY = ty - 14;
                if (tx + 14 > maxX) maxX = tx + 14;
                if (ty + 14 > maxY) maxY = ty + 14;
            }
            Rectangle r = Rectangle.FromLTRB(minX, minY, maxX, maxY);
            return Rectangle.Intersect(r, new Rectangle(0, 0, Math.Max(1, Width), Math.Max(1, Height)));
        }

        public void UpdateAiCursor(int x, int y, string badge, bool clicking, int rippleRadius, int holdMs, bool resetTrail = false)
        {
            EnsureOverlayBoundsAndVisible();
            Rectangle prevRect = _lastCursorDirtyRect;

            _aiCursorVisible = true;
            _aiCursorX = x;
            _aiCursorY = y;
            if (!string.IsNullOrEmpty(badge)) _aiCursorBadge = badge;
            _aiCursorClicking = clicking;
            _clickRippleRadius = clicking ? Math.Max(14, rippleRadius) : 0;
            if (clicking)
            {
                _rippleTimer.Start();
            }
            else
            {
                _rippleTimer.Stop();
            }

            long nowMs = _overlayClock.ElapsedMilliseconds;
            if (resetTrail)
            {
                _cursorTrail.Clear();
            }
            else
            {
                _cursorTrail.RemoveAll(delegate(TrailPoint tp) { return nowMs - tp.TimeMs > 340; });
                bool shouldAdd = _cursorTrail.Count == 0;
                if (!shouldAdd)
                {
                    TrailPoint last = _cursorTrail[_cursorTrail.Count - 1];
                    double d = Math.Sqrt(Math.Pow(x - last.X, 2) + Math.Pow(y - last.Y, 2));
                    shouldAdd = d >= 22.0;
                }
                if (shouldAdd)
                {
                    _cursorTrail.Add(new TrailPoint(x, y, nowMs));
                    while (_cursorTrail.Count > 6) _cursorTrail.RemoveAt(0);
                }
            }

            _cursorHideTimer.Stop();
            if (holdMs > 0)
            {
                _cursorHideTimer.Interval = Math.Max(200, Math.Min(8000, holdMs));
                _cursorHideTimer.Start();
            }

            Rectangle nextRect = ComputeCursorBounds();
            Rectangle dirty = prevRect.IsEmpty ? nextRect : Rectangle.Union(prevRect, nextRect);
            _lastCursorDirtyRect = nextRect;
            if (!dirty.IsEmpty)
            {
                Invalidate(dirty);
                Update();
            }
        }

        public void ClearShapes()
        {
            _hideTimer.Stop();
            _cursorHideTimer.Stop();
            _shapes.Clear();
            _aiCursorVisible = false;
            _aiCursorClicking = false;
            _clickRippleRadius = 0;
            _cursorTrail.Clear();
            _lastCursorDirtyRect = Rectangle.Empty;
            RefreshOverlayVisibility();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (_shapes.Count == 0 && !_aiCursorVisible) return;

            int vx = Left;
            int vy = Top;
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            using (Font labelFont = new Font("Segoe UI", 10f, System.Drawing.FontStyle.Bold))
            using (Font bannerFont = new Font("Segoe UI", 11f, System.Drawing.FontStyle.Bold))
            {
                foreach (AnnotationShape s in _shapes)
                {
                    int rx = s.X - vx;
                    int ry = s.Y - vy;
                    if (s.Kind == "banner")
                    {
                        string text = string.IsNullOrEmpty(s.Label) ? "DI Dive Active" : s.Label;
                        using (Font pillBannerFont = new Font("Segoe UI", 9.5f, System.Drawing.FontStyle.Bold))
                        {
                            SizeF sz = g.MeasureString(text, pillBannerFont);
                            int bw = (int)sz.Width + 42;
                            int bh = (int)sz.Height + 14;
                            Rectangle area = Screen.FromPoint(System.Windows.Forms.Cursor.Position).WorkingArea;
                            int bx = area.Left - vx + (area.Width - bw) / 2;
                            int by = area.Bottom - vy - bh - 20;
                            _captionArea = new Rectangle(bx - 4, by - 4, bw + 8, bh + 8);
                            using (GraphicsPath bp = CreateRoundedRect(bx, by, bw, bh, bh / 2))
                            using (SolidBrush bg = new SolidBrush(Color.FromArgb(255, 11, 17, 32)))
                            using (Pen border = new Pen(s.Color, 1.35f))
                            using (SolidBrush dot = new SolidBrush(s.Color))
                            using (SolidBrush fg = new SolidBrush(Color.FromArgb(255, 248, 250, 252)))
                            {
                                g.FillPath(bg, bp);
                                g.DrawPath(border, bp);
                                g.FillEllipse(dot, bx + 13, by + (bh - 8) / 2, 8, 8);
                                g.DrawString(text, pillBannerFont, fg, bx + 27, by + 7);
                            }
                        }
                    }
                    else if (s.Kind == "ring")
                    {
                        int rad = Math.Max(14, s.Width > 0 ? s.Width / 2 : 24);
                        using (Pen pOuter = new Pen(s.Color, 3.5f))
                        using (Pen pInner = new Pen(Color.White, 1.5f))
                        {
                            g.DrawEllipse(pOuter, rx - rad, ry - rad, rad * 2, rad * 2);
                            g.DrawEllipse(pInner, rx - 5, ry - 5, 10, 10);
                        }
                        if (!string.IsNullOrEmpty(s.Label))
                        {
                            DrawTag(g, labelFont, s.Label, rx + rad + 6, ry - 12, s.Color);
                        }
                    }
                    else
                    {
                        int w = Math.Max(12, s.Width);
                        int h = Math.Max(12, s.Height);
                        using (Pen p = new Pen(s.Color, 3f))
                        {
                            g.DrawRectangle(p, rx, ry, w, h);
                        }
                        if (!string.IsNullOrEmpty(s.Label))
                        {
                            DrawTag(g, labelFont, s.Label, rx, Math.Max(4, ry - 24), s.Color);
                        }
                    }
                }

                // Crisp, Skydive-grade AI Active Cursor reticle + subtle luminous breadcrumb dots (opaque colors safe under TransparencyKey)
                if (_aiCursorVisible)
                {
                    int cx = _aiCursorX - vx;
                    int cy = _aiCursorY - vy;
                    Color accent = _aiCursorClicking ? Color.FromArgb(255, 192, 132, 252) : _hostAccent;

                    // 0. Minimalist fading breadcrumb dots showing clear smooth motion trajectory
                    if (_cursorTrail.Count > 1)
                    {
                        int n = _cursorTrail.Count;
                        for (int i = 0; i < n - 1; i++)
                        {
                            TrailPoint tp = _cursorTrail[i];
                            int tx = tp.X - vx;
                            int ty = tp.Y - vy;
                            double frac = (double)(i + 1) / n;
                            int dotR = Math.Max(2, (int)Math.Round(2.0 + frac * 3.5));
                            int cr = (int)Math.Round(15 + (accent.R - 15) * (0.35 + 0.65 * frac));
                            int cg = (int)Math.Round(23 + (accent.G - 23) * (0.35 + 0.65 * frac));
                            int cb = (int)Math.Round(42 + (accent.B - 42) * (0.35 + 0.65 * frac));
                            using (SolidBrush brDot = new SolidBrush(Color.FromArgb(255, Math.Min(255, cr), Math.Min(255, cg), Math.Min(255, cb))))
                            {
                                g.FillEllipse(brDot, tx - dotR, ty - dotR, dotR * 2, dotR * 2);
                            }
                        }
                    }

                    // 1. Opaque high-contrast host-accent target ring + animated click ripple
                    int ringR = _aiCursorClicking ? Math.Max(22, _clickRippleRadius) : 20;
                    using (Pen darkOutline = new Pen(Color.FromArgb(255, 15, 23, 42), 5.0f))
                    using (Pen ringPen = new Pen(accent, _aiCursorClicking ? 3.2f : 2.8f))
                    {
                        g.DrawEllipse(darkOutline, cx - ringR, cy - ringR, ringR * 2, ringR * 2);
                        g.DrawEllipse(ringPen, cx - ringR, cy - ringR, ringR * 2, ringR * 2);
                    }
                    if (_aiCursorClicking && _clickRippleRadius > 12)
                    {
                        int innerR = Math.Max(8, _clickRippleRadius / 2);
                        using (Pen innerPen = new Pen(Color.FromArgb(255, 255, 255, 255), 2.2f))
                        {
                            g.DrawEllipse(innerPen, cx - innerR, cy - innerR, innerR * 2, innerR * 2);
                        }
                    }

                    // 2. Crisp 4-tick reticle markers around ring so movement reads instantly without doubling the Windows arrow
                    int t0 = ringR + 2;
                    int t1 = ringR + 8;
                    using (Pen tickPen = new Pen(accent, 2.5f))
                    {
                        g.DrawLine(tickPen, cx, cy - t0, cx, cy - t1);
                        g.DrawLine(tickPen, cx, cy + t0, cx, cy + t1);
                        g.DrawLine(tickPen, cx - t0, cy, cx - t1, cy);
                        g.DrawLine(tickPen, cx + t0, cy, cx + t1, cy);
                    }

                    // 3. Sleek rounded floating "DI Dive" AI pill riding beside the real cursor
                    string badgeText = string.IsNullOrEmpty(_aiCursorBadge) ? "DI Dive" : _aiCursorBadge;
                    using (Font pillFont = new Font("Segoe UI", 8.5f, System.Drawing.FontStyle.Bold))
                    {
                        int pillX = cx + ringR + 8;
                        int pillY = cy + ringR + 2;
                        if (pillX + 180 > Width) pillX = Math.Max(6, cx - 160);
                        if (pillY + 28 > Height) pillY = Math.Max(6, cy - ringR - 28);
                        DrawTag(g, pillFont, badgeText, pillX, pillY, accent);
                    }
                }
            }
        }

        private static void DrawTag(Graphics g, Font font, string text, int x, int y, Color accent)
        {
            SizeF sz = g.MeasureString(text, font);
            int w = (int)sz.Width + 16;
            int h = (int)sz.Height + 6;
            using (GraphicsPath rp = CreateRoundedRect(x, y, w, h, 9))
            using (SolidBrush bg = new SolidBrush(Color.FromArgb(255, 15, 23, 42)))
            using (Pen border = new Pen(accent, 1.6f))
            using (SolidBrush fg = new SolidBrush(Color.White))
            {
                g.FillPath(bg, rp);
                g.DrawPath(border, rp);
                g.DrawString(text, font, fg, x + 8, y + 3);
            }
        }
    }

    internal static class LayeredWindowHelper
    {
        public static GraphicsPath CreateRoundedRectF(float x, float y, float w, float h, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            if (w <= 0f || h <= 0f) return path;
            float maxR = Math.Min(w, h) * 0.5f;
            float r = Math.Max(0.5f, Math.Min(radius, maxR));
            float d = r * 2f;

            // True continuous 180-degree stadium caps when width == diameter (zero apex vertex seam)
            if (Math.Abs(d - w) < 0.05f && h >= w)
            {
                path.AddArc(x, y, w, w, 180f, 180f);
                path.AddArc(x, y + h - w, w, w, 0f, 180f);
                path.CloseFigure();
                return path;
            }

            path.AddArc(x, y, d, d, 180f, 90f);
            path.AddArc(x + w - d, y, d, d, 270f, 90f);
            path.AddArc(x + w - d, y + h - d, d, d, 0f, 90f);
            path.AddArc(x, y + h - d, d, d, 90f, 90f);
            path.CloseFigure();
            return path;
        }

        public static GraphicsPath CreateCalloutCardF(float x, float y, float w, float h, float radius, bool beakOnRight, float beakCenterY, float beakSize)
        {
            if (beakSize <= 0.1f)
            {
                return CreateRoundedRectF(x, y, w, h, radius);
            }
            GraphicsPath path = new GraphicsPath();
            float r = Math.Max(2f, Math.Min(radius, Math.Min(w, h) * 0.45f));
            float d = r * 2f;
            float minBeakY = y + r + beakSize + 1f;
            float maxBeakY = y + h - r - beakSize - 1f;
            float by = Math.Max(minBeakY, Math.Min(maxBeakY, beakCenterY));

            path.AddArc(x, y, d, d, 180f, 90f);
            path.AddArc(x + w - d, y, d, d, 270f, 90f);
            if (beakOnRight)
            {
                path.AddLine(x + w, y + r, x + w, by - beakSize);
                path.AddLine(x + w, by - beakSize, x + w + beakSize, by);
                path.AddLine(x + w + beakSize, by, x + w, by + beakSize);
                path.AddLine(x + w, by + beakSize, x + w, y + h - r);
            }
            path.AddArc(x + w - d, y + h - d, d, d, 0f, 90f);
            path.AddArc(x, y + h - d, d, d, 90f, 90f);
            if (!beakOnRight)
            {
                path.AddLine(x, y + h - r, x, by + beakSize);
                path.AddLine(x, by + beakSize, x - beakSize, by);
                path.AddLine(x - beakSize, by, x, by - beakSize);
                path.AddLine(x, by - beakSize, x, y + r);
            }
            path.CloseFigure();
            return path;
        }

        public static void CommitBitmap(IntPtr hwnd, Bitmap bmp, int screenX, int screenY, byte opacity)
        {
            if (hwnd == IntPtr.Zero || bmp == null) return;
            IntPtr screenDc = NativeWin32.GetDC(IntPtr.Zero);
            if (screenDc == IntPtr.Zero) return;
            IntPtr memDc = IntPtr.Zero;
            IntPtr hBitmap = IntPtr.Zero;
            IntPtr oldBitmap = IntPtr.Zero;
            try
            {
                memDc = NativeWin32.CreateCompatibleDC(screenDc);
                if (memDc == IntPtr.Zero) return;
                hBitmap = bmp.GetHbitmap(Color.FromArgb(0, 0, 0, 0));
                oldBitmap = NativeWin32.SelectObject(memDc, hBitmap);

                NativeWin32.SIZE size = new NativeWin32.SIZE(bmp.Width, bmp.Height);
                NativeWin32.POINT ptSrc = new NativeWin32.POINT { X = 0, Y = 0 };
                NativeWin32.POINT ptDst = new NativeWin32.POINT { X = screenX, Y = screenY };
                NativeWin32.BLENDFUNCTION blend = new NativeWin32.BLENDFUNCTION
                {
                    BlendOp = NativeWin32.AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = opacity,
                    AlphaFormat = NativeWin32.AC_SRC_ALPHA
                };

                NativeWin32.UpdateLayeredWindow(hwnd, screenDc, ref ptDst, ref size, memDc, ref ptSrc, 0, ref blend, NativeWin32.ULW_ALPHA);
            }
            finally
            {
                if (oldBitmap != IntPtr.Zero && memDc != IntPtr.Zero)
                {
                    NativeWin32.SelectObject(memDc, oldBitmap);
                }
                if (hBitmap != IntPtr.Zero)
                {
                    NativeWin32.DeleteObject(hBitmap);
                }
                if (memDc != IntPtr.Zero)
                {
                    NativeWin32.DeleteDC(memDc);
                }
                NativeWin32.ReleaseDC(IntPtr.Zero, screenDc);
            }
        }
    }

    internal sealed class DockHoverTipForm : Form
    {
        private const int WM_MOUSEACTIVATE = 0x0021;
        private const int MA_NOACTIVATE = 3;
        private const int TIP_SHADOW_PAD = 6;
        private const int TIP_BEAK_SIZE = 5;
        private const float TIP_RADIUS = 10f;

        private string _title = "";
        private string _subtitle = "";
        private Color _accent = Color.FromArgb(255, 56, 189, 248);
        private bool _beakOnRight = true;
        private int _cardWidth = 196;
        private int _cardHeight = 48;
        private float _beakLocalY = 24f;

        public DockHoverTipForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Width = 214;
            Height = 60;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeWin32.WS_EX_LAYERED | NativeWin32.WS_EX_TOOLWINDOW | NativeWin32.WS_EX_TOPMOST | NativeWin32.WS_EX_NOACTIVATE | NativeWin32.WS_EX_TRANSPARENT;
                return cp;
            }
        }

        protected override void OnPaintBackground(PaintEventArgs e) { }
        protected override void OnPaint(PaintEventArgs e) { }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_MOUSEACTIVATE)
            {
                m.Result = new IntPtr(MA_NOACTIVATE);
                return;
            }
            base.WndProc(ref m);
        }

        public void ShowTip(string title, string subtitle, Color accent, Rectangle capsuleScreenBounds, int btnScreenCenterY, string side)
        {
            _title = title ?? "";
            _subtitle = subtitle ?? "";
            _accent = accent;

            bool hasSub = !string.IsNullOrEmpty(_subtitle);
            int measuredCardW = 176;
            using (Bitmap tmp = new Bitmap(1, 1, PixelFormat.Format32bppArgb))
            using (Graphics g = Graphics.FromImage(tmp))
            using (Font fTitle = new Font("Segoe UI", 9.0f, FontStyle.Bold))
            using (Font fSub = new Font("Segoe UI", 7.8f, FontStyle.Regular))
            {
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                SizeF s1 = g.MeasureString(_title, fTitle);
                SizeF s2 = hasSub ? g.MeasureString(_subtitle, fSub) : SizeF.Empty;
                int maxTxt = (int)Math.Ceiling(Math.Max(s1.Width, s2.Width));
                measuredCardW = Math.Max(hasSub ? 148 : 84, Math.Min(320, maxTxt + (hasSub ? 28 : 24)));
            }

            _cardWidth = measuredCardW;
            _cardHeight = hasSub ? 48 : 30;
            int totalW = _cardWidth + (TIP_SHADOW_PAD * 2) + TIP_BEAK_SIZE;
            int totalH = _cardHeight + (TIP_SHADOW_PAD * 2);

            Rectangle area = Screen.FromRectangle(capsuleScreenBounds).WorkingArea;
            // Place tooltip to the right when dock is on left, or to the left when dock is on right
            bool placeRightOfDock = (side == "left");
            int tx = placeRightOfDock
                ? (capsuleScreenBounds.Right + 6 - TIP_SHADOW_PAD)
                : (capsuleScreenBounds.Left - 6 - (_cardWidth + TIP_SHADOW_PAD + TIP_BEAK_SIZE));

            if (placeRightOfDock && (tx + totalW > area.Right - 4))
            {
                placeRightOfDock = false;
                tx = capsuleScreenBounds.Left - 6 - (_cardWidth + TIP_SHADOW_PAD + TIP_BEAK_SIZE);
            }
            else if (!placeRightOfDock && (tx < area.Left + 4))
            {
                placeRightOfDock = true;
                tx = capsuleScreenBounds.Right + 6 - TIP_SHADOW_PAD;
            }

            _beakOnRight = !placeRightOfDock;

            int ty = btnScreenCenterY - (totalH / 2);
            ty = Math.Max(area.Top + 4, Math.Min(area.Bottom - totalH - 4, ty));
            _beakLocalY = (float)(btnScreenCenterY - ty);

            if (!IsHandleCreated)
            {
                IntPtr _h = Handle;
            }

            Width = totalW;
            Height = totalH;
            Location = new System.Drawing.Point(tx, ty);
            RenderLayered();

            if (!Visible)
            {
                NativeWin32.ShowWindow(Handle, NativeWin32.SW_SHOWNOACTIVATE);
                Visible = true;
            }
            NativeWin32.SetWindowPos(Handle, new IntPtr(-1), tx, ty, totalW, totalH, 0x0010);
        }

        public void HideTip()
        {
            if (Visible && IsHandleCreated)
            {
                NativeWin32.ShowWindow(Handle, NativeWin32.SW_HIDE);
                Visible = false;
            }
        }

        internal Bitmap PaintToBitmap()
        {
            int w = Math.Max(1, Width);
            int h = Math.Max(1, Height);
            Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.FromArgb(0, 0, 0, 0));
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;

                float cardX = _beakOnRight ? (float)TIP_SHADOW_PAD : (float)(TIP_SHADOW_PAD + TIP_BEAK_SIZE);
                float cardY = (float)TIP_SHADOW_PAD;
                float cardW = (float)_cardWidth;
                float cardH = (float)_cardHeight;

                bool hasSub = !string.IsNullOrEmpty(_subtitle);
                float cardRadius = hasSub ? TIP_RADIUS : 8.5f;
                float beakSz = hasSub ? (float)TIP_BEAK_SIZE : 4.0f;

                // Soft multi-layer ambient drop shadow
                int[] shadowAlphas = new int[] { 24, 15, 8, 4 };
                for (int i = 0; i < shadowAlphas.Length; i++)
                {
                    float grow = (float)(i + 1) * 1.15f;
                    using (GraphicsPath sp = LayeredWindowHelper.CreateRoundedRectF(cardX - grow, cardY - grow + 1.2f, cardW + grow * 2f, cardH + grow * 2f, cardRadius + grow))
                    using (SolidBrush sb = new SolidBrush(Color.FromArgb(shadowAlphas[i], 0, 0, 0)))
                    {
                        g.FillPath(sb, sp);
                    }
                }

                // Unified obsidian-glass callout card + seamless pointer beak + 1px neon-tinted specular border
                Color topRim = Color.FromArgb(
                    98,
                    (_accent.R * 3 + 255) / 4,
                    (_accent.G * 3 + 255) / 4,
                    (_accent.B * 3 + 255) / 4);
                Color botRim = Color.FromArgb(
                    44,
                    (_accent.R * 2 + 255) / 3,
                    (_accent.G * 2 + 255) / 3,
                    (_accent.B * 2 + 255) / 3);
                using (GraphicsPath cardPath = LayeredWindowHelper.CreateCalloutCardF(cardX, cardY, cardW, cardH, cardRadius, _beakOnRight, _beakLocalY, beakSz))
                using (LinearGradientBrush bgBr = new LinearGradientBrush(
                    new PointF(cardX, cardY),
                    new PointF(cardX, cardY + cardH),
                    Color.FromArgb(248, 17, 24, 39),
                    Color.FromArgb(250, 10, 14, 23)))
                using (LinearGradientBrush rimBr = new LinearGradientBrush(
                    new PointF(cardX, cardY),
                    new PointF(cardX, cardY + cardH),
                    topRim,
                    botRim))
                using (Pen borderPen = new Pen(rimBr, 0.95f))
                {
                    g.FillPath(bgBr, cardPath);
                    g.DrawPath(borderPen, cardPath);
                }

                using (Font fTitle = new Font("Segoe UI", 8.8f, FontStyle.Bold))
                using (Font fSub = new Font("Segoe UI", 7.8f, FontStyle.Regular))
                using (SolidBrush brTitle = new SolidBrush(Color.FromArgb(255, 248, 250, 252)))
                using (SolidBrush brSub = new SolidBrush(Color.FromArgb(255, 148, 163, 184)))
                {
                    float textX = cardX + (hasSub ? 13f : 11.5f);
                    if (!hasSub)
                    {
                        g.DrawString(_title, fTitle, brTitle, new PointF(textX, cardY + 6.8f));
                    }
                    else
                    {
                        g.DrawString(_title, fTitle, brTitle, new PointF(textX, cardY + 6.5f));
                        g.DrawString(_subtitle, fSub, brSub, new PointF(textX, cardY + 25.0f));
                    }
                }
            }
            return bmp;
        }

        private void RenderLayered()
        {
            if (!IsHandleCreated || IsDisposed || Width <= 0 || Height <= 0) return;
            using (Bitmap bmp = PaintToBitmap())
            {
                LayeredWindowHelper.CommitBitmap(Handle, bmp, Left, Top, 255);
            }
        }
    }

    internal sealed class CompanionDockForm : Form
    {
        private const int WM_MOUSEACTIVATE = 0x0021;
        private const int MA_NOACTIVATE = 3;
        private const int SHADOW_PAD = 7;
        private const int CAPSULE_WIDTH = 46;
        private const int CAPSULE_EXPANDED_HEIGHT = 254;
        private const int CAPSULE_COLLAPSED_HEIGHT = 82;
        private const float CAPSULE_RADIUS = 23f;

        private readonly Action<string, Dictionary<string, object>> _onAction;
        private readonly System.Windows.Forms.Timer _trackTimer = new System.Windows.Forms.Timer();
        private readonly System.Windows.Forms.Timer _glowTimer = new System.Windows.Forms.Timer();
        private readonly DockHoverTipForm _hoverTip = new DockHoverTipForm();
        private bool _enabled = false;
        private bool _alwaysVisible = false;
        private bool _collapsed = false;
        private bool _customPosition = false;
        private int _customX = 0;
        private int _customY = 0;
        private bool _dragPotential = false;
        private bool _isDragging = false;
        private System.Drawing.Point _dragMouseDownScreen;
        private System.Drawing.Point _dragFormStart;
        private long _lastHeaderClickMs = 0;

        private string _targetHost = "auto";
        private string _attachedHost = "";
        private string _attachedTitle = "";
        private string _side = "right";
        private string _mode = "auto";
        private string _voiceState = "idle";
        private string _voiceHint = "";
        private bool _paused = false;
        private bool _killSwitch = false;
        private int _hoverIndex = -1;
        private bool _isDockHovered = false;
        private float _glowPhaseDeg = 25f;
        private float _glowIntensity = 0f;
        private float _powerPulse = 0f;
        // 0: Brand (Di monogram), 1: Power, 2: Hero Voice Mic, 3: Mode Sliders, 4: Settings 2x2 Bento Grid, 5: Petite Minimize/Expand Pill
        private readonly Rectangle[] _btnRects = new Rectangle[6];

        private int CurrentCapsuleHeight
        {
            get { return _collapsed ? CAPSULE_COLLAPSED_HEIGHT : CAPSULE_EXPANDED_HEIGHT; }
        }

        public CompanionDockForm(Action<string, Dictionary<string, object>> onAction)
        {
            _onAction = onAction;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Width = CAPSULE_WIDTH + (SHADOW_PAD * 2);
            Height = CAPSULE_EXPANDED_HEIGHT + (SHADOW_PAD * 2);
            Cursor = Cursors.Hand;

            RebuildButtonRects();

            _glowTimer.Interval = 36;
            _glowTimer.Tick += delegate
            {
                bool activeGlow = _isDockHovered || _voiceState == "listening" || _voiceState == "working";
                if (activeGlow)
                {
                    _glowIntensity = Math.Min(1.0f, _glowIntensity + 0.22f);
                }
                else
                {
                    _glowIntensity = Math.Max(0.0f, _glowIntensity - 0.14f);
                }

                if (_glowIntensity > 0.005f)
                {
                    _glowPhaseDeg = (_glowPhaseDeg + 7.0f) % 360.0f;
                }

                if (_powerPulse > 0.005f)
                {
                    _powerPulse = Math.Max(0.0f, _powerPulse - 0.085f);
                }
                else
                {
                    _powerPulse = 0.0f;
                }

                if (Visible)
                {
                    RenderLayered();
                }

                if (!activeGlow && _glowIntensity <= 0.005f && _powerPulse <= 0.005f)
                {
                    _glowIntensity = 0.0f;
                    _powerPulse = 0.0f;
                    _glowTimer.Stop();
                }
            };

            _trackTimer.Interval = 180;
            _trackTimer.Tick += delegate
            {
                if (_isDragging) return;
                UpdateDockPosition();
                if ((_hoverIndex != -1 || _isDockHovered) && (!Visible || !Bounds.Contains(System.Windows.Forms.Cursor.Position)))
                {
                    _hoverIndex = -1;
                    _isDockHovered = false;
                    _hoverTip.HideTip();
                    EnsureGlowTimerState();
                    if (Visible) RenderLayered();
                }
            };
        }

        private void EnsureGlowTimerState()
        {
            bool shouldRun = Visible && _enabled && (
                _isDockHovered ||
                _voiceState == "listening" ||
                _voiceState == "working" ||
                _glowIntensity > 0.005f ||
                _powerPulse > 0.005f);
            if (shouldRun && !_glowTimer.Enabled)
            {
                _glowTimer.Start();
            }
            else if (!shouldRun && _glowTimer.Enabled)
            {
                _glowTimer.Stop();
            }
        }

        private void RebuildButtonRects()
        {
            int bx = SHADOW_PAD + 6;
            int miniX = SHADOW_PAD + 9; // Centered 28px petite pill inside 46px stadium
            if (_collapsed)
            {
                _btnRects[0] = new Rectangle(bx, SHADOW_PAD + 9, 34, 34);
                _btnRects[1] = Rectangle.Empty;
                _btnRects[2] = Rectangle.Empty;
                _btnRects[3] = Rectangle.Empty;
                _btnRects[4] = Rectangle.Empty;
                _btnRects[5] = new Rectangle(miniX, SHADOW_PAD + 53, 28, 20);
            }
            else
            {
                // 46x254 capsule: 5x 34x34 main icons (8px gap) + 18px hairline divider + petite 28x20 minimize pill in bottom cap
                _btnRects[0] = new Rectangle(bx, SHADOW_PAD + 12, 34, 34);
                _btnRects[1] = new Rectangle(bx, SHADOW_PAD + 54, 34, 34);
                _btnRects[2] = new Rectangle(bx, SHADOW_PAD + 96, 34, 34);
                _btnRects[3] = new Rectangle(bx, SHADOW_PAD + 138, 34, 34);
                _btnRects[4] = new Rectangle(bx, SHADOW_PAD + 180, 34, 34);
                _btnRects[5] = new Rectangle(miniX, SHADOW_PAD + 226, 28, 20);
            }
        }

        private void ApplyLayout()
        {
            int targetW = CAPSULE_WIDTH + (SHADOW_PAD * 2);
            int targetH = CurrentCapsuleHeight + (SHADOW_PAD * 2);
            RebuildButtonRects();
            bool sizeChanged = (Width != targetW || Height != targetH);
            if (sizeChanged)
            {
                Width = targetW;
                Height = targetH;
                Rectangle area = Screen.FromRectangle(Bounds).WorkingArea;
                if (Top + Height > area.Bottom - 4)
                {
                    int clampedY = Math.Max(area.Top + 4, area.Bottom - Height - 4);
                    Top = clampedY;
                    if (_customPosition) _customY = clampedY;
                }
            }
            _hoverIndex = -1;
            _hoverTip.HideTip();
            if (_enabled && !_isDragging && IsHandleCreated)
            {
                UpdateDockPosition();
            }
            if (Visible && IsHandleCreated)
            {
                RenderLayered();
                if (sizeChanged)
                {
                    NativeWin32.SetWindowPos(Handle, new IntPtr(-1), Left, Top, Width, Height, 0x0010);
                }
            }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeWin32.WS_EX_LAYERED | NativeWin32.WS_EX_TOOLWINDOW | NativeWin32.WS_EX_TOPMOST | NativeWin32.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override void OnPaintBackground(PaintEventArgs e) { }
        protected override void OnPaint(PaintEventArgs e) { }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            RenderLayered();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_MOUSEACTIVATE)
            {
                m.Result = new IntPtr(MA_NOACTIVATE);
                return;
            }
            base.WndProc(ref m);
        }

        public void Configure(bool visible, string host, string side, string mode, bool paused, bool killSwitch, bool alwaysVisible, bool? collapsed = null, bool? customPosition = null, int? customX = null, int? customY = null)
        {
            if (!string.IsNullOrEmpty(host)) _targetHost = host.Trim().ToLowerInvariant();
            if (side == "left" || side == "right") _side = side;
            if (!string.IsNullOrEmpty(mode)) _mode = mode.Trim().ToLowerInvariant();
            if (collapsed.HasValue) _collapsed = collapsed.Value;
            if (customPosition.HasValue) _customPosition = customPosition.Value;
            if (customX.HasValue) _customX = customX.Value;
            if (customY.HasValue) _customY = customY.Value;
            _paused = paused;
            _killSwitch = killSwitch;
            _alwaysVisible = alwaysVisible;
            _enabled = visible;

            ApplyLayout();

            if (_enabled)
            {
                if (!_trackTimer.Enabled) _trackTimer.Start();
                UpdateDockPosition();
                EnsureGlowTimerState();
                RenderLayered();
            }
            else
            {
                _trackTimer.Stop();
                _glowTimer.Stop();
                _isDockHovered = false;
                _glowIntensity = 0f;
                _powerPulse = 0f;
                _hoverIndex = -1;
                _hoverTip.HideTip();
                if (Visible)
                {
                    NativeWin32.ShowWindow(Handle, NativeWin32.SW_HIDE);
                    Visible = false;
                }
            }
        }

        public void SyncSafety(bool paused, bool killSwitch, string mode)
        {
            bool powerChanged = (_paused != paused || _killSwitch != killSwitch);
            _paused = paused;
            _killSwitch = killSwitch;
            if (!string.IsNullOrEmpty(mode)) _mode = mode.Trim().ToLowerInvariant();
            if (powerChanged && Visible)
            {
                _powerPulse = 1.0f;
                EnsureGlowTimerState();
            }
            if (_hoverIndex != -1 && Visible) RefreshHoverTip();
            if (Visible) RenderLayered();
        }

        public void SyncVoiceState(string voiceState, string voiceHint)
        {
            if (!string.IsNullOrEmpty(voiceState)) _voiceState = voiceState.Trim().ToLowerInvariant();
            _voiceHint = voiceHint ?? "";
            EnsureGlowTimerState();
            if (_hoverIndex != -1 && Visible) RefreshHoverTip();
            if (Visible) RenderLayered();
        }

        public Dictionary<string, object> GetState()
        {
            return new Dictionary<string, object>
            {
                { "visible", _enabled && Visible },
                { "enabled", _enabled },
                { "collapsed", _collapsed },
                { "customPosition", _customPosition },
                { "host", _targetHost },
                { "attachedHost", _attachedHost },
                { "attachedTitle", _attachedTitle },
                { "side", _side },
                { "mode", _mode },
                { "voiceState", _voiceState },
                { "paused", _paused },
                { "killSwitch", _killSwitch },
                { "alwaysVisible", _alwaysVisible },
                { "bounds", new Dictionary<string, object>
                    {
                        { "x", Left + SHADOW_PAD },
                        { "y", Top + SHADOW_PAD },
                        { "width", CAPSULE_WIDTH },
                        { "height", CurrentCapsuleHeight }
                    }
                }
            };
        }

        private static string ClassifyHostWindow(string procName, string title)
        {
            string p = (procName ?? "").ToLowerInvariant();
            string t = (title ?? "").ToLowerInvariant();
            if (p.Contains("antigravity") || t.Contains("antigravity")) return "antigravity";
            if (p.Contains("claude") || t.Contains("claude")) return "claude";
            if (p.Contains("chatgpt") || p.Contains("codex") || t.Contains("chatgpt") || t.Contains("codex")) return "codex";
            if (p.Contains("deepseek") || p == "dsh" || t.Contains("deepseek")) return "deepseek";
            if (p == "windsurf" || t.Contains("windsurf")) return "windsurf";
            if (p == "code" || t.Contains("visual studio code")) return "vscode";
            return "";
        }

        private bool HostMatchesTarget(string hostId)
        {
            if (string.IsNullOrEmpty(hostId)) return false;
            if (_targetHost == "auto" || _targetHost == "all")
            {
                return hostId == "antigravity" || hostId == "claude" || hostId == "codex" || hostId == "deepseek";
            }
            if (_targetHost == "claude-code" || _targetHost == "claude-desktop") return hostId == "claude";
            if (_targetHost == "codex-cli") return hostId == "codex";
            if (_targetHost == "deepseek-harness") return hostId == "deepseek";
            return hostId == _targetHost;
        }

        private void UpdateDockPosition()
        {
            if (!_enabled || IsDisposed || _isDragging) return;

            IntPtr tipHandle = _hoverTip.IsHandleCreated ? _hoverTip.Handle : IntPtr.Zero;
            IntPtr targetHwnd = IntPtr.Zero;
            string matchedHost = "";
            string matchedTitle = "";

            IntPtr fg = NativeWin32.GetForegroundWindow();
            if (fg != IntPtr.Zero && fg != Handle && fg != tipHandle && NativeWin32.IsWindowVisible(fg) && !NativeWin32.IsIconic(fg))
            {
                string fgTitle = ReadWindowTitle(fg);
                string fgProc = ReadProcessName(fg);
                string fgHost = ClassifyHostWindow(fgProc, fgTitle);
                if (HostMatchesTarget(fgHost))
                {
                    targetHwnd = fg;
                    matchedHost = fgHost;
                    matchedTitle = fgTitle;
                }
            }

            if (targetHwnd == IntPtr.Zero)
            {
                NativeWin32.EnumWindows(delegate(IntPtr h, IntPtr lp)
                {
                    if (h == Handle || h == tipHandle || !NativeWin32.IsWindowVisible(h) || NativeWin32.IsIconic(h)) return true;
                    string t = ReadWindowTitle(h);
                    if (string.IsNullOrEmpty(t)) return true;
                    string p = ReadProcessName(h);
                    string hid = ClassifyHostWindow(p, t);
                    if (HostMatchesTarget(hid))
                    {
                        targetHwnd = h;
                        matchedHost = hid;
                        matchedTitle = t;
                        return false;
                    }
                    return true;
                }, IntPtr.Zero);
            }

            if (targetHwnd == IntPtr.Zero && !_alwaysVisible && !_customPosition)
            {
                _attachedHost = "";
                _attachedTitle = "";
                _hoverIndex = -1;
                _isDockHovered = false;
                _glowIntensity = 0f;
                _glowTimer.Stop();
                _hoverTip.HideTip();
                if (Visible)
                {
                    NativeWin32.ShowWindow(Handle, NativeWin32.SW_HIDE);
                    Visible = false;
                }
                return;
            }

            Rectangle area;
            int nx, ny;
            if (_customPosition)
            {
                area = Screen.FromPoint(new System.Drawing.Point(_customX, _customY)).WorkingArea;
                nx = Math.Max(area.Left + 4 - SHADOW_PAD, Math.Min(area.Right - Width - 4 + SHADOW_PAD, _customX));
                ny = Math.Max(area.Top + 4 - SHADOW_PAD, Math.Min(area.Bottom - Height - 4 + SHADOW_PAD, _customY));
                _side = (nx + Width / 2 < area.Left + area.Width / 2) ? "left" : "right";
            }
            else if (targetHwnd != IntPtr.Zero)
            {
                NativeWin32.RECT rc;
                NativeWin32.GetWindowRect(targetHwnd, out rc);
                Rectangle winRect = new Rectangle(rc.Left, rc.Top, Math.Max(100, rc.Right - rc.Left), Math.Max(100, rc.Bottom - rc.Top));
                area = Screen.FromRectangle(winRect).WorkingArea;

                if (_side == "left")
                {
                    nx = winRect.Left - CAPSULE_WIDTH - 8 - SHADOW_PAD;
                    if (nx + SHADOW_PAD < area.Left + 4) nx = area.Left + 10 - SHADOW_PAD;
                }
                else
                {
                    nx = winRect.Right + 8 - SHADOW_PAD;
                    if (nx + SHADOW_PAD + CAPSULE_WIDTH > area.Right - 4) nx = area.Right - CAPSULE_WIDTH - 10 - SHADOW_PAD;
                }
                ny = winRect.Top + (winRect.Height - Height) / 2;
                int minY = area.Top + 56;
                int maxY = Math.Max(minY, area.Bottom - Height - 56);
                ny = Math.Max(minY, Math.Min(maxY, ny));
            }
            else
            {
                area = Screen.PrimaryScreen.WorkingArea;
                nx = _side == "left" ? (area.Left + 10 - SHADOW_PAD) : (area.Right - CAPSULE_WIDTH - 10 - SHADOW_PAD);
                ny = area.Top + (area.Height - Height) / 2;
            }

            bool hostChanged = (_attachedHost != matchedHost);
            bool posChanged = (Left != nx || Top != ny);
            _attachedHost = matchedHost;
            _attachedTitle = matchedTitle;
            if (posChanged)
            {
                Location = new System.Drawing.Point(nx, ny);
            }
            if (!Visible)
            {
                RenderLayered();
                NativeWin32.ShowWindow(Handle, NativeWin32.SW_SHOWNOACTIVATE);
                Visible = true;
            }
            else if (hostChanged || posChanged)
            {
                RenderLayered();
            }
            NativeWin32.SetWindowPos(Handle, new IntPtr(-1), nx, ny, Width, Height, 0x0010);
        }

        private static string ReadWindowTitle(IntPtr hwnd)
        {
            int len = NativeWin32.GetWindowTextLength(hwnd);
            if (len <= 0) return "";
            StringBuilder sb = new StringBuilder(len + 2);
            NativeWin32.GetWindowText(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        private static string ReadProcessName(IntPtr hwnd)
        {
            try
            {
                uint pid;
                NativeWin32.GetWindowThreadProcessId(hwnd, out pid);
                if (pid == 0) return "";
                return Process.GetProcessById((int)pid).ProcessName;
            }
            catch { return ""; }
        }

        private Color HostAccentColor()
        {
            string h = string.IsNullOrEmpty(_attachedHost) ? _targetHost : _attachedHost;
            if (h.Contains("claude")) return Color.FromArgb(255, 245, 158, 11);
            if (h.Contains("codex")) return Color.FromArgb(255, 16, 185, 129);
            if (h.Contains("deepseek")) return Color.FromArgb(255, 129, 140, 248);
            return Color.FromArgb(255, 56, 189, 248);
        }

        private string HostDisplayName()
        {
            string h = string.IsNullOrEmpty(_attachedHost) ? _targetHost : _attachedHost;
            if (h.Contains("antigravity")) return "Antigravity";
            if (h.Contains("claude")) return "Claude Code";
            if (h.Contains("codex")) return "OpenAI Codex";
            if (h.Contains("deepseek")) return "DeepSeek Harness";
            if (h.Contains("vscode")) return "VS Code";
            if (h.Contains("windsurf")) return "Windsurf";
            return "Active AI Host";
        }

        private void RefreshHoverTip()
        {
            if (_isDragging || _hoverIndex < 0 || _hoverIndex >= _btnRects.Length || _btnRects[_hoverIndex].IsEmpty || !Visible)
            {
                _hoverTip.HideTip();
                return;
            }

            Color accent = HostAccentColor();
            string title = "";
            // Clean minimalist title-only sidebar hover cards (no verbose instructional subtext).
            string sub = "";

            if (_hoverIndex == 0)
            {
                title = "DI Dive · " + HostDisplayName();
            }
            else if (_hoverIndex == 1)
            {
                if (_killSwitch || _paused)
                {
                    title = "Power · Off";
                    accent = Color.FromArgb(255, 239, 68, 68);
                }
                else
                {
                    title = "Power · Active";
                    accent = Color.FromArgb(255, 34, 197, 94);
                }
            }
            else if (_hoverIndex == 2)
            {
                if (_voiceState == "listening")
                {
                    title = "Listening…";
                    accent = Color.FromArgb(255, 239, 68, 68);
                }
                else if (_voiceState == "working")
                {
                    title = "Executing Command…";
                    accent = Color.FromArgb(255, 245, 158, 11);
                }
                else
                {
                    title = "Voice Command";
                }
            }
            else if (_hoverIndex == 3)
            {
                if (_mode == "ask")
                {
                    title = "Ask Mode";
                    accent = Color.FromArgb(255, 245, 158, 11);
                }
                else if (_mode == "read_only")
                {
                    title = "Read-Only Mode";
                }
                else
                {
                    title = "Auto Mode";
                }
            }
            else if (_hoverIndex == 4)
            {
                title = "Settings & Hosts";
            }
            else if (_hoverIndex == 5)
            {
                title = _collapsed ? "Expand Sidebar" : "Minimize Sidebar";
            }

            Rectangle capsuleBounds = new Rectangle(Left + SHADOW_PAD, Top + SHADOW_PAD, CAPSULE_WIDTH, CurrentCapsuleHeight);
            Rectangle btn = _btnRects[_hoverIndex];
            int btnScreenCenterY = Top + btn.Top + (btn.Height / 2);
            _hoverTip.ShowTip(title, sub, accent, capsuleBounds, btnScreenCenterY, _side);
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left)
            {
                _dragPotential = true;
                _isDragging = false;
                _dragMouseDownScreen = System.Windows.Forms.Cursor.Position;
                _dragFormStart = Location;
                Capture = true;
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (_dragPotential)
            {
                System.Drawing.Point cur = System.Windows.Forms.Cursor.Position;
                int dx = cur.X - _dragMouseDownScreen.X;
                int dy = cur.Y - _dragMouseDownScreen.Y;
                if (!_isDragging && (Math.Abs(dx) > 5 || Math.Abs(dy) > 5))
                {
                    _isDragging = true;
                    _hoverIndex = -1;
                    _hoverTip.HideTip();
                    Cursor = Cursors.SizeAll;
                    RenderLayered();
                }
                if (_isDragging)
                {
                    Rectangle area = Screen.FromPoint(cur).WorkingArea;
                    int nx = Math.Max(area.Left + 4 - SHADOW_PAD, Math.Min(area.Right - Width - 4 + SHADOW_PAD, _dragFormStart.X + dx));
                    int ny = Math.Max(area.Top + 4 - SHADOW_PAD, Math.Min(area.Bottom - Height - 4 + SHADOW_PAD, _dragFormStart.Y + dy));
                    Location = new System.Drawing.Point(nx, ny);
                    NativeWin32.SetWindowPos(Handle, new IntPtr(-1), nx, ny, Width, Height, 0x0010);
                    return;
                }
            }

            bool prevDockHovered = _isDockHovered;
            _isDockHovered = true;
            if (!prevDockHovered)
            {
                if (_glowIntensity < 0.25f) _glowIntensity = 0.25f;
                EnsureGlowTimerState();
            }

            int idx = -1;
            for (int i = 0; i < _btnRects.Length; i++)
            {
                if (!_btnRects[i].IsEmpty && _btnRects[i].Contains(e.Location)) { idx = i; break; }
            }
            if (idx != _hoverIndex || !prevDockHovered)
            {
                _hoverIndex = idx;
                RefreshHoverTip();
                RenderLayered();
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (!_isDragging && (_hoverIndex != -1 || _isDockHovered))
            {
                _hoverIndex = -1;
                _isDockHovered = false;
                _hoverTip.HideTip();
                EnsureGlowTimerState();
                RenderLayered();
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button == MouseButtons.Right)
            {
                _customPosition = false;
                _side = _side == "right" ? "left" : "right";
                UpdateDockPosition();
                RefreshHoverTip();
                RenderLayered();
                _onAction("dock_side", new Dictionary<string, object> { { "side", _side }, { "customPosition", false } });
                return;
            }
            if (e.Button != MouseButtons.Left) return;

            bool wasDragging = _isDragging;
            _dragPotential = false;
            _isDragging = false;
            Capture = false;
            Cursor = Cursors.Hand;

            if (wasDragging)
            {
                _customPosition = true;
                _customX = Left;
                _customY = Top;
                Rectangle area = Screen.FromRectangle(Bounds).WorkingArea;
                _side = (Left + Width / 2 < area.Left + area.Width / 2) ? "left" : "right";
                RenderLayered();
                _onAction("dock_move", new Dictionary<string, object>
                {
                    { "x", Left },
                    { "y", Top },
                    { "side", _side },
                    { "customPosition", true }
                });
                return;
            }

            int idx = -1;
            for (int i = 0; i < _btnRects.Length; i++)
            {
                if (!_btnRects[i].IsEmpty && _btnRects[i].Contains(e.Location)) { idx = i; break; }
            }

            if (idx == 5)
            {
                _collapsed = !_collapsed;
                ApplyLayout();
                _onAction("dock_collapse", new Dictionary<string, object> { { "collapsed", _collapsed } });
            }
            else if (idx == 0)
            {
                long nowMs = Environment.TickCount;
                if (_customPosition && Math.Abs(nowMs - _lastHeaderClickMs) < 420)
                {
                    _lastHeaderClickMs = 0;
                    _customPosition = false;
                    UpdateDockPosition();
                    _onAction("dock_move", new Dictionary<string, object> { { "customPosition", false }, { "side", _side } });
                }
                else
                {
                    _lastHeaderClickMs = nowMs;
                    _onAction("open_setup", new Dictionary<string, object> { { "host", _attachedHost } });
                }
            }
            else if (idx == 1)
            {
                bool turningOn = _killSwitch || _paused;
                _powerPulse = 1.0f;
                EnsureGlowTimerState();
                RenderLayered();
                _onAction("toggle_power", new Dictionary<string, object> { { "enable", turningOn } });
            }
            else if (idx == 2)
            {
                _onAction("voice_toggle", new Dictionary<string, object> { { "host", _attachedHost } });
            }
            else if (idx == 3)
            {
                string next = _mode == "auto" ? "ask" : (_mode == "ask" ? "read_only" : "auto");
                _mode = next;
                RefreshHoverTip();
                RenderLayered();
                _onAction("set_mode", new Dictionary<string, object> { { "mode", next } });
            }
            else if (idx == 4)
            {
                _onAction("open_setup", new Dictionary<string, object> { { "host", _attachedHost } });
            }
        }

        internal Bitmap PaintToBitmap()
        {
            int w = Math.Max(1, Width);
            int h = Math.Max(1, Height);
            Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.FromArgb(0, 0, 0, 0));
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;

                Color accent = HostAccentColor();
                bool isRec = (_voiceState == "listening");
                bool isWork = (_voiceState == "working");
                bool isOff = (_killSwitch || _paused);

                Color statusDotColor = _killSwitch
                    ? Color.FromArgb(255, 239, 68, 68)
                    : ((_paused || isWork)
                        ? Color.FromArgb(255, 245, 158, 11)
                        : (isRec ? Color.FromArgb(255, 239, 68, 68) : Color.FromArgb(255, 34, 197, 94)));

                float cx0 = (float)SHADOW_PAD;
                float cy0 = (float)SHADOW_PAD;
                float cw = (float)CAPSULE_WIDTH;
                float ch = (float)CurrentCapsuleHeight;

                float effectiveGlow = (isRec || isWork)
                    ? Math.Max(0.88f, _glowIntensity)
                    : (_isDockHovered ? Math.Max(0.85f, _glowIntensity) : _glowIntensity);

                // 1. Soft multi-layer ambient drop shadow around the 46px full-stadium capsule
                int[] shadowAlphas = new int[] { 28, 18, 10, 4 };
                for (int i = 0; i < shadowAlphas.Length; i++)
                {
                    float grow = (float)(i + 1) * 1.15f;
                    using (GraphicsPath sp = LayeredWindowHelper.CreateRoundedRectF(cx0 - grow, cy0 - grow + 1.2f, cw + grow * 2f, ch + grow * 2f, CAPSULE_RADIUS + grow))
                    using (SolidBrush sb = new SolidBrush(Color.FromArgb(shadowAlphas[i], 0, 0, 0)))
                    {
                        g.FillPath(sb, sp);
                    }
                }

                // 1b. Hover-Activated & Voice-Active Soft 3-Pass PerPixelAlpha Neon Outer Aura (+1.0px / +2.5px / +4.5px)
                if (effectiveGlow > 0.01f)
                {
                    Color n1;
                    Color n2;
                    Color n3;
                    GetNeonPerimeterPalette(isRec, isWork, out n1, out n2, out n3);

                    float[] auraOffsets = new float[] { 1.0f, 2.5f, 4.5f };
                    int[] auraBaseAlphas = new int[] { 48, 24, 10 };
                    float[] auraWidths = new float[] { 1.35f, 1.85f, 2.4f };
                    RectangleF gradBox = new RectangleF(cx0 - 12f, cy0 - 12f, cw + 24f, ch + 24f);

                    for (int i = 0; i < auraOffsets.Length; i++)
                    {
                        int a = Math.Max(1, Math.Min(255, (int)Math.Round(auraBaseAlphas[i] * effectiveGlow)));
                        float off = auraOffsets[i];
                        using (GraphicsPath ap = LayeredWindowHelper.CreateRoundedRectF(cx0 - off, cy0 - off, cw + off * 2f, ch + off * 2f, CAPSULE_RADIUS + off))
                        using (LinearGradientBrush auraBr = CreateRotatingNeonBrush(gradBox, n1, n2, n3, a, _glowPhaseDeg))
                        using (Pen auraPen = new Pen(auraBr, auraWidths[i]))
                        {
                            g.DrawPath(auraPen, ap);
                        }
                    }
                }

                // 2. Multi-stop obsidian-glass stadium capsule (#121928 -> #0B101A -> #070B12)
                using (GraphicsPath bgPath = LayeredWindowHelper.CreateRoundedRectF(cx0, cy0, cw, ch, CAPSULE_RADIUS))
                using (LinearGradientBrush bgBrush = new LinearGradientBrush(
                    new PointF(cx0, cy0),
                    new PointF(cx0, cy0 + ch),
                    Color.FromArgb(246, 18, 25, 40),
                    Color.FromArgb(250, 7, 11, 18)))
                {
                    ColorBlend blend = new ColorBlend(3);
                    blend.Colors = new Color[]
                    {
                        Color.FromArgb(246, 18, 25, 40),
                        Color.FromArgb(248, 11, 16, 26),
                        Color.FromArgb(250, 7, 11, 18)
                    };
                    blend.Positions = new float[] { 0f, 0.45f, 1f };
                    bgBrush.InterpolationColors = blend;
                    g.FillPath(bgBrush, bgPath);
                }

                // 3. Ultra-Thin Razor Hairline Outer Border (0.9f pen: quiet rgba(255,255,255,0.10) at rest -> traveling neon rim on hover/voice)
                using (GraphicsPath borderPath = LayeredWindowHelper.CreateRoundedRectF(cx0 + 0.45f, cy0 + 0.45f, cw - 0.9f, ch - 0.9f, (cw - 0.9f) * 0.5f))
                {
                    if (_isDragging)
                    {
                        using (Pen dragPen = new Pen(Color.FromArgb(190, accent.R, accent.G, accent.B), 0.95f))
                        {
                            g.DrawPath(dragPen, borderPath);
                        }
                    }
                    else
                    {
                        // Base quiet razor hairline
                        int baseTopA = (int)Math.Round(28 * (1.0f - 0.55f * effectiveGlow));
                        int baseBotA = (int)Math.Round(18 * (1.0f - 0.55f * effectiveGlow));
                        if (baseTopA > 1)
                        {
                            using (LinearGradientBrush quietGrad = new LinearGradientBrush(
                                new PointF(cx0, cy0),
                                new PointF(cx0, cy0 + ch),
                                Color.FromArgb(baseTopA, 255, 255, 255),
                                Color.FromArgb(baseBotA, 255, 255, 255)))
                            using (Pen quietPen = new Pen(quietGrad, 0.88f))
                            {
                                g.DrawPath(quietPen, borderPath);
                            }
                        }

                        // Traveling neon razor hairline overlay when hovered or voice active
                        if (effectiveGlow > 0.01f)
                        {
                            Color n1;
                            Color n2;
                            Color n3;
                            GetNeonPerimeterPalette(isRec, isWork, out n1, out n2, out n3);
                            int rimAlpha = Math.Max(1, Math.Min(235, (int)Math.Round(215 * effectiveGlow)));
                            RectangleF rimBox = new RectangleF(cx0 - 10f, cy0 - 10f, cw + 20f, ch + 20f);
                            using (LinearGradientBrush neonRimBr = CreateRotatingNeonBrush(rimBox, n1, n2, n3, rimAlpha, _glowPhaseDeg))
                            using (Pen neonRimPen = new Pen(neonRimBr, 0.9f))
                            {
                                g.DrawPath(neonRimPen, borderPath);
                            }
                        }
                    }
                }

                // Slot 0: Geometric "Di" vector monogram where the dot of the "i" IS the glowing status LED
                DrawBrandMonogramSlot(g, _btnRects[0], statusDotColor, _hoverIndex == 0 || _isDragging);

                if (!_collapsed)
                {
                    // Slot 1: Minimalist Power glyph with luminous center-top stem + indicator dot + toggle glow pulse
                    DrawPowerSlot(g, _btnRects[1], isOff, _hoverIndex == 1, _powerPulse);

                    // Slot 2: Hero Studio Microphone inside circular translucent cyan/coral/amber halo
                    DrawHeroVoiceSlot(g, _btnRects[2], isRec, isWork, _hoverIndex == 2);

                    // Slot 3: 2-row Horizontal Tuning Sliders with glowing jewel knob dots
                    DrawModeSlidersSlot(g, _btnRects[3], _mode, _hoverIndex == 3);

                    // Slot 4: 2x2 Rounded-Square Bento Grid with tiny ruby-neon micro-glow dots
                    DrawSettingsBentoSlot(g, _btnRects[4], _hoverIndex == 4);

                    // Subtle centered 18px hairline divider above petite Minimize pill
                    using (Pen divPen = new Pen(Color.FromArgb(24, 255, 255, 255), 0.9f))
                    {
                        float divY = cy0 + 221.5f;
                        g.DrawLine(divPen, cx0 + 14f, divY, cx0 + 32f, divY);
                    }

                    // Slot 5: Petite bottom Minimize chevron pill
                    DrawPetiteCollapseToggleSlot(g, _btnRects[5], false, _side, _hoverIndex == 5);
                }
                else
                {
                    // Subtle centered 18px hairline divider in collapsed mini-pill
                    using (Pen divPen = new Pen(Color.FromArgb(24, 255, 255, 255), 0.9f))
                    {
                        float divY = cy0 + 47.5f;
                        g.DrawLine(divPen, cx0 + 14f, divY, cx0 + 32f, divY);
                    }

                    // Slot 5: Petite Expand chevron pill
                    DrawPetiteCollapseToggleSlot(g, _btnRects[5], true, _side, _hoverIndex == 5);
                }
            }
            return bmp;
        }

        private static void GetNeonPerimeterPalette(bool isRec, bool isWork, out Color c1, out Color c2, out Color c3)
        {
            if (isRec)
            {
                c1 = Color.FromArgb(255, 251, 113, 133); // #FB7185 coral-rose
                c2 = Color.FromArgb(255, 239, 68, 68);   // #EF4444 ruby-red
                c3 = Color.FromArgb(255, 249, 115, 22);  // #F97316 warm orange
            }
            else if (isWork)
            {
                c1 = Color.FromArgb(255, 245, 158, 11);  // #F59E0B amber
                c2 = Color.FromArgb(255, 56, 189, 248);  // #38BDF8 sky-cyan
                c3 = Color.FromArgb(255, 251, 191, 36);  // #FBBF24 warm gold
            }
            else
            {
                c1 = Color.FromArgb(255, 56, 189, 248);  // #38BDF8 electric sky-cyan
                c2 = Color.FromArgb(255, 129, 140, 248); // #818CF8 neon indigo
                c3 = Color.FromArgb(255, 45, 212, 191);  // #2DD4BF aqua-emerald
            }
        }

        private static LinearGradientBrush CreateRotatingNeonBrush(RectangleF box, Color c1, Color c2, Color c3, int alpha, float angleDeg)
        {
            Color a1 = Color.FromArgb(alpha, c1.R, c1.G, c1.B);
            Color a2 = Color.FromArgb(alpha, c2.R, c2.G, c2.B);
            Color a3 = Color.FromArgb(alpha, c3.R, c3.G, c3.B);
            LinearGradientBrush br = new LinearGradientBrush(box, a1, a1, angleDeg, false);
            ColorBlend cb = new ColorBlend(4);
            cb.Colors = new Color[] { a1, a2, a3, a1 };
            cb.Positions = new float[] { 0f, 0.34f, 0.68f, 1.0f };
            br.InterpolationColors = cb;
            return br;
        }

        private void RenderLayered()
        {
            if (!IsHandleCreated || IsDisposed || Width <= 0 || Height <= 0) return;
            using (Bitmap bmp = PaintToBitmap())
            {
                LayeredWindowHelper.CommitBitmap(Handle, bmp, Left, Top, 255);
            }
        }

        private static void DrawGlassHoverCircle(Graphics g, Rectangle r, Color fill, Color border)
        {
            if (r.IsEmpty) return;
            float x = (float)r.X;
            float y = (float)r.Y;
            float w = (float)r.Width;
            float h = (float)r.Height;
            float rad = Math.Min(w, h) * 0.5f;
            using (GraphicsPath p = LayeredWindowHelper.CreateRoundedRectF(x, y, w, h, rad))
            using (SolidBrush br = new SolidBrush(fill))
            using (Pen pen = new Pen(border, 1.0f))
            {
                g.FillPath(br, p);
                g.DrawPath(pen, p);
            }
        }

        private static void DrawGlowingDot(Graphics g, float cx, float cy, float coreDiameter, Color col)
        {
            float g1 = coreDiameter * 2.4f;
            float g2 = coreDiameter * 1.65f;
            using (SolidBrush bOuter = new SolidBrush(Color.FromArgb(34, col.R, col.G, col.B)))
            using (SolidBrush bMid = new SolidBrush(Color.FromArgb(76, col.R, col.G, col.B)))
            using (SolidBrush bCore = new SolidBrush(col))
            using (SolidBrush bSpec = new SolidBrush(Color.FromArgb(135, 255, 255, 255)))
            {
                g.FillEllipse(bOuter, cx - g1 * 0.5f, cy - g1 * 0.5f, g1, g1);
                g.FillEllipse(bMid, cx - g2 * 0.5f, cy - g2 * 0.5f, g2, g2);
                g.FillEllipse(bCore, cx - coreDiameter * 0.5f, cy - coreDiameter * 0.5f, coreDiameter, coreDiameter);
                float spec = Math.Max(1.2f, coreDiameter * 0.34f);
                g.FillEllipse(bSpec, cx - spec * 0.65f, cy - spec * 0.65f, spec, spec);
            }
        }

        private static void DrawBrandMonogramSlot(Graphics g, Rectangle slot, Color statusColor, bool hovered)
        {
            if (slot.IsEmpty) return;
            if (hovered)
            {
                DrawGlassHoverCircle(g, slot, Color.FromArgb(24, 255, 255, 255), Color.FromArgb(38, 255, 255, 255));
            }

            float cx = slot.X + slot.Width * 0.5f;
            float cy = slot.Y + slot.Height * 0.5f;

            // Precision geometric "D" + "i" stem + glowing status dot on the "i"
            float leftX = cx - 7.8f;
            float topY = cy - 6.0f;
            float botY = cy + 6.0f;
            float dH = botY - topY; // 12.0f

            using (Pen dPen = new Pen(Color.FromArgb(255, 248, 250, 252), 2.35f))
            {
                dPen.StartCap = LineCap.Round;
                dPen.EndCap = LineCap.Round;
                dPen.LineJoin = LineJoin.Round;

                // Modern geometric stencil "D" matching Nano Banana spec (top bar, semicircular bowl, bottom bar, lower-left stem)
                using (GraphicsPath dPath = new GraphicsPath())
                {
                    dPath.AddLine(leftX, topY, leftX + 3.6f, topY);
                    dPath.AddArc(leftX + 3.6f - (dH * 0.5f), topY, dH, dH, -90f, 180f);
                    dPath.AddLine(leftX + 3.6f, botY, leftX, botY);
                    dPath.AddLine(leftX, botY, leftX, cy + 0.4f);
                    dPath.AddLine(leftX, cy + 0.4f, leftX + 3.2f, cy + 0.4f);
                    g.DrawPath(dPen, dPath);
                }

                // Vertical "i" stem
                float iX = cx + 6.4f;
                g.DrawLine(dPen, iX, cy - 0.5f, iX, botY - 0.1f);

                // Glowing live status LED as the dot of "i"
                DrawGlowingDot(g, iX, topY + 0.8f, 4.3f, statusColor);
            }
        }

        private static void DrawPowerSlot(Graphics g, Rectangle slot, bool isOff, bool hovered, float togglePulse)
        {
            if (slot.IsEmpty) return;
            float cx = slot.X + slot.Width * 0.5f;
            float cy = slot.Y + slot.Height * 0.5f;

            Color glowCol = isOff
                ? Color.FromArgb(255, 239, 68, 68)   // #EF4444 ruby-red when OFF
                : Color.FromArgb(255, 34, 197, 94);  // #22C55E emerald when ON

            // Smooth radial pulse aura when Power is toggled ON or OFF
            if (togglePulse > 0.01f)
            {
                float pulseD = 26f + (1.0f - togglePulse) * 12f;
                int pulseA = Math.Max(0, Math.Min(130, (int)Math.Round(110f * togglePulse)));
                using (SolidBrush pFill = new SolidBrush(Color.FromArgb(pulseA / 3, glowCol.R, glowCol.G, glowCol.B)))
                using (Pen pRing = new Pen(Color.FromArgb(pulseA, glowCol.R, glowCol.G, glowCol.B), 1.15f))
                {
                    g.FillEllipse(pFill, cx - pulseD * 0.5f, cy - pulseD * 0.5f, pulseD, pulseD);
                    g.DrawEllipse(pRing, cx - pulseD * 0.5f, cy - pulseD * 0.5f, pulseD, pulseD);
                }
            }

            if (isOff)
            {
                DrawGlassHoverCircle(
                    g,
                    slot,
                    Color.FromArgb(hovered ? 36 : 16, 239, 68, 68),
                    Color.FromArgb(hovered ? 82 : 38, 239, 68, 68));
            }
            else if (hovered)
            {
                DrawGlassHoverCircle(g, slot, Color.FromArgb(24, 255, 255, 255), Color.FromArgb(38, 255, 255, 255));
            }

            Color arcCol = isOff
                ? (hovered ? Color.FromArgb(255, 252, 165, 165) : Color.FromArgb(255, 248, 113, 113))
                : (hovered ? Color.FromArgb(255, 248, 250, 252) : Color.FromArgb(255, 186, 198, 216));

            using (Pen arcPen = new Pen(arcCol, 1.6f))
            {
                arcPen.StartCap = LineCap.Round;
                arcPen.EndCap = LineCap.Round;
                g.DrawArc(arcPen, cx - 6.8f, cy - 5.8f, 13.6f, 13.6f, -50f, 280f);
            }

            // Luminous radial micro-glow around the center-top vertical power stem (⏻)
            float stemMidY = cy - 4.4f;
            int stemGlowOuter = Math.Min(120, (hovered ? 44 : 28) + (int)Math.Round(45f * togglePulse));
            int stemGlowInner = Math.Min(175, (hovered ? 82 : 56) + (int)Math.Round(65f * togglePulse));
            using (SolidBrush sgOuter = new SolidBrush(Color.FromArgb(stemGlowOuter, glowCol.R, glowCol.G, glowCol.B)))
            using (SolidBrush sgInner = new SolidBrush(Color.FromArgb(stemGlowInner, glowCol.R, glowCol.G, glowCol.B)))
            {
                g.FillEllipse(sgOuter, cx - 5.4f, stemMidY - 5.8f, 10.8f, 11.6f);
                g.FillEllipse(sgInner, cx - 3.2f, stemMidY - 4.2f, 6.4f, 8.4f);
            }

            Color stemCoreCol = isOff
                ? Color.FromArgb(255, 252, 165, 165)
                : Color.FromArgb(255, 134, 239, 172);
            using (Pen stemHaloPen = new Pen(glowCol, 2.2f))
            using (Pen stemCorePen = new Pen(stemCoreCol, 1.35f))
            {
                stemHaloPen.StartCap = LineCap.Round;
                stemHaloPen.EndCap = LineCap.Round;
                stemCorePen.StartCap = LineCap.Round;
                stemCorePen.EndCap = LineCap.Round;
                g.DrawLine(stemHaloPen, cx, cy - 7.9f, cx, cy - 0.9f);
                g.DrawLine(stemCorePen, cx, cy - 7.9f, cx, cy - 0.9f);
            }

            // Glowing upper-right status micro-LED
            DrawGlowingDot(g, cx + 5.5f, cy - 6.0f, 3.6f, glowCol);
        }

        private static void DrawHeroVoiceSlot(Graphics g, Rectangle slot, bool isRec, bool isWork, bool hovered)
        {
            if (slot.IsEmpty) return;
            float cx = slot.X + slot.Width * 0.5f;
            float cy = slot.Y + slot.Height * 0.5f;

            Color auraBase = isRec
                ? Color.FromArgb(255, 239, 68, 68)
                : (isWork ? Color.FromArgb(255, 245, 158, 11) : Color.FromArgb(255, 56, 189, 248));

            // Soft radial glow halo around the 34x34 circular hero button
            int[] haloAlphas = (isRec || isWork)
                ? new int[] { 20, 38, 62 }
                : (hovered ? new int[] { 16, 28, 44 } : new int[] { 10, 20, 32 });
            float[] haloSizes = new float[] { 42f, 38.5f, 35.5f };
            for (int i = 0; i < haloAlphas.Length; i++)
            {
                float d = haloSizes[i];
                using (SolidBrush hb = new SolidBrush(Color.FromArgb(haloAlphas[i], auraBase.R, auraBase.G, auraBase.B)))
                {
                    g.FillEllipse(hb, cx - d * 0.5f, cy - d * 0.5f, d, d);
                }
            }

            // 34x34 circular translucent glass button
            float bx = (float)slot.X;
            float by = (float)slot.Y;
            float bw = (float)slot.Width;
            float bh = (float)slot.Height;
            Color topFill = isRec
                ? Color.FromArgb(220, 239, 68, 68)
                : (isWork
                    ? Color.FromArgb(215, 245, 158, 11)
                    : Color.FromArgb(hovered ? 54 : 36, 56, 189, 248));
            Color botFill = isRec
                ? Color.FromArgb(205, 185, 28, 28)
                : (isWork
                    ? Color.FromArgb(200, 180, 83, 9)
                    : Color.FromArgb(hovered ? 30 : 18, 14, 165, 233));
            Color ringCol = isRec
                ? Color.FromArgb(225, 254, 202, 202)
                : (isWork
                    ? Color.FromArgb(220, 253, 230, 138)
                    : Color.FromArgb(hovered ? 175 : 112, 56, 189, 248));

            using (LinearGradientBrush fillBr = new LinearGradientBrush(new PointF(bx, by), new PointF(bx, by + bh), topFill, botFill))
            using (Pen ringPen = new Pen(ringCol, 1.15f))
            {
                g.FillEllipse(fillBr, bx, by, bw, bh);
                g.DrawEllipse(ringPen, bx + 0.5f, by + 0.5f, bw - 1.0f, bh - 1.0f);
            }

            // Crisp Studio Microphone vector glyph (outlined capsule + U-cradle + stem + base)
            Color glyphCol = (isRec || isWork)
                ? Color.FromArgb(255, 255, 255, 255)
                : (hovered ? Color.FromArgb(255, 224, 242, 254) : Color.FromArgb(255, 56, 189, 248));

            using (GraphicsPath capPath = LayeredWindowHelper.CreateRoundedRectF(cx - 2.75f, cy - 7.6f, 5.5f, 9.4f, 2.75f))
            using (SolidBrush capTint = new SolidBrush(Color.FromArgb((isRec || isWork) ? 45 : 32, glyphCol.R, glyphCol.G, glyphCol.B)))
            using (Pen micPen = new Pen(glyphCol, 1.65f))
            {
                micPen.StartCap = LineCap.Round;
                micPen.EndCap = LineCap.Round;
                g.FillPath(capTint, capPath);
                g.DrawPath(micPen, capPath);
                g.DrawArc(micPen, cx - 5.7f, cy - 4.1f, 11.4f, 9.4f, 0f, 180f);
                g.DrawLine(micPen, cx, cy + 5.3f, cx, cy + 8.0f);
                g.DrawLine(micPen, cx - 2.9f, cy + 8.0f, cx + 2.9f, cy + 8.0f);
            }
        }

        private static void DrawModeSlidersSlot(Graphics g, Rectangle slot, string mode, bool hovered)
        {
            if (slot.IsEmpty) return;
            if (hovered)
            {
                DrawGlassHoverCircle(g, slot, Color.FromArgb(18, 255, 255, 255), Color.FromArgb(34, 255, 255, 255));
            }

            float cx = slot.X + slot.Width * 0.5f;
            float cy = slot.Y + slot.Height * 0.5f;

            Color trackCol = hovered
                ? Color.FromArgb(255, 203, 213, 225) // #CBD5E1
                : Color.FromArgb(255, 148, 163, 184); // #94A3B8
            Color ringCol = hovered
                ? Color.FromArgb(255, 248, 250, 252) // #F8FAFC
                : Color.FromArgb(255, 226, 232, 240); // #E2E8F0
            Color sparkCol;
            float k1;
            float k2;
            if (mode == "ask")
            {
                sparkCol = hovered ? Color.FromArgb(255, 251, 191, 36) : Color.FromArgb(255, 245, 158, 11); // #F59E0B amber
                k1 = cx;
                k2 = cx;
            }
            else if (mode == "read_only")
            {
                sparkCol = hovered ? Color.FromArgb(255, 203, 213, 225) : Color.FromArgb(255, 148, 163, 184); // #94A3B8 slate
                k1 = cx - 2.8f;
                k2 = cx + 2.8f;
            }
            else
            {
                sparkCol = hovered ? Color.FromArgb(255, 125, 211, 252) : Color.FromArgb(255, 56, 189, 248); // #38BDF8 sky-cyan
                k1 = cx + 2.8f;
                k2 = cx - 2.8f;
            }

            // Two crisp 14px horizontal tracks split cleanly outside the 4.0px knobs (zero interior line cut, zero smear)
            float xL = cx - 7.0f;
            float xR = cx + 7.0f;
            float knobR = 2.0f; // 4.0px knob diameter
            float gapR = 2.45f;
            float y1 = cy - 4.0f;
            float y2 = cy + 4.0f;

            using (Pen trackPen = new Pen(trackCol, 1.25f))
            {
                trackPen.StartCap = LineCap.Round;
                trackPen.EndCap = LineCap.Round;

                if (k1 - gapR > xL) g.DrawLine(trackPen, xL, y1, k1 - gapR, y1);
                if (xR > k1 + gapR) g.DrawLine(trackPen, k1 + gapR, y1, xR, y1);

                if (k2 - gapR > xL) g.DrawLine(trackPen, xL, y2, k2 - gapR, y2);
                if (xR > k2 + gapR) g.DrawLine(trackPen, k2 + gapR, y2, xR, y2);
            }

            // Crisp 4.0px circular slider knobs (1.3f #F8FAFC ring + #0B101A dark center + tiny 1.4px pinpoint spark & tight 2.5px micro-halo)
            using (SolidBrush darkCenter = new SolidBrush(Color.FromArgb(255, 11, 16, 26)))
            using (Pen ringPen = new Pen(ringCol, 1.3f))
            using (SolidBrush microHalo = new SolidBrush(Color.FromArgb(hovered ? 88 : 54, sparkCol.R, sparkCol.G, sparkCol.B)))
            using (SolidBrush pinpoint = new SolidBrush(Color.FromArgb(hovered ? 250 : 225, sparkCol.R, sparkCol.G, sparkCol.B)))
            {
                float[] kxs = new float[] { k1, k2 };
                float[] kys = new float[] { y1, y2 };
                for (int i = 0; i < 2; i++)
                {
                    float kx = kxs[i];
                    float ky = kys[i];
                    g.FillEllipse(darkCenter, kx - knobR, ky - knobR, knobR * 2f, knobR * 2f);
                    g.FillEllipse(microHalo, kx - 1.25f, ky - 1.25f, 2.5f, 2.5f);
                    g.FillEllipse(pinpoint, kx - 0.7f, ky - 0.7f, 1.4f, 1.4f);
                    g.DrawEllipse(ringPen, kx - knobR, ky - knobR, knobR * 2f, knobR * 2f);
                }
            }
        }

        private static void DrawSettingsBentoSlot(Graphics g, Rectangle slot, bool hovered)
        {
            if (slot.IsEmpty) return;
            if (hovered)
            {
                // Subtle dark-glass hover pill rgba(255,255,255,0.07) — zero blotchy red hover circle
                DrawGlassHoverCircle(
                    g,
                    slot,
                    Color.FromArgb(18, 255, 255, 255),
                    Color.FromArgb(34, 255, 255, 255));
            }

            float cx = slot.X + slot.Width * 0.5f;
            float cy = slot.Y + slot.Height * 0.5f;
            Color frameCol = hovered ? Color.FromArgb(255, 248, 250, 252) : Color.FromArgb(255, 148, 163, 184);
            Color rubyCol = hovered ? Color.FromArgb(255, 251, 113, 133) : Color.FromArgb(255, 244, 63, 94); // #F43F5E ruby-neon

            float cell = 5.6f;
            float gap = 3.0f;
            float rad = 1.6f;
            float[] xs = new float[] { cx - gap * 0.5f - cell, cx + gap * 0.5f };
            float[] ys = new float[] { cy - gap * 0.5f - cell, cy + gap * 0.5f };

            // Ultra-fine 1.05px sub-pixel ruby-neon micro-pinpoints + tight delicate 2.0px ruby whisper-aura
            float dotHalo = 2.0f;
            float dotCore = 1.05f;

            using (Pen pen = new Pen(frameCol, 1.3f))
            using (SolidBrush rubyHaloBr = new SolidBrush(Color.FromArgb(hovered ? 68 : 38, rubyCol.R, rubyCol.G, rubyCol.B)))
            using (SolidBrush rubyCoreBr = new SolidBrush(Color.FromArgb(hovered ? 240 : 195, rubyCol.R, rubyCol.G, rubyCol.B)))
            {
                for (int ix = 0; ix < 2; ix++)
                {
                    for (int iy = 0; iy < 2; iy++)
                    {
                        using (GraphicsPath sq = LayeredWindowHelper.CreateRoundedRectF(xs[ix], ys[iy], cell, cell, rad))
                        {
                            g.DrawPath(pen, sq);
                        }

                        float mcx = xs[ix] + cell * 0.5f;
                        float mcy = ys[iy] + cell * 0.5f;
                        g.FillEllipse(rubyHaloBr, mcx - dotHalo * 0.5f, mcy - dotHalo * 0.5f, dotHalo, dotHalo);
                        g.FillEllipse(rubyCoreBr, mcx - dotCore * 0.5f, mcy - dotCore * 0.5f, dotCore, dotCore);
                    }
                }
            }
        }

        private static void DrawPetiteCollapseToggleSlot(Graphics g, Rectangle slot, bool isCollapsed, string side, bool hovered)
        {
            if (slot.IsEmpty) return;

            float x = (float)slot.X;
            float y = (float)slot.Y;
            float w = (float)slot.Width;
            float h = (float)slot.Height;
            float rad = Math.Min(w, h) * 0.5f;

            // Petite rounded micro-pill highlight on hover (clean unobstructed obsidian cap at rest)
            if (hovered)
            {
                using (GraphicsPath pillPath = LayeredWindowHelper.CreateRoundedRectF(x, y, w, h, rad))
                using (SolidBrush pillBr = new SolidBrush(Color.FromArgb(24, 255, 255, 255)))
                using (Pen pillPen = new Pen(Color.FromArgb(40, 255, 255, 255), 0.85f))
                {
                    g.FillPath(pillBr, pillPath);
                    g.DrawPath(pillPen, pillPath);
                }
            }

            float cx = x + w * 0.5f;
            float cy = y + h * 0.5f;
            Color chevCol = hovered
                ? Color.FromArgb(255, 248, 250, 252) // #F8FAFC on hover
                : (isCollapsed
                    ? Color.FromArgb(255, 148, 163, 184) // #94A3B8 collapsed rest
                    : Color.FromArgb(255, 100, 116, 139)); // #64748B expanded rest

            // Expanded points toward screen edge (› on right, ‹ on left); Collapsed points inward to expand (‹ on right, › on left)
            bool pointRight = isCollapsed ? (side == "left") : (side != "left");
            float dx = pointRight ? 1.6f : -1.6f;

            using (Pen pen = new Pen(chevCol, 1.5f))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                pen.LineJoin = LineJoin.Round;
                g.DrawLines(pen, new PointF[]
                {
                    new PointF(cx - dx, cy - 3.1f),
                    new PointF(cx + dx, cy),
                    new PointF(cx - dx, cy + 3.1f)
                });
            }
        }
    }

    internal sealed class HotkeyWindow : Form
    {
        private readonly Action<string> _onKillSwitch;
        private readonly System.Windows.Forms.Timer _escTimer = new System.Windows.Forms.Timer();
        private bool _lastEscDown = false;
        private long _lastEscPressMs = 0;

        public HotkeyWindow(Action<string> onKillSwitch)
        {
            _onKillSwitch = onKillSwitch;
            ShowInTaskbar = false;
            WindowState = FormWindowState.Minimized;
            FormBorderStyle = FormBorderStyle.FixedToolWindow;
            Opacity = 0;

            _escTimer.Interval = 45;
            _escTimer.Tick += delegate
            {
                bool escDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_ESCAPE) & 0x8000) != 0;
                if (escDown && !_lastEscDown)
                {
                    long now = Environment.TickCount;
                    if (_lastEscPressMs > 0 && Math.Abs(now - _lastEscPressMs) <= 450)
                    {
                        _lastEscPressMs = 0;
                        _onKillSwitch("double_escape");
                    }
                    else
                    {
                        _lastEscPressMs = now;
                    }
                }
                _lastEscDown = escDown;
            };
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeWin32.RegisterHotKey(Handle, 1, NativeWin32.MOD_CONTROL | NativeWin32.MOD_ALT | NativeWin32.MOD_SHIFT, NativeWin32.VK_P);
            _escTimer.Start();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            _escTimer.Stop();
            NativeWin32.UnregisterHotKey(Handle, 1);
            base.OnFormClosing(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeWin32.WM_HOTKEY && m.WParam.ToInt32() == 1)
            {
                _onKillSwitch("hotkey_ctrl_alt_shift_p");
            }
            base.WndProc(ref m);
        }
    }

    internal static class Program
    {
        private static readonly object StdoutLock = new object();
        private static readonly object CacheLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

        private static readonly Dictionary<string, RefEntry> RefCache = new Dictionary<string, RefEntry>();
        private static readonly Dictionary<string, ulong[]> TileHashes = new Dictionary<string, ulong[]>();

        private static volatile bool _paused = false;
        private static volatile bool _killSwitchLatched = false;
        private static volatile string _pauseReason = "";
        private static string _safetyStatePath = "";
        private static DateTime _safetyStateLastWriteUtc = DateTime.MinValue;

        private static HotkeyWindow _hotkeyWindow;
        private static VisualOverlayForm _overlayForm;
        private static CompanionDockForm _companionDock;
        private static ManualResetEvent _uiReady = new ManualResetEvent(false);

        private static string ResolveSafetyStatePath()
        {
            if (!string.IsNullOrEmpty(_safetyStatePath)) return _safetyStatePath;
            string dir = Environment.GetEnvironmentVariable("DI_DRIVE_STATE_DIR");
            if (string.IsNullOrWhiteSpace(dir))
            {
                dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".di-drive");
            }
            _safetyStatePath = Path.Combine(dir, "safety-state.json");
            return _safetyStatePath;
        }

        private static void SyncSharedSafetyState()
        {
            try
            {
                string path = ResolveSafetyStatePath();
                if (!File.Exists(path)) return;
                DateTime mtime = File.GetLastWriteTimeUtc(path);
                if (mtime == _safetyStateLastWriteUtc) return;
                string raw = File.ReadAllText(path, Encoding.UTF8);
                if (string.IsNullOrWhiteSpace(raw)) return;
                Dictionary<string, object> data = Json.Deserialize<Dictionary<string, object>>(raw);
                if (data == null) return;
                _safetyStateLastWriteUtc = mtime;
                _paused = GetBool(data, "paused", _paused);
                _killSwitchLatched = GetBool(data, "killSwitchLatched", _killSwitchLatched);
                _pauseReason = GetStr(data, "pauseReason", _pauseReason);
                if (_killSwitchLatched && _overlayForm != null && !_overlayForm.IsDisposed)
                {
                    try { _overlayForm.BeginInvoke(new Action(delegate { _overlayForm.ClearShapes(); })); } catch { }
                }
            }
            catch { }
        }

        private static void PersistSharedSafetyState()
        {
            try
            {
                string path = ResolveSafetyStatePath();
                string dir = Path.GetDirectoryName(path);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                Dictionary<string, object> payload = new Dictionary<string, object>
                {
                    { "paused", _paused },
                    { "killSwitchLatched", _killSwitchLatched },
                    { "pauseReason", _pauseReason ?? "" },
                    { "updatedAt", DateTime.UtcNow.ToString("o") },
                    { "updatedByPid", Process.GetCurrentProcess().Id }
                };
                string tmp = path + "." + Process.GetCurrentProcess().Id + ".tmp";
                File.WriteAllText(tmp, Json.Serialize(payload), new UTF8Encoding(false));
                if (File.Exists(path)) File.Delete(path);
                File.Move(tmp, path);
                _safetyStateLastWriteUtc = File.GetLastWriteTimeUtc(path);
            }
            catch { }
        }

        [STAThread]
        public static void Main(string[] args)
        {
            try
            {
                NativeWin32.SetProcessDpiAwarenessContext(new IntPtr(-4));
            }
            catch
            {
                try { NativeWin32.SetProcessDPIAware(); } catch { }
            }

            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            Thread uiThread = new Thread(RunUiMessageLoop);
            uiThread.SetApartmentState(ApartmentState.STA);
            uiThread.IsBackground = true;
            uiThread.Start();
            _uiReady.WaitOne(3000);

            EmitEvent("ready", new Dictionary<string, object>
            {
                { "pid", Process.GetCurrentProcess().Id },
                { "virtualScreen", GetVirtualScreenDict() },
                { "killSwitchHotkey", "Ctrl+Alt+Shift+P" }
            });

            string line;
            while ((line = Console.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                HandleLine(line);
            }

            try
            {
                if (_hotkeyWindow != null && !_hotkeyWindow.IsDisposed)
                {
                    _hotkeyWindow.BeginInvoke(new Action(Application.ExitThread));
                }
            }
            catch { }
        }

        private static void RunUiMessageLoop()
        {
            Application.EnableVisualStyles();
            _overlayForm = new VisualOverlayForm();
            IntPtr _h1 = _overlayForm.Handle;
            _hotkeyWindow = new HotkeyWindow(TriggerKillSwitch);
            IntPtr _h2 = _hotkeyWindow.Handle;
            _companionDock = new CompanionDockForm(HandleCompanionDockClick);
            IntPtr _h3 = _companionDock.Handle;
            _uiReady.Set();
            Application.Run();
        }

        private static void HandleCompanionDockClick(string action, Dictionary<string, object> payload)
        {
            if (action == "toggle_power")
            {
                bool enable = GetBool(payload, "enable", false);
                if (!enable)
                {
                    TriggerKillSwitch("companion_dock_off");
                }
                else
                {
                    _paused = false;
                    _killSwitchLatched = false;
                    _pauseReason = "";
                    PersistSharedSafetyState();
                    SyncDockSafetyUi();
                }
            }
            Dictionary<string, object> ev = new Dictionary<string, object>();
            ev["action"] = action;
            if (payload != null)
            {
                foreach (KeyValuePair<string, object> kv in payload) ev[kv.Key] = kv.Value;
            }
            ev["ts"] = DateTime.UtcNow.ToString("o");
            EmitEvent("companion_action", ev);
        }

        private static void SyncDockSafetyUi()
        {
            try
            {
                if (_companionDock != null && !_companionDock.IsDisposed)
                {
                    _companionDock.BeginInvoke(new Action(delegate
                    {
                        _companionDock.SyncSafety(_paused, _killSwitchLatched, null);
                    }));
                }
            }
            catch { }
        }

        private static void TriggerKillSwitch(string reason)
        {
            _paused = true;
            _killSwitchLatched = true;
            _pauseReason = reason;
            PersistSharedSafetyState();
            SyncDockSafetyUi();
            EmitEvent("kill_switch", new Dictionary<string, object>
            {
                { "paused", true },
                { "killSwitchLatched", true },
                { "reason", reason },
                { "ts", DateTime.UtcNow.ToString("o") }
            });
            try
            {
                if (_overlayForm != null && !_overlayForm.IsDisposed)
                {
                    _overlayForm.BeginInvoke(new Action(delegate
                    {
                        _overlayForm.ClearShapes();
                        List<AnnotationShape> shapes = new List<AnnotationShape>();
                        shapes.Add(new AnnotationShape
                        {
                            Kind = "banner",
                            Label = "DI DRIVE OFF — KILL SWITCH (" + reason + ")",
                            Color = Color.FromArgb(255, 220, 38, 38)
                        });
                        _overlayForm.ShowAnnotations(shapes, 2200);
                    }));
                }
            }
            catch { }
        }

        private static void EmitRaw(Dictionary<string, object> payload)
        {
            string s = Json.Serialize(payload);
            lock (StdoutLock)
            {
                Console.Out.WriteLine(s);
                Console.Out.Flush();
            }
        }

        private static void EmitEvent(string name, Dictionary<string, object> data)
        {
            Dictionary<string, object> ev = new Dictionary<string, object>
            {
                { "event", name },
                { "data", data }
            };
            EmitRaw(ev);
        }

        private static void HandleLine(string line)
        {
            string id = null;
            try
            {
                Dictionary<string, object> req = Json.Deserialize<Dictionary<string, object>>(line);
                if (req == null) return;
                if (req.ContainsKey("id") && req["id"] != null) id = req["id"].ToString();
                string method = GetStr(req, "method", "");
                Dictionary<string, object> p = GetDict(req, "params");

                object result = Dispatch(method, p);
                EmitRaw(new Dictionary<string, object>
                {
                    { "id", id },
                    { "ok", true },
                    { "result", result }
                });
            }
            catch (Exception ex)
            {
                EmitRaw(new Dictionary<string, object>
                {
                    { "id", id },
                    { "ok", false },
                    { "error", ex.Message }
                });
            }
        }

        private static object Dispatch(string method, Dictionary<string, object> p)
        {
            switch (method)
            {
                case "ping": return HandlePing();
                case "list_windows": return HandleListWindows(p);
                case "get_active_window": return GetWindowInfo(NativeWin32.GetForegroundWindow());
                case "focus_window": return HandleFocusWindow(p);
                case "launch_app": return HandleLaunchApp(p);
                case "ui_tree": return HandleUiTree(p);
                case "find_elements": return HandleFindElements(p);
                case "invoke": return HandleInvoke(p);
                case "set_value": return HandleSetValue(p);
                case "move": return HandleMove(p);
                case "click": return HandleClick(p);
                case "drag": return HandleDrag(p);
                case "type_text": return HandleTypeText(p);
                case "hotkey": return HandleHotkey(p);
                case "scroll": return HandleScroll(p);
                case "screenshot": return HandleScreenshot(p);
                case "annotate": return HandleAnnotate(p);
                case "clipboard": return HandleClipboard(p);
                case "safety": return HandleSafety(p);
                case "dock_companion": return HandleDockCompanion(p);
                default: throw new Exception("Unknown native method: " + method);
            }
        }

        private static void EnsureNotKillSwitched()
        {
            SyncSharedSafetyState();
            if (_killSwitchLatched)
            {
                throw new Exception("[HARD KILL SWITCH OFF] DI Drive is turned OFF (" + _pauseReason + "). Turn DI Drive back ON in the HUD to resume.");
            }
        }

        private static void EnsureNotPaused()
        {
            SyncSharedSafetyState();
            if (_killSwitchLatched)
            {
                throw new Exception("[HARD KILL SWITCH OFF] DI Drive is turned OFF (" + _pauseReason + "). Turn DI Drive back ON in the HUD to resume.");
            }
            if (_paused)
            {
                throw new Exception("DI Drive is currently PAUSED (" + _pauseReason + "). Resume via desktop_safety(action='resume') or the HUD.");
            }
        }

        private static Dictionary<string, object> GetVirtualScreenDict()
        {
            return new Dictionary<string, object>
            {
                { "x", NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN) },
                { "y", NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN) },
                { "width", NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN) },
                { "height", NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN) }
            };
        }

        private static Dictionary<string, object> HandlePing()
        {
            SyncSharedSafetyState();
            NativeWin32.POINT pt;
            NativeWin32.GetCursorPos(out pt);
            return new Dictionary<string, object>
            {
                { "version", "0.1.0" },
                { "pid", Process.GetCurrentProcess().Id },
                { "paused", _paused },
                { "killSwitchLatched", _killSwitchLatched },
                { "pauseReason", _pauseReason },
                { "virtualScreen", GetVirtualScreenDict() },
                { "cursor", new Dictionary<string, object> { { "x", pt.X }, { "y", pt.Y } } },
                { "activeWindow", GetWindowInfo(NativeWin32.GetForegroundWindow()) },
                { "cachedRefCount", RefCache.Count }
            };
        }

        private static Dictionary<string, object> HandleSafety(Dictionary<string, object> p)
        {
            SyncSharedSafetyState();
            string action = GetStr(p, "action", "status").ToLowerInvariant();
            if (action == "kill" || action == "off" || action == "hard_stop")
            {
                _paused = true;
                _killSwitchLatched = true;
                _pauseReason = GetStr(p, "reason", "user_kill_switch");
                try
                {
                    if (_overlayForm != null && !_overlayForm.IsDisposed)
                    {
                        _overlayForm.BeginInvoke(new Action(delegate { _overlayForm.ClearShapes(); }));
                    }
                }
                catch { }
            }
            else if (action == "pause")
            {
                _paused = true;
                _pauseReason = GetStr(p, "reason", "manual_pause");
            }
            else if (action == "resume" || action == "on" || action == "clear_kill_switch")
            {
                _paused = false;
                _killSwitchLatched = false;
                _pauseReason = "";
            }
            SyncDockSafetyUi();
            return new Dictionary<string, object>
            {
                { "paused", _paused },
                { "killSwitchLatched", _killSwitchLatched },
                { "pauseReason", _pauseReason },
                { "killSwitchHotkey", "Ctrl+Alt+Shift+P" }
            };
        }

        private static bool IsWindowCloaked(IntPtr hwnd)
        {
            int cloaked = 0;
            try
            {
                int hr = NativeWin32.DwmGetWindowAttribute(hwnd, 14, out cloaked, Marshal.SizeOf(typeof(int)));
                return hr == 0 && cloaked != 0;
            }
            catch { return false; }
        }

        private static Dictionary<string, object> GetWindowInfo(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return null;
            int len = NativeWin32.GetWindowTextLength(hwnd);
            StringBuilder sb = new StringBuilder(Math.Max(1, len + 2));
            if (len > 0) NativeWin32.GetWindowText(hwnd, sb, sb.Capacity);

            uint pid = 0;
            NativeWin32.GetWindowThreadProcessId(hwnd, out pid);
            string procName = "";
            try
            {
                Process proc = Process.GetProcessById((int)pid);
                procName = proc.ProcessName;
            }
            catch { }

            NativeWin32.RECT rc;
            NativeWin32.GetWindowRect(hwnd, out rc);
            IntPtr fg = NativeWin32.GetForegroundWindow();

            return new Dictionary<string, object>
            {
                { "hwnd", hwnd.ToInt64() },
                { "hwndHex", "0x" + hwnd.ToInt64().ToString("X") },
                { "title", sb.ToString() },
                { "processName", procName },
                { "pid", (int)pid },
                { "isForeground", hwnd == fg },
                { "isMinimized", NativeWin32.IsIconic(hwnd) },
                { "isMaximized", NativeWin32.IsZoomed(hwnd) },
                { "bounds", new Dictionary<string, object> {
                    { "x", rc.Left }, { "y", rc.Top },
                    { "width", Math.Max(0, rc.Right - rc.Left) },
                    { "height", Math.Max(0, rc.Bottom - rc.Top) }
                }}
            };
        }

        private static List<Dictionary<string, object>> EnumerateVisibleWindows()
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            IntPtr overlayHandle = _overlayForm != null ? _overlayForm.Handle : IntPtr.Zero;
            IntPtr hkHandle = _hotkeyWindow != null ? _hotkeyWindow.Handle : IntPtr.Zero;
            IntPtr dockHandle = _companionDock != null ? _companionDock.Handle : IntPtr.Zero;

            NativeWin32.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                if (hwnd == overlayHandle || hwnd == hkHandle || hwnd == dockHandle) return true;
                if (!NativeWin32.IsWindowVisible(hwnd)) return true;
                if (IsWindowCloaked(hwnd)) return true;

                int len = NativeWin32.GetWindowTextLength(hwnd);
                if (len <= 0) return true;

                Dictionary<string, object> info = GetWindowInfo(hwnd);
                if (info == null) return true;
                Dictionary<string, object> b = (Dictionary<string, object>)info["bounds"];
                if ((int)b["width"] < 40 || (int)b["height"] < 24) return true;
                list.Add(info);
                return true;
            }, IntPtr.Zero);
            return list;
        }

        private static Dictionary<string, object> HandleListWindows(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            string filter = GetStr(p, "filter", "").ToLowerInvariant();
            List<Dictionary<string, object>> all = EnumerateVisibleWindows();
            if (!string.IsNullOrEmpty(filter))
            {
                all = all.FindAll(delegate(Dictionary<string, object> w)
                {
                    string t = (w["title"] ?? "").ToString().ToLowerInvariant();
                    string pn = (w["processName"] ?? "").ToString().ToLowerInvariant();
                    return t.Contains(filter) || pn.Contains(filter);
                });
            }
            return new Dictionary<string, object>
            {
                { "count", all.Count },
                { "windows", all }
            };
        }

        private static IntPtr ResolveTargetHwnd(Dictionary<string, object> p)
        {
            long hwndVal = GetLong(p, "hwnd", 0);
            string titleContains = GetStr(p, "titleContains", GetStr(p, "title", "")).ToLowerInvariant();
            string procFilter = GetStr(p, "processName", "").ToLowerInvariant();

            if (hwndVal != 0)
            {
                IntPtr explicitHwnd = new IntPtr(hwndVal);
                if (NativeWin32.IsWindow(explicitHwnd))
                {
                    return explicitHwnd;
                }
                if (string.IsNullOrEmpty(titleContains) && string.IsNullOrEmpty(procFilter))
                {
                    throw new Exception("Target window handle (hwnd=" + hwndVal + ") is no longer open. Call desktop_list_windows or omit hwnd.");
                }
            }

            if (!string.IsNullOrEmpty(titleContains) || !string.IsNullOrEmpty(procFilter))
            {
                List<Dictionary<string, object>> wins = EnumerateVisibleWindows();
                foreach (Dictionary<string, object> w in wins)
                {
                    string t = (w["title"] ?? "").ToString().ToLowerInvariant();
                    string pn = (w["processName"] ?? "").ToString().ToLowerInvariant();
                    bool okTitle = string.IsNullOrEmpty(titleContains) || t.Contains(titleContains);
                    bool okProc = string.IsNullOrEmpty(procFilter) || pn.Contains(procFilter);
                    if (okTitle && okProc) return new IntPtr((long)w["hwnd"]);
                }
                throw new Exception("Window not found matching filter.");
            }
            return NativeWin32.GetForegroundWindow();
        }

        private static bool EnsureWindowForeground(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd)) return false;
            if (NativeWin32.GetForegroundWindow() == hwnd) return true;
            if (NativeWin32.IsIconic(hwnd)) NativeWin32.ShowWindow(hwnd, NativeWin32.SW_RESTORE);
            uint dummy;
            IntPtr fg = NativeWin32.GetForegroundWindow();
            uint fgThread = fg != IntPtr.Zero ? NativeWin32.GetWindowThreadProcessId(fg, out dummy) : 0;
            uint curThread = NativeWin32.GetCurrentThreadId();
            bool attached = fgThread != 0 && fgThread != curThread && NativeWin32.AttachThreadInput(curThread, fgThread, true);
            try { NativeWin32.SetForegroundWindow(hwnd); }
            finally { if (attached) NativeWin32.AttachThreadInput(curThread, fgThread, false); }
            for (int i = 0; i < 10; i++)
            {
                if (NativeWin32.GetForegroundWindow() == hwnd) return true;
                Thread.Sleep(15);
            }
            return NativeWin32.GetForegroundWindow() == hwnd;
        }

        private static IntPtr FindEmbeddedContentHwnd(IntPtr hostHwnd)
        {
            Dictionary<string, object> hostInfo = GetWindowInfo(hostHwnd);
            if (hostInfo == null) return IntPtr.Zero;
            string hostTitle = (hostInfo["title"] ?? "").ToString().ToLowerInvariant();
            string hostProc = (hostInfo["processName"] ?? "").ToString().ToLowerInvariant();
            if (hostProc == "msedgewebview2") return IntPtr.Zero;
            Dictionary<string, object> hb = (Dictionary<string, object>)hostInfo["bounds"];
            int hx = (int)hb["x"];
            int hy = (int)hb["y"];
            int hw = (int)hb["width"];
            int hh = (int)hb["height"];
            if (hw < 100 || hh < 100) return IntPtr.Zero;

            List<Dictionary<string, object>> wins = EnumerateVisibleWindows();
            IntPtr best = IntPtr.Zero;
            int bestScore = 0;

            foreach (Dictionary<string, object> w in wins)
            {
                long wh = (long)w["hwnd"];
                if (wh == hostHwnd.ToInt64()) continue;
                string pn = (w["processName"] ?? "").ToString().ToLowerInvariant();
                string title = (w["title"] ?? "").ToString().ToLowerInvariant();
                bool isEmbeddedHost = pn.Contains("webview2") || pn.Contains("applicationframehost");
                if (!isEmbeddedHost) continue;

                Dictionary<string, object> wb = (Dictionary<string, object>)w["bounds"];
                int wx = (int)wb["x"];
                int wy = (int)wb["y"];
                int ww = (int)wb["width"];
                int whh = (int)wb["height"];
                int interX = Math.Max(0, Math.Min(hx + hw, wx + ww) - Math.Max(hx, wx));
                int interY = Math.Max(0, Math.Min(hy + hh, wy + whh) - Math.Max(hy, wy));
                double overlap = (double)(interX * interY) / Math.Max(1.0, (double)hw * hh);
                bool titleMatches = !string.IsNullOrEmpty(hostTitle) && (title.Contains(hostTitle) || hostTitle.Contains(title));

                int score = 0;
                if (titleMatches) score += 60;
                if (overlap >= 0.55) score += 50;
                else if (overlap >= 0.25) score += 20;
                if (pn.Contains("webview2")) score += 15;

                if (score >= 60 && score > bestScore)
                {
                    bestScore = score;
                    best = new IntPtr(wh);
                }
            }
            return best;
        }

        private static Dictionary<string, object> HandleFocusWindow(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            IntPtr hwnd = ResolveTargetHwnd(p);
            if (hwnd == IntPtr.Zero) throw new Exception("No target window resolved.");

            string action = GetStr(p, "action", "focus").ToLowerInvariant();
            if (action == "minimize")
            {
                NativeWin32.ShowWindow(hwnd, NativeWin32.SW_MINIMIZE);
            }
            else if (action == "maximize")
            {
                NativeWin32.ShowWindow(hwnd, NativeWin32.SW_MAXIMIZE);
                if (!EnsureWindowForeground(hwnd)) throw new Exception("Foreground verification failed; no further input sent.");
            }
            else if (action == "close")
            {
                NativeWin32.PostMessage(hwnd, NativeWin32.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            }
            else if (action == "snap_left" || action == "snap_right" || action == "center")
            {
                NativeWin32.ShowWindow(hwnd, NativeWin32.SW_RESTORE);
                Rectangle wa = Screen.FromHandle(hwnd).WorkingArea;
                if (action == "snap_left") NativeWin32.MoveWindow(hwnd, wa.Left, wa.Top, wa.Width / 2, wa.Height, true);
                else if (action == "snap_right") NativeWin32.MoveWindow(hwnd, wa.Left + wa.Width / 2, wa.Top, wa.Width / 2, wa.Height, true);
                else
                {
                    int cw = (int)(wa.Width * 0.72);
                    int ch = (int)(wa.Height * 0.78);
                    NativeWin32.MoveWindow(hwnd, wa.Left + (wa.Width - cw) / 2, wa.Top + (wa.Height - ch) / 2, cw, ch, true);
                }
                if (!EnsureWindowForeground(hwnd)) throw new Exception("Foreground verification failed; no further input sent.");
            }
            else
            {
                if (!EnsureWindowForeground(hwnd)) throw new Exception("Foreground verification failed; no further input sent.");
            }

            if (action == "minimize" && !NativeWin32.IsIconic(hwnd)) throw new Exception("Window minimize was not verified.");
            if (action == "maximize" && !NativeWin32.IsZoomed(hwnd)) throw new Exception("Window maximize was not verified.");
            Dictionary<string, object> winInfo = GetWindowInfo(hwnd);
            if ((action == "focus" || action == "maximize" || action == "center") && GetBool(p, "showCursor", true))
            {
                string title = winInfo != null ? (winInfo["title"] ?? "").ToString() : "";
                if (title.Length > 20) title = title.Substring(0, 20);
                GlideCursorToWindowIfOutside(hwnd, string.IsNullOrEmpty(title) ? "DI Dive · Focus" : ("DI Dive · " + title), 320);
            }
            return new Dictionary<string, object>
            {
                { "action", action },
                { "verified", action != "close" },
                { "window", winInfo }
            };
        }

        private static Dictionary<string, object> HandleLaunchApp(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            string target = GetStr(p, "target", GetStr(p, "command", ""));
            if (string.IsNullOrWhiteSpace(target)) throw new Exception("Parameter 'target' is required.");
            string arguments = GetStr(p, "arguments", "");

            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = target,
                Arguments = arguments,
                UseShellExecute = true
            };
            Process proc = Process.Start(psi);
            return new Dictionary<string, object>
            {
                { "launched", true },
                { "target", target },
                { "pid", proc != null ? proc.Id : 0 }
            };
        }

        private static bool IsInteractiveControlType(ControlType ct)
        {
            if (ct == null) return false;
            return ct == ControlType.Button || ct == ControlType.Edit || ct == ControlType.CheckBox ||
                   ct == ControlType.ComboBox || ct == ControlType.Hyperlink || ct == ControlType.ListItem ||
                   ct == ControlType.MenuItem || ct == ControlType.RadioButton || ct == ControlType.Slider ||
                   ct == ControlType.TabItem || ct == ControlType.TreeItem || ct == ControlType.SplitButton ||
                   ct == ControlType.Document || ct == ControlType.DataItem || ct == ControlType.MenuBar;
        }

        private static string TryReadElementValue(AutomationElement el)
        {
            try
            {
                object patObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                {
                    string v = ((ValuePattern)patObj).Current.Value ?? "";
                    return v.Length > 160 ? v.Substring(0, 160) : v;
                }
            }
            catch { }
            return "";
        }

        private static void ScanWindowUiTree(
            IntPtr hwnd,
            int maxDepth,
            int maxElements,
            bool includeTextNodes,
            Stopwatch sw,
            List<Dictionary<string, object>> elements,
            StringBuilder formatted,
            Dictionary<string, RefEntry> newCache)
        {
            AutomationElement root = null;
            try
            {
                root = AutomationElement.FromHandle(hwnd);
            }
            catch (Exception ex)
            {
                throw new Exception("UI Automation could not attach to window hwnd=" + hwnd.ToInt64() + " (" + ex.Message + ").");
            }
            if (root == null) throw new Exception("UI Automation could not attach to target window.");

            int refCounter = 0;
            TreeWalker walker = TreeWalker.ControlViewWalker;
            Stack<KeyValuePair<AutomationElement, int>> stack = new Stack<KeyValuePair<AutomationElement, int>>();
            stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));

            while (stack.Count > 0 && elements.Count < maxElements && sw.ElapsedMilliseconds < 1500)
            {
                KeyValuePair<AutomationElement, int> cur = stack.Pop();
                AutomationElement el = cur.Key;
                int depth = cur.Value;

                try
                {
                    if (el.Current.IsOffscreen) continue;
                    ControlType ct = el.Current.ControlType;
                    string ctName = ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "Unknown";
                    string name = (el.Current.Name ?? "").Trim();
                    string autoId = (el.Current.AutomationId ?? "").Trim();
                    bool interactive = IsInteractiveControlType(ct);
                    bool enabled = el.Current.IsEnabled;
                    Rect rect = el.Current.BoundingRectangle;
                    bool validRect = !rect.IsEmpty && !double.IsInfinity(rect.Width) && !double.IsInfinity(rect.Height) && rect.Width >= 2 && rect.Height >= 2;

                    if (validRect && (interactive || (includeTextNodes && ct == ControlType.Text && !string.IsNullOrEmpty(name))))
                    {
                        refCounter++;
                        string refId = "u_" + refCounter;
                        string val = interactive ? TryReadElementValue(el) : "";
                        int rx = (int)Math.Round(rect.X);
                        int ry = (int)Math.Round(rect.Y);
                        int rw = (int)Math.Round(rect.Width);
                        int rh = (int)Math.Round(rect.Height);

                        RefEntry entry = new RefEntry
                        {
                            RefId = refId,
                            Element = el,
                            X = rx,
                            Y = ry,
                            Width = rw,
                            Height = rh,
                            Name = name,
                            ControlType = ctName,
                            AutomationId = autoId,
                            Value = val,
                            Hwnd = hwnd.ToInt64()
                        };
                        newCache[refId] = entry;

                        elements.Add(new Dictionary<string, object>
                        {
                            { "ref", refId },
                            { "role", ctName },
                            { "name", name.Length > 120 ? name.Substring(0, 120) : name },
                            { "automationId", autoId },
                            { "value", val },
                            { "enabled", enabled },
                            { "interactive", interactive },
                            { "bounds", new Dictionary<string, object> { { "x", rx }, { "y", ry }, { "width", rw }, { "height", rh } } },
                            { "center", new Dictionary<string, object> { { "x", rx + rw / 2 }, { "y", ry + rh / 2 } } }
                        });

                        string shortName = name.Length > 72 ? name.Substring(0, 72) + "..." : name;
                        formatted.AppendFormat("[{0}] {1} \"{2}\"", refId, ctName, shortName);
                        if (!string.IsNullOrEmpty(val)) formatted.AppendFormat(" val=\"{0}\"", val.Length > 40 ? val.Substring(0, 40) : val);
                        formatted.AppendFormat(" @({0},{1},{2}x{3})\n", rx, ry, rw, rh);
                    }

                    if (depth < maxDepth)
                    {
                        List<AutomationElement> children = new List<AutomationElement>();
                        AutomationElement child = walker.GetFirstChild(el);
                        int childGuard = 0;
                        while (child != null && childGuard < 120)
                        {
                            children.Add(child);
                            child = walker.GetNextSibling(child);
                            childGuard++;
                        }
                        for (int i = children.Count - 1; i >= 0; i--)
                        {
                            stack.Push(new KeyValuePair<AutomationElement, int>(children[i], depth + 1));
                        }
                    }
                }
                catch { }
            }
        }

        private static Dictionary<string, object> HandleUiTree(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            Stopwatch sw = Stopwatch.StartNew();
            IntPtr hwnd = ResolveTargetHwnd(p);
            if (hwnd == IntPtr.Zero) throw new Exception("No foreground or matching window available.");

            int maxDepth = Math.Max(1, Math.Min(16, GetInt(p, "maxDepth", 8)));
            int maxElements = Math.Max(10, Math.Min(400, GetInt(p, "maxElements", 160)));
            bool includeTextNodes = GetBool(p, "includeText", true);

            List<Dictionary<string, object>> elements = new List<Dictionary<string, object>>();
            StringBuilder formatted = new StringBuilder();
            Dictionary<string, RefEntry> newCache = new Dictionary<string, RefEntry>();
            ScanWindowUiTree(hwnd, maxDepth, maxElements, includeTextNodes, sw, elements, formatted, newCache);

            // Auto-resolve embedded WebView2 / UWP content window (e.g. WhatsApp Desktop) when host frame only exposes chrome buttons
            IntPtr resolvedContentHwnd = IntPtr.Zero;
            if (elements.Count <= 8)
            {
                IntPtr contentHwnd = FindEmbeddedContentHwnd(hwnd);
                if (contentHwnd != IntPtr.Zero && NativeWin32.IsWindow(contentHwnd))
                {
                    List<Dictionary<string, object>> webElements = new List<Dictionary<string, object>>();
                    StringBuilder webFormatted = new StringBuilder();
                    Dictionary<string, RefEntry> webCache = new Dictionary<string, RefEntry>();
                    try
                    {
                        ScanWindowUiTree(contentHwnd, Math.Max(maxDepth, 12), maxElements, includeTextNodes, sw, webElements, webFormatted, webCache);
                        if (webElements.Count > elements.Count)
                        {
                            elements = webElements;
                            formatted = webFormatted;
                            newCache = webCache;
                            resolvedContentHwnd = contentHwnd;
                        }
                    }
                    catch { }
                }
            }

            lock (CacheLock)
            {
                RefCache.Clear();
                foreach (KeyValuePair<string, RefEntry> kv in newCache) RefCache[kv.Key] = kv.Value;
            }

            sw.Stop();
            Dictionary<string, object> result = new Dictionary<string, object>
            {
                { "window", GetWindowInfo(hwnd) },
                { "elementCount", elements.Count },
                { "elapsedMs", sw.ElapsedMilliseconds },
                { "formattedTree", formatted.ToString() },
                { "elements", elements }
            };
            if (resolvedContentHwnd != IntPtr.Zero)
            {
                result["resolvedContentHwnd"] = resolvedContentHwnd.ToInt64();
                result["resolvedContentWindow"] = GetWindowInfo(resolvedContentHwnd);
            }
            return result;
        }

        private static Dictionary<string, object> HandleFindElements(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            if (GetBool(p, "refresh", true) || RefCache.Count == 0)
            {
                HandleUiTree(p);
            }
            string query = GetStr(p, "query", GetStr(p, "name", "")).ToLowerInvariant();
            string role = GetStr(p, "role", GetStr(p, "controlType", "")).ToLowerInvariant();
            string autoId = GetStr(p, "automationId", "").ToLowerInvariant();

            List<Dictionary<string, object>> matches = new List<Dictionary<string, object>>();
            lock (CacheLock)
            {
                foreach (RefEntry e in RefCache.Values)
                {
                    bool okQ = string.IsNullOrEmpty(query) || e.Name.ToLowerInvariant().Contains(query) || e.Value.ToLowerInvariant().Contains(query);
                    bool okR = string.IsNullOrEmpty(role) || e.ControlType.ToLowerInvariant().Contains(role);
                    bool okA = string.IsNullOrEmpty(autoId) || e.AutomationId.ToLowerInvariant().Contains(autoId);
                    if (okQ && okR && okA)
                    {
                        matches.Add(new Dictionary<string, object>
                        {
                            { "ref", e.RefId },
                            { "role", e.ControlType },
                            { "name", e.Name },
                            { "automationId", e.AutomationId },
                            { "value", e.Value },
                            { "center", new Dictionary<string, object> { { "x", e.X + e.Width / 2 }, { "y", e.Y + e.Height / 2 } } },
                            { "bounds", new Dictionary<string, object> { { "x", e.X }, { "y", e.Y }, { "width", e.Width }, { "height", e.Height } } }
                        });
                    }
                }
            }
            return new Dictionary<string, object>
            {
                { "count", matches.Count },
                { "matches", matches }
            };
        }

        private static RefEntry LookupRef(Dictionary<string, object> p)
        {
            string refId = GetStr(p, "ref", "");
            if (!string.IsNullOrEmpty(refId))
            {
                lock (CacheLock)
                {
                    if (RefCache.ContainsKey(refId)) return RefCache[refId];
                }
                throw new Exception("UIA ref not found in cache: " + refId + ". Call desktop_ui_tree first.");
            }
            string query = GetStr(p, "name", GetStr(p, "query", "")).ToLowerInvariant();
            if (!string.IsNullOrEmpty(query))
            {
                if (RefCache.Count == 0) HandleUiTree(p);
                lock (CacheLock)
                {
                    foreach (RefEntry e in RefCache.Values)
                    {
                        if (e.Name.ToLowerInvariant().Contains(query)) return e;
                    }
                }
                throw new Exception("No UIA element matched name: " + query);
            }
            return null;
        }

        private static void PauseOnHumanTakeover(string detail)
        {
            _paused = true;
            _pauseReason = "human_mouse_takeover";
            PersistSharedSafetyState();
            EmitEvent("safety_paused", new Dictionary<string, object>
            {
                { "paused", true },
                { "killSwitchLatched", _killSwitchLatched },
                { "reason", "human_mouse_takeover" },
                { "detail", detail ?? "" },
                { "ts", DateTime.UtcNow.ToString("o") }
            });
            try
            {
                if (_overlayForm != null && !_overlayForm.IsDisposed)
                {
                    _overlayForm.BeginInvoke(new Action(delegate
                    {
                        _overlayForm.ClearShapes();
                        List<AnnotationShape> shapes = new List<AnnotationShape>();
                        shapes.Add(new AnnotationShape
                        {
                            Kind = "banner",
                            Label = "DI Dive Paused — Human Mouse Takeover (>80px)",
                            Color = Color.FromArgb(255, 245, 158, 11)
                        });
                        _overlayForm.ShowAnnotations(shapes, 2000);
                    }));
                }
            }
            catch { }
        }

        // Real cursor motion for a visible UIA target (focusing its window first if invoked from the HUD).
        private static bool MovePointerForVisibleRef(RefEntry entry)
        {
            if (entry.Hwnd == 0) return false;
            IntPtr targetHwnd = new IntPtr(entry.Hwnd);
            if (!NativeWin32.IsWindow(targetHwnd)) return false;
            if (NativeWin32.GetForegroundWindow() != targetHwnd)
            {
                if (!EnsureWindowForeground(targetHwnd)) return false;
                Thread.Sleep(25);
            }
            System.Windows.Rect rect;
            try {
                if (entry.Element.Current.IsOffscreen) return false;
                rect = entry.Element.Current.BoundingRectangle;
            } catch { return false; }
            if (rect.IsEmpty || rect.Width < 2 || rect.Height < 2) return false;
            int x = (int)(rect.X + rect.Width / 2), y = (int)(rect.Y + rect.Height / 2);
            int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            if (x < vx || y < vy || x >= vx + NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN) ||
                y >= vy + NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN)) return false;
            EnsureNotPaused();
            string badge = string.IsNullOrEmpty(entry.Name) ? "DI Dive" : ("DI Dive · " + (entry.Name.Length > 22 ? entry.Name.Substring(0, 22) : entry.Name));
            SmoothMoveTo(x, y, 260, true, badge);
            VerifyPointer(x, y, 24);
            EnsureNotPaused();
            if (NativeWin32.GetForegroundWindow() != targetHwnd)
                throw new Exception("Foreground changed during pointer movement; action cancelled.");
            return true;
        }

        private static Dictionary<string, object> HandleInvoke(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            RefEntry entry = LookupRef(p);
            if (entry == null) throw new Exception("Provide 'ref' or 'name' to desktop_invoke.");

            bool pointerMoved = MovePointerForVisibleRef(entry);
            object patObj;
            if (entry.Element.TryGetCurrentPattern(InvokePattern.Pattern, out patObj))
            {
                ((InvokePattern)patObj).Invoke();
                return new Dictionary<string, object> { { "invoked", true }, { "pointerMoved", pointerMoved }, { "pattern", "InvokePattern" }, { "ref", entry.RefId }, { "name", entry.Name } };
            }
            if (entry.Element.TryGetCurrentPattern(TogglePattern.Pattern, out patObj))
            {
                ((TogglePattern)patObj).Toggle();
                return new Dictionary<string, object> { { "invoked", true }, { "pointerMoved", pointerMoved }, { "pattern", "TogglePattern" }, { "ref", entry.RefId }, { "name", entry.Name } };
            }
            if (entry.Element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out patObj))
            {
                ((SelectionItemPattern)patObj).Select();
                return new Dictionary<string, object> { { "invoked", true }, { "pointerMoved", pointerMoved }, { "pattern", "SelectionItemPattern" }, { "ref", entry.RefId }, { "name", entry.Name } };
            }
            if (entry.Element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out patObj))
            {
                ExpandCollapsePattern ecp = (ExpandCollapsePattern)patObj;
                if (ecp.Current.ExpandCollapseState == ExpandCollapseState.Collapsed) ecp.Expand();
                else ecp.Collapse();
                return new Dictionary<string, object> { { "invoked", true }, { "pointerMoved", pointerMoved }, { "pattern", "ExpandCollapsePattern" }, { "ref", entry.RefId }, { "name", entry.Name } };
            }

            if (GetBool(p, "fallbackClick", true))
            {
                // Never blindly click coordinates on an occluded background window — focus target first!
                if (entry.Hwnd != 0)
                {
                    IntPtr targetHwnd = new IntPtr(entry.Hwnd);
                    if (NativeWin32.IsWindow(targetHwnd) && NativeWin32.GetForegroundWindow() != targetHwnd)
                    {
                        EnsureWindowForeground(targetHwnd);
                        Thread.Sleep(35);
                    }
                }
                Dictionary<string, object> clickP = new Dictionary<string, object>
                {
                    { "x", entry.X + entry.Width / 2 },
                    { "y", entry.Y + entry.Height / 2 },
                    { "smooth", GetBool(p, "smooth", true) }
                };
                HandleClick(clickP);
                return new Dictionary<string, object> { { "invoked", true }, { "pattern", "CoordinateClickFallback" }, { "ref", entry.RefId }, { "name", entry.Name } };
            }

            throw new Exception("Target UIA element does not expose Invoke/Toggle/Selection patterns.");
        }

        private static Dictionary<string, object> HandleSetValue(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            RefEntry entry = LookupRef(p);
            if (entry == null) throw new Exception("Provide 'ref' or 'name' to desktop_set_value.");
            string value = GetStr(p, "value", GetStr(p, "text", ""));

            object patObj;
            bool pointerMoved = MovePointerForVisibleRef(entry);
            string mode = "ValuePattern";
            if (entry.Element.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
            {
                ValuePattern vp = (ValuePattern)patObj;
                if (!vp.Current.IsReadOnly)
                {
                    vp.SetValue(value);
                }
                else
                {
                    throw new Exception("Target UIA control is read-only.");
                }
            }
            else
            {
                mode = "FocusAndSendInputFallback";
                try { entry.Element.SetFocus(); } catch { }
                SendUnicodeText(value);
            }

            if (GetBool(p, "submit", false))
            {
                SendKeyChord("Enter");
            }
            return new Dictionary<string, object>
            {
                { "updated", true },
                { "pointerMoved", pointerMoved },
                { "mode", mode },
                { "ref", entry.RefId },
                { "length", value.Length }
            };
        }

        private static void MoveMouseAbsolute(int x, int y)
        {
            int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN));

            if (x < vx || y < vy || x >= vx + vw || y >= vy + vh) throw new Exception("Pointer target is outside the virtual screen.");
            int nx = (int)Math.Round(((double)(x - vx) * 65535.0) / Math.Max(1, vw - 1));
            int ny = (int)Math.Round(((double)(y - vy) * 65535.0) / Math.Max(1, vh - 1));

            NativeWin32.INPUT[] inputs = new NativeWin32.INPUT[1];
            inputs[0].type = NativeWin32.INPUT_MOUSE;
            inputs[0].U.mi.dx = nx;
            inputs[0].U.mi.dy = ny;
            inputs[0].U.mi.dwFlags = NativeWin32.MOUSEEVENTF_MOVE | NativeWin32.MOUSEEVENTF_ABSOLUTE | NativeWin32.MOUSEEVENTF_VIRTUALDESK;
            if (NativeWin32.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeWin32.INPUT))) != 1) throw new Exception("Windows rejected pointer movement. Check desktop access.");
        }

        private static void RenderDynamicAiCursor(int x, int y, string badge, bool clicking, int rippleRadius, int holdMs, bool resetTrail = false, bool sync = false)
        {
            try
            {
                if (_overlayForm != null && !_overlayForm.IsDisposed)
                {
                    Action paint = delegate
                    {
                        _overlayForm.UpdateAiCursor(x, y, badge, clicking, rippleRadius, holdMs, resetTrail);
                    };
                    if (sync && _overlayForm.InvokeRequired)
                    {
                        _overlayForm.Invoke(paint);
                    }
                    else if (_overlayForm.InvokeRequired)
                    {
                        _overlayForm.BeginInvoke(paint);
                    }
                    else
                    {
                        paint();
                    }
                }
            }
            catch { }
        }

        private static void GlideCursorToWindowIfOutside(IntPtr hwnd, string badge, int durationMs = 320)
        {
            try
            {
                if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd) || NativeWin32.IsIconic(hwnd)) return;
                NativeWin32.RECT rc;
                if (!NativeWin32.GetWindowRect(hwnd, out rc)) return;
                int w = rc.Right - rc.Left;
                int h = rc.Bottom - rc.Top;
                if (w < 80 || h < 80) return;

                NativeWin32.POINT cur;
                if (!NativeWin32.GetCursorPos(out cur)) return;

                int marginX = Math.Min(60, w / 5);
                int marginY = Math.Min(70, h / 5);
                bool inside = cur.X >= rc.Left + marginX && cur.X <= rc.Right - marginX &&
                              cur.Y >= rc.Top + marginY && cur.Y <= rc.Bottom - marginY;
                if (!inside)
                {
                    int tx = rc.Left + w / 2;
                    int ty = rc.Top + Math.Min(h / 2, 280);
                    int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
                    int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
                    int vw = NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN);
                    int vh = NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN);
                    tx = Math.Max(vx + 20, Math.Min(vx + vw - 20, tx));
                    ty = Math.Max(vy + 20, Math.Min(vy + vh - 20, ty));
                    SmoothMoveTo(tx, ty, durationMs, true, badge);
                }
                else
                {
                    RenderDynamicAiCursor(cur.X, cur.Y, badge, false, 0, 2400, true, true);
                }
            }
            catch { }
        }

        private static void SmoothMoveTo(int targetX, int targetY, int durationMs, bool checkHumanTakeover, string cursorBadge = "DI Dive")
        {
            NativeWin32.POINT start;
            NativeWin32.GetCursorPos(out start);
            double dx = targetX - start.X;
            double dy = targetY - start.Y;
            double dist = Math.Sqrt(dx * dx + dy * dy);
            if (dist < 4 || durationMs == 0)
            {
                EnsureNotPaused();
                MoveMouseAbsolute(targetX, targetY);
                RenderDynamicAiCursor(targetX, targetY, cursorBadge, false, 0, 2400, true, true);
                return;
            }

            // Clearly visible human-trackable 60fps distance-adaptive Bezier glide (300ms-540ms default)
            int effectiveMs = durationMs > 0
                ? Math.Max(200, Math.Min(900, durationMs))
                : (int)Math.Max(300, Math.Min(540, Math.Round(220.0 + dist * 0.22)));

            int steps = Math.Max(16, Math.Min(56, (int)Math.Round(effectiveMs * 0.060)));
            // Subtle natural cubic-Bezier curve perpendicular to trajectory
            double arcOffset = Math.Min(26.0, Math.Max(4.0, dist * 0.045));
            double cx1 = start.X + dx * 0.30 - (dy / Math.Max(1.0, dist)) * arcOffset;
            double cy1 = start.Y + dy * 0.30 + (dx / Math.Max(1.0, dist)) * arcOffset;
            double cx2 = start.X + dx * 0.70 + (dy / Math.Max(1.0, dist)) * (arcOffset * 0.35);
            double cy2 = start.Y + dy * 0.70 - (dx / Math.Max(1.0, dist)) * (arcOffset * 0.35);

            int prevSetX = start.X;
            int prevSetY = start.Y;
            double frameMs = (double)effectiveMs / steps;
            System.Diagnostics.Stopwatch sw = System.Diagnostics.Stopwatch.StartNew();

            // Show crisp AI reticle immediately at start
            RenderDynamicAiCursor(start.X, start.Y, cursorBadge, false, 0, 2400, true, true);

            for (int i = 1; i <= steps; i++)
            {
                EnsureNotPaused();
                if (checkHumanTakeover)
                {
                    NativeWin32.POINT cur;
                    NativeWin32.GetCursorPos(out cur);
                    double dev = Math.Sqrt(Math.Pow(cur.X - prevSetX, 2) + Math.Pow(cur.Y - prevSetY, 2));
                    if (dev > 80.0)
                    {
                        PauseOnHumanTakeover("deviation=" + Math.Round(dev));
                        throw new Exception("Human mouse takeover detected (>80px cursor deviation). Automation paused safely.");
                    }
                }

                // Minimum-jerk velocity profile, with zero endpoint acceleration.
                double rawT = Math.Min(1.0, Math.Max((double)i / steps, sw.Elapsed.TotalMilliseconds / effectiveMs));
                double t = rawT * rawT * rawT * (10.0 + rawT * (-15.0 + 6.0 * rawT));
                double u = 1.0 - t;
                double px = u * u * u * start.X + 3 * u * u * t * cx1 + 3 * u * t * t * cx2 + t * t * t * targetX;
                double py = u * u * u * start.Y + 3 * u * u * t * cy1 + 3 * u * t * t * cy2 + t * t * t * targetY;

                prevSetX = (int)Math.Round(px);
                prevSetY = (int)Math.Round(py);
                MoveMouseAbsolute(prevSetX, prevSetY);
                // Frame-locked sync paint with subtle breadcrumb dots along motion path
                RenderDynamicAiCursor(prevSetX, prevSetY, cursorBadge, false, 0, 2400, false, true);

                // Skip overdue frames instead of replaying motion after an expensive repaint.
                i = Math.Max(i, Math.Min(steps - 1, (int)Math.Floor(sw.Elapsed.TotalMilliseconds / frameMs)));
                double targetElapsed = Math.Min(steps, i) * frameMs;
                double remain = targetElapsed - sw.Elapsed.TotalMilliseconds;
                if (remain > 2.0)
                {
                    Thread.Sleep((int)Math.Floor(remain));
                }
            }
            EnsureNotPaused();
            if (checkHumanTakeover) VerifyPointer(prevSetX, prevSetY, 80);
            MoveMouseAbsolute(targetX, targetY);
            RenderDynamicAiCursor(targetX, targetY, cursorBadge, false, 0, 2400, false, true);
        }

        private static void VerifyPointer(int x, int y, int tolerance)
        {
            NativeWin32.POINT actual;
            if (!NativeWin32.GetCursorPos(out actual) || Math.Abs(actual.X - x) > tolerance || Math.Abs(actual.Y - y) > tolerance)
            {
                if (tolerance >= 24) PauseOnHumanTakeover("verify_pointer");
                throw new Exception("Pointer moved by user during action. Input stopped safely before click.");
            }
        }

        private static void ResolveCoordinates(Dictionary<string, object> p, out int x, out int y, out string refLabel)
        {
            refLabel = "";
            if (p.ContainsKey("ref") || p.ContainsKey("name"))
            {
                RefEntry entry = LookupRef(p);
                if (entry != null)
                {
                    if (entry.Hwnd != 0)
                    {
                        IntPtr targetHwnd = new IntPtr(entry.Hwnd);
                        if (NativeWin32.IsWindow(targetHwnd) && NativeWin32.GetForegroundWindow() != targetHwnd)
                        {
                            if (!EnsureWindowForeground(targetHwnd)) throw new Exception("Target window did not become foreground. Input cancelled.");
                        }
                    }
                    if (entry.Hwnd != 0 && (!NativeWin32.IsWindow(new IntPtr(entry.Hwnd)) || NativeWin32.GetForegroundWindow() != new IntPtr(entry.Hwnd)))
                        throw new Exception("Target window changed. Refresh UIA before input.");
                    System.Windows.Rect bounds;
                    try {
                        if (entry.Element.Current.IsOffscreen || !entry.Element.Current.IsEnabled) throw new Exception("Target is offscreen or disabled.");
                        bounds = entry.Element.Current.BoundingRectangle;
                    } catch (Exception ex) { throw new Exception("UIA target is no longer actionable. Refresh UIA: " + ex.Message); }
                    if (bounds.IsEmpty || bounds.Width < 2 || bounds.Height < 2) throw new Exception("Target has no actionable bounds. Refresh UIA.");
                    x = (int)Math.Round(bounds.X + bounds.Width / 2);
                    y = (int)Math.Round(bounds.Y + bounds.Height / 2);
                    refLabel = entry.RefId + " " + entry.Name;
                    return;
                }
            }
            if (!p.ContainsKey("x") || !p.ContainsKey("y"))
            {
                throw new Exception("Provide either UIA 'ref'/'name' or physical ('x', 'y') coordinates.");
            }
            x = GetInt(p, "x", 0);
            y = GetInt(p, "y", 0);
        }

        private static Dictionary<string, object> HandleMove(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            int x, y;
            string label;
            ResolveCoordinates(p, out x, out y, out label);
            bool smooth = GetBool(p, "smooth", true);
            int durationMs = p.ContainsKey("durationMs") ? GetInt(p, "durationMs", 150) : -1;
            string badge = string.IsNullOrEmpty(label) ? "DI Dive · Moving" : ("DI Dive · " + label);
            if (badge.Length > 34) badge = badge.Substring(0, 34);
            if (smooth) SmoothMoveTo(x, y, durationMs, GetBool(p, "takeoverGuard", true), badge);
            else
            {
                MoveMouseAbsolute(x, y);
                RenderDynamicAiCursor(x, y, badge, false, 0, 900);
            }

            VerifyPointer(x, y, 2);
            return new Dictionary<string, object> { { "x", x }, { "y", y }, { "smooth", smooth }, { "aiCursor", true }, { "verified", true } };
        }

        private static void SendMouseButton(uint downFlag, uint upFlag)
        {
            NativeWin32.INPUT[] inputs = new NativeWin32.INPUT[2];
            inputs[0].type = NativeWin32.INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = downFlag;
            inputs[1].type = NativeWin32.INPUT_MOUSE;
            inputs[1].U.mi.dwFlags = upFlag;
            uint inserted = NativeWin32.SendInput(2, inputs, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            if (inserted != 2) {
                if (inserted == 1) NativeWin32.SendInput(1, new NativeWin32.INPUT[] { inputs[1] }, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
                throw new Exception("Windows did not accept the complete mouse click.");
            }
        }

        private static Dictionary<string, object> HandleClick(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            int x, y;
            string label;
            ResolveCoordinates(p, out x, out y, out label);
            bool smooth = GetBool(p, "smooth", true);
            string button = GetStr(p, "button", "left").ToLowerInvariant();
            int clicks = Math.Max(1, Math.Min(3, GetInt(p, "clicks", GetBool(p, "doubleClick", false) ? 2 : 1)));

            string clickBadge = string.IsNullOrEmpty(label) ? "DI Dive · Click" : ("DI Dive · " + label);
            if (clickBadge.Length > 34) clickBadge = clickBadge.Substring(0, 34);

            IntPtr foregroundBeforeMove = NativeWin32.GetForegroundWindow();
            if (smooth) SmoothMoveTo(x, y, p.ContainsKey("durationMs") ? GetInt(p, "durationMs", 360) : -1, true, clickBadge);
            else MoveMouseAbsolute(x, y);

            if (GetBool(p, "visualHint", true))
            {
                ShowQuickRing(x, y, string.IsNullOrEmpty(label) ? "Click" : label);
            }
            RenderDynamicAiCursor(x, y, clickBadge, true, 22, 900, true, true);

            uint down = NativeWin32.MOUSEEVENTF_LEFTDOWN;
            uint up = NativeWin32.MOUSEEVENTF_LEFTUP;
            if (button == "right") { down = NativeWin32.MOUSEEVENTF_RIGHTDOWN; up = NativeWin32.MOUSEEVENTF_RIGHTUP; }
            else if (button == "middle") { down = NativeWin32.MOUSEEVENTF_MIDDLEDOWN; up = NativeWin32.MOUSEEVENTF_MIDDLEUP; }

            for (int i = 0; i < clicks; i++)
            {
                EnsureNotPaused();
                VerifyPointer(x, y, 2);
                if (i == 0 && foregroundBeforeMove != NativeWin32.GetForegroundWindow())
                    throw new Exception("Foreground changed during pointer movement. Click cancelled.");
                SendMouseButton(down, up);
                if (i < clicks - 1) Thread.Sleep(35);
            }
            Thread.Sleep(24);
            RenderDynamicAiCursor(x, y, clickBadge, true, 34, 2200, true, true);
            return new Dictionary<string, object> { { "clicked", true }, { "x", x }, { "y", y }, { "button", button }, { "clicks", clicks }, { "aiCursor", true } };
        }

        private static Dictionary<string, object> HandleDrag(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            int fromX = GetInt(p, "fromX", 0);
            int fromY = GetInt(p, "fromY", 0);
            int toX = GetInt(p, "toX", 0);
            int toY = GetInt(p, "toY", 0);

            SmoothMoveTo(fromX, fromY, 110, true, "DI Drive · Drag");
            NativeWin32.INPUT[] down = new NativeWin32.INPUT[1];
            down[0].type = NativeWin32.INPUT_MOUSE;
            down[0].U.mi.dwFlags = NativeWin32.MOUSEEVENTF_LEFTDOWN;
            NativeWin32.SendInput(1, down, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            Thread.Sleep(35);
            try
            {
                SmoothMoveTo(toX, toY, GetInt(p, "durationMs", 220), true, "DI Drive · Dragging");
            }
            finally
            {
                NativeWin32.INPUT[] up = new NativeWin32.INPUT[1];
                up[0].type = NativeWin32.INPUT_MOUSE;
                up[0].U.mi.dwFlags = NativeWin32.MOUSEEVENTF_LEFTUP;
                NativeWin32.SendInput(1, up, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            }
            return new Dictionary<string, object> { { "dragged", true }, { "fromX", fromX }, { "fromY", fromY }, { "toX", toX }, { "toY", toY } };
        }

        private static void SendUnicodeText(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            List<NativeWin32.INPUT> list = new List<NativeWin32.INPUT>(text.Length * 2);
            foreach (char ch in text)
            {
                if (ch == '\r') continue;
                if (ch == '\n')
                {
                    NativeWin32.INPUT kd = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                    kd.U.ki.wVk = 0x0D;
                    NativeWin32.INPUT ku = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                    ku.U.ki.wVk = 0x0D;
                    ku.U.ki.dwFlags = NativeWin32.KEYEVENTF_KEYUP;
                    list.Add(kd);
                    list.Add(ku);
                    continue;
                }
                NativeWin32.INPUT down = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                down.U.ki.wScan = (ushort)ch;
                down.U.ki.dwFlags = NativeWin32.KEYEVENTF_UNICODE;
                NativeWin32.INPUT up = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                up.U.ki.wScan = (ushort)ch;
                up.U.ki.dwFlags = NativeWin32.KEYEVENTF_UNICODE | NativeWin32.KEYEVENTF_KEYUP;
                list.Add(down);
                list.Add(up);
            }
            if (list.Count > 0)
            {
                NativeWin32.SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            }
        }

        private static Dictionary<string, object> HandleTypeText(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            string text = GetStr(p, "text", "");
            GlideCursorToWindowIfOutside(NativeWin32.GetForegroundWindow(), "DI Dive · Writing...", 300);
            if (GetBool(p, "clearFirst", false))
            {
                SendKeyChord("Ctrl+A");
                Thread.Sleep(25);
                SendKeyChord("Backspace");
                Thread.Sleep(25);
            }
            SendUnicodeText(text);
            if (GetBool(p, "pressEnter", false))
            {
                Thread.Sleep(25);
                SendKeyChord("Enter");
            }
            return new Dictionary<string, object> { { "typed", true }, { "length", text.Length } };
        }

        private static ushort ResolveVk(string token)
        {
            string k = token.Trim().ToLowerInvariant();
            if (k == "ctrl" || k == "control") return 0x11;
            if (k == "alt") return 0x12;
            if (k == "shift") return 0x10;
            if (k == "win" || k == "meta" || k == "super" || k == "cmd") return 0x5B;
            if (k == "enter" || k == "return") return 0x0D;
            if (k == "tab") return 0x09;
            if (k == "esc" || k == "escape") return 0x1B;
            if (k == "space") return 0x20;
            if (k == "backspace" || k == "bs") return 0x08;
            if (k == "delete" || k == "del") return 0x2E;
            if (k == "insert" || k == "ins") return 0x2D;
            if (k == "home") return 0x24;
            if (k == "end") return 0x23;
            if (k == "pageup" || k == "pgup") return 0x21;
            if (k == "pagedown" || k == "pgdn") return 0x22;
            if (k == "left") return 0x25;
            if (k == "up") return 0x26;
            if (k == "right") return 0x27;
            if (k == "down") return 0x28;
            if (k.Length == 1)
            {
                char c = char.ToUpperInvariant(k[0]);
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (ushort)c;
            }
            if (k.StartsWith("f"))
            {
                int fn;
                if (int.TryParse(k.Substring(1), out fn) && fn >= 1 && fn <= 24) return (ushort)(0x6F + fn);
            }
            throw new Exception("Unsupported key token: " + token);
        }

        private static void SendKeyChord(string chord)
        {
            string[] parts = chord.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) throw new Exception("Empty hotkey chord.");
            List<ushort> vks = new List<ushort>();
            foreach (string part in parts) vks.Add(ResolveVk(part));

            List<NativeWin32.INPUT> inputs = new List<NativeWin32.INPUT>();
            for (int i = 0; i < vks.Count; i++)
            {
                NativeWin32.INPUT inp = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                inp.U.ki.wVk = vks[i];
                inputs.Add(inp);
            }
            for (int i = vks.Count - 1; i >= 0; i--)
            {
                NativeWin32.INPUT inp = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                inp.U.ki.wVk = vks[i];
                inp.U.ki.dwFlags = NativeWin32.KEYEVENTF_KEYUP;
                inputs.Add(inp);
            }
            NativeWin32.SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(NativeWin32.INPUT)));
        }

        private static Dictionary<string, object> HandleHotkey(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            string keys = GetStr(p, "keys", GetStr(p, "chord", ""));
            string lower = keys.ToLowerInvariant();
            if (!lower.Contains("alt+tab") && !lower.Contains("win"))
            {
                GlideCursorToWindowIfOutside(NativeWin32.GetForegroundWindow(), "DI Dive · " + keys, 280);
            }
            SendKeyChord(keys);
            return new Dictionary<string, object> { { "sent", true }, { "keys", keys } };
        }

        private static Dictionary<string, object> HandleScroll(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            if (p.ContainsKey("x") || p.ContainsKey("ref"))
            {
                int x, y;
                string lbl;
                ResolveCoordinates(p, out x, out y, out lbl);
                SmoothMoveTo(x, y, 280, true, string.IsNullOrEmpty(lbl) ? "DI Dive · Scroll" : ("DI Dive · Scroll " + lbl));
            }
            else
            {
                GlideCursorToWindowIfOutside(NativeWin32.GetForegroundWindow(), "DI Dive · Scroll", 260);
            }
            int amount = GetInt(p, "amount", -360);
            bool horizontal = GetBool(p, "horizontal", false);
            NativeWin32.INPUT[] inputs = new NativeWin32.INPUT[1];
            inputs[0].type = NativeWin32.INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = horizontal ? NativeWin32.MOUSEEVENTF_HWHEEL : NativeWin32.MOUSEEVENTF_WHEEL;
            inputs[0].U.mi.mouseData = unchecked((uint)amount);
            NativeWin32.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            return new Dictionary<string, object> { { "scrolled", true }, { "amount", amount }, { "horizontal", horizontal } };
        }

        private static ulong[] Compute8x8TileHashes(Bitmap bmp)
        {
            const int G = 8;
            ulong[] hashes = new ulong[G * G];
            for (int i = 0; i < hashes.Length; i++) hashes[i] = 14695981039346656037UL;

            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                int stride = bd.Stride;
                int w = bmp.Width;
                int h = bmp.Height;
                byte[] row = new byte[Math.Abs(stride)];
                int stepY = Math.Max(1, h / 128);
                int stepX = Math.Max(1, w / 128);

                for (int y = 0; y < h; y += stepY)
                {
                    IntPtr ptr = new IntPtr(bd.Scan0.ToInt64() + (long)y * stride);
                    Marshal.Copy(ptr, row, 0, row.Length);
                    int ty = Math.Min(G - 1, (y * G) / Math.Max(1, h));
                    for (int x = 0; x < w; x += stepX)
                    {
                        int tx = Math.Min(G - 1, (x * G) / Math.Max(1, w));
                        int off = x * 3;
                        if (off + 2 < row.Length)
                        {
                            ulong hv = hashes[ty * G + tx];
                            hv ^= (ulong)(row[off] >> 3); hv *= 1099511628211UL;
                            hv ^= (ulong)(row[off + 1] >> 3); hv *= 1099511628211UL;
                            hv ^= (ulong)(row[off + 2] >> 3); hv *= 1099511628211UL;
                            hashes[ty * G + tx] = hv;
                        }
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(bd);
            }
            return hashes;
        }

        private static void DrawSetOfMarks(Bitmap bmp, int originX, int originY)
        {
            List<RefEntry> entries;
            lock (CacheLock) { entries = new List<RefEntry>(RefCache.Values); }
            if (entries.Count == 0) return;

            using (Graphics g = Graphics.FromImage(bmp))
            using (Pen boxPen = new Pen(Color.FromArgb(220, 6, 182, 212), 2f))
            using (SolidBrush tagBg = new SolidBrush(Color.FromArgb(230, 15, 23, 42)))
            using (SolidBrush tagFg = new SolidBrush(Color.FromArgb(255, 34, 211, 238)))
            using (Font f = new Font("Segoe UI", 9f, System.Drawing.FontStyle.Bold))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                int drawn = 0;
                foreach (RefEntry e in entries)
                {
                    if (drawn >= 90) break;
                    int rx = e.X - originX;
                    int ry = e.Y - originY;
                    if (rx + e.Width < 0 || ry + e.Height < 0 || rx > bmp.Width || ry > bmp.Height) continue;
                    g.DrawRectangle(boxPen, rx, ry, e.Width, e.Height);
                    string num = e.RefId.Replace("u_", "");
                    SizeF sz = g.MeasureString(num, f);
                    int tw = (int)sz.Width + 6;
                    int th = (int)sz.Height + 2;
                    int tx = Math.Max(0, Math.Min(bmp.Width - tw, rx));
                    int ty = Math.Max(0, ry - th);
                    g.FillRectangle(tagBg, tx, ty, tw, th);
                    g.DrawString(num, f, tagFg, tx + 3, ty + 1);
                    drawn++;
                }
            }
        }

        private static Dictionary<string, object> HandleScreenshot(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            Stopwatch sw = Stopwatch.StartNew();
            int originX = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int originY = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            int capW = NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN);
            int capH = NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN);
            string targetKey = "screen";

            IntPtr targetHwnd = IntPtr.Zero;
            if (p.ContainsKey("hwnd") || p.ContainsKey("titleContains") || GetBool(p, "activeWindowOnly", false))
            {
                targetHwnd = ResolveTargetHwnd(p);
                if (targetHwnd != IntPtr.Zero)
                {
                    NativeWin32.RECT rc;
                    NativeWin32.GetWindowRect(targetHwnd, out rc);
                    if (rc.Right > rc.Left && rc.Bottom > rc.Top)
                    {
                        originX = rc.Left;
                        originY = rc.Top;
                        capW = rc.Right - rc.Left;
                        capH = rc.Bottom - rc.Top;
                        targetKey = "hwnd_" + targetHwnd.ToInt64();
                    }
                }
            }
            else if (p.ContainsKey("region"))
            {
                Dictionary<string, object> reg = GetDict(p, "region");
                originX = GetInt(reg, "x", originX);
                originY = GetInt(reg, "y", originY);
                capW = Math.Max(16, GetInt(reg, "width", capW));
                capH = Math.Max(16, GetInt(reg, "height", capH));
                targetKey = "region";
            }

            Bitmap rawBmp = new Bitmap(Math.Max(1, capW), Math.Max(1, capH), PixelFormat.Format24bppRgb);
            try
            {
                bool capturedByPrint = false;
                if (targetHwnd != IntPtr.Zero && GetBool(p, "backgroundCapture", false))
                {
                    using (Graphics g = Graphics.FromImage(rawBmp))
                    {
                        IntPtr hdc = g.GetHdc();
                        try
                        {
                            capturedByPrint = NativeWin32.PrintWindow(targetHwnd, hdc, NativeWin32.PW_RENDERFULLCONTENT);
                        }
                        finally { g.ReleaseHdc(hdc); }
                    }
                }
                if (!capturedByPrint)
                {
                    using (Graphics g = Graphics.FromImage(rawBmp))
                    {
                        g.CopyFromScreen(originX, originY, 0, 0, new System.Drawing.Size(capW, capH), CopyPixelOperation.SourceCopy);
                    }
                }

                // 8x8 FNV-1a tile delta diff
                ulong[] curHashes = Compute8x8TileHashes(rawBmp);
                int changedCount = 64;
                int minTx = 0, minTy = 0, maxTx = 7, maxTy = 7;
                bool hadPrev = TileHashes.ContainsKey(targetKey);
                if (hadPrev)
                {
                    ulong[] prev = TileHashes[targetKey];
                    changedCount = 0;
                    minTx = 8; minTy = 8; maxTx = -1; maxTy = -1;
                    for (int ty = 0; ty < 8; ty++)
                    {
                        for (int tx = 0; tx < 8; tx++)
                        {
                            if (curHashes[ty * 8 + tx] != prev[ty * 8 + tx])
                            {
                                changedCount++;
                                if (tx < minTx) minTx = tx;
                                if (ty < minTy) minTy = ty;
                                if (tx > maxTx) maxTx = tx;
                                if (ty > maxTy) maxTy = ty;
                            }
                        }
                    }
                }
                TileHashes[targetKey] = curHashes;

                Dictionary<string, object> dirtyRect = null;
                if (changedCount > 0 && changedCount < 64)
                {
                    int dx = Math.Max(0, (minTx * capW) / 8 - 16);
                    int dy = Math.Max(0, (minTy * capH) / 8 - 16);
                    int dr = Math.Min(capW, ((maxTx + 1) * capW) / 8 + 16);
                    int db = Math.Min(capH, ((maxTy + 1) * capH) / 8 + 16);
                    dirtyRect = new Dictionary<string, object>
                    {
                        { "x", originX + dx }, { "y", originY + dy },
                        { "width", Math.Max(1, dr - dx) }, { "height", Math.Max(1, db - dy) },
                        { "relX", dx }, { "relY", dy }
                    };
                }

                if (GetBool(p, "annotateSom", false))
                {
                    DrawSetOfMarks(rawBmp, originX, originY);
                }

                Bitmap workBmp = rawBmp;
                bool croppedDelta = false;
                if (GetBool(p, "deltaOnly", false) && dirtyRect != null)
                {
                    int relX = (int)dirtyRect["relX"];
                    int relY = (int)dirtyRect["relY"];
                    int dw = (int)dirtyRect["width"];
                    int dh = (int)dirtyRect["height"];
                    workBmp = rawBmp.Clone(new Rectangle(relX, relY, dw, dh), PixelFormat.Format24bppRgb);
                    originX = (int)dirtyRect["x"];
                    originY = (int)dirtyRect["y"];
                    capW = dw;
                    capH = dh;
                    croppedDelta = true;
                }

                int maxWidth = Math.Max(256, Math.Min(3840, GetInt(p, "maxWidth", 1280)));
                Bitmap finalBmp = workBmp;
                if (workBmp.Width > maxWidth)
                {
                    int newH = Math.Max(1, (int)Math.Round((double)workBmp.Height * maxWidth / workBmp.Width));
                    Bitmap scaled = new Bitmap(maxWidth, newH, PixelFormat.Format24bppRgb);
                    using (Graphics gs = Graphics.FromImage(scaled))
                    {
                        gs.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        gs.DrawImage(workBmp, 0, 0, maxWidth, newH);
                    }
                    finalBmp = scaled;
                }

                string format = GetStr(p, "format", "jpeg").ToLowerInvariant();
                int quality = Math.Max(30, Math.Min(100, GetInt(p, "quality", 82)));
                byte[] imgBytes;
                using (MemoryStream ms = new MemoryStream())
                {
                    if (format == "png")
                    {
                        finalBmp.Save(ms, ImageFormat.Png);
                    }
                    else
                    {
                        format = "jpeg";
                        ImageCodecInfo jpgEnc = GetEncoder(ImageFormat.Jpeg);
                        EncoderParameters ep = new EncoderParameters(1);
                        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                        finalBmp.Save(ms, jpgEnc, ep);
                    }
                    imgBytes = ms.ToArray();
                }

                bool copiedToClipboard = false;
                if (GetBool(p, "copyToClipboard", false))
                {
                    try
                    {
                        Bitmap clipCopy = new Bitmap(finalBmp);
                        ManualResetEvent done = new ManualResetEvent(false);
                        if (_overlayForm != null && !_overlayForm.IsDisposed)
                        {
                            _overlayForm.BeginInvoke(new Action(delegate
                            {
                                try
                                {
                                    System.Windows.Forms.Clipboard.SetImage(clipCopy);
                                    copiedToClipboard = true;
                                }
                                catch { }
                                finally
                                {
                                    clipCopy.Dispose();
                                    done.Set();
                                }
                            }));
                            done.WaitOne(1500);
                        }
                        else
                        {
                            clipCopy.Dispose();
                        }
                    }
                    catch { }
                }

                int outW = finalBmp.Width;
                int outH = finalBmp.Height;
                if (finalBmp != workBmp) finalBmp.Dispose();
                if (workBmp != rawBmp) workBmp.Dispose();

                sw.Stop();
                return new Dictionary<string, object>
                {
                    { "format", format },
                    { "mimeType", format == "png" ? "image/png" : "image/jpeg" },
                    { "width", outW },
                    { "height", outH },
                    { "physicalWidth", capW },
                    { "physicalHeight", capH },
                    { "originX", originX },
                    { "originY", originY },
                    { "scaleX", (double)capW / Math.Max(1, outW) },
                    { "scaleY", (double)capH / Math.Max(1, outH) },
                    { "elapsedMs", sw.ElapsedMilliseconds },
                    { "byteLength", imgBytes.Length },
                    { "copiedToClipboard", copiedToClipboard },
                    { "delta", new Dictionary<string, object> {
                        { "hadPreviousFrame", hadPrev },
                        { "changedTiles", changedCount },
                        { "totalTiles", 64 },
                        { "changeRatio", Math.Round(changedCount / 64.0, 4) },
                        { "croppedToDirtyRect", croppedDelta },
                        { "dirtyRect", dirtyRect }
                    }},
                    { "base64", Convert.ToBase64String(imgBytes) }
                };
            }
            finally
            {
                rawBmp.Dispose();
            }
        }

        private static ImageCodecInfo GetEncoder(ImageFormat fmt)
        {
            foreach (ImageCodecInfo c in ImageCodecInfo.GetImageDecoders())
            {
                if (c.FormatID == fmt.Guid) return c;
            }
            return null;
        }

        private static void ShowQuickRing(int x, int y, string label)
        {
            if (_overlayForm == null || _overlayForm.IsDisposed) return;
            try
            {
                _overlayForm.BeginInvoke(new Action(delegate
                {
                    List<AnnotationShape> list = new List<AnnotationShape>();
                    list.Add(new AnnotationShape { Kind = "ring", X = x, Y = y, Width = 36, Height = 36, Label = label, Color = Color.FromArgb(255, 34, 211, 238) });
                    _overlayForm.ShowAnnotations(list, 650);
                }));
            }
            catch { }
        }

        private static Dictionary<string, object> HandleAnnotate(Dictionary<string, object> p)
        {
            if (_overlayForm == null || _overlayForm.IsDisposed)
            {
                throw new Exception("Overlay UI thread is unavailable.");
            }
            if (GetBool(p, "clear", false))
            {
                _overlayForm.Invoke(new Action(delegate { _overlayForm.ClearShapes(); }));
                return new Dictionary<string, object> { { "cleared", true } };
            }

            int durationMs = GetInt(p, "durationMs", 2500);
            List<AnnotationShape> shapes = new List<AnnotationShape>();
            string banner = GetStr(p, "banner", "");
            if (!string.IsNullOrEmpty(banner))
            {
                shapes.Add(new AnnotationShape { Kind = "banner", Label = banner, Color = Color.FromArgb(255, 34, 211, 238) });
            }

            if (p.ContainsKey("ref"))
            {
                RefEntry e = LookupRef(p);
                if (e != null)
                {
                    shapes.Add(new AnnotationShape
                    {
                        Kind = GetStr(p, "kind", "box"),
                        X = e.X,
                        Y = e.Y,
                        Width = e.Width,
                        Height = e.Height,
                        Label = GetStr(p, "label", e.Name),
                        Color = Color.FromArgb(255, 34, 211, 238)
                    });
                }
            }
            else if (p.ContainsKey("x") && p.ContainsKey("y"))
            {
                shapes.Add(new AnnotationShape
                {
                    Kind = GetStr(p, "kind", "ring"),
                    X = GetInt(p, "x", 0),
                    Y = GetInt(p, "y", 0),
                    Width = GetInt(p, "width", 48),
                    Height = GetInt(p, "height", 48),
                    Label = GetStr(p, "label", ""),
                    Color = Color.FromArgb(255, 34, 211, 238)
                });
            }

            if (shapes.Count == 0)
            {
                shapes.Add(new AnnotationShape { Kind = "banner", Label = "DI Drive Overlay Active", Color = Color.FromArgb(255, 34, 211, 238) });
            }

            _overlayForm.Invoke(new Action(delegate { _overlayForm.ShowAnnotations(shapes, durationMs); }));
            return new Dictionary<string, object> { { "annotated", true }, { "shapeCount", shapes.Count }, { "durationMs", durationMs } };
        }

        private static Dictionary<string, object> HandleDockCompanion(Dictionary<string, object> p)
        {
            if (_companionDock == null || _companionDock.IsDisposed)
            {
                throw new Exception("Companion dock UI thread is unavailable.");
            }
            string action = GetStr(p, "action", "status").ToLowerInvariant();
            string host = GetStr(p, "host", "");
            string side = GetStr(p, "side", "");
            string mode = GetStr(p, "mode", "");
            string voiceState = GetStr(p, "voiceState", "");
            string voiceHint = GetStr(p, "voiceHint", "");
            bool alwaysVisible = GetBool(p, "alwaysVisible", false);
            bool? collapsed = p.ContainsKey("collapsed") ? (bool?)GetBool(p, "collapsed", false) : null;
            if (action == "collapse") collapsed = true;
            else if (action == "expand") collapsed = false;
            bool? customPosition = p.ContainsKey("customPosition") ? (bool?)GetBool(p, "customPosition", false) : null;
            if (GetBool(p, "resetPosition", false) || action == "reset_position") customPosition = false;
            int? customX = p.ContainsKey("x") ? (int?)GetInt(p, "x", 0) : null;
            int? customY = p.ContainsKey("y") ? (int?)GetInt(p, "y", 0) : null;

            Dictionary<string, object> snapshot = null;
            _companionDock.Invoke(new Action(delegate
            {
                if (!string.IsNullOrEmpty(host) && _overlayForm != null && !_overlayForm.IsDisposed)
                {
                    _overlayForm.SetHostAccent(host);
                }
                if (!string.IsNullOrEmpty(voiceState))
                {
                    _companionDock.SyncVoiceState(voiceState, voiceHint);
                }
                if (action == "show")
                {
                    _companionDock.Configure(true, string.IsNullOrEmpty(host) ? "auto" : host, side, mode, _paused, _killSwitchLatched, alwaysVisible, collapsed, customPosition, customX, customY);
                }
                else if (action == "hide")
                {
                    _companionDock.Configure(false, host, side, mode, _paused, _killSwitchLatched, false, collapsed, customPosition, customX, customY);
                }
                else if (action == "update" || action == "collapse" || action == "expand" || action == "reset_position")
                {
                    Dictionary<string, object> cur = _companionDock.GetState();
                    bool curEnabled = cur.ContainsKey("enabled") && (bool)cur["enabled"];
                    bool nextVisible = p.ContainsKey("visible") ? GetBool(p, "visible", curEnabled) : curEnabled;
                    _companionDock.Configure(nextVisible, host, side, mode, _paused, _killSwitchLatched, alwaysVisible, collapsed, customPosition, customX, customY);
                }
                snapshot = _companionDock.GetState();
            }));
            return snapshot;
        }

        private static Dictionary<string, object> HandleClipboard(Dictionary<string, object> p)
        {
            string action = GetStr(p, "action", "get").ToLowerInvariant();
            string resultText = "";
            Exception capEx = null;
            _hotkeyWindow.Invoke(new Action(delegate
            {
                try
                {
                    if (action == "set")
                    {
                        EnsureNotPaused();
                        string val = GetStr(p, "text", "");
                        if (string.IsNullOrEmpty(val)) Clipboard.Clear();
                        else Clipboard.SetText(val, TextDataFormat.UnicodeText);
                        resultText = val;
                    }
                    else
                    {
                        resultText = Clipboard.ContainsText() ? Clipboard.GetText(TextDataFormat.UnicodeText) : "";
                    }
                }
                catch (Exception ex) { capEx = ex; }
            }));
            if (capEx != null) throw capEx;
            return new Dictionary<string, object> { { "action", action }, { "text", resultText }, { "length", resultText.Length } };
        }

        // --- Safe JSON Dictionary Helpers ---
        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string k)
        {
            if (d != null && d.ContainsKey(k) && d[k] is Dictionary<string, object>) return (Dictionary<string, object>)d[k];
            return new Dictionary<string, object>();
        }

        private static string GetStr(Dictionary<string, object> d, string k, string def)
        {
            if (d != null && d.ContainsKey(k) && d[k] != null) return d[k].ToString();
            return def;
        }

        private static int GetInt(Dictionary<string, object> d, string k, int def)
        {
            if (d != null && d.ContainsKey(k) && d[k] != null)
            {
                int v;
                if (int.TryParse(d[k].ToString(), out v)) return v;
                double dv;
                if (double.TryParse(d[k].ToString(), out dv)) return (int)Math.Round(dv);
            }
            return def;
        }

        private static long GetLong(Dictionary<string, object> d, string k, long def)
        {
            if (d != null && d.ContainsKey(k) && d[k] != null)
            {
                long v;
                if (long.TryParse(d[k].ToString(), out v)) return v;
            }
            return def;
        }

        private static bool GetBool(Dictionary<string, object> d, string k, bool def)
        {
            if (d != null && d.ContainsKey(k) && d[k] != null)
            {
                bool v;
                if (bool.TryParse(d[k].ToString(), out v)) return v;
            }
            return def;
        }
    }
}

// DI Drive Native Windows Engine (v0.1.0)
// Compiled with Windows built-in .NET Framework 4.x csc.exe (C# 5 compatible, zero external SDK required).
// Capabilities:
//   - Per-Monitor DPI v2 Awareness (exact 1:1 physical coordinates on 100%-200% displays)
//   - Persistent newline-delimited JSON-RPC daemon over UTF-8 stdio
//   - Windows UI Automation (UIA) Semantic Tree + Ref Cache + Background-safe Invoke/Value/Toggle/Selection patterns
//   - Win32 SendInput Straight-Line Minimum-Jerk Pointer Motion + Human Mouse-Takeover Abort Guard + Unicode Keyboard
//   - DPI-Accurate Screen & PrintWindow Capture (DWMWA_EXTENDED_FRAME_BOUNDS + captureId) + 8x8 FNV-1a Tile Delta Diff + Set-of-Marks (SoM) Overlay
//   - Click-Through Transparent WS_EX_TOPMOST|WS_EX_TRANSPARENT|WS_EX_TOOLWINDOW Visual Guidance Overlay (no breadcrumb trail)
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
using System.Security.Principal;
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
        public const int WM_NCHITTEST = 0x0084;
        public const int HTTRANSPARENT = -1;
        public const int WM_HOTKEY = 0x0312;
        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_CLOAKED = 14;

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

        public const int WH_KEYBOARD_LL = 13;
        public const int WH_MOUSE_LL = 14;
        public const uint LLMHF_INJECTED = 0x00000001;
        public const uint LLMHF_LOWER_IL_INJECTED = 0x00000002;
        public const uint LLKHF_INJECTED = 0x00000010;
        public const uint LLKHF_LOWER_IL_INJECTED = 0x00000002;
        public const uint WM_GETOBJECT = 0x003D;
        public const int OBJID_CLIENT = unchecked((int)0xFFFFFFFC);
        public const int UIA_ROOT_OBJECT_ID = -25;
        public const int WM_SETTEXT = 0x000C;
        public const int WM_GETTEXT = 0x000D;
        public const int WM_GETTEXTLENGTH = 0x000E;
        public const int WM_CONTEXTMENU = 0x007B;
        public const int WM_KEYDOWN = 0x0100;
        public const int WM_KEYUP = 0x0101;
        public const int WM_CHAR = 0x0102;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const int WM_SYSKEYUP = 0x0105;
        public const int EM_REPLACESEL = 0x00C2;
        public const int BM_CLICK = 0x00F5;
        public const int WM_MOUSEMOVE = 0x0200;
        public const int WM_LBUTTONDOWN = 0x0201;
        public const int WM_LBUTTONUP = 0x0202;
        public const int WM_LBUTTONDBLCLK = 0x0203;
        public const int WM_RBUTTONDOWN = 0x0204;
        public const int WM_RBUTTONUP = 0x0205;
        public const int WM_RBUTTONDBLCLK = 0x0206;
        public const int WM_MBUTTONDOWN = 0x0207;
        public const int WM_MBUTTONUP = 0x0208;
        public const int WM_MOUSEWHEEL = 0x020A;
        public const int WM_MOUSEHWHEEL = 0x020E;
        public const int MK_LBUTTON = 0x0001;
        public const int MK_RBUTTON = 0x0002;
        public const int MK_MBUTTON = 0x0010;
        public const uint CWP_SKIPINVISIBLE = 0x0001;
        public const uint CWP_SKIPDISABLED = 0x0002;
        public const uint CWP_SKIPTRANSPARENT = 0x0004;
        public const uint SMTO_ABORTIFHUNG = 0x0002;
        public const uint WDA_NONE = 0x00000000;
        public const uint WDA_EXCLUDEFROMCAPTURE = 0x00000011;
        public const uint GA_ROOT = 2;

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        public delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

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

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
        [DllImport("oleacc.dll")] public static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint dwId, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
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
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
        [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
        [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
        [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        public static bool GetAccurateWindowRect(IntPtr hwnd, out RECT rect)
        {
            rect = new RECT();
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
            try
            {
                RECT ext;
                int hr = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out ext, Marshal.SizeOf(typeof(RECT)));
                if (hr == 0 && ext.Right > ext.Left && ext.Bottom > ext.Top)
                {
                    rect = ext;
                    return true;
                }
            }
            catch { }
            return GetWindowRect(hwnd, out rect);
        }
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
        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)] public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);
        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] public static extern bool UnhookWindowsHookEx(IntPtr hhk);
        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)] public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)] public static extern IntPtr GetModuleHandle(string lpModuleName);
        [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
        [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT Point);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);
        [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);
        [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
        [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPointEx(IntPtr hwndParent, POINT pt, uint uFlags);
        [DllImport("user32.dll")] public static extern IntPtr RealChildWindowFromPoint(IntPtr hwndParent, POINT ptParentClientCoords);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, StringBuilder lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("wtsapi32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool WTSIsChildSessionsEnabled([MarshalAs(UnmanagedType.Bool)] out bool pbEnabled);

        [DllImport("wtsapi32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool WTSEnableChildSessions([MarshalAs(UnmanagedType.Bool)] bool bEnable);

        [DllImport("wtsapi32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool WTSGetChildSessionId(out uint pSessionId);

        [StructLayout(LayoutKind.Sequential)]
        public struct LASTINPUTINFO
        {
            public uint cbSize;
            public uint dwTime;
        }

        public static bool ApplyExcludeFromCapture(IntPtr hwnd)
        {
            return ApplyCaptureAffinity(hwnd, true);
        }

        public static bool ApplyCaptureAffinity(IntPtr hwnd, bool excludeFromCapture)
        {
            if (hwnd == IntPtr.Zero) return false;
            try
            {
                return SetWindowDisplayAffinity(hwnd, excludeFromCapture ? WDA_EXCLUDEFROMCAPTURE : WDA_NONE);
            }
            catch
            {
                return false;
            }
        }

        public static IntPtr MakeLParam(int low, int high)
        {
            return new IntPtr(((high & 0xFFFF) << 16) | (low & 0xFFFF));
        }

        public static IntPtr MakeWParam(int low, int high)
        {
            return new IntPtr(((high & 0xFFFF) << 16) | (low & 0xFFFF));
        }

        public static uint GetLastInputTimeMs()
        {
            LASTINPUTINFO info = new LASTINPUTINFO();
            info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            if (GetLastInputInfo(ref info)) return info.dwTime;
            return 0;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINTER_INFO
        {
            public uint pointerType;
            public uint pointerId;
            public uint frameId;
            public uint pointerFlags;
            public IntPtr sourceDevice;
            public IntPtr hwndTarget;
            public POINT ptPixelLocation;
            public POINT ptHimetricLocation;
            public POINT ptPixelLocationRaw;
            public POINT ptHimetricLocationRaw;
            public uint dwTime;
            public uint historyCount;
            public int InputData;
            public uint dwKeyStates;
            public ulong PerformanceCount;
            public int ButtonChangeType;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINTER_TOUCH_INFO
        {
            public POINTER_INFO pointerInfo;
            public uint touchFlags;
            public uint touchMask;
            public RECT rcContact;
            public RECT rcContactRaw;
            public uint orientation;
            public uint pressure;
        }

        [DllImport("user32.dll", SetLastError = true)] public static extern bool InitializeTouchInjection(uint maxCount, uint dwMode);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool InjectTouchInput(uint count, [In] POINTER_TOUCH_INFO[] contacts);
    }

    // --- Pure COM P/Invoke for Native WASAPI Loopback System Audio Capture ---
    internal static class WasapiInterop
    {
        public const int eRender = 0;
        public const int eConsole = 0;
        public const uint CLSCTX_ALL = 23;
        public const int AUDCLNT_SHAREMODE_SHARED = 0;
        public const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
        public const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;
        public const int AUDCLNT_S_BUFFER_EMPTY = 0x08890001;
        public const int AUDCLNT_E_DEVICE_INVALIDATED = unchecked((int)0x88890004);

        public const ushort WAVE_FORMAT_PCM = 1;
        public const ushort WAVE_FORMAT_IEEE_FLOAT = 3;
        public const ushort WAVE_FORMAT_EXTENSIBLE = 0xFFFE;

        public static readonly Guid CLSID_MMDeviceEnumerator = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
        public static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");
        public static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317");
        public static readonly Guid KSDATAFORMAT_SUBTYPE_PCM = new Guid("00000001-0000-0010-8000-00AA00389B71");
        public static readonly Guid KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = new Guid("00000003-0000-0010-8000-00AA00389B71");

        [ComImport]
        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IMMDeviceEnumerator
        {
            [PreserveSig] int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IntPtr ppDevices);
            [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
            [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
            [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr pClient);
            [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr pClient);
        }

        [ComImport]
        [Guid("D666063F-1587-4E43-81F1-B948E807363F")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IMMDevice
        {
            [PreserveSig] int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
            [PreserveSig] int OpenPropertyStore(uint stgmAccess, out IntPtr ppProperties);
            [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
            [PreserveSig] int GetState(out uint pdwState);
        }

        [ComImport]
        [Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IAudioClient
        {
            [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
            [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
            [PreserveSig] int GetStreamLatency(out long phnsLatency);
            [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
            [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
            [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
            [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
            [PreserveSig] int Start();
            [PreserveSig] int Stop();
            [PreserveSig] int Reset();
            [PreserveSig] int SetEventHandle(IntPtr eventHandle);
            [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
        }

        [ComImport]
        [Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IAudioCaptureClient
        {
            [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
            [PreserveSig] int ReleaseBuffer(uint numFramesRead);
            [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
        }
    }

    // --- Non-Bypassable Physical Confirm HUD Gate (Rejects LLMHF_INJECTED / LLKHF_INJECTED) ---
    internal sealed class ConfirmHudForm : Form
    {
        private readonly string _titleText;
        private readonly string _detailText;
        private readonly string _riskTier;
        private readonly int _timeoutMs;
        private readonly Func<bool> _isSafetyTripped;

        private readonly Stopwatch _clock = Stopwatch.StartNew();
        private readonly System.Windows.Forms.Timer _pollTimer = new System.Windows.Forms.Timer();
        private readonly Label _lblCountdown;
        private readonly Label _lblWarning;
        private readonly Button _btnApprove;
        private readonly Button _btnCancel;

        private IntPtr _mouseHook = IntPtr.Zero;
        private IntPtr _kbHook = IntPtr.Zero;
        private NativeWin32.LowLevelHookProc _mouseProc;
        private NativeWin32.LowLevelHookProc _kbProc;
        private bool _hooksInstalled = false;

        private bool _lastEventWasSynthetic = false;
        private bool _lastMouseWasPhysical = false;
        private long _lastPhysicalClickTicks = -100000;
        private bool _lastKeyWasPhysical = false;
        private long _lastPhysicalApproveKeyTicks = -100000;
        private int _syntheticWarningScheduled = 0;
        private volatile string _lastSyntheticDetail = "";
        private Rectangle _cachedBounds = Rectangle.Empty;

        public bool Approved { get; private set; }
        public bool PhysicalInputVerified { get; private set; }
        public int SyntheticRejectedCount { get; private set; }
        public string ResultReason { get; private set; }
        public long ElapsedMs { get; private set; }

        public ConfirmHudForm(string title, string detail, string riskTier, int timeoutMs, Func<bool> isSafetyTripped)
        {
            _titleText = string.IsNullOrWhiteSpace(title) ? "Confirm sensitive action" : title.Trim();
            _detailText = string.IsNullOrWhiteSpace(detail) ? "A privileged action requires your physical approval." : detail.Trim();
            _riskTier = string.IsNullOrWhiteSpace(riskTier) ? "tier_c" : riskTier.Trim().ToLowerInvariant();
            _timeoutMs = Math.Max(3000, Math.Min(60000, timeoutMs));
            _isSafetyTripped = isSafetyTripped;
            ResultReason = "cancelled";

            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            ShowInTaskbar = true;
            BackColor = Color.FromArgb(255, 14, 21, 35);
            ForeColor = Color.FromArgb(255, 241, 245, 249);
            DoubleBuffered = true;
            KeyPreview = true;
            Width = 468;

            Color badgeBorder = Color.FromArgb(255, 239, 68, 68);
            Color badgeFill = Color.FromArgb(255, 59, 18, 25);
            Color badgeText = Color.FromArgb(255, 252, 165, 165);
            if (_riskTier == "tier_b" || _riskTier == "medium")
            {
                badgeBorder = Color.FromArgb(255, 245, 158, 11);
                badgeFill = Color.FromArgb(255, 58, 38, 7);
                badgeText = Color.FromArgb(255, 253, 230, 138);
            }
            else if (_riskTier == "tier_a" || _riskTier == "low")
            {
                badgeBorder = Color.FromArgb(255, 34, 211, 238);
                badgeFill = Color.FromArgb(255, 8, 51, 68);
                badgeText = Color.FromArgb(255, 103, 232, 249);
            }

            Label lblHeader = new Label
            {
                Text = "DI Dive — Physical Approval Required",
                Font = new Font("Segoe UI", 9.5f, System.Drawing.FontStyle.Bold),
                ForeColor = Color.FromArgb(255, 34, 211, 238),
                BackColor = Color.FromArgb(255, 20, 29, 47),
                AutoSize = false,
                TextAlign = ContentAlignment.MiddleLeft,
                Location = new System.Drawing.Point(16, 10),
                Size = new System.Drawing.Size(320, 24)
            };
            Controls.Add(lblHeader);

            Label lblBadge = new Label
            {
                Text = _riskTier.Replace("_", " ").ToUpperInvariant(),
                Font = new Font("Segoe UI", 8f, System.Drawing.FontStyle.Bold),
                ForeColor = badgeText,
                BackColor = badgeFill,
                AutoSize = false,
                TextAlign = ContentAlignment.MiddleCenter,
                Location = new System.Drawing.Point(Width - 96, 11),
                Size = new System.Drawing.Size(80, 22)
            };
            lblBadge.Paint += delegate(object sender, PaintEventArgs pe)
            {
                using (Pen bp = new Pen(badgeBorder, 1f))
                {
                    pe.Graphics.DrawRectangle(bp, 0, 0, lblBadge.Width - 1, lblBadge.Height - 1);
                }
            };
            Controls.Add(lblBadge);

            Label lblTitle = new Label
            {
                Text = _titleText,
                Font = new Font("Segoe UI", 11.5f, System.Drawing.FontStyle.Bold),
                ForeColor = Color.White,
                BackColor = BackColor,
                AutoSize = false,
                Location = new System.Drawing.Point(18, 52),
                Size = new System.Drawing.Size(Width - 36, 42)
            };
            Controls.Add(lblTitle);

            Label lblDetail = new Label
            {
                Text = _detailText,
                Font = new Font("Segoe UI", 9.25f, System.Drawing.FontStyle.Regular),
                ForeColor = Color.FromArgb(255, 203, 213, 225),
                BackColor = BackColor,
                AutoSize = false,
                Location = new System.Drawing.Point(18, 96),
                Size = new System.Drawing.Size(Width - 36, 78)
            };
            Controls.Add(lblDetail);

            _lblWarning = new Label
            {
                Text = "Physical input guard active — synthetic clicks/keys blocked.",
                Font = new Font("Segoe UI", 8.25f, System.Drawing.FontStyle.Regular),
                ForeColor = Color.FromArgb(255, 148, 163, 184),
                BackColor = BackColor,
                AutoSize = false,
                Location = new System.Drawing.Point(18, 178),
                Size = new System.Drawing.Size(Width - 36, 20)
            };
            Controls.Add(_lblWarning);

            _lblCountdown = new Label
            {
                Text = string.Format("Auto-cancel in {0}s", (_timeoutMs + 999) / 1000),
                Font = new Font("Segoe UI", 8.25f, System.Drawing.FontStyle.Regular),
                ForeColor = Color.FromArgb(255, 148, 163, 184),
                BackColor = BackColor,
                AutoSize = false,
                TextAlign = ContentAlignment.MiddleLeft,
                Location = new System.Drawing.Point(18, 214),
                Size = new System.Drawing.Size(180, 32)
            };
            Controls.Add(_lblCountdown);

            _btnCancel = new Button
            {
                Text = "Cancel (Esc)",
                Font = new Font("Segoe UI", 9.25f, System.Drawing.FontStyle.Bold),
                ForeColor = Color.FromArgb(255, 226, 232, 240),
                BackColor = Color.FromArgb(255, 30, 41, 59),
                FlatStyle = FlatStyle.Flat,
                Location = new System.Drawing.Point(Width - 252, 212),
                Size = new System.Drawing.Size(106, 36),
                TabIndex = 1,
                Cursor = Cursors.Hand
            };
            _btnCancel.FlatAppearance.BorderColor = Color.FromArgb(255, 71, 85, 105);
            _btnCancel.FlatAppearance.BorderSize = 1;
            _btnCancel.Click += delegate
            {
                bool verified = IsRecentPhysicalApprovalInput();
                Approved = false;
                PhysicalInputVerified = verified;
                ResultReason = "user_cancelled";
                ElapsedMs = _clock.ElapsedMilliseconds;
                Close();
            };
            Controls.Add(_btnCancel);

            _btnApprove = new Button
            {
                Text = "Approve (Enter)",
                Font = new Font("Segoe UI", 9.25f, System.Drawing.FontStyle.Bold),
                ForeColor = Color.White,
                BackColor = Color.FromArgb(255, 8, 145, 178),
                FlatStyle = FlatStyle.Flat,
                Location = new System.Drawing.Point(Width - 138, 212),
                Size = new System.Drawing.Size(120, 36),
                TabIndex = 0,
                Cursor = Cursors.Hand
            };
            _btnApprove.FlatAppearance.BorderColor = Color.FromArgb(255, 34, 211, 238);
            _btnApprove.FlatAppearance.BorderSize = 1;
            _btnApprove.Click += delegate
            {
                AttemptApprove();
            };
            Controls.Add(_btnApprove);

            Height = 264;
            AcceptButton = _btnApprove;
            CancelButton = _btnCancel;

            Rectangle wa = Screen.FromPoint(System.Windows.Forms.Cursor.Position).WorkingArea;
            Location = new System.Drawing.Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);

            _pollTimer.Interval = 150;
            _pollTimer.Tick += delegate
            {
                long elapsed = _clock.ElapsedMilliseconds;
                if (_isSafetyTripped != null && _isSafetyTripped())
                {
                    Approved = false;
                    PhysicalInputVerified = false;
                    ResultReason = "kill_switch_tripped";
                    ElapsedMs = elapsed;
                    Close();
                    return;
                }
                if (elapsed >= _timeoutMs)
                {
                    Approved = false;
                    PhysicalInputVerified = false;
                    ResultReason = "timeout";
                    ElapsedMs = elapsed;
                    Close();
                    return;
                }
                int remSec = (int)Math.Ceiling((_timeoutMs - elapsed) / 1000.0);
                _lblCountdown.Text = string.Format("Auto-cancel in {0}s", Math.Max(0, remSec));
            };
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeWin32.WS_EX_TOPMOST;
                return cp;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            using (SolidBrush hdr = new SolidBrush(Color.FromArgb(255, 20, 29, 47)))
            {
                g.FillRectangle(hdr, 0, 0, Width, 42);
            }
            using (Pen sep = new Pen(Color.FromArgb(255, 30, 41, 59), 1f))
            {
                g.DrawLine(sep, 0, 42, Width, 42);
            }
            using (Pen border = new Pen(Color.FromArgb(255, 34, 211, 238), 2f))
            {
                g.DrawRectangle(border, 1, 1, Width - 2, Height - 2);
            }
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            base.OnLocationChanged(e);
            _cachedBounds = Bounds;
        }

        protected override void OnSizeChanged(EventArgs e)
        {
            base.OnSizeChanged(e);
            _cachedBounds = Bounds;
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            _cachedBounds = Bounds;
            InstallHooks();
            _pollTimer.Start();
            NativeWin32.SetWindowPos(Handle, new IntPtr(-1), Left, Top, Width, Height, 0x0040);
            _cachedBounds = Bounds;
            Activate();
            BringToFront();
            _btnCancel.Focus();
            _btnApprove.Focus();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            _pollTimer.Stop();
            UninstallHooks();
            ElapsedMs = _clock.ElapsedMilliseconds;
            base.OnFormClosed(e);
        }

        private void FlashSyntheticWarning(string detail)
        {
            if (IsDisposed || !IsHandleCreated) return;
            _lblWarning.ForeColor = Color.FromArgb(255, 251, 191, 36);
            _lblWarning.Text = string.Format("Blocked synthetic input ({0}) — use real mouse/key!", SyntheticRejectedCount);
        }

        private void ScheduleSyntheticWarning(string detail)
        {
            _lastSyntheticDetail = detail ?? "";
            if (!IsHandleCreated || IsDisposed) return;
            if (Interlocked.Exchange(ref _syntheticWarningScheduled, 1) != 0) return;
            try
            {
                BeginInvoke(new Action(delegate
                {
                    Interlocked.Exchange(ref _syntheticWarningScheduled, 0);
                    if (!IsDisposed && IsHandleCreated)
                    {
                        FlashSyntheticWarning(_lastSyntheticDetail);
                    }
                }));
            }
            catch
            {
                Interlocked.Exchange(ref _syntheticWarningScheduled, 0);
            }
        }

        private bool IsRecentPhysicalApprovalInput()
        {
            if (!_hooksInstalled) return false;
            if (_lastEventWasSynthetic) return false;
            long now = _clock.ElapsedMilliseconds;
            bool mouseOk = _lastMouseWasPhysical && (now - _lastPhysicalClickTicks) >= 0 && (now - _lastPhysicalClickTicks) <= 1500;
            bool keyOk = _lastKeyWasPhysical && (now - _lastPhysicalApproveKeyTicks) >= 0 && (now - _lastPhysicalApproveKeyTicks) <= 1500;
            return mouseOk || keyOk;
        }

        private void AttemptApprove()
        {
            if (!_hooksInstalled)
            {
                Approved = false;
                PhysicalInputVerified = false;
                ResultReason = "hook_install_failed";
                ElapsedMs = _clock.ElapsedMilliseconds;
                Close();
                return;
            }
            if (!IsRecentPhysicalApprovalInput())
            {
                SyntheticRejectedCount++;
                _lastEventWasSynthetic = true;
                FlashSyntheticWarning("unverified_approve");
                return;
            }
            Approved = true;
            PhysicalInputVerified = true;
            ResultReason = "physical_approved";
            ElapsedMs = _clock.ElapsedMilliseconds;
            Close();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeWin32.ApplyExcludeFromCapture(Handle);
        }

        public void InstallHooks()
        {
            if (_hooksInstalled) return;
            _mouseProc = new NativeWin32.LowLevelHookProc(MouseHookCallback);
            _kbProc = new NativeWin32.LowLevelHookProc(KeyboardHookCallback);

            IntPtr hMod = IntPtr.Zero;
            try
            {
                using (Process curProcess = Process.GetCurrentProcess())
                using (ProcessModule curModule = curProcess.MainModule)
                {
                    if (curModule != null) hMod = NativeWin32.GetModuleHandle(curModule.ModuleName);
                }
            }
            catch { }

            _mouseHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_MOUSE_LL, _mouseProc, hMod, 0);
            _kbHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_KEYBOARD_LL, _kbProc, hMod, 0);
            if (_mouseHook == IntPtr.Zero)
            {
                _mouseHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_MOUSE_LL, _mouseProc, IntPtr.Zero, 0);
            }
            if (_kbHook == IntPtr.Zero)
            {
                _kbHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_KEYBOARD_LL, _kbProc, IntPtr.Zero, 0);
            }
            _hooksInstalled = (_mouseHook != IntPtr.Zero && _kbHook != IntPtr.Zero);
            if (!_hooksInstalled)
            {
                UninstallHooks();
                _lblWarning.ForeColor = Color.FromArgb(255, 248, 113, 113);
                _lblWarning.Text = "Input guard hook failed — approval disabled.";
            }
        }

        public void UninstallHooks()
        {
            if (_mouseHook != IntPtr.Zero)
            {
                try { NativeWin32.UnhookWindowsHookEx(_mouseHook); } catch { }
                _mouseHook = IntPtr.Zero;
            }
            if (_kbHook != IntPtr.Zero)
            {
                try { NativeWin32.UnhookWindowsHookEx(_kbHook); } catch { }
                _kbHook = IntPtr.Zero;
            }
            _hooksInstalled = false;
        }

        private IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && lParam != IntPtr.Zero)
            {
                int msg = wParam.ToInt32();
                if (msg == NativeWin32.WM_LBUTTONDOWN || msg == NativeWin32.WM_LBUTTONUP ||
                    msg == NativeWin32.WM_RBUTTONDOWN || msg == NativeWin32.WM_MBUTTONDOWN)
                {
                    NativeWin32.MSLLHOOKSTRUCT ms = (NativeWin32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeWin32.MSLLHOOKSTRUCT));
                    bool injected = (ms.flags & (NativeWin32.LLMHF_INJECTED | NativeWin32.LLMHF_LOWER_IL_INJECTED)) != 0;
                    if (injected)
                    {
                        SyntheticRejectedCount++;
                        _lastMouseWasPhysical = false;
                        _lastEventWasSynthetic = true;
                        ScheduleSyntheticWarning("mouse");
                        if (_cachedBounds.Contains(ms.pt.X, ms.pt.Y))
                        {
                            return new IntPtr(1);
                        }
                    }
                    else
                    {
                        _lastMouseWasPhysical = true;
                        _lastEventWasSynthetic = false;
                        if (msg == NativeWin32.WM_LBUTTONDOWN || msg == NativeWin32.WM_LBUTTONUP)
                        {
                            _lastPhysicalClickTicks = _clock.ElapsedMilliseconds;
                        }
                    }
                }
            }
            return NativeWin32.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        private IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && lParam != IntPtr.Zero)
            {
                int msg = wParam.ToInt32();
                if (msg == NativeWin32.WM_KEYDOWN || msg == NativeWin32.WM_SYSKEYDOWN)
                {
                    NativeWin32.KBDLLHOOKSTRUCT kb = (NativeWin32.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeWin32.KBDLLHOOKSTRUCT));
                    bool injected = (kb.flags & NativeWin32.LLKHF_INJECTED) != 0;
                    uint vk = kb.vkCode;
                    if (injected)
                    {
                        SyntheticRejectedCount++;
                        _lastKeyWasPhysical = false;
                        _lastEventWasSynthetic = true;
                        ScheduleSyntheticWarning("keyboard");
                        if (vk == 0x0D || vk == 0x20)
                        {
                            return new IntPtr(1);
                        }
                    }
                    else
                    {
                        _lastKeyWasPhysical = true;
                        _lastEventWasSynthetic = false;
                        if (vk == 0x0D || vk == 0x20)
                        {
                            _lastPhysicalApproveKeyTicks = _clock.ElapsedMilliseconds;
                        }
                    }
                }
            }
            return NativeWin32.CallNextHookEx(_kbHook, nCode, wParam, lParam);
        }
    }

    internal class RefEntry
    {
        public string RefId;
        public AutomationElement Element;
        public int[] RuntimeId;
        public int X;
        public int Y;
        public int Width;
        public int Height;
        public string Name;
        public string ControlType;
        public string AutomationId;
        public string Value;
        public string ClassName;
        public bool IsEditableInput;
        public long Hwnd;
        public List<string> AncestorPath;
        public string PrevNeighbor;
        public string NextNeighbor;
        public double RelativeRx;
        public double RelativeRy;
        public List<string> Patterns;
    }

    internal struct UiWalkNode
    {
        public AutomationElement Element;
        public int Depth;
        public List<string> AncestorPath;
        public string PrevNeighbor;
        public string NextNeighbor;
    }

    internal class AnnotationShape
    {
        public string Kind; // box, ring, banner, arrow, callout, spotlight
        public int X;
        public int Y;
        public int FromX;
        public int FromY;
        public int ToX;
        public int ToY;
        public int Width;
        public int Height;
        public string Label;
        public Color Color;
    }

    internal sealed class VisualOverlayForm : Form
    {
        private readonly List<AnnotationShape> _shapes = new List<AnnotationShape>();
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
                Rectangle oldRect = _lastCursorDirtyRect;
                _aiCursorVisible = false;
                _aiCursorClicking = false;
                _clickRippleRadius = 0;
                _lastCursorDirtyRect = Rectangle.Empty;
                if (!oldRect.IsEmpty)
                {
                    Invalidate(oldRect);
                    Update();
                }
                RefreshOverlayVisibility();
            };
        }

        protected override void WndProc(ref Message m)
        {
            // Guarantee overlay is 100% click-through and invisible to hit-testing in all modes
            if (m.Msg == NativeWin32.WM_NCHITTEST)
            {
                m.Result = new IntPtr(NativeWin32.HTTRANSPARENT);
                return;
            }
            base.WndProc(ref m);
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
            ApplyOverlayCaptureMode();
            // Guarantee overlay always sits ABOVE maximized Chrome/Antigravity without stealing focus
            NativeWin32.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0013);
        }

        private volatile bool _showPointerInRecordings = false;
        public bool ShowPointerInRecordings { get { return _showPointerInRecordings; } }
        public bool ExcludeFromCaptureApplied { get; private set; }

        public bool SetShowPointerInRecordings(bool show)
        {
            _showPointerInRecordings = show;
            return ApplyOverlayCaptureMode();
        }

        private bool ApplyOverlayCaptureMode()
        {
            if (!IsHandleCreated || Handle == IntPtr.Zero)
            {
                ExcludeFromCaptureApplied = !_showPointerInRecordings;
                return false;
            }
            bool wantExclude = !_showPointerInRecordings;
            bool ok = NativeWin32.ApplyCaptureAffinity(Handle, wantExclude);
            ExcludeFromCaptureApplied = wantExclude && ok;
            return ok;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyOverlayCaptureMode();
        }

        private void RefreshOverlayVisibility()
        {
            if (_shapes.Count == 0 && !_aiCursorVisible)
            {
                if (!_lastCursorDirtyRect.IsEmpty)
                {
                    Invalidate(_lastCursorDirtyRect);
                    _lastCursorDirtyRect = Rectangle.Empty;
                }
                else
                {
                    Invalidate();
                }
                Update();
                if (Visible)
                {
                    NativeWin32.ShowWindow(Handle, NativeWin32.SW_HIDE);
                    Visible = false;
                }
            }
            else
            {
                Invalidate();
                Update();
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
            Update();
        }

        private Rectangle ComputeCursorBounds()
        {
            int vx = Left;
            int vy = Top;
            int cx = _aiCursorX - vx;
            int cy = _aiCursorY - vy;
            int ringR = _aiCursorClicking ? Math.Max(22, _clickRippleRadius) : 20;
            int reticlePad = ringR + 18;
            int minX = cx - reticlePad;
            int minY = cy - reticlePad;
            int maxX = cx + reticlePad;
            int maxY = cy + reticlePad;

            // Include the floating pill in BOTH normal and edge-flipped positions so zero stale pixels remain
            int pillX = cx + ringR + 8;
            int pillY = cy + ringR + 2;
            int estPillW = 320;
            int estPillH = 38;
            if (pillX + 180 > Width) pillX = Math.Max(6, cx - 220);
            if (pillY + 28 > Height) pillY = Math.Max(6, cy - ringR - 34);
            if (pillX - 6 < minX) minX = pillX - 6;
            if (pillY - 6 < minY) minY = pillY - 6;
            if (pillX + estPillW > maxX) maxX = pillX + estPillW;
            if (pillY + estPillH > maxY) maxY = pillY + estPillH;

            Rectangle r = Rectangle.FromLTRB(minX, minY, maxX, maxY);
            return Rectangle.Intersect(r, new Rectangle(0, 0, Math.Max(1, Width), Math.Max(1, Height)));
        }

        public void UpdateAiCursor(int x, int y, string badge, bool clicking, int rippleRadius, int holdMs)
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
            _rippleTimer.Stop();
            _shapes.Clear();
            _aiCursorVisible = false;
            _aiCursorClicking = false;
            _clickRippleRadius = 0;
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
                    else if (s.Kind == "arrow")
                    {
                        int fx = (s.FromX != 0 || s.FromY != 0 ? s.FromX : Math.Max(0, s.X - 70)) - vx;
                        int fy = (s.FromX != 0 || s.FromY != 0 ? s.FromY : Math.Max(0, s.Y - 50)) - vy;
                        int tx = (s.ToX != 0 || s.ToY != 0 ? s.ToX : s.X) - vx;
                        int ty = (s.ToX != 0 || s.ToY != 0 ? s.ToY : s.Y) - vy;
                        using (Pen outline = new Pen(Color.FromArgb(255, 15, 23, 42), 6.0f))
                        using (Pen shaft = new Pen(s.Color, 3.2f))
                        using (SolidBrush headBrush = new SolidBrush(s.Color))
                        {
                            outline.StartCap = LineCap.Round;
                            outline.EndCap = LineCap.Round;
                            shaft.StartCap = LineCap.Round;
                            shaft.EndCap = LineCap.Round;
                            g.DrawLine(outline, fx, fy, tx, ty);
                            g.DrawLine(shaft, fx, fy, tx, ty);
                            double angle = Math.Atan2(ty - fy, tx - fx);
                            double headLen = 15.0;
                            PointF p1 = new PointF(tx, ty);
                            PointF p2 = new PointF((float)(tx - headLen * Math.Cos(angle - Math.PI / 6.0)), (float)(ty - headLen * Math.Sin(angle - Math.PI / 6.0)));
                            PointF p3 = new PointF((float)(tx - headLen * Math.Cos(angle + Math.PI / 6.0)), (float)(ty - headLen * Math.Sin(angle + Math.PI / 6.0)));
                            g.FillPolygon(headBrush, new PointF[] { p1, p2, p3 });
                        }
                        if (!string.IsNullOrEmpty(s.Label))
                        {
                            DrawTag(g, labelFont, s.Label, fx, Math.Max(4, fy - 26), s.Color);
                        }
                    }
                    else if (s.Kind == "callout")
                    {
                        string text = string.IsNullOrEmpty(s.Label) ? "DI Dive" : s.Label;
                        int boxX = rx + 18;
                        int boxY = Math.Max(8, ry - 18);
                        using (Pen pinPen = new Pen(s.Color, 2.5f))
                        using (SolidBrush dotBrush = new SolidBrush(s.Color))
                        {
                            g.FillEllipse(dotBrush, rx - 5, ry - 5, 10, 10);
                            g.DrawLine(pinPen, rx + 4, ry, boxX, boxY + 12);
                        }
                        DrawTag(g, labelFont, text, boxX, boxY, s.Color);
                    }
                    else if (s.Kind == "spotlight")
                    {
                        int w = Math.Max(24, s.Width);
                        int h = Math.Max(24, s.Height);
                        using (GraphicsPath outer = CreateRoundedRect(rx - 4, ry - 4, w + 8, h + 8, 10))
                        using (GraphicsPath inner = CreateRoundedRect(rx, ry, w, h, 8))
                        using (Pen halo = new Pen(Color.FromArgb(255, 15, 23, 42), 5.5f))
                        using (Pen glow = new Pen(s.Color, 3.0f))
                        using (Pen crisp = new Pen(Color.White, 1.4f))
                        {
                            g.DrawPath(halo, outer);
                            g.DrawPath(glow, outer);
                            g.DrawPath(crisp, inner);
                        }
                        if (!string.IsNullOrEmpty(s.Label))
                        {
                            DrawTag(g, labelFont, s.Label, rx, Math.Max(4, ry - 30), s.Color);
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

                // Crisp single-point AI Active Cursor reticle (no breadcrumb trail / tail behind the cursor)
                if (_aiCursorVisible)
                {
                    int cx = _aiCursorX - vx;
                    int cy = _aiCursorY - vy;
                    Color accent = _aiCursorClicking ? Color.FromArgb(255, 192, 132, 252) : _hostAccent;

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

                    // 2. Crisp 4-tick reticle markers around ring so movement reads clearly without any trail
                    int t0 = ringR + 2;
                    int t1 = ringR + 8;
                    using (Pen tickPen = new Pen(accent, 2.5f))
                    {
                        g.DrawLine(tickPen, cx, cy - t0, cx, cy - t1);
                        g.DrawLine(tickPen, cx, cy + t0, cx, cy + t1);
                        g.DrawLine(tickPen, cx - t0, cy, cx - t1, cy);
                        g.DrawLine(tickPen, cx + t0, cy, cx + t1, cy);
                    }

                    // 3. Sleek rounded floating "DI Dive" AI pill riding beside the cursor
                    string badgeText = string.IsNullOrEmpty(_aiCursorBadge) ? "DI Dive" : _aiCursorBadge;
                    using (Font pillFont = new Font("Segoe UI", 8.5f, System.Drawing.FontStyle.Bold))
                    {
                        int pillX = cx + ringR + 8;
                        int pillY = cy + ringR + 2;
                        if (pillX + 180 > Width) pillX = Math.Max(6, cx - 200);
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

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeWin32.ApplyExcludeFromCapture(Handle);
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
        private Mutex _singleDockMutex = null;
        private bool _ownsSingleDockMutex = false;
        private bool _skippedDuplicateDock = false;

        private bool TryAcquireSingleDockOwnership()
        {
            if (_ownsSingleDockMutex) return true;
            try
            {
                bool createdNew = false;
                if (_singleDockMutex == null)
                {
                    _singleDockMutex = new Mutex(false, "Local\\DiDive_CompanionDock_SingleInstance", out createdNew);
                }
                try
                {
                    if (_singleDockMutex.WaitOne(0, false))
                    {
                        _ownsSingleDockMutex = true;
                        _skippedDuplicateDock = false;
                        return true;
                    }
                }
                catch (AbandonedMutexException)
                {
                    _ownsSingleDockMutex = true;
                    _skippedDuplicateDock = false;
                    return true;
                }
            }
            catch
            {
                return true;
            }
            return false;
        }

        private void ReleaseSingleDockOwnership()
        {
            if (!_ownsSingleDockMutex || _singleDockMutex == null) return;
            try { _singleDockMutex.ReleaseMutex(); } catch { }
            _ownsSingleDockMutex = false;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                ReleaseSingleDockOwnership();
                if (_singleDockMutex != null)
                {
                    try { _singleDockMutex.Close(); } catch { }
                    _singleDockMutex = null;
                }
            }
            base.Dispose(disposing);
        }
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
            NativeWin32.ApplyExcludeFromCapture(Handle);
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
            if (visible)
            {
                if (!TryAcquireSingleDockOwnership())
                {
                    _skippedDuplicateDock = true;
                    visible = false;
                }
                else
                {
                    _skippedDuplicateDock = false;
                }
            }
            else
            {
                _skippedDuplicateDock = false;
                ReleaseSingleDockOwnership();
            }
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
                { "skippedDuplicateDock", _skippedDuplicateDock },
                { "ownsDockMutex", _ownsSingleDockMutex },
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

    internal sealed class ChildSessionRdpHost : AxHost
    {
        public ChildSessionRdpHost(string clsid) : base(clsid) { }
    }

    internal sealed class ChildSessionPipForm : Form
    {
        private ChildSessionRdpHost _rdpHost;
        public bool Connected { get; private set; }
        public string ActiveClsid { get; private set; }
        public string LastError { get; private set; }

        public ChildSessionPipForm(int width, int height, string title)
        {
            Text = string.IsNullOrWhiteSpace(title) ? "DI Dive · Child Session (PiP)" : title.Trim();
            Width = Math.Max(640, Math.Min(1600, width));
            Height = Math.Max(420, Math.Min(1000, height));
            StartPosition = FormStartPosition.CenterScreen;
            TopMost = false;
            BackColor = Color.FromArgb(255, 15, 23, 42);
            Connected = false;
            ActiveClsid = "";
            LastError = "";
        }

        public bool ConnectToChildSession()
        {
            // MsRdpClient9NotSafeForScripting / MsRdpClient8NotSafeForScripting from mstscax.dll
            string[] clsids = new string[]
            {
                "CAB49711-002A-479B-A547-72E2894E3E11",
                "A9D7038D-B5ED-472E-9C47-94BEA90A5910",
                "54D38BF7-B1EF-4479-9674-1BD6EA465258"
            };
            foreach (string clsid in clsids)
            {
                try
                {
                    ChildSessionRdpHost host = new ChildSessionRdpHost(clsid);
                    host.Dock = DockStyle.Fill;
                    Controls.Add(host);
                    host.CreateControl();
                    object ocx = host.GetOcx();
                    if (ocx == null)
                    {
                        Controls.Remove(host);
                        host.Dispose();
                        continue;
                    }
                    Type ocxType = ocx.GetType();
                    ocxType.InvokeMember("Server", System.Reflection.BindingFlags.SetProperty, null, ocx, new object[] { "localhost" });
                    try
                    {
                        object adv = ocxType.InvokeMember("AdvancedSettings9", System.Reflection.BindingFlags.GetProperty, null, ocx, null);
                        if (adv != null)
                        {
                            adv.GetType().InvokeMember("SmartSizing", System.Reflection.BindingFlags.SetProperty, null, adv, new object[] { true });
                        }
                    }
                    catch { }
                    // IMsRdpExtendedSettings.set_Property("ConnectToChildSession", true)
                    ocxType.InvokeMember("Property", System.Reflection.BindingFlags.SetProperty, null, ocx, new object[] { "ConnectToChildSession", true });
                    ocxType.InvokeMember("DesktopWidth", System.Reflection.BindingFlags.SetProperty, null, ocx, new object[] { Math.Max(800, ClientSize.Width) });
                    ocxType.InvokeMember("DesktopHeight", System.Reflection.BindingFlags.SetProperty, null, ocx, new object[] { Math.Max(600, ClientSize.Height) });
                    ocxType.InvokeMember("Connect", System.Reflection.BindingFlags.InvokeMethod, null, ocx, null);
                    _rdpHost = host;
                    ActiveClsid = clsid;
                    Connected = true;
                    return true;
                }
                catch (Exception ex)
                {
                    LastError = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                }
            }
            return false;
        }

        public void DisconnectSafe()
        {
            try
            {
                if (_rdpHost != null)
                {
                    object ocx = _rdpHost.GetOcx();
                    if (ocx != null)
                    {
                        ocx.GetType().InvokeMember("Disconnect", System.Reflection.BindingFlags.InvokeMethod, null, ocx, null);
                    }
                }
            }
            catch { }
            Connected = false;
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            DisconnectSafe();
            base.OnFormClosing(e);
        }
    }

    internal sealed class HotkeyWindow : Form
    {
        private readonly Action<string> _onKillSwitch;
        private readonly Stopwatch _escClock = Stopwatch.StartNew();
        private bool _escPhysicallyDown = false;
        private long _lastEscDownMs = 0;
        private long _lastEscUpMs = 0;
        private IntPtr _humanMouseHook = IntPtr.Zero;
        private NativeWin32.LowLevelHookProc _humanMouseProc;
        private IntPtr _humanKbHook = IntPtr.Zero;
        private NativeWin32.LowLevelHookProc _humanKbProc;
        private NotifyIcon _notifyIcon;

        public HotkeyWindow(Action<string> onKillSwitch)
        {
            _onKillSwitch = onKillSwitch;
            ShowInTaskbar = false;
            WindowState = FormWindowState.Minimized;
            FormBorderStyle = FormBorderStyle.FixedToolWindow;
            Opacity = 0;
        }

        private IntPtr HumanKeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && lParam != IntPtr.Zero)
            {
                int msg = wParam.ToInt32();
                NativeWin32.KBDLLHOOKSTRUCT kb = (NativeWin32.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeWin32.KBDLLHOOKSTRUCT));
                bool injected = (kb.flags & (NativeWin32.LLKHF_INJECTED | NativeWin32.LLKHF_LOWER_IL_INJECTED)) != 0;
                if (!injected)
                {
                    bool isDown = (msg == NativeWin32.WM_KEYDOWN || msg == NativeWin32.WM_SYSKEYDOWN);
                    bool isUp = (msg == NativeWin32.WM_KEYUP || msg == NativeWin32.WM_SYSKEYUP);
                    if (kb.vkCode == (uint)NativeWin32.VK_ESCAPE)
                    {
                        long now = _escClock.ElapsedMilliseconds;
                        if (isUp)
                        {
                            _escPhysicallyDown = false;
                            _lastEscUpMs = now;
                        }
                        else if (isDown && !_escPhysicallyDown)
                        {
                            _escPhysicallyDown = true;
                            bool anyMod =
                                (NativeWin32.GetAsyncKeyState(0x11) & 0x8000) != 0 ||
                                (NativeWin32.GetAsyncKeyState(0x12) & 0x8000) != 0 ||
                                (NativeWin32.GetAsyncKeyState(0x10) & 0x8000) != 0 ||
                                (NativeWin32.GetAsyncKeyState(0x5B) & 0x8000) != 0 ||
                                (NativeWin32.GetAsyncKeyState(0x5C) & 0x8000) != 0;
                            if (anyMod)
                            {
                                _lastEscDownMs = 0;
                                _lastEscUpMs = 0;
                            }
                            else
                            {
                                long gap = now - _lastEscDownMs;
                                bool hadCleanRelease = _lastEscUpMs >= _lastEscDownMs && _lastEscUpMs > 0;
                                // Double-Esc only arms while DI Dive is actively automating (or HUD/Dock focused),
                                // requires two clean physical taps 60-320ms apart with zero intervening keys or modifiers.
                                if (_lastEscDownMs > 0 && hadCleanRelease && gap >= 60 && gap <= 320 && Program.IsDoubleEscapeArmed())
                                {
                                    _lastEscDownMs = 0;
                                    _lastEscUpMs = 0;
                                    try
                                    {
                                        BeginInvoke(new Action(delegate { _onKillSwitch("double_escape"); }));
                                    }
                                    catch
                                    {
                                        _onKillSwitch("double_escape");
                                    }
                                }
                                else
                                {
                                    _lastEscDownMs = now;
                                }
                            }
                        }
                    }
                    else if (isDown)
                    {
                        // Any normal key pressed between Esc taps cancels double-Esc sequence
                        _lastEscDownMs = 0;
                        _lastEscUpMs = 0;
                    }
                }
            }
            return NativeWin32.CallNextHookEx(_humanKbHook, nCode, wParam, lParam);
        }

        private IntPtr HumanMouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && lParam != IntPtr.Zero)
            {
                NativeWin32.MSLLHOOKSTRUCT ms = (NativeWin32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeWin32.MSLLHOOKSTRUCT));
                bool injected = (ms.flags & (NativeWin32.LLMHF_INJECTED | NativeWin32.LLMHF_LOWER_IL_INJECTED)) != 0;
                if (!injected)
                {
                    Program.IncrementHumanMouseSeq();
                }
            }
            return NativeWin32.CallNextHookEx(_humanMouseHook, nCode, wParam, lParam);
        }

        public bool ShowSafetyNotification(string title, string message, bool isError)
        {
            try
            {
                if (_notifyIcon == null)
                {
                    _notifyIcon = new NotifyIcon();
                    _notifyIcon.Icon = SystemIcons.Shield;
                    _notifyIcon.Text = "DI Dive Safety Guard";
                    _notifyIcon.Visible = true;
                    _notifyIcon.BalloonTipClicked += delegate
                    {
                        try
                        {
                            string port = Environment.GetEnvironmentVariable("DI_DIVE_PORT") ?? Environment.GetEnvironmentVariable("DI_DRIVE_PORT");
                            if (string.IsNullOrWhiteSpace(port)) port = "17420";
                            Process.Start(new ProcessStartInfo("http://127.0.0.1:" + port + "/hud") { UseShellExecute = true });
                        }
                        catch { }
                    };
                }
                string cleanTitle = string.IsNullOrWhiteSpace(title) ? "DI Dive Paused" : title.Trim();
                if (cleanTitle.Length > 63) cleanTitle = cleanTitle.Substring(0, 63);
                string cleanBody = string.IsNullOrWhiteSpace(message) ? "Automation paused by safety guard. Open DI Dive HUD to resume." : message.Trim();
                if (cleanBody.Length > 250) cleanBody = cleanBody.Substring(0, 250);
                _notifyIcon.ShowBalloonTip(7000, cleanTitle, cleanBody, isError ? ToolTipIcon.Error : ToolTipIcon.Warning);
                return true;
            }
            catch
            {
                return false;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeWin32.RegisterHotKey(Handle, 1, NativeWin32.MOD_CONTROL | NativeWin32.MOD_ALT | NativeWin32.MOD_SHIFT, NativeWin32.VK_P);
            try
            {
                _humanMouseProc = new NativeWin32.LowLevelHookProc(HumanMouseHookCallback);
                _humanKbProc = new NativeWin32.LowLevelHookProc(HumanKeyboardHookCallback);
                IntPtr hMod = IntPtr.Zero;
                try
                {
                    using (Process curProcess = Process.GetCurrentProcess())
                    using (ProcessModule curModule = curProcess.MainModule)
                    {
                        if (curModule != null) hMod = NativeWin32.GetModuleHandle(curModule.ModuleName);
                    }
                }
                catch { }
                _humanMouseHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_MOUSE_LL, _humanMouseProc, hMod, 0);
                if (_humanMouseHook == IntPtr.Zero)
                {
                    _humanMouseHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_MOUSE_LL, _humanMouseProc, IntPtr.Zero, 0);
                }
                _humanKbHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_KEYBOARD_LL, _humanKbProc, hMod, 0);
                if (_humanKbHook == IntPtr.Zero)
                {
                    _humanKbHook = NativeWin32.SetWindowsHookEx(NativeWin32.WH_KEYBOARD_LL, _humanKbProc, IntPtr.Zero, 0);
                }
            }
            catch { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            NativeWin32.UnregisterHotKey(Handle, 1);
            if (_humanMouseHook != IntPtr.Zero)
            {
                try { NativeWin32.UnhookWindowsHookEx(_humanMouseHook); } catch { }
                _humanMouseHook = IntPtr.Zero;
            }
            if (_humanKbHook != IntPtr.Zero)
            {
                try { NativeWin32.UnhookWindowsHookEx(_humanKbHook); } catch { }
                _humanKbHook = IntPtr.Zero;
            }
            if (_notifyIcon != null)
            {
                try { _notifyIcon.Visible = false; _notifyIcon.Dispose(); } catch { }
                _notifyIcon = null;
            }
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

        private sealed class CaptureRecord
        {
            public string CaptureId;
            public long TargetHwnd;
            public NativeWin32.RECT WindowRect;
            public bool HasWindowRect;
            public int OriginX;
            public int OriginY;
            public int PhysicalWidth;
            public int PhysicalHeight;
            public int OutputWidth;
            public int OutputHeight;
            public double ScaleX;
            public double ScaleY;
            public string CaptureEngine;
            public DateTime CapturedAtUtc;
            public byte[] RawRgb24;
            public int RawStride;
        }

        private static readonly object CaptureLock = new object();
        private static readonly Dictionary<string, CaptureRecord> CaptureCache = new Dictionary<string, CaptureRecord>();
        private static readonly List<string> CaptureOrder = new List<string>();
        private static long _captureSeq = 0;
        private const int MaxCaptureRecords = 8;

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
        private static ChildSessionPipForm _pipForm;
        private static long _activeAutomationCount = 0;
        private static long _lastAutomationTicksUtc = 0;
        private static volatile bool _inExplicitPhysicalMouseCall = false;
        private static readonly object ChromiumWakeLock = new object();
        private static readonly Dictionary<long, long> ChromiumWakeCacheMs = new Dictionary<long, long>();
        private static readonly Stopwatch ChromiumWakeClock = Stopwatch.StartNew();

        public static bool IsDoubleEscapeArmed()
        {
            if (Interlocked.Read(ref _activeAutomationCount) > 0) return true;
            long lastTicks = Interlocked.Read(ref _lastAutomationTicksUtc);
            if (lastTicks > 0 && (DateTime.UtcNow.Ticks - lastTicks) <= TimeSpan.TicksPerSecond * 5) return true;
            try
            {
                IntPtr fg = NativeWin32.GetForegroundWindow();
                if (_companionDock != null && !_companionDock.IsDisposed && fg == _companionDock.Handle) return true;
            }
            catch { }
            return false;
        }

        private static bool IsMutatingDispatchMethod(string method)
        {
            return method == "invoke" || method == "set_value" || method == "select_file_dialog" ||
                   method == "move" || method == "click" || method == "drag" || method == "type_text" ||
                   method == "hotkey" || method == "scroll" || method == "focus_window" || method == "launch_app";
        }
        private static ManualResetEvent _uiReady = new ManualResetEvent(false);

        // Lightweight read-only human mouse counter (updated by WH_MOUSE_LL when LLMHF_INJECTED == 0).
        private static long _humanMouseEventSeq = 0;
        public static void IncrementHumanMouseSeq()
        {
            Interlocked.Increment(ref _humanMouseEventSeq);
        }

        // Strict empirically-verified touch allow-list (never populated by assumption; auto-evicted if GetCursorPos moves!).
        private static readonly object TouchAllowLock = new object();
        private static readonly HashSet<string> TouchSafeWindowClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        private sealed class CursorMeasure
        {
            public int BeforeX;
            public int BeforeY;
            public int AfterX;
            public int AfterY;
            public uint LastInputBefore;
            public uint LastInputAfter;
            public long HumanMouseSeqBefore;
            public long HumanMouseSeqAfter;
            public double DeltaPx;
            public bool UserMovedMouse;
            public bool PhysicalMouseTouched;
        }

        private static CursorMeasure BeginCursorMeasure()
        {
            NativeWin32.POINT pt;
            NativeWin32.GetCursorPos(out pt);
            return new CursorMeasure
            {
                BeforeX = pt.X,
                BeforeY = pt.Y,
                AfterX = pt.X,
                AfterY = pt.Y,
                LastInputBefore = NativeWin32.GetLastInputTimeMs(),
                LastInputAfter = 0,
                HumanMouseSeqBefore = Interlocked.Read(ref _humanMouseEventSeq),
                HumanMouseSeqAfter = 0,
                DeltaPx = 0.0,
                UserMovedMouse = false,
                PhysicalMouseTouched = false
            };
        }

        private static CursorMeasure EndCursorMeasure(CursorMeasure m, int settleMs = 15, bool physicalRequested = false)
        {
            if (settleMs > 0) Thread.Sleep(settleMs);
            NativeWin32.POINT pt;
            NativeWin32.GetCursorPos(out pt);
            m.AfterX = pt.X;
            m.AfterY = pt.Y;
            m.LastInputAfter = NativeWin32.GetLastInputTimeMs();
            m.HumanMouseSeqAfter = Interlocked.Read(ref _humanMouseEventSeq);
            double dx = m.AfterX - m.BeforeX;
            double dy = m.AfterY - m.BeforeY;
            m.DeltaPx = Math.Round(Math.Sqrt(dx * dx + dy * dy), 2);
            m.UserMovedMouse = (m.HumanMouseSeqAfter > m.HumanMouseSeqBefore);
            m.PhysicalMouseTouched = physicalRequested || (m.DeltaPx > 0.0 && !m.UserMovedMouse);
            return m;
        }

        private static void AttachCursorMetrics(Dictionary<string, object> result, CursorMeasure m)
        {
            if (result == null || m == null) return;
            result["physicalMouseTouched"] = m.PhysicalMouseTouched;
            result["pointerMoved"] = m.PhysicalMouseTouched;
            result["cursorDeltaPx"] = m.DeltaPx;
            result["cursorBefore"] = new Dictionary<string, object> { { "x", m.BeforeX }, { "y", m.BeforeY } };
            result["cursorAfter"] = new Dictionary<string, object> { { "x", m.AfterX }, { "y", m.AfterY } };
            result["lastInputBefore"] = m.LastInputBefore;
            result["lastInputAfter"] = m.LastInputAfter;
            result["userInputDetected"] = m.UserMovedMouse;
            result["cursorMeasured"] = true;
        }

        private static void EnforceZeroCursorDelta(CursorMeasure m, string actionName, string touchWindowClass = null)
        {
            if (m == null) return;
            if (m.DeltaPx > 0.0 && !m.UserMovedMouse)
            {
                if (!string.IsNullOrEmpty(touchWindowClass))
                {
                    lock (TouchAllowLock) { TouchSafeWindowClasses.Remove(touchWindowClass); }
                }
                throw new Exception(
                    "[PHYSICAL_MOUSE_MOVED] " + actionName + " moved the physical system cursor by " +
                    m.DeltaPx.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture) + "px (" +
                    m.BeforeX + "," + m.BeforeY + " -> " + m.AfterX + "," + m.AfterY +
                    ") while user did not move the mouse. Rejected without claiming success."
                );
            }
        }

        private static bool IsTouchClassAllowed(string className)
        {
            if (string.IsNullOrWhiteSpace(className)) return false;
            lock (TouchAllowLock)
            {
                return TouchSafeWindowClasses.Contains(className.Trim());
            }
        }

        private static bool HasExplicitWindowTarget(Dictionary<string, object> p)
        {
            if (p == null) return false;
            if (GetLong(p, "hwnd", 0) != 0) return true;
            if (!string.IsNullOrWhiteSpace(GetStr(p, "titleContains", ""))) return true;
            if (!string.IsNullOrWhiteSpace(GetStr(p, "title", ""))) return true;
            if (!string.IsNullOrWhiteSpace(GetStr(p, "processName", ""))) return true;
            return false;
        }

        private static IntPtr ResolveOptionalTargetHwnd(Dictionary<string, object> p)
        {
            if (!HasExplicitWindowTarget(p)) return IntPtr.Zero;
            return ResolveTargetHwnd(p);
        }

        private static bool IsOverlayOrDockHwnd(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return false;
            if (_overlayForm != null && !_overlayForm.IsDisposed && _overlayForm.Handle == hwnd) return true;
            if (_companionDock != null && !_companionDock.IsDisposed && _companionDock.Handle == hwnd) return true;
            return false;
        }

        private static void CheckPointNotOccluded(IntPtr targetHwnd, int x, int y)
        {
            if (targetHwnd == IntPtr.Zero || !NativeWin32.IsWindow(targetHwnd)) return;
            if (NativeWin32.IsIconic(targetHwnd) || !NativeWin32.IsWindowVisible(targetHwnd))
            {
                throw new Exception("[TARGET_OCCLUDED] Target window hwnd=" + targetHwnd.ToInt64() + " is minimized or hidden; refusing coordinate action.");
            }
            NativeWin32.POINT pt = new NativeWin32.POINT { X = x, Y = y };
            IntPtr hit = NativeWin32.WindowFromPoint(pt);
            IntPtr hitRoot = hit != IntPtr.Zero ? NativeWin32.GetAncestor(hit, NativeWin32.GA_ROOT) : IntPtr.Zero;
            if (hitRoot == IntPtr.Zero) hitRoot = hit;
            if (IsOverlayOrDockHwnd(hit) || IsOverlayOrDockHwnd(hitRoot))
            {
                // Transparent overlay is click-through; verify target bounds cover point
                NativeWin32.RECT rc;
                if (NativeWin32.GetAccurateWindowRect(targetHwnd, out rc) && x >= rc.Left && x < rc.Right && y >= rc.Top && y < rc.Bottom)
                {
                    return;
                }
            }
            if (hitRoot != targetHwnd)
            {
                Dictionary<string, object> expInfo = GetWindowInfo(targetHwnd);
                Dictionary<string, object> actInfo = GetWindowInfo(hitRoot);
                string expTitle = expInfo != null ? Convert.ToString(expInfo["title"]) : "";
                string actTitle = actInfo != null ? Convert.ToString(actInfo["title"]) : "";
                throw new Exception(
                    "[TARGET_OCCLUDED] Target window hwnd=" + targetHwnd.ToInt64() + " (\"" + expTitle +
                    "\") is occluded at (" + x + "," + y + ") by hwnd=" + hitRoot.ToInt64() + " (\"" + actTitle +
                    "\"). Refusing action so the foreground window does not receive a stray input."
                );
            }
        }

        private static IntPtr ResolveDeepestChildHwnd(IntPtr rootHwnd, int screenX, int screenY)
        {
            if (rootHwnd == IntPtr.Zero || !NativeWin32.IsWindow(rootHwnd)) return IntPtr.Zero;
            IntPtr current = rootHwnd;
            for (int depth = 0; depth < 12; depth++)
            {
                NativeWin32.POINT cpt = new NativeWin32.POINT { X = screenX, Y = screenY };
                if (!NativeWin32.ScreenToClient(current, ref cpt)) break;
                IntPtr child = NativeWin32.ChildWindowFromPointEx(
                    current,
                    cpt,
                    NativeWin32.CWP_SKIPINVISIBLE | NativeWin32.CWP_SKIPDISABLED | NativeWin32.CWP_SKIPTRANSPARENT
                );
                if (child == IntPtr.Zero || child == current)
                {
                    child = NativeWin32.RealChildWindowFromPoint(current, cpt);
                }
                if (child == IntPtr.Zero || child == current) break;
                current = child;
            }
            return current;
        }

        private static bool IsWin32PostMessageClass(string className, bool forWheel)
        {
            if (string.IsNullOrWhiteSpace(className)) return false;
            string c = className.Trim();
            if (c.StartsWith("Chrome_WidgetWin_", StringComparison.OrdinalIgnoreCase)) return false;
            if (c.Equals("ApplicationFrameWindow", StringComparison.OrdinalIgnoreCase)) return false;
            if (c.Equals("ApplicationFrameInputSinkWindow", StringComparison.OrdinalIgnoreCase)) return false;
            if (c.Equals("Windows.UI.Core.CoreWindow", StringComparison.OrdinalIgnoreCase)) return false;
            if (c.StartsWith("WinUIDesktop", StringComparison.OrdinalIgnoreCase)) return false;
            if (c.StartsWith("Microsoft.UI.Content", StringComparison.OrdinalIgnoreCase)) return false;
            if (c.StartsWith("HwndWrapper[", StringComparison.OrdinalIgnoreCase)) return forWheel;
            if (c.StartsWith("WindowsForms10.", StringComparison.OrdinalIgnoreCase)) return true;
            string cl = c.ToLowerInvariant();
            return cl == "button" || cl == "edit" || cl == "static" || cl == "listbox" || cl == "combobox" ||
                   cl == "scrollbar" || cl == "#32770" || cl == "notepad" || cl == "scintilla" ||
                   cl.StartsWith("richedit") || cl.StartsWith("syslistview") || cl.StartsWith("systreeview") ||
                   cl.StartsWith("systabcontrol") || cl.StartsWith("toolbarwindow") || cl.StartsWith("msctls_") ||
                   cl.StartsWith("afx");
        }

        private static ulong ComputeWindowQuickHash(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd)) return 0UL;
            try
            {
                NativeWin32.RECT rc;
                if (!NativeWin32.GetAccurateWindowRect(hwnd, out rc)) return 0UL;
                int w = Math.Max(1, Math.Min(1920, rc.Right - rc.Left));
                int h = Math.Max(1, Math.Min(1200, rc.Bottom - rc.Top));
                using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
                {
                    using (Graphics g = Graphics.FromImage(bmp))
                    {
                        IntPtr hdc = g.GetHdc();
                        try
                        {
                            bool ok = NativeWin32.PrintWindow(hwnd, hdc, NativeWin32.PW_RENDERFULLCONTENT);
                            if (!ok) NativeWin32.PrintWindow(hwnd, hdc, 0);
                        }
                        finally { g.ReleaseHdc(hdc); }
                    }
                    BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
                    try
                    {
                        ulong hash = 14695981039346656037UL;
                        int stride = Math.Abs(bd.Stride);
                        byte[] row = new byte[stride];
                        int stepY = Math.Max(1, h / 64);
                        int stepX = Math.Max(1, w / 64);
                        for (int y = 0; y < h; y += stepY)
                        {
                            Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), row, 0, stride);
                            for (int x = 0; x < w; x += stepX)
                            {
                                int off = x * 3;
                                if (off + 2 < stride)
                                {
                                    hash ^= row[off]; hash *= 1099511628211UL;
                                    hash ^= row[off + 1]; hash *= 1099511628211UL;
                                    hash ^= row[off + 2]; hash *= 1099511628211UL;
                                }
                            }
                        }
                        return hash;
                    }
                    finally { bmp.UnlockBits(bd); }
                }
            }
            catch
            {
                return 0UL;
            }
        }

        // Decoupled, uniquely identified Virtual Mouse Pointer (zero physical OS cursor hijack).
        private const string VirtualPointerId = "di-dive-vptr-1";
        private static int _virtualPtrX = -1;
        private static int _virtualPtrY = -1;
        private static bool _virtualPtrActive = false;
        private static bool _touchInjectionReady = false;
        private static readonly object _touchLock = new object();

        private static bool EnsureTouchInjectionReady()
        {
            lock (_touchLock)
            {
                if (_touchInjectionReady) return true;
                try
                {
                    // TOUCH_FEEDBACK_NONE = 3 (zero Windows touch circles; DI Dive draws its own sleek di-dive-vptr-1 overlay)
                    _touchInjectionReady = NativeWin32.InitializeTouchInjection(1, 3);
                }
                catch
                {
                    _touchInjectionReady = false;
                }
                return _touchInjectionReady;
            }
        }

        private static bool SendVirtualTouchClick(int x, int y, int clicks)
        {
            if (!EnsureTouchInjectionReady()) return false;
            int total = Math.Max(1, Math.Min(3, clicks));
            for (int i = 0; i < total; i++)
            {
                EnsureNotPaused();
                NativeWin32.POINTER_TOUCH_INFO[] c = new NativeWin32.POINTER_TOUCH_INFO[1];
                c[0].pointerInfo.pointerType = 2; // PT_TOUCH
                c[0].pointerInfo.pointerId = 0;
                c[0].pointerInfo.ptPixelLocation.X = x;
                c[0].pointerInfo.ptPixelLocation.Y = y;
                c[0].touchFlags = 0;
                c[0].touchMask = 7; // CONTACTAREA | ORIENTATION | PRESSURE
                c[0].rcContact = new NativeWin32.RECT { Left = x - 2, Top = y - 2, Right = x + 2, Bottom = y + 2 };
                c[0].orientation = 90;
                c[0].pressure = 32000;
                c[0].pointerInfo.pointerFlags = 0x00010000 | 0x00000002 | 0x00000004; // DOWN | INRANGE | INCONTACT
                if (!NativeWin32.InjectTouchInput(1, c)) return false;
                Thread.Sleep(26);
                c[0].pointerInfo.pointerFlags = 0x00040000; // UP
                if (!NativeWin32.InjectTouchInput(1, c)) return false;
                if (i < total - 1) Thread.Sleep(45);
            }
            return true;
        }

        private static bool SendVirtualTouchDrag(int fromX, int fromY, int toX, int toY, int durationMs, string badge)
        {
            if (!EnsureTouchInjectionReady()) return false;
            int steps = Math.Max(10, Math.Min(30, durationMs / 16));
            NativeWin32.POINTER_TOUCH_INFO[] c = new NativeWin32.POINTER_TOUCH_INFO[1];
            c[0].pointerInfo.pointerType = 2;
            c[0].pointerInfo.pointerId = 0;
            c[0].pointerInfo.ptPixelLocation.X = fromX;
            c[0].pointerInfo.ptPixelLocation.Y = fromY;
            c[0].touchMask = 7;
            c[0].rcContact = new NativeWin32.RECT { Left = fromX - 2, Top = fromY - 2, Right = fromX + 2, Bottom = fromY + 2 };
            c[0].orientation = 90;
            c[0].pressure = 32000;
            c[0].pointerInfo.pointerFlags = 0x00010000 | 0x00000002 | 0x00000004;
            if (!NativeWin32.InjectTouchInput(1, c)) return false;
            try
            {
                for (int i = 1; i <= steps; i++)
                {
                    EnsureNotPaused();
                    double t = (double)i / steps;
                    int px = (int)Math.Round(fromX + (toX - fromX) * t);
                    int py = (int)Math.Round(fromY + (toY - fromY) * t);
                    c[0].pointerInfo.ptPixelLocation.X = px;
                    c[0].pointerInfo.ptPixelLocation.Y = py;
                    c[0].rcContact = new NativeWin32.RECT { Left = px - 2, Top = py - 2, Right = px + 2, Bottom = py + 2 };
                    c[0].pointerInfo.pointerFlags = 0x00020000 | 0x00000002 | 0x00000004; // UPDATE | INRANGE | INCONTACT
                    NativeWin32.InjectTouchInput(1, c);
                    RenderDynamicAiCursor(px, py, badge, true, 18, 1200, false);
                    Thread.Sleep(Math.Max(6, durationMs / steps));
                }
            }
            finally
            {
                c[0].pointerInfo.ptPixelLocation.X = toX;
                c[0].pointerInfo.ptPixelLocation.Y = toY;
                c[0].pointerInfo.pointerFlags = 0x00040000; // UP
                NativeWin32.InjectTouchInput(1, c);
                _virtualPtrX = toX;
                _virtualPtrY = toY;
                _virtualPtrActive = true;
            }
            return true;
        }

        private sealed class ClipboardSnapshot
        {
            public string SnapshotId;
            public uint SequenceNumber;
            public uint ExpectedSequenceNumber;
            public bool HadData;
            public List<string> Formats = new List<string>();
            public string UnicodeText;
            public bool HasUnicodeText;
            public string AnsiText;
            public bool HasAnsiText;
            public string HtmlText;
            public byte[] HtmlBytes;
            public bool HasHtml;
            public string RtfText;
            public byte[] RtfBytes;
            public bool HasRtf;
            public string[] FileDrop;
            public bool HasFileDrop;
            public byte[] BitmapPngBytes;
            public bool HasBitmap;
            public byte[] DibBytes;
            public bool HasDib;
            public DateTime CapturedAtUtc;
        }

        private static readonly Dictionary<string, ClipboardSnapshot> _clipboardSnapshots = new Dictionary<string, ClipboardSnapshot>();
        private static readonly List<string> _clipboardSnapshotOrder = new List<string>();
        private static string _lastClipboardSnapshotId = "";
        private const int MaxClipboardSnapshots = 8;

        private static string ResolveSafetyStatePath()
        {
            if (!string.IsNullOrEmpty(_safetyStatePath)) return _safetyStatePath;
            string dir = Environment.GetEnvironmentVariable("DI_DIVE_STATE_DIR") ?? Environment.GetEnvironmentVariable("DI_DRIVE_STATE_DIR");
            if (string.IsNullOrWhiteSpace(dir))
            {
                string primary = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".di-dive");
                string legacy = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".di-drive");
                dir = (!Directory.Exists(primary) && Directory.Exists(legacy)) ? legacy : primary;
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
            bool trackActive = IsMutatingDispatchMethod(method);
            if (trackActive)
            {
                Interlocked.Increment(ref _activeAutomationCount);
                Interlocked.Exchange(ref _lastAutomationTicksUtc, DateTime.UtcNow.Ticks);
            }
            try
            {
                return DispatchInner(method, p);
            }
            finally
            {
                if (trackActive)
                {
                    Interlocked.Exchange(ref _lastAutomationTicksUtc, DateTime.UtcNow.Ticks);
                    Interlocked.Decrement(ref _activeAutomationCount);
                }
            }
        }

        private static object DispatchInner(string method, Dictionary<string, object> p)
        {
            switch (method)
            {
                case "ping": return HandlePing();
                case "get_cursor_pos": return HandleGetCursorPos();
                case "probe_point": return HandleProbePoint(p);
                case "resolve_capture_point": return HandleResolveCapturePoint(p);
                case "inspect_focused_editable": return HandleInspectFocusedEditable(p);
                case "notify": return HandleNotify(p);
                case "child_session": return HandleChildSession(p);
                case "touch_allowlist": return HandleTouchAllowList(p);
                case "list_windows": return HandleListWindows(p);
                case "get_active_window": return GetWindowInfo(NativeWin32.GetForegroundWindow());
                case "focus_window": return HandleFocusWindow(p);
                case "launch_app": return HandleLaunchApp(p);
                case "ui_tree": return HandleUiTree(p);
                case "find_elements": return HandleFindElements(p);
                case "invoke": return HandleInvoke(p);
                case "set_value": return HandleSetValue(p);
                case "select_file_dialog": return HandleSelectFileDialog(p);
                case "move": return HandleMove(p);
                case "click": return HandleClick(p);
                case "drag": return HandleDrag(p);
                case "type_text": return HandleTypeText(p);
                case "hotkey": return HandleHotkey(p);
                case "scroll": return HandleScroll(p);
                case "screenshot": return HandleScreenshot(p);
                case "annotate": return HandleAnnotate(p);
                case "virtual_pointer_move": return HandleVirtualPointerMove(p);
                case "clipboard": return HandleClipboard(p);
                case "safety": return HandleSafety(p);
                case "dock_companion": return HandleDockCompanion(p);
                case "capture_system_audio": return HandleCaptureSystemAudio(p);
                case "request_confirm": return HandleRequestConfirm(p);
                case "ocr_region": return HandleOcrRegion(p);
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

        private static Dictionary<string, object> HandleGetCursorPos()
        {
            NativeWin32.POINT pt;
            NativeWin32.GetCursorPos(out pt);
            return new Dictionary<string, object>
            {
                { "x", pt.X },
                { "y", pt.Y },
                { "lastInputTimeMs", NativeWin32.GetLastInputTimeMs() },
                { "humanMouseEventSeq", Interlocked.Read(ref _humanMouseEventSeq) }
            };
        }

        private static Dictionary<string, object> HandleNotify(Dictionary<string, object> p)
        {
            if ((Environment.GetEnvironmentVariable("DI_DIVE_NO_NOTIFY") ?? Environment.GetEnvironmentVariable("DI_DRIVE_NO_NOTIFY")) == "1")
            {
                return new Dictionary<string, object> { { "sent", false }, { "suppressed", true } };
            }
            string title = GetStr(p, "title", "DI Dive Safety Guard");
            string message = GetStr(p, "message", "Automation paused by safety guard.");
            bool isError = GetBool(p, "isError", false);
            bool sent = false;
            if (_hotkeyWindow != null && !_hotkeyWindow.IsDisposed)
            {
                try
                {
                    _hotkeyWindow.BeginInvoke(new Action(delegate
                    {
                        _hotkeyWindow.ShowSafetyNotification(title, message, isError);
                    }));
                    sent = true;
                }
                catch { sent = false; }
            }
            return new Dictionary<string, object> { { "sent", sent }, { "title", title }, { "message", message } };
        }

        private static Dictionary<string, object> HandleTouchAllowList(Dictionary<string, object> p)
        {
            string action = GetStr(p, "action", "list").ToLowerInvariant();
            string cls = GetStr(p, "windowClass", "").Trim();
            lock (TouchAllowLock)
            {
                if (action == "add" && !string.IsNullOrEmpty(cls))
                {
                    TouchSafeWindowClasses.Add(cls);
                }
                else if (action == "remove" && !string.IsNullOrEmpty(cls))
                {
                    TouchSafeWindowClasses.Remove(cls);
                }
                else if (action == "clear")
                {
                    TouchSafeWindowClasses.Clear();
                }
                return new Dictionary<string, object>
                {
                    { "allowList", new List<string>(TouchSafeWindowClasses) },
                    { "count", TouchSafeWindowClasses.Count }
                };
            }
        }

        private static Dictionary<string, object> HandleChildSession(Dictionary<string, object> p)
        {
            string action = GetStr(p, "action", "status").ToLowerInvariant();
            bool isAdmin = false;
            try
            {
                WindowsIdentity id = WindowsIdentity.GetCurrent();
                WindowsPrincipal principal = new WindowsPrincipal(id);
                isAdmin = principal.IsInRole(WindowsBuiltInRole.Administrator);
            }
            catch { }

            bool apiOk = false;
            bool enabled = false;
            uint childSessionId = 0;
            bool hasChildId = false;
            try
            {
                apiOk = NativeWin32.WTSIsChildSessionsEnabled(out enabled);
                if (apiOk && enabled)
                {
                    hasChildId = NativeWin32.WTSGetChildSessionId(out childSessionId);
                }
            }
            catch { apiOk = false; }

            string mstscPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "mstscax.dll");
            bool hasMstscAx = File.Exists(mstscPath);

            if (action == "enable")
            {
                if (!isAdmin)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "errorCode", "ELEVATION_REQUIRED" },
                        { "enabled", enabled },
                        { "isAdmin", false },
                        { "reason", "Enabling Windows Child Sessions via WTSEnableChildSessions(true) requires a one-time Administrator command." },
                        { "adminCommand", "powershell -Command \"Add-Type -MemberDefinition '[DllImport(\\\"wtsapi32.dll\\\")] public static extern bool WTSEnableChildSessions(bool b);' -Name Wts -Namespace Win32; [Win32.Wts]::WTSEnableChildSessions($true)\"" }
                    };
                }
                bool setOk = NativeWin32.WTSEnableChildSessions(true);
                NativeWin32.WTSIsChildSessionsEnabled(out enabled);
                return new Dictionary<string, object>
                {
                    { "ok", setOk && enabled },
                    { "enabled", enabled },
                    { "isAdmin", true }
                };
            }

            if (action == "stop_pip")
            {
                if (_pipForm != null && !_pipForm.IsDisposed)
                {
                    try
                    {
                        _pipForm.Invoke(new Action(delegate
                        {
                            _pipForm.DisconnectSafe();
                            _pipForm.Close();
                        }));
                    }
                    catch { }
                    _pipForm = null;
                }
                return new Dictionary<string, object> { { "stopped", true }, { "pipActive", false } };
            }

            if (action == "launch_pip")
            {
                if (!enabled)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "errorCode", "CHILD_SESSIONS_DISABLED" },
                        { "enabled", false },
                        { "hasMstscAx", hasMstscAx },
                        { "isAdmin", isAdmin },
                        { "pipActive", false },
                        { "reason", "Windows Child Sessions are disabled on this host (WTSIsChildSessionsEnabled=false). Enable once as Administrator via WTSEnableChildSessions(true) to launch the PiP child desktop." }
                    };
                }
                if (!hasMstscAx)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "errorCode", "MSTSCAX_MISSING" },
                        { "enabled", true },
                        { "hasMstscAx", false },
                        { "pipActive", false }
                    };
                }
                int w = GetInt(p, "width", 1280);
                int h = GetInt(p, "height", 800);
                string title = GetStr(p, "title", "DI Dive · Child Session (PiP)");
                bool launched = false;
                string clsid = "";
                string err = "";
                if (_overlayForm != null && !_overlayForm.IsDisposed)
                {
                    _overlayForm.Invoke(new Action(delegate
                    {
                        if (_pipForm != null && !_pipForm.IsDisposed)
                        {
                            _pipForm.BringToFront();
                            launched = _pipForm.Connected;
                            clsid = _pipForm.ActiveClsid;
                            return;
                        }
                        _pipForm = new ChildSessionPipForm(w, h, title);
                        _pipForm.Show();
                        launched = _pipForm.ConnectToChildSession();
                        clsid = _pipForm.ActiveClsid;
                        err = _pipForm.LastError;
                    }));
                }
                return new Dictionary<string, object>
                {
                    { "ok", launched },
                    { "enabled", enabled },
                    { "pipActive", launched },
                    { "clsid", clsid },
                    { "error", err }
                };
            }

            return new Dictionary<string, object>
            {
                { "supported", apiOk },
                { "enabled", enabled },
                { "childSessionId", hasChildId ? (object)childSessionId : null },
                { "hasMstscAx", hasMstscAx },
                { "mstscAxPath", mstscPath },
                { "isAdmin", isAdmin },
                { "pipActive", _pipForm != null && !_pipForm.IsDisposed && _pipForm.Connected },
                { "mechanism", "WTSEnableChildSessions + mstscax.dll ConnectToChildSession PiP" }
            };
        }

        private static string TryReadWin32Text(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd)) return null;
            try
            {
                IntPtr lenPtr;
                if (NativeWin32.SendMessageTimeout(hwnd, (uint)NativeWin32.WM_GETTEXTLENGTH, IntPtr.Zero, IntPtr.Zero, NativeWin32.SMTO_ABORTIFHUNG, 250, out lenPtr) == IntPtr.Zero)
                    return null;
                int len = Math.Max(0, Math.Min(16384, lenPtr.ToInt32()));
                StringBuilder sb = new StringBuilder(len + 2);
                IntPtr got;
                if (NativeWin32.SendMessageTimeout(hwnd, (uint)NativeWin32.WM_GETTEXT, new IntPtr(len + 1), sb, NativeWin32.SMTO_ABORTIFHUNG, 250, out got) == IntPtr.Zero)
                    return null;
                return sb.ToString();
            }
            catch { return null; }
        }

        private static bool IsChromiumOrElectronWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd)) return false;
            string cls = GetWindowClassName(hwnd);
            if (cls.StartsWith("Chrome_WidgetWin_", StringComparison.OrdinalIgnoreCase) ||
                cls.Equals("Chrome_RenderWidgetHostHWND", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            try
            {
                uint pid;
                NativeWin32.GetWindowThreadProcessId(hwnd, out pid);
                string proc = (Process.GetProcessById((int)pid).ProcessName ?? "").ToLowerInvariant();
                return proc == "chrome" || proc == "msedge" || proc == "brave" || proc == "opera" ||
                       proc == "vivaldi" || proc == "firefox" || proc == "antigravity" || proc == "claude" ||
                       proc == "chatgpt" || proc == "code" || proc == "cursor" || proc == "windsurf" ||
                       proc == "electron" || proc == "slack" || proc == "discord" || proc == "teams" ||
                       proc == "ms-teams" || proc == "notion" || proc == "obsidian" || proc == "spotify";
            }
            catch { return false; }
        }

        private static bool WakeChromiumAccessibility(IntPtr rootHwnd, bool force = false)
        {
            if (rootHwnd == IntPtr.Zero || !NativeWin32.IsWindow(rootHwnd)) return false;
            long key = rootHwnd.ToInt64();
            long nowMs = ChromiumWakeClock.ElapsedMilliseconds;
            lock (ChromiumWakeLock)
            {
                long prev;
                if (!force && ChromiumWakeCacheMs.TryGetValue(key, out prev) && (nowMs - prev) < 10000)
                {
                    return false;
                }
                ChromiumWakeCacheMs[key] = nowMs;
            }
            List<IntPtr> targets = new List<IntPtr>();
            targets.Add(rootHwnd);
            try
            {
                NativeWin32.EnumChildWindows(rootHwnd, delegate(IntPtr ch, IntPtr lp)
                {
                    string c = GetWindowClassName(ch);
                    if (c.IndexOf("Chrome", StringComparison.OrdinalIgnoreCase) >= 0) targets.Add(ch);
                    return true;
                }, IntPtr.Zero);
            }
            catch { }

            Guid iidAccessible = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71");
            foreach (IntPtr h in targets)
            {
                try
                {
                    IntPtr res;
                    NativeWin32.SendMessageTimeout(h, NativeWin32.WM_GETOBJECT, IntPtr.Zero, new IntPtr(NativeWin32.OBJID_CLIENT), NativeWin32.SMTO_ABORTIFHUNG, 350, out res);
                    NativeWin32.SendMessageTimeout(h, NativeWin32.WM_GETOBJECT, IntPtr.Zero, new IntPtr(NativeWin32.UIA_ROOT_OBJECT_ID), NativeWin32.SMTO_ABORTIFHUNG, 350, out res);
                    object acc;
                    NativeWin32.AccessibleObjectFromWindow(h, unchecked((uint)NativeWin32.OBJID_CLIENT), ref iidAccessible, out acc);
                }
                catch { }
            }
            Thread.Sleep(240);
            return true;
        }

        private static bool IsElementInsideChromiumHost(AutomationElement el)
        {
            if (el == null) return false;
            try
            {
                string c0 = el.Current.ClassName ?? "";
                if (c0.StartsWith("Chrome_", StringComparison.OrdinalIgnoreCase)) return true;
                int nh0 = el.Current.NativeWindowHandle;
                if (nh0 != 0)
                {
                    IntPtr root0 = NativeWin32.GetAncestor(new IntPtr(nh0), NativeWin32.GA_ROOT);
                    if (IsChromiumOrElectronWindow(root0 != IntPtr.Zero ? root0 : new IntPtr(nh0))) return true;
                }
                TreeWalker walker = TreeWalker.ControlViewWalker;
                AutomationElement cur = el;
                for (int i = 0; i < 16 && cur != null; i++)
                {
                    int nh = 0;
                    try { nh = cur.Current.NativeWindowHandle; } catch { }
                    if (nh != 0)
                    {
                        IntPtr root = NativeWin32.GetAncestor(new IntPtr(nh), NativeWin32.GA_ROOT);
                        return IsChromiumOrElectronWindow(root != IntPtr.Zero ? root : new IntPtr(nh));
                    }
                    try { cur = walker.GetParent(cur); } catch { break; }
                }
            }
            catch { }
            return false;
        }

        private static bool IsWin32TextControlClass(string cls)
        {
            if (string.IsNullOrWhiteSpace(cls)) return false;
            string low = cls.Trim().ToLowerInvariant();
            if (low.StartsWith("chrome_")) return false;
            return low == "edit" || low.Contains("richedit") || low.Contains("scintilla") ||
                   low == "combobox" || low.StartsWith("windowsforms10.edit") || low.StartsWith("windowsforms10.richedit");
        }

        private static Dictionary<string, object> InspectElementEditable(AutomationElement el)
        {
            if (el == null)
            {
                return new Dictionary<string, object>
                {
                    { "editable", false },
                    { "readable", false },
                    { "isChromiumHost", false },
                    { "readSource", "none" },
                    { "reason", "no_element" },
                    { "text", "" }
                };
            }
            string name = "";
            string controlType = "";
            string className = "";
            int nativeHwnd = 0;
            bool isEnabled = true;
            bool isKeyboardFocusable = false;
            try { name = el.Current.Name ?? ""; } catch { }
            try { controlType = el.Current.ControlType != null ? el.Current.ControlType.ProgrammaticName : ""; } catch { }
            try { className = el.Current.ClassName ?? ""; } catch { }
            try { nativeHwnd = el.Current.NativeWindowHandle; } catch { }
            try { isEnabled = el.Current.IsEnabled; } catch { }
            try { isKeyboardFocusable = el.Current.IsKeyboardFocusable; } catch { }

            bool isChromiumHost = IsElementInsideChromiumHost(el);
            bool hasWritableValue = false;
            bool hasTextPattern = false;
            string text = "";
            string readSource = "none";

            object patObj;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
            {
                ValuePattern vp = (ValuePattern)patObj;
                bool readOnly = false;
                try { readOnly = vp.Current.IsReadOnly; } catch { }
                hasWritableValue = !readOnly && isEnabled;
                try { text = vp.Current.Value ?? ""; readSource = "ValuePattern"; } catch { }
            }
            if (el.TryGetCurrentPattern(TextPattern.Pattern, out patObj))
            {
                hasTextPattern = true;
                if (readSource == "none" || (isChromiumHost && string.IsNullOrEmpty(text)))
                {
                    try
                    {
                        TextPattern tp = (TextPattern)patObj;
                        string tpText = tp.DocumentRange != null ? (tp.DocumentRange.GetText(8192) ?? "") : "";
                        if (!string.IsNullOrEmpty(tpText) || readSource == "none")
                        {
                            text = tpText;
                            readSource = "TextPattern";
                        }
                    }
                    catch { }
                }
            }
            // Item 3: NEVER use WM_GETTEXT on Chrome_WidgetWin_* / Chrome_RenderWidgetHostHWND (returns "" or window title!)
            if (readSource == "none" && nativeHwnd != 0 && !isChromiumHost)
            {
                string hwndCls = GetWindowClassName(new IntPtr(nativeHwnd));
                if (IsWin32TextControlClass(hwndCls))
                {
                    string w32 = TryReadWin32Text(new IntPtr(nativeHwnd));
                    if (w32 != null) { text = w32; readSource = "WM_GETTEXT"; }
                }
            }
            // Chromium rich-text / contenteditable fallback: try deep UIA child Text nodes if ValuePattern/TextPattern returned empty
            if (isChromiumHost && string.IsNullOrEmpty(text))
            {
                try
                {
                    string deep = ExtractDeepControlText(el, 2048, 35);
                    if (!string.IsNullOrEmpty(deep) && !string.Equals(deep.Trim(), name.Trim(), StringComparison.Ordinal))
                    {
                        text = deep;
                        readSource = "UiaDeepText";
                    }
                }
                catch { }
            }

            bool readable = readSource != "none";
            if (isChromiumHost && string.IsNullOrEmpty(text))
            {
                // Many Chromium/Electron contenteditable/Lexical/Monaco editors expose empty ValuePattern/TextPattern over UIA2
                readable = false;
                if (readSource == "none" || readSource == "ValuePattern" || readSource == "TextPattern")
                {
                    readSource = "chromium_unreadable";
                }
            }

            string ctLow = controlType.ToLowerInvariant();
            string clsLow = className.ToLowerInvariant();
            bool isEditControl = ctLow.Contains("edit") || ctLow.Contains("document") || ctLow.Contains("combobox") ||
                                 clsLow.Contains("edit") || clsLow.Contains("richedit") || clsLow.Contains("scintilla");
            bool editable = isEnabled && (hasWritableValue || (isEditControl && (hasTextPattern || nativeHwnd != 0 || isKeyboardFocusable || ctLow.Contains("edit") || ctLow.Contains("document"))));

            return new Dictionary<string, object>
            {
                { "editable", editable },
                { "readable", readable },
                { "isChromiumHost", isChromiumHost },
                { "hasWritableValue", hasWritableValue },
                { "hasTextPattern", hasTextPattern },
                { "controlType", controlType },
                { "className", className },
                { "name", name },
                { "hwnd", nativeHwnd },
                { "readSource", readSource },
                { "text", text },
                { "length", text.Length }
            };
        }

        private static Dictionary<string, object> HandleInspectFocusedEditable(Dictionary<string, object> p)
        {
            AutomationElement el = null;
            if (p != null && (p.ContainsKey("ref") || p.ContainsKey("name")))
            {
                try
                {
                    RefEntry entry = LookupRef(p);
                    if (entry != null) el = entry.Element;
                }
                catch { }
            }
            if (el == null && p != null && p.ContainsKey("x") && p.ContainsKey("y"))
            {
                try
                {
                    el = AutomationElement.FromPoint(new System.Windows.Point(GetInt(p, "x", 0), GetInt(p, "y", 0)));
                }
                catch { }
            }
            if (el == null)
            {
                try { el = AutomationElement.FocusedElement; } catch { el = null; }
            }
            return InspectElementEditable(el);
        }

        private static Dictionary<string, object> HandlePing()
        {
            SyncSharedSafetyState();
            NativeWin32.POINT pt;
            NativeWin32.GetCursorPos(out pt);
            bool excludeCap = _overlayForm != null && !_overlayForm.IsDisposed && _overlayForm.ExcludeFromCaptureApplied;
            bool showRec = _overlayForm != null && !_overlayForm.IsDisposed && _overlayForm.ShowPointerInRecordings;
            List<string> touchList;
            lock (TouchAllowLock) { touchList = new List<string>(TouchSafeWindowClasses); }
            return new Dictionary<string, object>
            {
                { "version", "0.8.0" },
                { "pid", Process.GetCurrentProcess().Id },
                { "paused", _paused },
                { "killSwitchLatched", _killSwitchLatched },
                { "pauseReason", _pauseReason },
                { "showPointerInRecordings", showRec },
                { "overlayExcludeFromCapture", excludeCap },
                { "touchAllowList", touchList },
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
            if (action == "set_recording_visibility")
            {
                bool show = GetBool(p, "showPointerInRecordings", false);
                bool applied = false;
                try
                {
                    if (_overlayForm != null && !_overlayForm.IsDisposed)
                    {
                        if (_overlayForm.InvokeRequired)
                        {
                            _overlayForm.Invoke(new Action(delegate { applied = _overlayForm.SetShowPointerInRecordings(show); }));
                        }
                        else
                        {
                            applied = _overlayForm.SetShowPointerInRecordings(show);
                        }
                    }
                }
                catch { }
                bool excludeNow = _overlayForm != null && !_overlayForm.IsDisposed && _overlayForm.ExcludeFromCaptureApplied;
                return new Dictionary<string, object>
                {
                    { "paused", _paused },
                    { "killSwitchLatched", _killSwitchLatched },
                    { "pauseReason", _pauseReason },
                    { "showPointerInRecordings", _overlayForm != null && !_overlayForm.IsDisposed ? _overlayForm.ShowPointerInRecordings : show },
                    { "overlayExcludeFromCapture", excludeNow },
                    { "affinityApplied", applied },
                    { "killSwitchHotkey", "Ctrl+Alt+Shift+P" }
                };
            }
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
            bool excl = _overlayForm != null && !_overlayForm.IsDisposed && _overlayForm.ExcludeFromCaptureApplied;
            bool showPtr = _overlayForm != null && !_overlayForm.IsDisposed && _overlayForm.ShowPointerInRecordings;
            return new Dictionary<string, object>
            {
                { "paused", _paused },
                { "killSwitchLatched", _killSwitchLatched },
                { "pauseReason", _pauseReason },
                { "showPointerInRecordings", showPtr },
                { "overlayExcludeFromCapture", excl },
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

        private static int GetSafeDpiForWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return 96;
            try
            {
                uint dpi = NativeWin32.GetDpiForWindow(hwnd);
                if (dpi >= 48 && dpi <= 480) return (int)dpi;
            }
            catch (EntryPointNotFoundException) { }
            catch (DllNotFoundException) { }
            catch { }
            return 96;
        }

        private static string GetWindowClassName(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return "";
            StringBuilder cls = new StringBuilder(256);
            try
            {
                int n = NativeWin32.GetClassName(hwnd, cls, cls.Capacity);
                if (n > 0) return cls.ToString();
            }
            catch { }
            return "";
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
            NativeWin32.GetAccurateWindowRect(hwnd, out rc);
            IntPtr fg = NativeWin32.GetForegroundWindow();
            int dpi = GetSafeDpiForWindow(hwnd);
            double dpiScale = Math.Round(dpi / 96.0, 3);

            return new Dictionary<string, object>
            {
                { "hwnd", hwnd.ToInt64() },
                { "hwndHex", "0x" + hwnd.ToInt64().ToString("X") },
                { "title", sb.ToString() },
                { "processName", procName },
                { "pid", (int)pid },
                { "dpi", dpi },
                { "dpiScale", dpiScale },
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
            if (NativeWin32.IsIconic(hwnd))
            {
                NativeWin32.ShowWindow(hwnd, NativeWin32.SW_RESTORE);
                Thread.Sleep(40);
            }
            if (NativeWin32.GetForegroundWindow() == hwnd && !NativeWin32.IsIconic(hwnd)) return true;

            NativeWin32.SetForegroundWindow(hwnd);
            if (NativeWin32.GetForegroundWindow() != hwnd)
            {
                uint dummy;
                IntPtr fg = NativeWin32.GetForegroundWindow();
                uint fgThread = fg != IntPtr.Zero ? NativeWin32.GetWindowThreadProcessId(fg, out dummy) : 0;
                uint targetThread = NativeWin32.GetWindowThreadProcessId(hwnd, out dummy);
                uint curThread = NativeWin32.GetCurrentThreadId();
                bool attachedFg = false;
                bool attachedTarget = false;
                try
                {
                    if (fgThread != 0 && fgThread != curThread)
                        attachedFg = NativeWin32.AttachThreadInput(curThread, fgThread, true);
                    if (targetThread != 0 && targetThread != curThread && targetThread != fgThread)
                        attachedTarget = NativeWin32.AttachThreadInput(curThread, targetThread, true);
                    if (NativeWin32.IsIconic(hwnd))
                        NativeWin32.ShowWindow(hwnd, NativeWin32.SW_RESTORE);
                    NativeWin32.BringWindowToTop(hwnd);
                    NativeWin32.SetForegroundWindow(hwnd);
                }
                finally
                {
                    if (attachedTarget) NativeWin32.AttachThreadInput(curThread, targetThread, false);
                    if (attachedFg) NativeWin32.AttachThreadInput(curThread, fgThread, false);
                }
            }
            for (int i = 0; i < 14; i++)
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
                if (NativeWin32.IsIconic(hwnd))
                {
                    NativeWin32.ShowWindow(hwnd, NativeWin32.SW_RESTORE);
                    Thread.Sleep(50);
                }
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

        private static string NormalizeInlineText(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            StringBuilder sb = new StringBuilder(s.Length);
            bool prevSpace = false;
            for (int i = 0; i < s.Length; i++)
            {
                char ch = s[i];
                if (ch == '\r' || ch == '\n' || ch == '\t' || char.IsWhiteSpace(ch))
                {
                    if (!prevSpace && sb.Length > 0)
                    {
                        sb.Append(' ');
                        prevSpace = true;
                    }
                }
                else
                {
                    sb.Append(ch);
                    prevSpace = false;
                }
            }
            return sb.ToString().Trim();
        }

        private static string TruncateText(string s, int maxChars)
        {
            if (string.IsNullOrEmpty(s) || maxChars <= 0) return "";
            return s.Length > maxChars ? s.Substring(0, maxChars) : s;
        }

        private static string ExtractDeepControlText(AutomationElement el, int maxChars, int maxSubNodes)
        {
            if (el == null) return "";
            if (maxChars <= 0) maxChars = 280;
            if (maxSubNodes <= 0) maxSubNodes = 20;

            try
            {
                string directName = (el.Current.Name ?? "").Trim();
                if (!string.IsNullOrEmpty(directName)) return directName;
            }
            catch { }

            try
            {
                object tpObj;
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out tpObj) && tpObj != null)
                {
                    TextPattern tp = (TextPattern)tpObj;
                    if (tp.DocumentRange != null)
                    {
                        string docText = NormalizeInlineText(tp.DocumentRange.GetText(maxChars));
                        if (!string.IsNullOrEmpty(docText)) return TruncateText(docText, maxChars);
                    }
                }
            }
            catch { }

            try
            {
                object vpObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj) && vpObj != null)
                {
                    string valText = NormalizeInlineText(((ValuePattern)vpObj).Current.Value);
                    if (!string.IsNullOrEmpty(valText)) return TruncateText(valText, maxChars);
                }
            }
            catch { }

            ControlType ct = null;
            try { ct = el.Current.ControlType; } catch { }
            bool isContainer = ct == ControlType.DataItem || ct == ControlType.ListItem ||
                               ct == ControlType.Group || ct == ControlType.Custom;
            if (!isContainer) return "";

            TreeWalker rawWalker = TreeWalker.RawViewWalker;
            Stopwatch budget = Stopwatch.StartNew();
            List<string> parts = new List<string>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int totalLen = 0;
            int visited = 0;
            Stack<KeyValuePair<AutomationElement, int>> st = new Stack<KeyValuePair<AutomationElement, int>>();

            try
            {
                List<AutomationElement> rootChildren = new List<AutomationElement>();
                AutomationElement c = rawWalker.GetFirstChild(el);
                int cg = 0;
                while (c != null && cg < maxSubNodes)
                {
                    rootChildren.Add(c);
                    c = rawWalker.GetNextSibling(c);
                    cg++;
                }
                for (int i = rootChildren.Count - 1; i >= 0; i--)
                {
                    st.Push(new KeyValuePair<AutomationElement, int>(rootChildren[i], 1));
                }
            }
            catch { }

            while (st.Count > 0 && visited < maxSubNodes && totalLen < maxChars && budget.ElapsedMilliseconds < 15)
            {
                KeyValuePair<AutomationElement, int> item = st.Pop();
                AutomationElement sub = item.Key;
                int d = item.Value;
                visited++;

                try
                {
                    ControlType sct = sub.Current.ControlType;
                    if (sct == ControlType.Text || sct == ControlType.Hyperlink || sct == ControlType.Edit)
                    {
                        string txt = NormalizeInlineText(sub.Current.Name);
                        if (string.IsNullOrEmpty(txt))
                        {
                            object svp;
                            if (sub.TryGetCurrentPattern(ValuePattern.Pattern, out svp) && svp != null)
                            {
                                txt = NormalizeInlineText(((ValuePattern)svp).Current.Value);
                            }
                        }
                        if (string.IsNullOrEmpty(txt) && sct == ControlType.Text)
                        {
                            object stp;
                            if (sub.TryGetCurrentPattern(TextPattern.Pattern, out stp) && stp != null)
                            {
                                TextPattern tpSub = (TextPattern)stp;
                                if (tpSub.DocumentRange != null)
                                {
                                    txt = NormalizeInlineText(tpSub.DocumentRange.GetText(maxChars));
                                }
                            }
                        }
                        if (!string.IsNullOrEmpty(txt) && seen.Add(txt))
                        {
                            int addLen = (parts.Count > 0 ? 3 : 0) + txt.Length;
                            parts.Add(txt);
                            totalLen += addLen;
                            if (totalLen >= maxChars) break;
                        }
                    }

                    if (d < 4 && visited < maxSubNodes)
                    {
                        List<AutomationElement> kids = new List<AutomationElement>();
                        AutomationElement k = rawWalker.GetFirstChild(sub);
                        int kg = 0;
                        while (k != null && kg < maxSubNodes)
                        {
                            kids.Add(k);
                            k = rawWalker.GetNextSibling(k);
                            kg++;
                        }
                        for (int i = kids.Count - 1; i >= 0; i--)
                        {
                            st.Push(new KeyValuePair<AutomationElement, int>(kids[i], d + 1));
                        }
                    }
                }
                catch { }
            }

            if (parts.Count == 0) return "";
            return TruncateText(string.Join(" | ", parts.ToArray()), maxChars);
        }

        private static List<string> CollectSupportedPatterns(AutomationElement el)
        {
            List<string> pats = new List<string>();
            if (el == null) return pats;
            try
            {
                object dummy;
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out dummy)) pats.Add("Invoke");
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out dummy)) pats.Add("Value");
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out dummy)) pats.Add("Toggle");
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out dummy)) pats.Add("SelectionItem");
                if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out dummy)) pats.Add("ExpandCollapse");
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out dummy)) pats.Add("Text");
            }
            catch { }
            return pats;
        }

        private static string FormatNeighborTag(AutomationElement el)
        {
            if (el == null) return "";
            try
            {
                ControlType ct = el.Current.ControlType;
                string role = ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "";
                string nm = (el.Current.Name ?? "").Trim();
                if (nm.Length > 48) nm = nm.Substring(0, 48);
                if (string.IsNullOrEmpty(role) && string.IsNullOrEmpty(nm)) return "";
                return string.IsNullOrEmpty(nm) ? role : (role + ":" + nm);
            }
            catch { return ""; }
        }

        private static void ComputeRelativePos(int cx, int cy, NativeWin32.RECT winRect, out double relX, out double relY)
        {
            int ww = winRect.Right - winRect.Left;
            int wh = winRect.Bottom - winRect.Top;
            if (ww > 0 && wh > 0)
            {
                relX = Math.Round(Math.Max(0.0, Math.Min(1.0, (double)(cx - winRect.Left) / ww)), 4);
                relY = Math.Round(Math.Max(0.0, Math.Min(1.0, (double)(cy - winRect.Top) / wh)), 4);
            }
            else
            {
                relX = 0.0;
                relY = 0.0;
            }
        }

        private static void ScanWindowUiTree(
            IntPtr hwnd,
            int maxDepth,
            int maxElements,
            bool includeTextNodes,
            Stopwatch sw,
            List<Dictionary<string, object>> elements,
            StringBuilder formatted,
            Dictionary<string, RefEntry> newCache,
            ref int deepTextRecovered)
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

            NativeWin32.RECT winRect;
            if (!NativeWin32.GetWindowRect(hwnd, out winRect)) winRect = new NativeWin32.RECT();

            int refCounter = 0;
            TreeWalker walker = TreeWalker.ControlViewWalker;
            Stack<UiWalkNode> stack = new Stack<UiWalkNode>();
            stack.Push(new UiWalkNode
            {
                Element = root,
                Depth = 0,
                AncestorPath = new List<string>(),
                PrevNeighbor = "",
                NextNeighbor = ""
            });
            Stopwatch walkSw = Stopwatch.StartNew();

            while (stack.Count > 0 && elements.Count < maxElements && walkSw.ElapsedMilliseconds < 3500)
            {
                UiWalkNode cur = stack.Pop();
                AutomationElement el = cur.Element;
                int depth = cur.Depth;

                try
                {
                    if (el.Current.IsOffscreen) continue;
                    ControlType ct = el.Current.ControlType;
                    string ctName = ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "Unknown";
                    string name = (el.Current.Name ?? "").Trim();
                    string autoId = (el.Current.AutomationId ?? "").Trim();
                    string elCls = "";
                    try { elCls = (el.Current.ClassName ?? "").Trim(); } catch { }
                    bool interactive = IsInteractiveControlType(ct);
                    bool enabled = el.Current.IsEnabled;
                    Rect rect = el.Current.BoundingRectangle;
                    bool validRect = !rect.IsEmpty && !double.IsInfinity(rect.Width) && !double.IsInfinity(rect.Height) && rect.Width >= 2 && rect.Height >= 2;

                    if (validRect && (interactive || (includeTextNodes && ct == ControlType.Text)))
                    {
                        bool deepRecovered = false;
                        if (string.IsNullOrEmpty(name))
                        {
                            string recovered = ExtractDeepControlText(el, 280, 20);
                            if (!string.IsNullOrEmpty(recovered))
                            {
                                name = recovered;
                                deepRecovered = true;
                                deepTextRecovered++;
                            }
                        }

                        if (interactive || !string.IsNullOrEmpty(name))
                        {
                            refCounter++;
                            string refId = "u_" + refCounter;
                            bool canHaveValue = (ct == ControlType.Edit || ct == ControlType.ComboBox || ct == ControlType.Document || ct == ControlType.Slider || ct == ControlType.Spinner);
                            string val = canHaveValue ? TryReadElementValue(el) : "";
                            int rx = (int)Math.Round(rect.X);
                            int ry = (int)Math.Round(rect.Y);
                            int rw = (int)Math.Round(rect.Width);
                            int rh = (int)Math.Round(rect.Height);
                            int[] rtId = SafeGetRuntimeId(el);
                            bool isEdIn = (ct == ControlType.Edit || ct == ControlType.ComboBox || ct == ControlType.Document) && IsEditableInputElement(el);
                            double relRx, relRy;
                            ComputeRelativePos(rx + rw / 2, ry + rh / 2, winRect, out relRx, out relRy);
                            List<string> pats = interactive ? CollectSupportedPatterns(el) : new List<string>();
                            List<string> ancPath = cur.AncestorPath ?? new List<string>();

                            RefEntry entry = new RefEntry
                            {
                                RefId = refId,
                                Element = el,
                                RuntimeId = rtId,
                                X = rx,
                                Y = ry,
                                Width = rw,
                                Height = rh,
                                Name = name,
                                ControlType = ctName,
                                AutomationId = autoId,
                                Value = val,
                                ClassName = elCls,
                                IsEditableInput = isEdIn,
                                Hwnd = hwnd.ToInt64(),
                                AncestorPath = ancPath,
                                PrevNeighbor = cur.PrevNeighbor ?? "",
                                NextNeighbor = cur.NextNeighbor ?? "",
                                RelativeRx = relRx,
                                RelativeRy = relRy,
                                Patterns = pats
                            };
                            newCache[refId] = entry;

                            int nameCap = deepRecovered ? 280 : 120;
                            int fmtCap = deepRecovered ? 160 : 72;
                            elements.Add(new Dictionary<string, object>
                            {
                                { "ref", refId },
                                { "role", ctName },
                                { "name", name.Length > nameCap ? name.Substring(0, nameCap) : name },
                                { "automationId", autoId },
                                { "className", elCls },
                                { "ancestorPath", ancPath },
                                { "neighbors", new Dictionary<string, object> { { "prev", entry.PrevNeighbor }, { "next", entry.NextNeighbor } } },
                                { "relativePos", new Dictionary<string, object> { { "rx", relRx }, { "ry", relRy } } },
                                { "patterns", pats },
                                { "value", val },
                                { "enabled", enabled },
                                { "interactive", interactive },
                                { "editableInput", isEdIn },
                                { "bounds", new Dictionary<string, object> { { "x", rx }, { "y", ry }, { "width", rw }, { "height", rh } } },
                                { "center", new Dictionary<string, object> { { "x", rx + rw / 2 }, { "y", ry + rh / 2 } } }
                            });

                            string shortName = name.Length > fmtCap ? name.Substring(0, fmtCap) + "..." : name;
                            formatted.AppendFormat("[{0}] {1} \"{2}\"", refId, ctName, shortName);
                            if (!string.IsNullOrEmpty(val)) formatted.AppendFormat(" val=\"{0}\"", val.Length > 40 ? val.Substring(0, 40) : val);
                            formatted.AppendFormat(" @({0},{1},{2}x{3})\n", rx, ry, rw, rh);
                        }
                    }

                    if (depth < maxDepth)
                    {
                        List<AutomationElement> children = new List<AutomationElement>();
                        AutomationElement child = walker.GetFirstChild(el);
                        int childGuard = 0;
                        while (child != null && childGuard < 240)
                        {
                            children.Add(child);
                            child = walker.GetNextSibling(child);
                            childGuard++;
                        }
                        List<string> nextAnc = new List<string>(cur.AncestorPath ?? new List<string>());
                        if (nextAnc.Count < 8)
                        {
                            string seg = !string.IsNullOrEmpty(autoId) ? (ctName + "#" + autoId) : ctName;
                            nextAnc.Add(seg);
                        }
                        string[] childLabels = null;
                        if (children.Count > 1 && children.Count <= 48)
                        {
                            childLabels = new string[children.Count];
                            for (int ci = 0; ci < children.Count; ci++)
                            {
                                childLabels[ci] = FormatNeighborTag(children[ci]);
                            }
                        }
                        for (int i = children.Count - 1; i >= 0; i--)
                        {
                            stack.Push(new UiWalkNode
                            {
                                Element = children[i],
                                Depth = depth + 1,
                                AncestorPath = nextAnc,
                                PrevNeighbor = (childLabels != null && i > 0) ? childLabels[i - 1] : "",
                                NextNeighbor = (childLabels != null && i + 1 < children.Count) ? childLabels[i + 1] : ""
                            });
                        }
                    }
                }
                catch { }
            }
        }

        private static ControlType ParseRoleToControlType(string role)
        {
            string r = (role ?? "").Trim().ToLowerInvariant();
            if (r == "edit" || r == "textbox" || r == "input") return ControlType.Edit;
            if (r == "button" || r == "btn") return ControlType.Button;
            if (r == "document") return ControlType.Document;
            if (r == "combobox") return ControlType.ComboBox;
            if (r == "checkbox") return ControlType.CheckBox;
            if (r == "radiobutton") return ControlType.RadioButton;
            if (r == "hyperlink" || r == "link") return ControlType.Hyperlink;
            if (r == "menuitem") return ControlType.MenuItem;
            if (r == "tabitem" || r == "tab") return ControlType.TabItem;
            if (r == "listitem") return ControlType.ListItem;
            if (r == "treeitem") return ControlType.TreeItem;
            if (r == "text") return ControlType.Text;
            return null;
        }

        private static int[] SafeGetRuntimeId(AutomationElement el)
        {
            if (el == null) return null;
            try
            {
                int[] id = el.GetRuntimeId();
                return (id != null && id.Length > 0) ? id : null;
            }
            catch { return null; }
        }

        private static bool RuntimeIdsEqual(int[] a, int[] b)
        {
            if (a == null || b == null || a.Length != b.Length || a.Length == 0) return false;
            try { return Automation.Compare(a, b); }
            catch
            {
                for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
                return true;
            }
        }

        // Requirement E.14: Treat Edit, editable ComboBox (e.g. Antigravity "Message input"), and Document inputs supporting writable ValuePattern as editable inputs.
        private static bool IsEditableInputElement(AutomationElement el)
        {
            if (el == null) return false;
            try
            {
                ControlType ct = el.Current.ControlType;
                if (ct == ControlType.Edit) return true;
                if (ct == ControlType.ComboBox)
                {
                    if (!el.Current.IsEnabled) return false;
                    object vpObj;
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj) && vpObj != null)
                    {
                        try { return !((ValuePattern)vpObj).Current.IsReadOnly; } catch { return true; }
                    }
                    // Electron/ARIA role="combobox" chat inputs often omit ValuePattern on UIA2 but are keyboard-focusable text composers
                    try
                    {
                        if (el.Current.IsKeyboardFocusable)
                        {
                            object tpObj;
                            if (el.TryGetCurrentPattern(TextPattern.Pattern, out tpObj)) return true;
                            string cls = (el.Current.ClassName ?? "").ToLowerInvariant();
                            string name = (el.Current.Name ?? "").ToLowerInvariant();
                            if (cls.Contains("edit") || cls.Contains("input") || cls.Contains("editor") ||
                                name.Contains("input") || name.Contains("message") || name.Contains("prompt") ||
                                name.Contains("search") || name.Contains("chat") || name.Contains("ask"))
                            {
                                return true;
                            }
                            // Any editable-style ComboBox (without ExpandCollapse-only dropdown semantics, or with Value/Text child)
                            object ecpObj;
                            if (!el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out ecpObj)) return true;
                        }
                    }
                    catch { }
                    return false;
                }
                if (ct == ControlType.Document)
                {
                    if (!el.Current.IsEnabled) return false;
                    object vpObj;
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj) && vpObj != null)
                    {
                        try { return !((ValuePattern)vpObj).Current.IsReadOnly; } catch { return true; }
                    }
                }
            }
            catch { }
            return false;
        }

        private static bool IsEditRoleQuery(string role)
        {
            string r = (role ?? "").Trim().ToLowerInvariant();
            return r == "edit" || r == "textbox" || r == "input";
        }

        private static int AppendChromiumFindAllInteractive(
            IntPtr hwnd,
            ControlType specificRole,
            int maxTotalElements,
            List<Dictionary<string, object>> elements,
            StringBuilder formatted,
            Dictionary<string, RefEntry> newCache)
        {
            int added = 0;
            try
            {
                AutomationElement root = AutomationElement.FromHandle(hwnd);
                if (root == null) return 0;
                bool searchingEdit = (specificRole == ControlType.Edit);
                System.Windows.Automation.Condition cond = searchingEdit
                    ? (System.Windows.Automation.Condition)new OrCondition(
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox),
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document))
                    : (specificRole != null
                        ? (System.Windows.Automation.Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, specificRole)
                        : (System.Windows.Automation.Condition)new OrCondition(
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.CheckBox),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink)));

                AutomationElementCollection found = root.FindAll(TreeScope.Descendants, cond);
                if (found == null || found.Count == 0) return 0;

                NativeWin32.RECT winRect;
                if (!NativeWin32.GetWindowRect(hwnd, out winRect)) winRect = new NativeWin32.RECT();

                HashSet<string> existingKeys = new HashSet<string>(StringComparer.Ordinal);
                foreach (RefEntry ex in newCache.Values)
                {
                    existingKeys.Add(ex.ControlType + "|" + ex.X + "|" + ex.Y + "|" + ex.Width + "|" + ex.Height + "|" + ex.Name);
                }

                int refCounter = newCache.Count;
                for (int i = 0; i < found.Count && elements.Count < maxTotalElements; i++)
                {
                    AutomationElement el = found[i];
                    try
                    {
                        if (el.Current.IsOffscreen) continue;
                        Rect rect = el.Current.BoundingRectangle;
                        if (rect.IsEmpty || double.IsInfinity(rect.Width) || double.IsInfinity(rect.Height) || rect.Width < 2 || rect.Height < 2) continue;
                        ControlType ct = el.Current.ControlType;
                        bool isEdIn = IsEditableInputElement(el);
                        // When filtering for Edit, include Edit + editable ComboBox + Document with writable ValuePattern
                        if (searchingEdit && ct != ControlType.Edit && !isEdIn) continue;
                        // When collecting general Chromium interactive nodes, only include Document if it is editable
                        if (!searchingEdit && specificRole == null && ct == ControlType.Document && !isEdIn) continue;

                        string ctName = ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "Unknown";
                        string name = (el.Current.Name ?? "").Trim();
                        string autoId = (el.Current.AutomationId ?? "").Trim();
                        bool enabled = el.Current.IsEnabled;
                        int rx = (int)Math.Round(rect.X);
                        int ry = (int)Math.Round(rect.Y);
                        int rw = (int)Math.Round(rect.Width);
                        int rh = (int)Math.Round(rect.Height);
                        string dedupKey = ctName + "|" + rx + "|" + ry + "|" + rw + "|" + rh + "|" + name;
                        if (!existingKeys.Add(dedupKey)) continue;

                        refCounter++;
                        string refId = "u_" + refCounter;
                        string val = TryReadElementValue(el);
                        int[] rtId = SafeGetRuntimeId(el);
                        string elCls = "";
                        try { elCls = (el.Current.ClassName ?? "").Trim(); } catch { }
                        double relRx, relRy;
                        ComputeRelativePos(rx + rw / 2, ry + rh / 2, winRect, out relRx, out relRy);
                        List<string> pats = CollectSupportedPatterns(el);
                        List<string> ancPath = new List<string>();
                        RefEntry entry = new RefEntry
                        {
                            RefId = refId,
                            Element = el,
                            RuntimeId = rtId,
                            X = rx,
                            Y = ry,
                            Width = rw,
                            Height = rh,
                            Name = name,
                            ControlType = ctName,
                            AutomationId = autoId,
                            Value = val,
                            ClassName = elCls,
                            IsEditableInput = isEdIn,
                            Hwnd = hwnd.ToInt64(),
                            AncestorPath = ancPath,
                            PrevNeighbor = "",
                            NextNeighbor = "",
                            RelativeRx = relRx,
                            RelativeRy = relRy,
                            Patterns = pats
                        };
                        newCache[refId] = entry;
                        elements.Add(new Dictionary<string, object>
                        {
                            { "ref", refId },
                            { "role", ctName },
                            { "name", name.Length > 140 ? name.Substring(0, 140) : name },
                            { "automationId", autoId },
                            { "className", elCls },
                            { "ancestorPath", ancPath },
                            { "neighbors", new Dictionary<string, object> { { "prev", "" }, { "next", "" } } },
                            { "relativePos", new Dictionary<string, object> { { "rx", relRx }, { "ry", relRy } } },
                            { "patterns", pats },
                            { "value", val },
                            { "enabled", enabled },
                            { "interactive", true },
                            { "editableInput", isEdIn },
                            { "bounds", new Dictionary<string, object> { { "x", rx }, { "y", ry }, { "width", rw }, { "height", rh } } },
                            { "center", new Dictionary<string, object> { { "x", rx + rw / 2 }, { "y", ry + rh / 2 } } }
                        });
                        string shortName = name.Length > 72 ? name.Substring(0, 72) + "..." : name;
                        formatted.AppendFormat("[{0}] {1} \"{2}\" @({3},{4},{5}x{6})\n", refId, ctName, shortName, rx, ry, rw, rh);
                        added++;
                    }
                    catch { }
                }
            }
            catch { }
            return added;
        }

        private static Dictionary<string, object> HandleUiTree(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            Stopwatch sw = Stopwatch.StartNew();
            IntPtr hwnd = ResolveTargetHwnd(p);
            if (hwnd == IntPtr.Zero) throw new Exception("No foreground or matching window available.");

            bool isChromium = IsChromiumOrElectronWindow(hwnd);
            int defaultDepth = isChromium ? 24 : 8;
            int defaultMaxElements = isChromium ? 400 : 160;
            int maxDepth = Math.Max(1, Math.Min(28, GetInt(p, "maxDepth", defaultDepth)));
            int maxElements = Math.Max(10, Math.Min(500, GetInt(p, "maxElements", defaultMaxElements)));
            bool includeTextNodes = GetBool(p, "includeText", true);

            List<Dictionary<string, object>> elements = new List<Dictionary<string, object>>();
            StringBuilder formatted = new StringBuilder();
            Dictionary<string, RefEntry> newCache = new Dictionary<string, RefEntry>();
            int deepTextRecovered = 0;
            ScanWindowUiTree(hwnd, maxDepth, maxElements, includeTextNodes, sw, elements, formatted, newCache, ref deepTextRecovered);

            // Item 2: On Chromium/Electron (Antigravity, Claude Desktop, VS Code), wake lazy renderer accessibility if tree is sparse
            bool chromiumWoken = false;
            if (isChromium && elements.Count <= 12)
            {
                chromiumWoken = WakeChromiumAccessibility(hwnd);
                if (chromiumWoken)
                {
                    elements.Clear();
                    formatted.Clear();
                    newCache.Clear();
                    deepTextRecovered = 0;
                    Stopwatch retrySw = Stopwatch.StartNew();
                    ScanWindowUiTree(hwnd, Math.Max(maxDepth, 24), maxElements, includeTextNodes, retrySw, elements, formatted, newCache, ref deepTextRecovered);
                }
            }

            // Item 2: Fast UIA FindAll supplement on Chromium/Electron so deep Edit & Button controls (depth 12-22) are NEVER missed!
            int findAllAdded = 0;
            if (isChromium)
            {
                bool hasEdit = false;
                bool hasButton = false;
                foreach (RefEntry re in newCache.Values)
                {
                    if (re.ControlType == "Edit") hasEdit = true;
                    else if (re.ControlType == "Button") hasButton = true;
                    if (hasEdit && hasButton) break;
                }
                if (!hasEdit || !hasButton || elements.Count <= 20)
                {
                    findAllAdded = AppendChromiumFindAllInteractive(hwnd, null, Math.Max(maxElements, 450), elements, formatted, newCache);
                    if (findAllAdded == 0 && !chromiumWoken && (!hasEdit && !hasButton))
                    {
                        chromiumWoken = WakeChromiumAccessibility(hwnd, true);
                        findAllAdded = AppendChromiumFindAllInteractive(hwnd, null, Math.Max(maxElements, 450), elements, formatted, newCache);
                    }
                }
            }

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
                    int webDeepTextRecovered = 0;
                    try
                    {
                        ScanWindowUiTree(contentHwnd, Math.Max(maxDepth, 12), maxElements, includeTextNodes, sw, webElements, webFormatted, webCache, ref webDeepTextRecovered);
                        if (webElements.Count > elements.Count)
                        {
                            elements = webElements;
                            formatted = webFormatted;
                            newCache = webCache;
                            deepTextRecovered = webDeepTextRecovered;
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
                { "deepTextRecovered", deepTextRecovered },
                { "chromiumAccessibilityWoken", chromiumWoken },
                { "chromiumFindAllAdded", findAllAdded },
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
            string query = GetStr(p, "query", GetStr(p, "name", "")).ToLowerInvariant();
            string role = GetStr(p, "role", GetStr(p, "controlType", "")).ToLowerInvariant();
            string autoId = GetStr(p, "automationId", "").ToLowerInvariant();

            // Item 2: Fast targeted FindAll for Chromium/Electron windows when filtering by role (Edit / Button / etc.)
            IntPtr targetHwnd = ResolveTargetHwnd(p);
            ControlType parsedRole = ParseRoleToControlType(role);
            if (GetBool(p, "refresh", true) && targetHwnd != IntPtr.Zero && IsChromiumOrElectronWindow(targetHwnd) && parsedRole != null)
            {
                List<Dictionary<string, object>> elems = new List<Dictionary<string, object>>();
                StringBuilder fmt = new StringBuilder();
                Dictionary<string, RefEntry> directCache = new Dictionary<string, RefEntry>();
                int added = AppendChromiumFindAllInteractive(targetHwnd, parsedRole, 450, elems, fmt, directCache);
                if (added == 0)
                {
                    WakeChromiumAccessibility(targetHwnd);
                    added = AppendChromiumFindAllInteractive(targetHwnd, parsedRole, 450, elems, fmt, directCache);
                }
                if (directCache.Count > 0)
                {
                    lock (CacheLock)
                    {
                        RefCache.Clear();
                        foreach (KeyValuePair<string, RefEntry> kv in directCache) RefCache[kv.Key] = kv.Value;
                    }
                }
                else
                {
                    HandleUiTree(p);
                }
            }
            else if (GetBool(p, "refresh", true) || RefCache.Count == 0)
            {
                HandleUiTree(p);
            }

            List<Dictionary<string, object>> matches = new List<Dictionary<string, object>>();
            bool wantEdit = IsEditRoleQuery(role);
            lock (CacheLock)
            {
                foreach (RefEntry e in RefCache.Values)
                {
                    bool okQ = string.IsNullOrEmpty(query) || e.Name.ToLowerInvariant().Contains(query) || e.Value.ToLowerInvariant().Contains(query);
                    bool okR = string.IsNullOrEmpty(role) || e.ControlType.ToLowerInvariant().Contains(role) || (wantEdit && e.IsEditableInput);
                    bool okA = string.IsNullOrEmpty(autoId) || e.AutomationId.ToLowerInvariant().Contains(autoId);
                    if (okQ && okR && okA)
                    {
                        matches.Add(new Dictionary<string, object>
                        {
                            { "ref", e.RefId },
                            { "role", e.ControlType },
                            { "name", e.Name },
                            { "automationId", e.AutomationId },
                            { "className", e.ClassName ?? "" },
                            { "ancestorPath", e.AncestorPath ?? new List<string>() },
                            { "neighbors", new Dictionary<string, object> { { "prev", e.PrevNeighbor ?? "" }, { "next", e.NextNeighbor ?? "" } } },
                            { "relativePos", new Dictionary<string, object> { { "rx", e.RelativeRx }, { "ry", e.RelativeRy } } },
                            { "patterns", e.Patterns ?? new List<string>() },
                            { "value", e.Value },
                            { "editableInput", e.IsEditableInput },
                            { "hwnd", e.Hwnd },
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
            // Item 1: Moving the physical mouse must NEVER pause anything in no_physical_mouse mode!
            if (!_inExplicitPhysicalMouseCall)
            {
                string envNoPhys = (Environment.GetEnvironmentVariable("DI_DIVE_NO_PHYSICAL_MOUSE") ?? "1").Trim();
                if (envNoPhys != "0" && !envNoPhys.Equals("false", StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }
            }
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

        private static bool IsBackgroundOnlyRequest(Dictionary<string, object> p)
        {
            if (GetBool(p, "noPhysicalMouse", false) || GetBool(p, "backgroundOnly", false)) return true;
            if (GetBool(p, "physicalMouse", false)) return false;
            string envNoPhys = (Environment.GetEnvironmentVariable("DI_DIVE_NO_PHYSICAL_MOUSE") ?? "1").Trim();
            if (envNoPhys == "0" || envNoPhys.Equals("false", StringComparison.OrdinalIgnoreCase))
            {
                string envFlag = (Environment.GetEnvironmentVariable("DI_DIVE_BACKGROUND_INPUT_ONLY") ?? "").Trim();
                return envFlag == "1" || envFlag.Equals("true", StringComparison.OrdinalIgnoreCase) || envFlag.Equals("background_only", StringComparison.OrdinalIgnoreCase);
            }
            return true;
        }

        private static bool IsPhysicalMouseExplicit(Dictionary<string, object> p)
        {
            if (GetBool(p, "noPhysicalMouse", false) || GetBool(p, "backgroundOnly", false)) return false;
            return GetBool(p, "physicalMouse", false);
        }

        private static bool IsVirtualPointerRequired(Dictionary<string, object> p)
        {
            if (GetBool(p, "requireVirtualPointer", false)) return true;
            string envFlag = (Environment.GetEnvironmentVariable("DI_DIVE_REQUIRE_VIRTUAL_POINTER") ?? "").Trim();
            return envFlag == "1" || envFlag.Equals("true", StringComparison.OrdinalIgnoreCase);
        }

        private static bool EnsureVirtualPointerReady(bool required)
        {
            bool ready = _overlayForm != null && !_overlayForm.IsDisposed;
            if (!ready && required)
            {
                throw new Exception("[VIRTUAL_POINTER_REQUIRED] DI Dive cannot operate without its own identified, visible virtual mouse pointer (" + VirtualPointerId + ").");
            }
            return ready;
        }

        private static Dictionary<string, object> SmoothVirtualMoveTo(int targetX, int targetY, int durationMs, string badge, bool clicking = false, bool required = false)
        {
            if (!EnsureVirtualPointerReady(required))
            {
                return new Dictionary<string, object>
                {
                    { "virtualPointerId", VirtualPointerId },
                    { "visible", false },
                    { "physicalMouseTouched", false },
                    { "x", targetX },
                    { "y", targetY }
                };
            }
            int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN));
            int tx = Math.Max(vx, Math.Min(vx + vw - 1, targetX));
            int ty = Math.Max(vy, Math.Min(vy + vh - 1, targetY));

            int startX = _virtualPtrActive ? _virtualPtrX : (vx + vw / 2);
            int startY = _virtualPtrActive ? _virtualPtrY : (vy + vh / 2);
            double dx = tx - startX;
            double dy = ty - startY;
            double dist = Math.Sqrt(dx * dx + dy * dy);
            string label = string.IsNullOrEmpty(badge) ? "DI Dive [vPtr]" : badge;
            if (label.Length > 38) label = label.Substring(0, 38);

            if (dist >= 2 && durationMs != 0)
            {
                // Straight-line minimum-jerk glide in 120-250 ms (no Bezier arc, no trail)
                int effectiveMs = durationMs > 0
                    ? Math.Max(120, Math.Min(250, durationMs))
                    : (int)Math.Max(120, Math.Min(250, Math.Round(120.0 + dist * 0.12)));
                int steps = Math.Max(8, Math.Min(20, (int)Math.Round(effectiveMs * 0.060)));
                double frameMs = (double)effectiveMs / steps;
                Stopwatch sw = Stopwatch.StartNew();

                RenderDynamicAiCursor(startX, startY, label, false, 0, 2200, true);
                for (int i = 1; i <= steps; i++)
                {
                    if (_killSwitchLatched || _paused) break;
                    double rawT = Math.Min(1.0, Math.Max((double)i / steps, sw.Elapsed.TotalMilliseconds / effectiveMs));
                    double s = rawT * rawT * rawT * (10.0 + rawT * (-15.0 + 6.0 * rawT));
                    int px = (int)Math.Round(startX + dx * s);
                    int py = (int)Math.Round(startY + dy * s);
                    RenderDynamicAiCursor(px, py, label, false, 0, 2200, true);
                    double remain = (i * frameMs) - sw.Elapsed.TotalMilliseconds;
                    if (remain > 2.0) Thread.Sleep((int)Math.Floor(remain));
                }
            }

            _virtualPtrX = tx;
            _virtualPtrY = ty;
            _virtualPtrActive = true;
            RenderDynamicAiCursor(tx, ty, label, clicking, clicking ? 28 : 0, 2400, true);
            return new Dictionary<string, object>
            {
                { "virtualPointerId", VirtualPointerId },
                { "visible", true },
                { "physicalMouseTouched", false },
                { "x", tx },
                { "y", ty },
                { "clicking", clicking }
            };
        }

        private static Dictionary<string, object> GlideVirtualPointerToEntry(RefEntry entry, string verb, bool clicking, bool required)
        {
            int tx = entry.X + Math.Max(1, entry.Width) / 2;
            int ty = entry.Y + Math.Max(1, entry.Height) / 2;
            try
            {
                System.Windows.Rect rect = entry.Element.Current.BoundingRectangle;
                if (!rect.IsEmpty && rect.Width >= 2 && rect.Height >= 2)
                {
                    tx = (int)Math.Round(rect.X + rect.Width / 2);
                    ty = (int)Math.Round(rect.Y + rect.Height / 2);
                }
            }
            catch { }
            string shortName = string.IsNullOrEmpty(entry.Name) ? entry.RefId : (entry.Name.Length > 20 ? entry.Name.Substring(0, 20) : entry.Name);
            string badge = "DI Dive [vPtr] · " + verb + " " + shortName;
            return SmoothVirtualMoveTo(tx, ty, 200, badge, clicking, required);
        }

        private static Dictionary<string, object> HandleVirtualPointerMove(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            int x = GetInt(p, "x", _virtualPtrActive ? _virtualPtrX : 640);
            int y = GetInt(p, "y", _virtualPtrActive ? _virtualPtrY : 360);
            int durationMs = GetInt(p, "durationMs", 200);
            string badge = GetStr(p, "badge", GetStr(p, "label", "DI Dive [vPtr]"));
            bool clicking = GetBool(p, "clicking", false);
            bool required = GetBool(p, "requireVirtualPointer", true);
            return SmoothVirtualMoveTo(x, y, durationMs, badge, clicking, required);
        }

        private static Dictionary<string, object> HandleInvoke(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            RefEntry entry = LookupRef(p);
            if (entry == null) throw new Exception("Provide 'ref' or 'name' to desktop_invoke.");

            bool physicalAllowed = IsPhysicalMouseExplicit(p);
            bool requireVPtr = IsVirtualPointerRequired(p);
            bool movePointer = physicalAllowed && GetBool(p, "movePointer", false);

            // Live re-check of element bounds/state unless already pre-verified by HandleClick
            int actionX = entry.X + Math.Max(1, entry.Width) / 2;
            int actionY = entry.Y + Math.Max(1, entry.Height) / 2;
            AutomationElement liveEl = entry.Element;
            Dictionary<string, object> preHitMeta = null;
            if (GetBool(p, "_preVerified", false) && p.ContainsKey("_verifiedX") && p.ContainsKey("_verifiedY"))
            {
                actionX = GetInt(p, "_verifiedX", actionX);
                actionY = GetInt(p, "_verifiedY", actionY);
            }
            else if (GetBool(p, "verifyHitTest", false))
            {
                IntPtr optHwnd = ResolveOptionalTargetHwnd(p);
                ResolveAndVerifyRefPoint(entry, optHwnd, out actionX, out actionY, out liveEl, out preHitMeta);
            }
            else
            {
                liveEl = RefreshLiveEntryOrThrow(entry);
                actionX = entry.X + Math.Max(1, entry.Width) / 2;
                actionY = entry.Y + Math.Max(1, entry.Height) / 2;
                System.Windows.Point cp;
                try
                {
                    if (liveEl.TryGetClickablePoint(out cp))
                    {
                        actionX = (int)Math.Round(cp.X);
                        actionY = (int)Math.Round(cp.Y);
                    }
                }
                catch { }
            }

            CursorMeasure cm = BeginCursorMeasure();
            bool pointerMoved = movePointer ? MovePointerForVisibleRef(entry) : false;
            string vLabel = string.IsNullOrEmpty(entry.Name) ? entry.RefId : (entry.Name.Length > 20 ? entry.Name.Substring(0, 20) : entry.Name);
            Dictionary<string, object> vPtr = !pointerMoved ? SmoothVirtualMoveTo(actionX, actionY, 140, "DI Dive [vPtr] · Invoke " + vLabel, true, requireVPtr) : null;
            IntPtr entryRoot = entry.Hwnd != 0 ? new IntPtr(entry.Hwnd) : GetRootHwndOfElement(liveEl);
            ClickVerifySnapshot snapBefore = CaptureClickVerificationBefore(entryRoot, actionX, actionY, liveEl);

            object patObj;
            if (liveEl.TryGetCurrentPattern(InvokePattern.Pattern, out patObj))
            {
                bool uiaEventFired = false;
                AutomationEventHandler invHandler = delegate(object src, AutomationEventArgs ev) { uiaEventFired = true; };
                bool handlerAdded = false;
                try
                {
                    Automation.AddAutomationEventHandler(InvokePattern.InvokedEvent, liveEl, TreeScope.Element, invHandler);
                    handlerAdded = true;
                }
                catch { }
                try
                {
                    ((InvokePattern)patObj).Invoke();
                    EndCursorMeasure(cm, 50, pointerMoved);
                }
                finally
                {
                    if (handlerAdded)
                    {
                        try { Automation.RemoveAutomationEventHandler(InvokePattern.InvokedEvent, liveEl, invHandler); } catch { }
                    }
                }
                if (!physicalAllowed) EnforceZeroCursorDelta(cm, "desktop_invoke");
                Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, entryRoot, actionX, actionY, liveEl, uiaEventFired, false, null);
                Dictionary<string, object> res = new Dictionary<string, object>
                {
                    { "invoked", true },
                    { "verified", ver["verified"] },
                    { "effectDetected", ver["effectDetected"] },
                    { "verificationStatus", ver["verificationStatus"] },
                    { "verificationMethod", ver["verificationMethod"] },
                    { "verificationEvidence", ver["verificationEvidence"] },
                    { "virtualPointerId", VirtualPointerId },
                    { "virtualPointer", vPtr },
                    { "backgroundSafe", !cm.PhysicalMouseTouched },
                    { "pattern", "InvokePattern" },
                    { "ref", entry.RefId },
                    { "name", entry.Name },
                    { "x", actionX },
                    { "y", actionY }
                };
                if (ver.ContainsKey("verificationNote")) res["verificationNote"] = ver["verificationNote"];
                if (preHitMeta != null) res["hitTest"] = preHitMeta;
                AttachCursorMetrics(res, cm);
                return res;
            }
            if (liveEl.TryGetCurrentPattern(TogglePattern.Pattern, out patObj))
            {
                TogglePattern tp = (TogglePattern)patObj;
                ToggleState beforeState = tp.Current.ToggleState;
                tp.Toggle();
                EndCursorMeasure(cm, 35, pointerMoved);
                if (!physicalAllowed) EnforceZeroCursorDelta(cm, "desktop_invoke");
                ToggleState afterState = beforeState;
                try { afterState = tp.Current.ToggleState; } catch { }
                bool changed = afterState != beforeState;
                Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, entryRoot, actionX, actionY, liveEl, false, changed, changed ? "TogglePatternStateChange" : null);
                Dictionary<string, object> res = new Dictionary<string, object>
                {
                    { "invoked", true },
                    { "verified", ver["verified"] },
                    { "effectDetected", ver["effectDetected"] },
                    { "verificationStatus", ver["verificationStatus"] },
                    { "verificationMethod", ver["verificationMethod"] },
                    { "verificationEvidence", ver["verificationEvidence"] },
                    { "toggleStateBefore", beforeState.ToString() },
                    { "toggleStateAfter", afterState.ToString() },
                    { "virtualPointerId", VirtualPointerId },
                    { "virtualPointer", vPtr },
                    { "backgroundSafe", !cm.PhysicalMouseTouched },
                    { "pattern", "TogglePattern" },
                    { "ref", entry.RefId },
                    { "name", entry.Name },
                    { "x", actionX },
                    { "y", actionY }
                };
                if (ver.ContainsKey("verificationNote")) res["verificationNote"] = ver["verificationNote"];
                AttachCursorMetrics(res, cm);
                return res;
            }
            if (liveEl.TryGetCurrentPattern(SelectionItemPattern.Pattern, out patObj))
            {
                SelectionItemPattern sp = (SelectionItemPattern)patObj;
                bool beforeSel = false;
                try { beforeSel = sp.Current.IsSelected; } catch { }
                sp.Select();
                EndCursorMeasure(cm, 35, pointerMoved);
                if (!physicalAllowed) EnforceZeroCursorDelta(cm, "desktop_invoke");
                bool isSel = false;
                try { isSel = sp.Current.IsSelected; } catch { }
                bool patChanged = isSel && (!beforeSel || isSel);
                Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, entryRoot, actionX, actionY, liveEl, false, patChanged, patChanged ? "SelectionItemState" : null);
                Dictionary<string, object> res = new Dictionary<string, object>
                {
                    { "invoked", true },
                    { "verified", ver["verified"] },
                    { "effectDetected", ver["effectDetected"] },
                    { "verificationStatus", ver["verificationStatus"] },
                    { "verificationMethod", ver["verificationMethod"] },
                    { "verificationEvidence", ver["verificationEvidence"] },
                    { "virtualPointerId", VirtualPointerId },
                    { "virtualPointer", vPtr },
                    { "backgroundSafe", !cm.PhysicalMouseTouched },
                    { "pattern", "SelectionItemPattern" },
                    { "ref", entry.RefId },
                    { "name", entry.Name },
                    { "x", actionX },
                    { "y", actionY }
                };
                if (ver.ContainsKey("verificationNote")) res["verificationNote"] = ver["verificationNote"];
                AttachCursorMetrics(res, cm);
                return res;
            }
            if (liveEl.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out patObj))
            {
                ExpandCollapsePattern ecp = (ExpandCollapsePattern)patObj;
                ExpandCollapseState beforeExp = ecp.Current.ExpandCollapseState;
                if (beforeExp == ExpandCollapseState.Collapsed) ecp.Expand();
                else ecp.Collapse();
                EndCursorMeasure(cm, 35, pointerMoved);
                if (!physicalAllowed) EnforceZeroCursorDelta(cm, "desktop_invoke");
                ExpandCollapseState afterExp = beforeExp;
                try { afterExp = ecp.Current.ExpandCollapseState; } catch { }
                bool changed = afterExp != beforeExp;
                Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, entryRoot, actionX, actionY, liveEl, false, changed, changed ? "ExpandCollapseStateChange" : null);
                Dictionary<string, object> res = new Dictionary<string, object>
                {
                    { "invoked", true },
                    { "verified", ver["verified"] },
                    { "effectDetected", ver["effectDetected"] },
                    { "verificationStatus", ver["verificationStatus"] },
                    { "verificationMethod", ver["verificationMethod"] },
                    { "verificationEvidence", ver["verificationEvidence"] },
                    { "virtualPointerId", VirtualPointerId },
                    { "virtualPointer", vPtr },
                    { "backgroundSafe", !cm.PhysicalMouseTouched },
                    { "pattern", "ExpandCollapsePattern" },
                    { "ref", entry.RefId },
                    { "name", entry.Name },
                    { "x", actionX },
                    { "y", actionY }
                };
                if (ver.ContainsKey("verificationNote")) res["verificationNote"] = ver["verificationNote"];
                AttachCursorMetrics(res, cm);
                return res;
            }

            // Item 2 & E.14: Focusable Edit / Document / ComboBox controls (e.g. Antigravity / Claude Electron inputs) support zero-cursor SetFocus()!
            ControlType entryCt = null;
            bool entryFocusable = false;
            try { entryCt = liveEl.Current.ControlType; } catch { }
            try { entryFocusable = liveEl.Current.IsKeyboardFocusable; } catch { }
            if (entryCt == ControlType.Edit || entryCt == ControlType.ComboBox || IsEditableInputElement(liveEl) || (entryCt == ControlType.Document && entryFocusable) || liveEl.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
            {
                try
                {
                    liveEl.SetFocus();
                    EndCursorMeasure(cm, 40, pointerMoved);
                    if (!physicalAllowed) EnforceZeroCursorDelta(cm, "desktop_invoke_focus");
                    bool focusOk = false;
                    try
                    {
                        AutomationElement focused = AutomationElement.FocusedElement;
                        if (focused != null)
                        {
                            focusOk = IsSameOrDescendant(focused, liveEl, entry.RuntimeId) ||
                                (!string.IsNullOrEmpty(entry.Name) && string.Equals((focused.Current.Name ?? "").Trim(), entry.Name, StringComparison.OrdinalIgnoreCase));
                        }
                    }
                    catch { }
                    Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, entryRoot, actionX, actionY, liveEl, false, focusOk, focusOk ? "UiaFocusedElement" : null);
                    Dictionary<string, object> fRes = new Dictionary<string, object>
                    {
                        { "invoked", true },
                        { "focused", true },
                        { "verified", ver["verified"] },
                        { "effectDetected", ver["effectDetected"] },
                        { "verificationStatus", ver["verificationStatus"] },
                        { "verificationMethod", ver["verificationMethod"] },
                        { "verificationEvidence", ver["verificationEvidence"] },
                        { "virtualPointerId", VirtualPointerId },
                        { "virtualPointer", vPtr },
                        { "backgroundSafe", !cm.PhysicalMouseTouched },
                        { "pattern", "SetFocus" },
                        { "ref", entry.RefId },
                        { "name", entry.Name },
                        { "x", actionX },
                        { "y", actionY }
                    };
                    if (ver.ContainsKey("verificationNote")) fRes["verificationNote"] = ver["verificationNote"];
                    AttachCursorMetrics(fRes, cm);
                    return fRes;
                }
                catch { }
            }

            // Try Win32 PostMessage click on classic Win32/WinForms elements without touching physical mouse
            if (entryRoot != IntPtr.Zero && NativeWin32.IsWindow(entryRoot))
            {
                Dictionary<string, object> w32Res;
                if (TryWin32PostMessageClick(entryRoot, actionX, actionY, "left", 1, requireVPtr, out w32Res))
                {
                    w32Res["invoked"] = true;
                    w32Res["ref"] = entry.RefId;
                    w32Res["name"] = entry.Name;
                    return w32Res;
                }
            }

            // fallbackClick now defaults to FALSE; silent physical fallback is permanently forbidden.
            if (GetBool(p, "fallbackClick", false) && physicalAllowed)
            {
                if (entryRoot != IntPtr.Zero && NativeWin32.IsWindow(entryRoot) && NativeWin32.GetForegroundWindow() != entryRoot)
                {
                    EnsureWindowForeground(entryRoot);
                    Thread.Sleep(35);
                }
                Dictionary<string, object> clickP = new Dictionary<string, object>
                {
                    { "x", actionX },
                    { "y", actionY },
                    { "hwnd", entry.Hwnd },
                    { "smooth", GetBool(p, "smooth", true) },
                    { "takeoverGuard", GetBool(p, "takeoverGuard", true) },
                    { "physicalMouse", true },
                    { "requireVirtualPointer", requireVPtr }
                };
                Dictionary<string, object> fallbackRes = HandleClick(clickP);
                fallbackRes["invoked"] = true;
                fallbackRes["pattern"] = "ExplicitPhysicalClickFallback";
                fallbackRes["ref"] = entry.RefId;
                fallbackRes["name"] = entry.Name;
                return fallbackRes;
            }

            throw new Exception("[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] Target UIA element '" + entry.Name + "' (ref=\"" + entry.RefId + "\") does not expose Invoke/Toggle/Selection/ExpandCollapse patterns or Win32 PostMessage support; stopped without moving physical mouse.");
        }

        private static Dictionary<string, object> HandleSetValue(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            RefEntry entry = LookupRef(p);
            if (entry == null) throw new Exception("Provide 'ref' or 'name' to desktop_set_value.");
            string value = GetStr(p, "value", GetStr(p, "text", ""));

            bool physicalAllowed = IsPhysicalMouseExplicit(p);
            bool requireVPtr = IsVirtualPointerRequired(p);
            bool movePointer = physicalAllowed && GetBool(p, "movePointer", false);
            CursorMeasure cm = BeginCursorMeasure();
            object patObj;
            bool pointerMoved = movePointer ? MovePointerForVisibleRef(entry) : false;
            Dictionary<string, object> vPtr = !pointerMoved ? GlideVirtualPointerToEntry(entry, "Type", false, requireVPtr) : null;
            string mode = "ValuePattern";
            bool setSucceeded = false;

            if (entry.Element.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
            {
                ValuePattern vp = (ValuePattern)patObj;
                if (!vp.Current.IsReadOnly)
                {
                    vp.SetValue(value);
                    setSucceeded = true;
                }
                else
                {
                    throw new Exception("Target UIA control is read-only.");
                }
            }
            else
            {
                int nativeElHwnd = 0;
                try { nativeElHwnd = entry.Element.Current.NativeWindowHandle; } catch { }
                if (nativeElHwnd != 0 && TryWin32EditSetText(new IntPtr(nativeElHwnd), value, true))
                {
                    mode = "Win32SetText";
                    setSucceeded = true;
                }
                else if (physicalAllowed)
                {
                    mode = "FocusAndSendInputFallback";
                    try { entry.Element.SetFocus(); } catch { }
                    SendUnicodeText(value);
                    setSucceeded = true;
                }
                else
                {
                    throw new Exception("[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] Target UIA control '" + entry.Name + "' does not expose writable ValuePattern or Win32 Edit handle; stopped without physical input fallback.");
                }
            }

            if (GetBool(p, "submit", false))
            {
                int nativeElHwnd = 0;
                try { nativeElHwnd = entry.Element.Current.NativeWindowHandle; } catch { }
                if (nativeElHwnd != 0 && IsWin32PostMessageClass(GetWindowClassName(new IntPtr(nativeElHwnd)), false))
                {
                    NativeWin32.PostMessage(new IntPtr(nativeElHwnd), (uint)NativeWin32.WM_KEYDOWN, new IntPtr(0x0D), IntPtr.Zero);
                    NativeWin32.PostMessage(new IntPtr(nativeElHwnd), (uint)NativeWin32.WM_KEYUP, new IntPtr(0x0D), IntPtr.Zero);
                }
                else if (physicalAllowed)
                {
                    Thread.Sleep(25);
                    SendKeyChord("Enter");
                }
            }
            EndCursorMeasure(cm, 25, pointerMoved);
            if (!physicalAllowed) EnforceZeroCursorDelta(cm, "desktop_set_value");

            Dictionary<string, object> readInfo = InspectElementEditable(entry.Element);
            string readBack = readInfo != null && readInfo.ContainsKey("text") ? Convert.ToString(readInfo["text"]) : "";
            bool verified = string.IsNullOrEmpty(value) ? true : readBack.Replace("\r\n", "\n").Contains(value.Replace("\r\n", "\n"));
            Dictionary<string, object> outDict = new Dictionary<string, object>
            {
                { "updated", setSucceeded },
                { "verified", verified },
                { "readBack", readBack.Length > 240 ? readBack.Substring(0, 240) : readBack },
                { "mode", mode },
                { "backgroundSafe", !cm.PhysicalMouseTouched },
                { "virtualPointerId", VirtualPointerId },
                { "virtualPointer", vPtr },
                { "ref", entry.RefId },
                { "name", entry.Name },
                { "length", value.Length }
            };
            AttachCursorMetrics(outDict, cm);
            return outDict;
        }

        private static IntPtr FindFileDialogWindow(string dialogTitleContains)
        {
            string titleFilter = (dialogTitleContains ?? "").Trim().ToLowerInvariant();
            IntPtr fg = NativeWin32.GetForegroundWindow();
            IntPtr foundFg = IntPtr.Zero;
            IntPtr foundAny = IntPtr.Zero;

            NativeWin32.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                if (!NativeWin32.IsWindowVisible(hwnd)) return true;
                if (IsWindowCloaked(hwnd)) return true;
                string cls = GetWindowClassName(hwnd);
                if (cls != "#32770") return true;

                if (!string.IsNullOrEmpty(titleFilter))
                {
                    int len = NativeWin32.GetWindowTextLength(hwnd);
                    StringBuilder sb = new StringBuilder(Math.Max(1, len + 2));
                    if (len > 0) NativeWin32.GetWindowText(hwnd, sb, sb.Capacity);
                    if (!sb.ToString().ToLowerInvariant().Contains(titleFilter)) return true;
                }

                if (hwnd == fg)
                {
                    foundFg = hwnd;
                    return false;
                }
                if (foundAny == IntPtr.Zero) foundAny = hwnd;
                return true;
            }, IntPtr.Zero);

            return foundFg != IntPtr.Zero ? foundFg : foundAny;
        }

        private static AutomationElement FindDialogFileNameEdit(AutomationElement dlgRoot)
        {
            if (dlgRoot == null) return null;

            try
            {
                AutomationElement editById = dlgRoot.FindFirst(
                    TreeScope.Descendants,
                    new AndCondition(
                        new PropertyCondition(AutomationElement.AutomationIdProperty, "1148"),
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit)));
                if (editById != null) return editById;
            }
            catch { }

            try
            {
                AutomationElement anyById = dlgRoot.FindFirst(
                    TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.AutomationIdProperty, "1148"));
                if (anyById != null)
                {
                    try
                    {
                        if (anyById.Current.ControlType == ControlType.Edit) return anyById;
                        AutomationElement childEdit = anyById.FindFirst(
                            TreeScope.Descendants,
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
                        if (childEdit != null) return childEdit;
                    }
                    catch { }
                    return anyById;
                }
            }
            catch { }

            try
            {
                AutomationElementCollection edits = dlgRoot.FindAll(
                    TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
                AutomationElement fallbackEdit = null;
                foreach (AutomationElement ed in edits)
                {
                    try
                    {
                        string nm = (ed.Current.Name ?? "").Trim().ToLowerInvariant();
                        if (nm.Contains("file name")) return ed;
                        if (fallbackEdit == null && nm.Contains("file")) fallbackEdit = ed;
                    }
                    catch { }
                }
                if (fallbackEdit != null) return fallbackEdit;
            }
            catch { }

            return null;
        }

        private static AutomationElement FindDialogConfirmButton(AutomationElement dlgRoot)
        {
            if (dlgRoot == null) return null;

            try
            {
                AutomationElement btnById = dlgRoot.FindFirst(
                    TreeScope.Descendants,
                    new AndCondition(
                        new PropertyCondition(AutomationElement.AutomationIdProperty, "1"),
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)));
                if (btnById != null) return btnById;
            }
            catch { }

            try
            {
                AutomationElementCollection buttons = dlgRoot.FindAll(
                    TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button));
                foreach (AutomationElement btn in buttons)
                {
                    try
                    {
                        string nm = (btn.Current.Name ?? "").Replace("&", "").Trim().ToLowerInvariant();
                        if (nm == "open" || nm == "save") return btn;
                    }
                    catch { }
                }
            }
            catch { }

            return null;
        }

        private static Dictionary<string, object> HandleSelectFileDialog(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            string filePath = GetStr(p, "filePath", GetStr(p, "path", ""));
            if (string.IsNullOrWhiteSpace(filePath)) throw new Exception("Parameter 'filePath' is required.");
            string dialogTitleContains = GetStr(p, "dialogTitleContains", GetStr(p, "titleContains", ""));
            bool confirm = GetBool(p, "confirm", true);

            IntPtr dlgHwnd = FindFileDialogWindow(dialogTitleContains);
            if (dlgHwnd == IntPtr.Zero)
            {
                string extra = string.IsNullOrEmpty(dialogTitleContains) ? "" : (" matching '" + dialogTitleContains + "'");
                throw new Exception("No visible Win32 #32770 file dialog found" + extra + ".");
            }

            AutomationElement dlgRoot = null;
            try
            {
                dlgRoot = AutomationElement.FromHandle(dlgHwnd);
            }
            catch (Exception ex)
            {
                throw new Exception("UI Automation could not attach to file dialog hwnd=" + dlgHwnd.ToInt64() + " (" + ex.Message + ").");
            }
            if (dlgRoot == null) throw new Exception("UI Automation returned null for file dialog hwnd=" + dlgHwnd.ToInt64() + ".");

            AutomationElement fileEdit = FindDialogFileNameEdit(dlgRoot);
            if (fileEdit == null) throw new Exception("Could not locate 'File name:' edit box (AutomationId 1148) in file dialog.");

            string setMode = "ValuePattern";
            bool setOk = false;
            try
            {
                object patObj;
                if (fileEdit.TryGetCurrentPattern(ValuePattern.Pattern, out patObj) && patObj != null)
                {
                    ValuePattern vp = (ValuePattern)patObj;
                    if (!vp.Current.IsReadOnly)
                    {
                        vp.SetValue(filePath);
                        setOk = true;
                    }
                }
            }
            catch { }

            if (!setOk)
            {
                setMode = "FocusAndSendInputFallback";
                EnsureWindowForeground(dlgHwnd);
                try { fileEdit.SetFocus(); } catch { }
                Thread.Sleep(30);
                SendKeyChord("Ctrl+A");
                Thread.Sleep(25);
                SendUnicodeText(filePath);
            }

            bool dialogClosed = !NativeWin32.IsWindow(dlgHwnd) || !NativeWin32.IsWindowVisible(dlgHwnd);
            bool buttonInvoked = false;
            if (confirm)
            {
                Thread.Sleep(40);
                AutomationElement confirmBtn = FindDialogConfirmButton(dlgRoot);
                if (confirmBtn != null)
                {
                    try
                    {
                        object invObj;
                        if (confirmBtn.TryGetCurrentPattern(InvokePattern.Pattern, out invObj) && invObj != null)
                        {
                            ((InvokePattern)invObj).Invoke();
                            buttonInvoked = true;
                        }
                    }
                    catch { }
                }
                if (!buttonInvoked)
                {
                    EnsureWindowForeground(dlgHwnd);
                    SendKeyChord("Enter");
                }

                Stopwatch pollSw = Stopwatch.StartNew();
                while (pollSw.ElapsedMilliseconds < 1500)
                {
                    if (!NativeWin32.IsWindow(dlgHwnd) || !NativeWin32.IsWindowVisible(dlgHwnd))
                    {
                        dialogClosed = true;
                        break;
                    }
                    Thread.Sleep(50);
                }
            }

            bool selectionVerified = dialogClosed;
            bool ok = (!confirm || dialogClosed);
            bool confirmed = confirm && dialogClosed;

            Dictionary<string, object> result = new Dictionary<string, object>
            {
                { "ok", ok },
                { "dialogHwnd", dlgHwnd.ToInt64() },
                { "confirmationRequested", confirm },
                { "buttonInvoked", buttonInvoked },
                { "dialogClosed", dialogClosed },
                { "selectionVerified", selectionVerified },
                { "filePath", filePath },
                { "setMode", setMode },
                { "confirmed", confirmed }
            };
            if (!ok)
            {
                result["reason"] = "dialog_still_open";
                result["error"] = "File dialog remained open after confirmation attempt; file selection was not verified.";
            }
            return result;
        }

        private static void MoveMouseAbsolute(int x, int y, bool exactVerify = false)
        {
            int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN));

            if (x < vx || y < vy || x >= vx + vw || y >= vy + vh) throw new Exception("Pointer target is outside the virtual screen.");
            // Use center-of-pixel normalized mapping so negative-origin multi-monitor setups land without 1px truncation drift
            int nx = (int)Math.Round((((double)(x - vx) + 0.5) * 65535.0) / Math.Max(1, vw));
            int ny = (int)Math.Round((((double)(y - vy) + 0.5) * 65535.0) / Math.Max(1, vh));
            nx = Math.Max(0, Math.Min(65535, nx));
            ny = Math.Max(0, Math.Min(65535, ny));

            NativeWin32.INPUT[] inputs = new NativeWin32.INPUT[1];
            inputs[0].type = NativeWin32.INPUT_MOUSE;
            inputs[0].U.mi.dx = nx;
            inputs[0].U.mi.dy = ny;
            inputs[0].U.mi.dwFlags = NativeWin32.MOUSEEVENTF_MOVE | NativeWin32.MOUSEEVENTF_ABSOLUTE | NativeWin32.MOUSEEVENTF_VIRTUALDESK;
            if (NativeWin32.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeWin32.INPUT))) != 1) throw new Exception("Windows rejected pointer movement. Check desktop access.");

            if (exactVerify)
            {
                // Verify GetCursorPos equals target exactly; correct any 1px quantization error before pressing
                for (int attempt = 0; attempt < 3; attempt++)
                {
                    NativeWin32.POINT cur;
                    if (!NativeWin32.GetCursorPos(out cur)) break;
                    int errX = x - cur.X;
                    int errY = y - cur.Y;
                    if (errX == 0 && errY == 0) break;
                    if (Math.Abs(errX) > 4 || Math.Abs(errY) > 4) break;
                    double stepX = 65535.0 / Math.Max(1, vw);
                    double stepY = 65535.0 / Math.Max(1, vh);
                    nx = Math.Max(0, Math.Min(65535, nx + (int)Math.Round(errX * stepX)));
                    ny = Math.Max(0, Math.Min(65535, ny + (int)Math.Round(errY * stepY)));
                    inputs[0].U.mi.dx = nx;
                    inputs[0].U.mi.dy = ny;
                    NativeWin32.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
                }
            }
        }

        private static void RenderDynamicAiCursor(int x, int y, string badge, bool clicking, int rippleRadius, int holdMs, bool sync = false)
        {
            try
            {
                if (_overlayForm != null && !_overlayForm.IsDisposed)
                {
                    Action paint = delegate
                    {
                        _overlayForm.UpdateAiCursor(x, y, badge, clicking, rippleRadius, holdMs);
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

        // Glides DI Dive's OWN identified Virtual Pointer (di-dive-vptr-1) onto the target window WITHOUT touching the user's physical mouse.
        private static void GlideCursorToWindowIfOutside(IntPtr hwnd, string badge, int durationMs = 180)
        {
            try
            {
                if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd) || NativeWin32.IsIconic(hwnd)) return;
                NativeWin32.RECT rc;
                if (!NativeWin32.GetAccurateWindowRect(hwnd, out rc)) return;
                int w = rc.Right - rc.Left;
                int h = rc.Bottom - rc.Top;
                if (w < 80 || h < 80) return;

                int tx = rc.Left + w / 2;
                int ty = rc.Top + Math.Min(h / 2, 260);
                SmoothVirtualMoveTo(tx, ty, durationMs, badge, false, false);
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
            if (dist < 2 || durationMs == 0)
            {
                EnsureNotPaused();
                MoveMouseAbsolute(targetX, targetY, true);
                RenderDynamicAiCursor(targetX, targetY, cursorBadge, false, 0, 2400, true);
                return;
            }

            // Straight-line minimum-jerk glide in 120-250 ms (no Bezier curve, no breadcrumb trail)
            int effectiveMs = durationMs > 0
                ? Math.Max(120, Math.Min(250, durationMs))
                : (int)Math.Max(120, Math.Min(250, Math.Round(120.0 + dist * 0.12)));

            int steps = Math.Max(8, Math.Min(20, (int)Math.Round(effectiveMs * 0.060)));
            int prevSetX = start.X;
            int prevSetY = start.Y;
            double frameMs = (double)effectiveMs / steps;
            System.Diagnostics.Stopwatch sw = System.Diagnostics.Stopwatch.StartNew();

            RenderDynamicAiCursor(start.X, start.Y, cursorBadge, false, 0, 2400, true);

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

                // Minimum-jerk velocity profile along the exact straight line from start to target.
                double rawT = Math.Min(1.0, Math.Max((double)i / steps, sw.Elapsed.TotalMilliseconds / effectiveMs));
                double s = rawT * rawT * rawT * (10.0 + rawT * (-15.0 + 6.0 * rawT));
                double px = start.X + dx * s;
                double py = start.Y + dy * s;

                prevSetX = (int)Math.Round(px);
                prevSetY = (int)Math.Round(py);
                MoveMouseAbsolute(prevSetX, prevSetY, false);
                RenderDynamicAiCursor(prevSetX, prevSetY, cursorBadge, false, 0, 2400, true);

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
            MoveMouseAbsolute(targetX, targetY, true);
            RenderDynamicAiCursor(targetX, targetY, cursorBadge, false, 0, 2400, true);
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

        private static IntPtr GetRootHwndOfElement(AutomationElement el)
        {
            if (el == null) return IntPtr.Zero;
            try
            {
                TreeWalker walker = TreeWalker.RawViewWalker;
                AutomationElement walk = el;
                for (int k = 0; k < 28 && walk != null; k++)
                {
                    int nh = 0;
                    try { nh = walk.Current.NativeWindowHandle; } catch { }
                    if (nh != 0)
                    {
                        IntPtr root = NativeWin32.GetAncestor(new IntPtr(nh), NativeWin32.GA_ROOT);
                        return root != IntPtr.Zero ? root : new IntPtr(nh);
                    }
                    if (walk == AutomationElement.RootElement) break;
                    try { walk = walker.GetParent(walk); } catch { break; }
                }
            }
            catch { }
            return IntPtr.Zero;
        }

        private static bool IsSameOrDescendant(AutomationElement hitEl, AutomationElement targetEl, int[] targetRuntimeId)
        {
            if (hitEl == null || (targetEl == null && targetRuntimeId == null)) return false;
            TreeWalker[] walkers = new TreeWalker[] { TreeWalker.RawViewWalker, TreeWalker.ControlViewWalker };
            foreach (TreeWalker walker in walkers)
            {
                AutomationElement cur = hitEl;
                for (int depth = 0; depth < 16 && cur != null; depth++)
                {
                    try
                    {
                        if (targetRuntimeId != null)
                        {
                            int[] curRt = SafeGetRuntimeId(cur);
                            if (RuntimeIdsEqual(curRt, targetRuntimeId)) return true;
                        }
                        if (targetEl != null)
                        {
                            try { if (cur.Equals(targetEl)) return true; } catch { }
                        }
                        if (cur == AutomationElement.RootElement) break;
                        cur = walker.GetParent(cur);
                    }
                    catch { break; }
                }
            }
            return false;
        }

        private static AutomationElement RefreshLiveEntryOrThrow(RefEntry entry)
        {
            if (entry == null) throw new Exception("[TARGET_GONE] UIA target entry is null.");
            AutomationElement live = entry.Element;
            bool okLive = false;
            System.Windows.Rect liveBounds = System.Windows.Rect.Empty;

            if (live != null)
            {
                try
                {
                    bool offscreen = live.Current.IsOffscreen;
                    bool enabled = live.Current.IsEnabled;
                    liveBounds = live.Current.BoundingRectangle;
                    if (!offscreen && enabled && !liveBounds.IsEmpty && !double.IsInfinity(liveBounds.Width) && !double.IsInfinity(liveBounds.Height) && liveBounds.Width >= 2 && liveBounds.Height >= 2)
                    {
                        okLive = true;
                    }
                    else if (offscreen || !enabled)
                    {
                        throw new Exception("[TARGET_GONE] UIA target '" + entry.RefId + "' (\"" + entry.Name + "\") is offscreen or disabled.");
                    }
                }
                catch (Exception ex)
                {
                    if (ex.Message.Contains("[TARGET_GONE]")) throw;
                    okLive = false;
                }
            }

            if (!okLive && entry.Hwnd != 0 && NativeWin32.IsWindow(new IntPtr(entry.Hwnd)))
            {
                try
                {
                    AutomationElement winRoot = AutomationElement.FromHandle(new IntPtr(entry.Hwnd));
                    if (winRoot != null)
                    {
                        System.Windows.Automation.Condition cond = null;
                        if (!string.IsNullOrEmpty(entry.AutomationId))
                        {
                            cond = new PropertyCondition(AutomationElement.AutomationIdProperty, entry.AutomationId);
                        }
                        else if (!string.IsNullOrEmpty(entry.Name))
                        {
                            ControlType parsed = ParseRoleToControlType(entry.ControlType);
                            cond = parsed != null
                                ? (System.Windows.Automation.Condition)new AndCondition(
                                    new PropertyCondition(AutomationElement.NameProperty, entry.Name),
                                    new PropertyCondition(AutomationElement.ControlTypeProperty, parsed))
                                : (System.Windows.Automation.Condition)new PropertyCondition(AutomationElement.NameProperty, entry.Name);
                        }
                        if (cond != null)
                        {
                            AutomationElementCollection matches = winRoot.FindAll(TreeScope.Descendants, cond);
                            if (matches != null && matches.Count == 1)
                            {
                                AutomationElement cand = matches[0];
                                bool off = cand.Current.IsOffscreen;
                                bool en = cand.Current.IsEnabled;
                                System.Windows.Rect cb = cand.Current.BoundingRectangle;
                                if (!off && en && !cb.IsEmpty && cb.Width >= 2 && cb.Height >= 2)
                                {
                                    live = cand;
                                    liveBounds = cb;
                                    entry.Element = cand;
                                    entry.RuntimeId = SafeGetRuntimeId(cand);
                                    okLive = true;
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            if (!okLive || live == null)
            {
                throw new Exception("[TARGET_GONE] UIA target '" + entry.RefId + "' (\"" + entry.Name + "\") is no longer present or has no actionable bounds. Refresh UIA tree.");
            }

            entry.X = (int)Math.Round(liveBounds.X);
            entry.Y = (int)Math.Round(liveBounds.Y);
            entry.Width = (int)Math.Round(liveBounds.Width);
            entry.Height = (int)Math.Round(liveBounds.Height);
            if (entry.RuntimeId == null) entry.RuntimeId = SafeGetRuntimeId(live);
            return live;
        }

        private static bool FindContainingRefAtPoint(IntPtr rootHwnd, int x, int y, out string refId, out string refRole, out string refName)
        {
            refId = "";
            refRole = "";
            refName = "";

            // 1. Live FromPoint element check (matched to existing RefCache entry by RuntimeId, or registered fresh so caller can immediately use it!)
            try
            {
                if (rootHwnd != IntPtr.Zero && IsChromiumOrElectronWindow(rootHwnd))
                {
                    WakeChromiumAccessibility(rootHwnd);
                }
                AutomationElement hit = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                if (hit != null)
                {
                    TreeWalker walker = TreeWalker.ControlViewWalker;
                    AutomationElement cur = hit;
                    for (int depth = 0; depth < 10 && cur != null; depth++)
                    {
                        if (cur == AutomationElement.RootElement) break;
                        ControlType ct = null;
                        try { ct = cur.Current.ControlType; } catch { }
                        bool usable = ct != null && (IsInteractiveControlType(ct) || IsEditableInputElement(cur));
                        if (usable)
                        {
                            System.Windows.Rect rect = System.Windows.Rect.Empty;
                            try { rect = cur.Current.BoundingRectangle; } catch { }
                            if (!rect.IsEmpty && rect.Width >= 2 && rect.Height >= 2 &&
                                x >= rect.Left - 2 && x <= rect.Right + 2 && y >= rect.Top - 2 && y <= rect.Bottom + 2)
                            {
                                int[] rtId = SafeGetRuntimeId(cur);
                                string ctName = ct.ProgrammaticName.Replace("ControlType.", "");
                                string nm = "";
                                string aid = "";
                                try { nm = (cur.Current.Name ?? "").Trim(); } catch { }
                                try { aid = (cur.Current.AutomationId ?? "").Trim(); } catch { }

                                lock (CacheLock)
                                {
                                    foreach (RefEntry ex in RefCache.Values)
                                    {
                                        if (rtId != null && ex.RuntimeId != null && RuntimeIdsEqual(rtId, ex.RuntimeId))
                                        {
                                            refId = ex.RefId;
                                            refRole = ex.ControlType;
                                            refName = ex.Name;
                                            return true;
                                        }
                                    }
                                    // Register fresh ref so caller can immediately invoke/click it
                                    int nextNum = RefCache.Count + 1;
                                    while (RefCache.ContainsKey("u_" + nextNum)) nextNum++;
                                    string newId = "u_" + nextNum;
                                    IntPtr elRoot = rootHwnd != IntPtr.Zero ? rootHwnd : GetRootHwndOfElement(cur);
                                    RefEntry created = new RefEntry
                                    {
                                        RefId = newId,
                                        Element = cur,
                                        RuntimeId = rtId,
                                        X = (int)Math.Round(rect.X),
                                        Y = (int)Math.Round(rect.Y),
                                        Width = (int)Math.Round(rect.Width),
                                        Height = (int)Math.Round(rect.Height),
                                        Name = nm,
                                        ControlType = ctName,
                                        AutomationId = aid,
                                        Value = TryReadElementValue(cur),
                                        IsEditableInput = IsEditableInputElement(cur),
                                        Hwnd = elRoot != IntPtr.Zero ? elRoot.ToInt64() : 0L
                                    };
                                    RefCache[newId] = created;
                                    refId = newId;
                                    refRole = ctName;
                                    refName = nm;
                                    return true;
                                }
                            }
                        }
                        try { cur = walker.GetParent(cur); } catch { break; }
                    }
                }
            }
            catch { }

            // 2. Fallback: smallest cached RefEntry containing (x, y) on target window
            long bestArea = long.MaxValue;
            lock (CacheLock)
            {
                foreach (RefEntry ex in RefCache.Values)
                {
                    if (rootHwnd != IntPtr.Zero && ex.Hwnd != 0 && ex.Hwnd != rootHwnd.ToInt64()) continue;
                    if (x >= ex.X && x <= ex.X + ex.Width && y >= ex.Y && y <= ex.Y + ex.Height)
                    {
                        long area = (long)Math.Max(1, ex.Width) * Math.Max(1, ex.Height);
                        if (area < bestArea)
                        {
                            bestArea = area;
                            refId = ex.RefId;
                            refRole = ex.ControlType;
                            refName = ex.Name;
                        }
                    }
                }
            }
            return !string.IsNullOrEmpty(refId);
        }

        // Requirement Field-1: When Chromium/Electron AutomationElement.FromPoint stops at an outer Document/Pane/Group,
        // descend cleanly to the deepest real element containing (px, py) (preferring deepest depth, last paint-order sibling, smallest area)
        // so real Antigravity/Electron inputs pass while covering modals/siblings still refuse TARGET_MISMATCH!
        private static AutomationElement DescendContainerToDeepestAtPoint(AutomationElement container, int px, int py, IntPtr rootHwnd)
        {
            if (container == null) return null;
            try
            {
                TreeWalker walker = TreeWalker.ControlViewWalker;
                Stopwatch sw = Stopwatch.StartNew();
                AutomationElement best = container;
                int bestDepth = 0;
                long bestArea = long.MaxValue;
                bool bestIsInteractive = false;
                int bestOrder = -1;
                int visited = 0;
                int orderSeq = 0;

                // DFS stack preserving child order (push children in reverse so earlier siblings visit first, later paint-order siblings win ties)
                Stack<KeyValuePair<AutomationElement, int>> stack = new Stack<KeyValuePair<AutomationElement, int>>();
                stack.Push(new KeyValuePair<AutomationElement, int>(container, 0));

                while (stack.Count > 0 && visited < 420 && sw.ElapsedMilliseconds < 220)
                {
                    KeyValuePair<AutomationElement, int> item = stack.Pop();
                    AutomationElement el = item.Key;
                    int depth = item.Value;
                    visited++;

                    try
                    {
                        if (depth > 0)
                        {
                            if (el.Current.IsOffscreen) continue;
                            System.Windows.Rect b = el.Current.BoundingRectangle;
                            if (b.IsEmpty || double.IsInfinity(b.Width) || double.IsInfinity(b.Height) || b.Width < 2 || b.Height < 2) continue;
                            if (px < b.Left - 2 || px > b.Right + 2 || py < b.Top - 2 || py > b.Bottom + 2) continue;

                            ControlType ct = el.Current.ControlType;
                            bool isContainer = (ct == ControlType.Document || ct == ControlType.Pane || ct == ControlType.Window || ct == ControlType.Group || ct == ControlType.Custom);
                            bool isInteractive = !isContainer && (IsInteractiveControlType(ct) || IsEditableInputElement(el));
                            long area = (long)Math.Max(1, Math.Round(b.Width)) * (long)Math.Max(1, Math.Round(b.Height));
                            orderSeq++;

                            bool better = false;
                            if (isInteractive && !bestIsInteractive) better = true;
                            else if (isInteractive == bestIsInteractive)
                            {
                                if (depth > bestDepth) better = true;
                                else if (depth == bestDepth && (area < bestArea || (area == bestArea && orderSeq > bestOrder))) better = true;
                            }
                            if (better)
                            {
                                best = el;
                                bestDepth = depth;
                                bestArea = area;
                                bestIsInteractive = isInteractive;
                                bestOrder = orderSeq;
                            }
                        }

                        if (depth < 22)
                        {
                            List<AutomationElement> kids = new List<AutomationElement>();
                            AutomationElement ch = walker.GetFirstChild(el);
                            int guard = 0;
                            while (ch != null && guard < 120)
                            {
                                kids.Add(ch);
                                ch = walker.GetNextSibling(ch);
                                guard++;
                            }
                            for (int i = kids.Count - 1; i >= 0; i--)
                            {
                                stack.Push(new KeyValuePair<AutomationElement, int>(kids[i], depth + 1));
                            }
                        }
                    }
                    catch { }
                }
                return best;
            }
            catch { return container; }
        }

        private static bool HasCoveringChromiumSiblingAtPoint(AutomationElement container, AutomationElement targetEl, int[] targetRt, int px, int py)
        {
            if (container == null || targetEl == null) return false;
            try
            {
                System.Windows.Rect targetRect = targetEl.Current.BoundingRectangle;
                long targetArea = (long)Math.Max(1, Math.Round(targetRect.Width)) * (long)Math.Max(1, Math.Round(targetRect.Height));
                System.Windows.Automation.Condition cond = new OrCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window));
                AutomationElementCollection found = container.FindAll(TreeScope.Descendants, cond);
                if (found == null) return false;
                bool sawTarget = false;
                for (int i = 0; i < found.Count; i++)
                {
                    AutomationElement cand = found[i];
                    try
                    {
                        int[] candRt = SafeGetRuntimeId(cand);
                        if (RuntimeIdsEqual(candRt, targetRt) || cand.Equals(targetEl))
                        {
                            sawTarget = true;
                            continue;
                        }
                        if (cand.Current.IsOffscreen) continue;
                        System.Windows.Rect cb = cand.Current.BoundingRectangle;
                        if (cb.IsEmpty || cb.Width < 2 || cb.Height < 2) continue;
                        if (px < cb.Left || px > cb.Right || py < cb.Top || py > cb.Bottom) continue;
                        // Ignore descendants or ancestors of targetEl
                        if (IsSameOrDescendant(cand, targetEl, targetRt)) continue;
                        if (IsSameOrDescendant(targetEl, cand, candRt)) continue;
                        long candArea = (long)Math.Max(1, Math.Round(cb.Width)) * (long)Math.Max(1, Math.Round(cb.Height));
                        // Any later-painted sibling/modal or smaller overlapping interactive element covering (px, py) is a genuine blocker!
                        if (sawTarget || candArea <= targetArea)
                        {
                            return true;
                        }
                    }
                    catch { }
                }
            }
            catch { }
            return false;
        }

        private static Dictionary<string, object> DescribeElementAtPoint(int x, int y, IntPtr hintRootHwnd, out IntPtr hitRootHwnd, out AutomationElement hitEl)
        {
            hitEl = null;
            NativeWin32.POINT pt = new NativeWin32.POINT { X = x, Y = y };
            IntPtr wHit = NativeWin32.WindowFromPoint(pt);
            hitRootHwnd = wHit != IntPtr.Zero ? NativeWin32.GetAncestor(wHit, NativeWin32.GA_ROOT) : IntPtr.Zero;
            if (hitRootHwnd == IntPtr.Zero) hitRootHwnd = wHit;
            Dictionary<string, object> winInfo = hitRootHwnd != IntPtr.Zero ? GetWindowInfo(hitRootHwnd) : null;

            try
            {
                IntPtr wakeCandidate = hintRootHwnd != IntPtr.Zero ? hintRootHwnd : hitRootHwnd;
                bool isChromium = wakeCandidate != IntPtr.Zero && IsChromiumOrElectronWindow(wakeCandidate);
                hitEl = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                if (isChromium)
                {
                    bool containerHit = (hitEl == null);
                    if (!containerHit)
                    {
                        try
                        {
                            ControlType hct = hitEl.Current.ControlType;
                            if (hct == ControlType.Window || hct == ControlType.Pane || hct == ControlType.Document || hct == ControlType.Group) containerHit = true;
                        }
                        catch { containerHit = true; }
                    }
                    if (containerHit && WakeChromiumAccessibility(wakeCandidate))
                    {
                        hitEl = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                    }
                    // If FromPoint still stopped at a Chromium/Electron Document/Pane/Group container, descend cleanly to the deepest element at (x, y)
                    if (hitEl != null)
                    {
                        try
                        {
                            ControlType hct2 = hitEl.Current.ControlType;
                            if (hct2 == ControlType.Document || hct2 == ControlType.Pane || hct2 == ControlType.Window || hct2 == ControlType.Group)
                            {
                                AutomationElement deeper = DescendContainerToDeepestAtPoint(hitEl, x, y, wakeCandidate);
                                if (deeper != null) hitEl = deeper;
                            }
                        }
                        catch { }
                    }
                }
            }
            catch { hitEl = null; }

            string role = "Unknown";
            string name = "";
            string autoId = "";
            string val = "";
            bool enabled = false;
            bool editable = false;
            Dictionary<string, object> boundsDict = null;
            if (hitEl != null)
            {
                try
                {
                    ControlType ct = hitEl.Current.ControlType;
                    if (ct != null) role = ct.ProgrammaticName.Replace("ControlType.", "");
                }
                catch { }
                try { name = (hitEl.Current.Name ?? "").Trim(); } catch { }
                try { autoId = (hitEl.Current.AutomationId ?? "").Trim(); } catch { }
                try { enabled = hitEl.Current.IsEnabled; } catch { }
                val = TryReadElementValue(hitEl);
                editable = IsEditableInputElement(hitEl);
                try
                {
                    System.Windows.Rect b = hitEl.Current.BoundingRectangle;
                    if (!b.IsEmpty && !double.IsInfinity(b.Width) && !double.IsInfinity(b.Height))
                    {
                        boundsDict = new Dictionary<string, object>
                        {
                            { "x", (int)Math.Round(b.X) },
                            { "y", (int)Math.Round(b.Y) },
                            { "width", (int)Math.Round(b.Width) },
                            { "height", (int)Math.Round(b.Height) }
                        };
                    }
                }
                catch { }
            }

            string cRef, cRole, cName;
            bool hasRef = FindContainingRefAtPoint(hitRootHwnd, x, y, out cRef, out cRole, out cName);

            return new Dictionary<string, object>
            {
                { "role", role },
                { "controlType", role },
                { "name", name },
                { "automationId", autoId },
                { "value", val },
                { "enabled", enabled },
                { "editable", editable },
                { "bounds", boundsDict },
                { "ref", hasRef ? cRef : null },
                { "containingRef", hasRef ? new Dictionary<string, object> { { "ref", cRef }, { "role", cRole }, { "name", cName } } : null },
                { "hwnd", hitRootHwnd.ToInt64() },
                { "windowTitle", winInfo != null ? Convert.ToString(winInfo["title"]) : "" },
                { "processName", winInfo != null ? Convert.ToString(winInfo["processName"]) : "" },
                { "window", winInfo }
            };
        }

        private static bool HitTestPointAgainstTarget(
            int px,
            int py,
            AutomationElement targetEl,
            int[] targetRt,
            IntPtr expectedRootHwnd,
            out Dictionary<string, object> foundInfo,
            out bool occludedByWindow)
        {
            occludedByWindow = false;
            IntPtr hitRoot;
            AutomationElement hitEl;
            foundInfo = DescribeElementAtPoint(px, py, expectedRootHwnd, out hitRoot, out hitEl);

            if (expectedRootHwnd != IntPtr.Zero && hitRoot != expectedRootHwnd)
            {
                if (!IsOverlayOrDockHwnd(hitRoot))
                {
                    occludedByWindow = true;
                    return false;
                }
            }
            if (hitEl == null) return false;
            if (IsSameOrDescendant(hitEl, targetEl, targetRt)) return true;

            // Requirement Field-1: On Chromium/Electron, FromPoint can stop at:
            //   (A) an enclosing ancestor Document/Pane/Group when the target sits >22 levels deep, OR
            //   (B) an empty childless sibling RootWebArea backdrop Document (e.g. Antigravity Electron's
            //       full-window `data:text/html` dark background WebContentsView layered in UIA hit-test
            //       order ahead of the real React IDE Document).
            // In both cases, NEVER weaken real occlusion or sibling/modal refusal:
            //   (1) WindowFromPoint root MUST still equal expectedRootHwnd (already verified above),
            //   (2) targetEl MUST be !IsOffscreen with live bounds containing (px, py),
            //   (3) NO unrelated interactive/modal sibling inside targetEl's enclosing Document covers (px, py).
            if (expectedRootHwnd != IntPtr.Zero && IsChromiumOrElectronWindow(expectedRootHwnd) && targetEl != null)
            {
                try
                {
                    ControlType hct = hitEl.Current.ControlType;
                    if (hct == ControlType.Document || hct == ControlType.Pane || hct == ControlType.Group || hct == ControlType.Window)
                    {
                        int[] hitRt = SafeGetRuntimeId(hitEl);
                        bool hitIsAncestorOfTarget = IsSameOrDescendant(targetEl, hitEl, hitRt);
                        bool hitIsEmptyBackdropDoc = false;
                        if (!hitIsAncestorOfTarget && hct == ControlType.Document)
                        {
                            try
                            {
                                string hitName = (hitEl.Current.Name ?? "").Trim();
                                string hitAutoId = (hitEl.Current.AutomationId ?? "").Trim();
                                string hitVal = TryReadElementValue(hitEl);
                                AutomationElement firstChild = TreeWalker.ControlViewWalker.GetFirstChild(hitEl);
                                bool isDataBlankBackdrop = !string.IsNullOrEmpty(hitVal) &&
                                    (hitVal.StartsWith("data:text/html", StringComparison.OrdinalIgnoreCase) ||
                                     hitVal.StartsWith("about:blank", StringComparison.OrdinalIgnoreCase));
                                if (firstChild == null &&
                                    (string.IsNullOrEmpty(hitName) ||
                                     string.Equals(hitAutoId, "RootWebArea", StringComparison.OrdinalIgnoreCase) ||
                                     isDataBlankBackdrop))
                                {
                                    hitIsEmptyBackdropDoc = true;
                                }
                            }
                            catch { }
                        }

                        if ((hitIsAncestorOfTarget || hitIsEmptyBackdropDoc) && !targetEl.Current.IsOffscreen)
                        {
                            System.Windows.Rect tb = targetEl.Current.BoundingRectangle;
                            bool insideLive = !tb.IsEmpty && px >= tb.Left && px <= tb.Right && py >= tb.Top && py <= tb.Bottom;
                            if (insideLive)
                            {
                                AutomationElement checkContainer = hitEl;
                                if (hitIsEmptyBackdropDoc)
                                {
                                    AutomationElement walk = targetEl;
                                    for (int up = 0; up < 32 && walk != null; up++)
                                    {
                                        AutomationElement p = null;
                                        try { p = TreeWalker.ControlViewWalker.GetParent(walk); } catch { break; }
                                        if (p == null) break;
                                        try
                                        {
                                            if (p.Current.ControlType == ControlType.Document)
                                            {
                                                checkContainer = p;
                                                break;
                                            }
                                            if (p.Current.ControlType == ControlType.Window)
                                            {
                                                checkContainer = p;
                                                break;
                                            }
                                        }
                                        catch { }
                                        walk = p;
                                    }
                                }
                                if (!HasCoveringChromiumSiblingAtPoint(checkContainer, targetEl, targetRt, px, py))
                                {
                                    foundInfo["role"] = targetEl.Current.ControlType != null
                                        ? targetEl.Current.ControlType.ProgrammaticName.Replace("ControlType.", "")
                                        : foundInfo["role"];
                                    foundInfo["name"] = (targetEl.Current.Name ?? "").Trim();
                                    foundInfo["chromiumDocumentDescended"] = true;
                                    if (hitIsEmptyBackdropDoc) foundInfo["chromiumBackdropBypassed"] = true;
                                    return true;
                                }
                            }
                        }
                    }
                }
                catch { }
            }
            return false;
        }

        // Requirements A.1-A.4: Re-resolve live bounds immediately before input, pick TryGetClickablePoint -> center -> 3x3 grid,
        // verify WindowFromPoint/GA_ROOT + AutomationElement.FromPoint runtime-id walk, and refuse TARGET_MISMATCH if none pass.
        private static void ResolveAndVerifyRefPoint(
            RefEntry entry,
            IntPtr explicitTargetHwnd,
            out int ptX,
            out int ptY,
            out AutomationElement liveEl,
            out Dictionary<string, object> hitMeta)
        {
            int oldX = entry.X;
            int oldY = entry.Y;
            int oldW = entry.Width;
            int oldH = entry.Height;
            liveEl = RefreshLiveEntryOrThrow(entry);
            bool relocated = (Math.Abs(entry.X - oldX) > 1 || Math.Abs(entry.Y - oldY) > 1 || Math.Abs(entry.Width - oldW) > 1 || Math.Abs(entry.Height - oldH) > 1);

            IntPtr expectedRoot = explicitTargetHwnd != IntPtr.Zero
                ? explicitTargetHwnd
                : (entry.Hwnd != 0 ? new IntPtr(entry.Hwnd) : GetRootHwndOfElement(liveEl));
            if (expectedRoot != IntPtr.Zero && (!NativeWin32.IsWindow(expectedRoot) || NativeWin32.IsIconic(expectedRoot) || !NativeWin32.IsWindowVisible(expectedRoot)))
            {
                throw new Exception("[TARGET_OCCLUDED] [TARGET_MISMATCH] Target window hwnd=" + expectedRoot.ToInt64() + " is minimized or hidden; refusing input.");
            }

            int left = entry.X;
            int top = entry.Y;
            int width = Math.Max(2, entry.Width);
            int height = Math.Max(2, entry.Height);
            int minPx = left + (width > 3 ? 1 : 0);
            int maxPx = left + width - (width > 3 ? 2 : 1);
            int minPy = top + (height > 3 ? 1 : 0);
            int maxPy = top + height - (height > 3 ? 2 : 1);

            List<KeyValuePair<string, System.Drawing.Point>> candidates = new List<KeyValuePair<string, System.Drawing.Point>>();
            HashSet<long> seenPts = new HashSet<long>();
            Action<string, int, int> addCand = delegate(string tag, int cx, int cy)
            {
                int ccx = Math.Max(minPx, Math.Min(maxPx, cx));
                int ccy = Math.Max(minPy, Math.Min(maxPy, cy));
                long key = (((long)ccx) << 32) ^ (uint)ccy;
                if (seenPts.Add(key))
                {
                    candidates.Add(new KeyValuePair<string, System.Drawing.Point>(tag, new System.Drawing.Point(ccx, ccy)));
                }
            };

            // Candidate 0: TryGetClickablePoint
            try
            {
                System.Windows.Point cp;
                if (liveEl.TryGetClickablePoint(out cp) &&
                    cp.X >= left && cp.X <= left + width && cp.Y >= top && cp.Y <= top + height)
                {
                    addCand("clickable_point", (int)Math.Round(cp.X), (int)Math.Round(cp.Y));
                }
            }
            catch { }

            // Candidate 1: Center
            addCand("center", left + width / 2, top + height / 2);

            // Candidates 2..10: 3x3 interior grid
            double[] fracs = new double[] { 0.25, 0.5, 0.75 };
            for (int gy = 0; gy < 3; gy++)
            {
                for (int gx = 0; gx < 3; gx++)
                {
                    int gxPt = left + (int)Math.Round((width - 1) * fracs[gx]);
                    int gyPt = top + (int)Math.Round((height - 1) * fracs[gy]);
                    addCand("grid_3x3", gxPt, gyPt);
                }
            }

            Dictionary<string, object> firstFound = null;
            bool anyOccludedByWindow = false;
            int[] targetRt = entry.RuntimeId ?? SafeGetRuntimeId(liveEl);

            for (int i = 0; i < candidates.Count; i++)
            {
                string strat = candidates[i].Key;
                int cx = candidates[i].Value.X;
                int cy = candidates[i].Value.Y;
                Dictionary<string, object> foundInfo;
                bool occludedByWin;
                if (HitTestPointAgainstTarget(cx, cy, liveEl, targetRt, expectedRoot, out foundInfo, out occludedByWin))
                {
                    ptX = cx;
                    ptY = cy;
                    hitMeta = new Dictionary<string, object>
                    {
                        { "verifiedPreClick", true },
                        { "pointStrategy", strat },
                        { "candidatesTried", i + 1 },
                        { "relocated", relocated },
                        { "previousBounds", new Dictionary<string, object> { { "x", oldX }, { "y", oldY }, { "width", oldW }, { "height", oldH } } },
                        { "liveBounds", new Dictionary<string, object> { { "x", entry.X }, { "y", entry.Y }, { "width", entry.Width }, { "height", entry.Height } } },
                        { "x", cx },
                        { "y", cy },
                        { "expectedHwnd", expectedRoot.ToInt64() },
                        { "foundRole", foundInfo["role"] },
                        { "foundName", foundInfo["name"] },
                        { "chromiumDocumentDescended", foundInfo.ContainsKey("chromiumDocumentDescended") && Convert.ToBoolean(foundInfo["chromiumDocumentDescended"]) },
                        { "chromiumBackdropBypassed", foundInfo.ContainsKey("chromiumBackdropBypassed") && Convert.ToBoolean(foundInfo["chromiumBackdropBypassed"]) }
                    };
                    return;
                }
                if (firstFound == null) firstFound = foundInfo;
                if (occludedByWin) anyOccludedByWindow = true;
            }

            string fRole = firstFound != null ? Convert.ToString(firstFound["role"]) : "Unknown";
            string fName = firstFound != null ? Convert.ToString(firstFound["name"]) : "";
            string fWin = firstFound != null ? Convert.ToString(firstFound["windowTitle"]) : "";
            long fHwnd = firstFound != null ? Convert.ToInt64(firstFound["hwnd"]) : 0L;
            string prefix = anyOccludedByWindow ? "[TARGET_MISMATCH] [TARGET_OCCLUDED]" : "[TARGET_MISMATCH]";
            throw new Exception(
                prefix + " Pre-click hit test failed for target '" + entry.Name + "' (" + entry.ControlType + ", ref=" + entry.RefId +
                ") across clickable point, center, and 3x3 grid (" + candidates.Count + " points tested). Found " +
                fRole + " \"" + fName + "\" in window \"" + fWin + "\" (hwnd=" + fHwnd + "). No input sent."
            );
        }

        // Requirement A.5: Enforce expect: {name, role, hwnd} on raw coordinate calls before sending input
        private static Dictionary<string, object> VerifyRawPointExpectations(int x, int y, IntPtr explicitTargetHwnd, Dictionary<string, object> expect)
        {
            IntPtr hitRoot;
            AutomationElement hitEl;
            Dictionary<string, object> probed = DescribeElementAtPoint(x, y, explicitTargetHwnd, out hitRoot, out hitEl);

            if (explicitTargetHwnd != IntPtr.Zero)
            {
                CheckPointNotOccluded(explicitTargetHwnd, x, y);
            }
            if (expect == null || expect.Count == 0) return probed;

            long expHwnd = GetLong(expect, "hwnd", 0);
            string expName = GetStr(expect, "name", "").Trim();
            string expRole = GetStr(expect, "role", GetStr(expect, "controlType", "")).Trim();

            if (expHwnd != 0 && hitRoot.ToInt64() != expHwnd)
            {
                throw new Exception(
                    "[TARGET_MISMATCH] [TARGET_OCCLUDED] Pre-click expect.hwnd=" + expHwnd + " failed at (" + x + "," + y +
                    "): found window \"" + Convert.ToString(probed["windowTitle"]) + "\" (hwnd=" + hitRoot.ToInt64() +
                    "), element " + Convert.ToString(probed["role"]) + " \"" + Convert.ToString(probed["name"]) + "\". No input sent."
                );
            }

            if (!string.IsNullOrEmpty(expName) || !string.IsNullOrEmpty(expRole))
            {
                bool matched = false;
                TreeWalker walker = TreeWalker.ControlViewWalker;
                AutomationElement cur = hitEl;
                for (int depth = 0; depth < 4 && cur != null; depth++)
                {
                    if (cur == AutomationElement.RootElement) break;
                    try
                    {
                        ControlType ct = cur.Current.ControlType;
                        if (ct == ControlType.Window) break;
                        System.Windows.Rect b = cur.Current.BoundingRectangle;
                        if (!b.IsEmpty && (x < b.Left - 2 || x > b.Right + 2 || y < b.Top - 2 || y > b.Bottom + 2)) break;
                        string rName = ct != null ? ct.ProgrammaticName.Replace("ControlType.", "") : "";
                        string eName = (cur.Current.Name ?? "").Trim();
                        string eAutoId = (cur.Current.AutomationId ?? "").Trim();
                        bool okRole = string.IsNullOrEmpty(expRole) ||
                            string.Equals(rName, expRole, StringComparison.OrdinalIgnoreCase) ||
                            rName.IndexOf(expRole, StringComparison.OrdinalIgnoreCase) >= 0 ||
                            (IsEditRoleQuery(expRole) && IsEditableInputElement(cur));
                        bool okName = string.IsNullOrEmpty(expName) ||
                            eName.IndexOf(expName, StringComparison.OrdinalIgnoreCase) >= 0 ||
                            eAutoId.IndexOf(expName, StringComparison.OrdinalIgnoreCase) >= 0;
                        if (okRole && okName)
                        {
                            matched = true;
                            probed["matchedRole"] = rName;
                            probed["matchedName"] = eName;
                            break;
                        }
                    }
                    catch { break; }
                    try { cur = walker.GetParent(cur); } catch { break; }
                }

                if (!matched)
                {
                    throw new Exception(
                        "[TARGET_MISMATCH] Pre-click expectation failed at (" + x + "," + y + "): expected " +
                        (!string.IsNullOrEmpty(expRole) ? ("role=\"" + expRole + "\" ") : "") +
                        (!string.IsNullOrEmpty(expName) ? ("name=\"" + expName + "\" ") : "") +
                        "but found " + Convert.ToString(probed["role"]) + " \"" + Convert.ToString(probed["name"]) +
                        "\" in window \"" + Convert.ToString(probed["windowTitle"]) + "\" (hwnd=" + hitRoot.ToInt64() + "). No input sent."
                    );
                }
            }

            return probed;
        }

        private static Dictionary<string, object> CaptureCrosshairCrop(IntPtr targetHwnd, int x, int y, int sizePx = 120)
        {
            int half = sizePx / 2;
            int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN));
            int rx = Math.Max(vx, Math.Min(vx + vw - sizePx, x - half));
            int ry = Math.Max(vy, Math.Min(vy + vh - sizePx, y - half));
            int w = Math.Min(sizePx, Math.Max(16, vx + vw - rx));
            int h = Math.Min(sizePx, Math.Max(16, vy + vh - ry));
            int cx = Math.Max(0, Math.Min(w - 1, x - rx));
            int cy = Math.Max(0, Math.Min(h - 1, y - ry));

            bool preferPrint = targetHwnd != IntPtr.Zero && _overlayForm != null && _overlayForm.ShowPointerInRecordings;
            using (Bitmap bmp = CapturePatchBitmap(targetHwnd, rx, ry, w, h, preferPrint))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                using (Pen dark = new Pen(Color.FromArgb(220, 0, 0, 0), 3f))
                using (Pen cross = new Pen(Color.FromArgb(255, 239, 68, 68), 1.5f))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.DrawLine(dark, cx - 16, cy, cx + 16, cy);
                    g.DrawLine(dark, cx, cy - 16, cx, cy + 16);
                    g.DrawEllipse(dark, cx - 7, cy - 7, 14, 14);
                    g.DrawLine(cross, cx - 16, cy, cx + 16, cy);
                    g.DrawLine(cross, cx, cy - 16, cx, cy + 16);
                    g.DrawEllipse(cross, cx - 7, cy - 7, 14, 14);
                }
                using (MemoryStream ms = new MemoryStream())
                {
                    bmp.Save(ms, ImageFormat.Png);
                    return new Dictionary<string, object>
                    {
                        { "width", w },
                        { "height", h },
                        { "originX", rx },
                        { "originY", ry },
                        { "crosshairX", cx },
                        { "crosshairY", cy },
                        { "format", "png" },
                        { "mimeType", "image/png" },
                        { "base64", Convert.ToBase64String(ms.ToArray()) }
                    };
                }
            }
        }

        // Requirement A.5: Read-only probe (dryRun: true on desktop_click or probe_point RPC)
        private static Dictionary<string, object> HandleProbePoint(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            IntPtr targetHwnd = ResolveOptionalTargetHwnd(p);
            Dictionary<string, object> expect = p.ContainsKey("expect") ? GetDict(p, "expect") : null;
            int x = 0;
            int y = 0;
            Dictionary<string, object> captureMeta = null;
            Dictionary<string, object> hitMeta = null;
            bool wouldClick = true;
            string errorCode = null;
            string mismatchReason = null;

            try
            {
                if (p.ContainsKey("captureId") && !string.IsNullOrEmpty(GetStr(p, "captureId", "")))
                {
                    IntPtr capHwnd;
                    ResolveCapturePoint(GetStr(p, "captureId", ""), Convert.ToDouble(p["x"]), Convert.ToDouble(p["y"]), out x, out y, out capHwnd, out captureMeta);
                    if (targetHwnd == IntPtr.Zero && capHwnd != IntPtr.Zero) targetHwnd = capHwnd;
                }
                else if (p.ContainsKey("ref") || p.ContainsKey("name"))
                {
                    RefEntry entry = LookupRef(p);
                    if (entry == null) throw new Exception("[TARGET_GONE] UIA target not found.");
                    AutomationElement liveEl;
                    ResolveAndVerifyRefPoint(entry, targetHwnd, out x, out y, out liveEl, out hitMeta);
                    if (targetHwnd == IntPtr.Zero && entry.Hwnd != 0) targetHwnd = new IntPtr(entry.Hwnd);
                }
                else if (p.ContainsKey("x") && p.ContainsKey("y"))
                {
                    x = GetInt(p, "x", 0);
                    y = GetInt(p, "y", 0);
                }
                else
                {
                    throw new Exception("Provide 'ref'/'name', '{captureId, x, y}', or '(x, y)' to probe.");
                }

                if (expect != null && expect.Count > 0)
                {
                    VerifyRawPointExpectations(x, y, targetHwnd, expect);
                }
                else if (targetHwnd != IntPtr.Zero)
                {
                    CheckPointNotOccluded(targetHwnd, x, y);
                }
            }
            catch (Exception ex)
            {
                wouldClick = false;
                mismatchReason = ex.Message;
                if (ex.Message.Contains("[CAPTURE_STALE]")) errorCode = "CAPTURE_STALE";
                else if (ex.Message.Contains("[TARGET_OCCLUDED]") && !ex.Message.Contains("[TARGET_MISMATCH]")) errorCode = "TARGET_OCCLUDED";
                else if (ex.Message.Contains("[TARGET_MISMATCH]")) errorCode = "TARGET_MISMATCH";
                else if (ex.Message.Contains("[TARGET_GONE]")) errorCode = "TARGET_GONE";
                else errorCode = "PROBE_FAILED";
            }

            IntPtr hitRoot;
            AutomationElement hitEl;
            Dictionary<string, object> probed = DescribeElementAtPoint(x, y, targetHwnd, out hitRoot, out hitEl);
            Dictionary<string, object> crop = CaptureCrosshairCrop(targetHwnd != IntPtr.Zero ? targetHwnd : hitRoot, x, y, 120);

            object elemRole = probed["role"];
            object elemName = probed["name"];
            bool docDescended = hitMeta != null && hitMeta.ContainsKey("chromiumDocumentDescended") && Convert.ToBoolean(hitMeta["chromiumDocumentDescended"]);
            bool backdropBypassed = hitMeta != null && hitMeta.ContainsKey("chromiumBackdropBypassed") && Convert.ToBoolean(hitMeta["chromiumBackdropBypassed"]);
            if (wouldClick && docDescended && hitMeta != null)
            {
                if (hitMeta.ContainsKey("foundRole")) elemRole = hitMeta["foundRole"];
                if (hitMeta.ContainsKey("foundName")) elemName = hitMeta["foundName"];
            }
            Dictionary<string, object> outDict = new Dictionary<string, object>
            {
                { "dryRun", true },
                { "probed", true },
                { "clicked", false },
                { "wouldClick", wouldClick },
                { "x", x },
                { "y", y },
                { "element", new Dictionary<string, object> {
                    { "role", elemRole },
                    { "name", elemName },
                    { "automationId", probed["automationId"] },
                    { "value", probed["value"] },
                    { "enabled", probed["enabled"] },
                    { "editable", probed["editable"] },
                    { "bounds", probed["bounds"] },
                    { "ref", probed["ref"] },
                    { "chromiumDocumentDescended", docDescended },
                    { "chromiumBackdropBypassed", backdropBypassed }
                }},
                { "window", probed["window"] },
                { "crop", crop },
                { "physicalMouseTouched", false },
                { "cursorDeltaPx", 0 }
            };
            if (captureMeta != null) outDict["capture"] = captureMeta;
            if (hitMeta != null) outDict["hitTest"] = hitMeta;
            if (!wouldClick)
            {
                outDict["errorCode"] = errorCode;
                outDict["mismatchReason"] = mismatchReason;
            }
            return outDict;
        }

        private sealed class ClickVerifySnapshot
        {
            public ulong TargetPatchHash;
            public ulong WindowHash;
            public int[] FocusedRuntimeId;
            public string FocusedName;
            public string ElementValue;
            public string ElementName;
            public bool ElementEnabled;
            public IntPtr ChildHwnd;
            public string Win32Text;
            public IntPtr Win32Check;
            public IntPtr Win32Sel;
        }

        private static ClickVerifySnapshot CaptureClickVerificationBefore(IntPtr rootHwnd, int x, int y, AutomationElement targetEl)
        {
            ClickVerifySnapshot snap = new ClickVerifySnapshot();
            snap.TargetPatchHash = ComputeRegionPatchHash(rootHwnd, x, y, 22);
            snap.WindowHash = rootHwnd != IntPtr.Zero ? ComputeWindowQuickHash(rootHwnd) : 0UL;
            try
            {
                AutomationElement focused = AutomationElement.FocusedElement;
                if (focused != null)
                {
                    snap.FocusedRuntimeId = SafeGetRuntimeId(focused);
                    try { snap.FocusedName = (focused.Current.Name ?? "").Trim(); } catch { }
                }
            }
            catch { }
            if (targetEl != null)
            {
                snap.ElementValue = TryReadElementValue(targetEl);
                try { snap.ElementName = (targetEl.Current.Name ?? "").Trim(); } catch { }
                try { snap.ElementEnabled = targetEl.Current.IsEnabled; } catch { }
            }
            if (rootHwnd != IntPtr.Zero && NativeWin32.IsWindow(rootHwnd))
            {
                snap.ChildHwnd = ResolveDeepestChildHwnd(rootHwnd, x, y);
                if (snap.ChildHwnd != IntPtr.Zero && IsWin32PostMessageClass(GetWindowClassName(snap.ChildHwnd), false))
                {
                    snap.Win32Text = TryReadWin32Text(snap.ChildHwnd) ?? "";
                    IntPtr r;
                    if (NativeWin32.SendMessageTimeout(snap.ChildHwnd, 0x00F0, IntPtr.Zero, IntPtr.Zero, NativeWin32.SMTO_ABORTIFHUNG, 120, out r) != IntPtr.Zero) snap.Win32Check = r;
                    if (NativeWin32.SendMessageTimeout(snap.ChildHwnd, 0x0188, IntPtr.Zero, IntPtr.Zero, NativeWin32.SMTO_ABORTIFHUNG, 120, out r) != IntPtr.Zero) snap.Win32Sel = r;
                }
            }
            return snap;
        }

        // Requirement C.9: Honest post-click verification across pattern state, focus, value, UIA event, and local/window pixels
        private static Dictionary<string, object> EvaluateClickVerificationAfter(
            ClickVerifySnapshot before,
            IntPtr rootHwnd,
            int x,
            int y,
            AutomationElement targetEl,
            bool uiaEventFired,
            bool patternStateChanged,
            string patternMethod)
        {
            bool focusChanged = false;
            bool valueChanged = false;
            bool elementStateChanged = false;
            bool targetPixelsChanged = false;
            bool windowPixelsChanged = false;

            try
            {
                AutomationElement focusedAfter = AutomationElement.FocusedElement;
                if (focusedAfter != null)
                {
                    int[] rtAfter = SafeGetRuntimeId(focusedAfter);
                    string fnAfter = "";
                    try { fnAfter = (focusedAfter.Current.Name ?? "").Trim(); } catch { }
                    if (before.FocusedRuntimeId == null && rtAfter != null) focusChanged = true;
                    else if (before.FocusedRuntimeId != null && rtAfter != null && !RuntimeIdsEqual(before.FocusedRuntimeId, rtAfter)) focusChanged = true;
                    else if (!string.Equals(before.FocusedName ?? "", fnAfter, StringComparison.Ordinal)) focusChanged = true;
                }
            }
            catch { }

            if (targetEl != null)
            {
                try
                {
                    string valAfter = TryReadElementValue(targetEl);
                    if (!string.Equals(before.ElementValue ?? "", valAfter ?? "", StringComparison.Ordinal)) valueChanged = true;
                    string nmAfter = (targetEl.Current.Name ?? "").Trim();
                    bool enAfter = targetEl.Current.IsEnabled;
                    if (!string.Equals(before.ElementName ?? "", nmAfter, StringComparison.Ordinal) || enAfter != before.ElementEnabled)
                    {
                        elementStateChanged = true;
                    }
                }
                catch
                {
                    // Target element closed/dismissed after activation
                    elementStateChanged = true;
                }
            }

            if (before.ChildHwnd != IntPtr.Zero && NativeWin32.IsWindow(before.ChildHwnd) && IsWin32PostMessageClass(GetWindowClassName(before.ChildHwnd), false))
            {
                string txtAfter = TryReadWin32Text(before.ChildHwnd) ?? "";
                if (!string.Equals(before.Win32Text ?? "", txtAfter, StringComparison.Ordinal)) valueChanged = true;
                IntPtr r;
                if (NativeWin32.SendMessageTimeout(before.ChildHwnd, 0x00F0, IntPtr.Zero, IntPtr.Zero, NativeWin32.SMTO_ABORTIFHUNG, 120, out r) != IntPtr.Zero && r != before.Win32Check) valueChanged = true;
                if (NativeWin32.SendMessageTimeout(before.ChildHwnd, 0x0188, IntPtr.Zero, IntPtr.Zero, NativeWin32.SMTO_ABORTIFHUNG, 120, out r) != IntPtr.Zero && r != before.Win32Sel) valueChanged = true;
            }

            ulong patchAfter = ComputeRegionPatchHash(rootHwnd, x, y, 22);
            if (before.TargetPatchHash != 0UL && patchAfter != 0UL && patchAfter != before.TargetPatchHash) targetPixelsChanged = true;
            ulong winHashAfter = rootHwnd != IntPtr.Zero ? ComputeWindowQuickHash(rootHwnd) : 0UL;
            if (before.WindowHash != 0UL && winHashAfter != 0UL && winHashAfter != before.WindowHash) windowPixelsChanged = true;

            bool verified = patternStateChanged || focusChanged || valueChanged || uiaEventFired || targetPixelsChanged || windowPixelsChanged || elementStateChanged;
            string method = "none_detected";
            if (patternStateChanged && !string.IsNullOrEmpty(patternMethod)) method = patternMethod;
            else if (uiaEventFired) method = "UiaInvokedEvent";
            else if (valueChanged) method = "ValueChange";
            else if (focusChanged) method = "FocusChange";
            else if (elementStateChanged) method = "UiaElementDelta";
            else if (targetPixelsChanged) method = "TargetPixelDelta";
            else if (windowPixelsChanged) method = "WindowVisualDelta";

            Dictionary<string, object> evidence = new Dictionary<string, object>
            {
                { "patternStateChanged", patternStateChanged },
                { "focusChanged", focusChanged },
                { "valueChanged", valueChanged },
                { "uiaEventFired", uiaEventFired },
                { "targetPixelsChanged", targetPixelsChanged },
                { "windowPixelsChanged", windowPixelsChanged },
                { "elementStateChanged", elementStateChanged }
            };
            Dictionary<string, object> result = new Dictionary<string, object>
            {
                { "verified", verified },
                { "effectDetected", verified },
                { "verificationStatus", verified ? "verified" : "unverified" },
                { "verificationMethod", method },
                { "verificationEvidence", evidence }
            };
            if (!verified)
            {
                result["verificationNote"] = "Click dispatched, but no pattern state, focus, value, UIA event, or pixel change was detected at the target.";
            }
            return result;
        }

        private static void ResolveCoordinates(Dictionary<string, object> p, out int x, out int y, out string refLabel)
        {
            refLabel = "";
            if (p.ContainsKey("captureId") && !string.IsNullOrEmpty(GetStr(p, "captureId", "")))
            {
                IntPtr capHwnd;
                Dictionary<string, object> capMeta;
                ResolveCapturePoint(GetStr(p, "captureId", ""), Convert.ToDouble(p["x"]), Convert.ToDouble(p["y"]), out x, out y, out capHwnd, out capMeta);
                refLabel = "capture:" + GetStr(p, "captureId", "");
                return;
            }
            if (p.ContainsKey("ref") || p.ContainsKey("name"))
            {
                RefEntry entry = LookupRef(p);
                if (entry != null)
                {
                    IntPtr explicitHwnd = ResolveOptionalTargetHwnd(p);
                    AutomationElement liveEl;
                    Dictionary<string, object> hitMeta;
                    ResolveAndVerifyRefPoint(entry, explicitHwnd, out x, out y, out liveEl, out hitMeta);
                    refLabel = entry.RefId + " " + entry.Name;
                    return;
                }
            }
            if (!p.ContainsKey("x") || !p.ContainsKey("y"))
            {
                throw new Exception("Provide UIA 'ref'/'name', '{captureId, x, y}', or physical ('x', 'y') coordinates.");
            }
            x = GetInt(p, "x", 0);
            y = GetInt(p, "y", 0);
        }

        private static Dictionary<string, object> HandleMove(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            bool physicalAllowed = IsPhysicalMouseExplicit(p);
            bool strictNoPhys = GetBool(p, "noPhysicalMouse", false) || GetBool(p, "backgroundOnly", false);
            bool virtualOnly = GetBool(p, "virtualOnly", false) || GetBool(p, "virtualPointerTap", false) || !physicalAllowed;
            if (strictNoPhys && !GetBool(p, "virtualOnly", false) && !GetBool(p, "virtualPointerTap", false))
            {
                throw new Exception("[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] desktop_move physical pointer motion is blocked in backgroundOnly/noPhysicalMouse mode. Pass virtualOnly=true to glide DI Dive virtual pointer without touching the physical mouse.");
            }
            int x, y;
            string label;
            ResolveCoordinates(p, out x, out y, out label);
            CursorMeasure cm = BeginCursorMeasure();
            if (virtualOnly)
            {
                int vDur = p.ContainsKey("durationMs") ? GetInt(p, "durationMs", 115) : 115;
                string vBadge = string.IsNullOrEmpty(label) ? "DI Dive [vPtr] · Moving" : ("DI Dive [vPtr] · " + label);
                if (vBadge.Length > 34) vBadge = vBadge.Substring(0, 34);
                Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, vDur, vBadge, false, IsVirtualPointerRequired(p));
                EndCursorMeasure(cm, 10, false);
                EnforceZeroCursorDelta(cm, "desktop_move");
                Dictionary<string, object> vRes = new Dictionary<string, object>
                {
                    { "x", x },
                    { "y", y },
                    { "smooth", true },
                    { "mode", "virtual_pointer" },
                    { "virtualPointerId", VirtualPointerId },
                    { "virtualPointer", vPtr },
                    { "aiCursor", true },
                    { "verified", true }
                };
                AttachCursorMetrics(vRes, cm);
                return vRes;
            }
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
            EndCursorMeasure(cm, 10, true);
            Dictionary<string, object> res = new Dictionary<string, object> { { "x", x }, { "y", y }, { "smooth", smooth }, { "mode", "physical_mouse" }, { "aiCursor", true }, { "verified", true } };
            AttachCursorMetrics(res, cm);
            return res;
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

        private static bool IsNonInteractiveContainerControlType(ControlType ct)
        {
            if (ct == null) return true;
            return ct == ControlType.Window || ct == ControlType.Pane || ct == ControlType.Document ||
                   ct == ControlType.Group || ct == ControlType.Custom || ct == ControlType.List ||
                   ct == ControlType.Table || ct == ControlType.Tree || ct == ControlType.DataGrid ||
                   ct == ControlType.ToolBar || ct == ControlType.Header || ct == ControlType.TitleBar ||
                   ct == ControlType.StatusBar || ct == ControlType.ScrollBar;
        }

        private static bool TryInvokeUiaAtPoint(int x, int y, int clicks, IntPtr expectedRootHwnd, bool requireVPtr, out Dictionary<string, object> result)
        {
            result = null;
            if (clicks != 1) return false;
            try
            {
                AutomationElement el = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                if (expectedRootHwnd != IntPtr.Zero && IsChromiumOrElectronWindow(expectedRootHwnd))
                {
                    bool sparseHit = (el == null);
                    if (!sparseHit)
                    {
                        try
                        {
                            ControlType hitCt = el.Current.ControlType;
                            if (hitCt == ControlType.Window || hitCt == ControlType.Pane) sparseHit = true;
                        }
                        catch { sparseHit = true; }
                    }
                    if (sparseHit && WakeChromiumAccessibility(expectedRootHwnd))
                    {
                        el = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                    }
                }
                if (el == null) return false;
                TreeWalker walker = TreeWalker.ControlViewWalker;
                AutomationElement current = el;
                for (int depth = 0; depth < 8 && current != null; depth++)
                {
                    if (current == AutomationElement.RootElement) break;
                    ControlType ct = current.Current.ControlType;
                    bool isEditableCandidate = (ct == ControlType.Edit || ct == ControlType.ComboBox);
                    if (!isEditableCandidate && ct == ControlType.Document)
                    {
                        try
                        {
                            object vpCheck;
                            bool hasVp = current.TryGetCurrentPattern(ValuePattern.Pattern, out vpCheck);
                            bool focusable = current.Current.IsKeyboardFocusable;
                            isEditableCandidate = hasVp || focusable;
                        }
                        catch { }
                    }
                    if (!isEditableCandidate && IsNonInteractiveContainerControlType(ct))
                    {
                        try { current = walker.GetParent(current); } catch { break; }
                        continue;
                    }
                    System.Windows.Rect rect = current.Current.BoundingRectangle;
                    double maxW = isEditableCandidate ? 1920.0 : 920.0;
                    double maxH = isEditableCandidate ? 960.0 : 340.0;
                    bool boundsValid = !rect.IsEmpty && rect.Width >= 2 && rect.Height >= 2 && rect.Width <= maxW && rect.Height <= maxH;
                    bool pointInside = boundsValid && x >= rect.Left - 2 && x <= rect.Right + 2 && y >= rect.Top - 2 && y <= rect.Bottom + 2;
                    if (!pointInside)
                    {
                        try { current = walker.GetParent(current); } catch { break; }
                        continue;
                    }

                    // Resolve root HWND for mismatch check & visual hash verification
                    IntPtr elRoot = IntPtr.Zero;
                    try
                    {
                        AutomationElement walk = current;
                        for (int k = 0; k < 24 && walk != null; k++)
                        {
                            int nh = walk.Current.NativeWindowHandle;
                            if (nh != 0)
                            {
                                elRoot = NativeWin32.GetAncestor(new IntPtr(nh), NativeWin32.GA_ROOT);
                                if (elRoot == IntPtr.Zero) elRoot = new IntPtr(nh);
                                break;
                            }
                            walk = walker.GetParent(walk);
                        }
                    }
                    catch { }
                    if (expectedRootHwnd != IntPtr.Zero && elRoot != IntPtr.Zero && elRoot != expectedRootHwnd)
                    {
                        return false;
                    }

                    string elName = "";
                    string elAutoId = "";
                    string elHelp = "";
                    try { elName = (current.Current.Name ?? "").Trim(); } catch { }
                    try { elAutoId = (current.Current.AutomationId ?? "").Trim(); } catch { }
                    try { elHelp = (current.Current.HelpText ?? "").Trim(); } catch { }
                    // Reject unnamed/unidentified non-edit elements so generic containers never falsely succeed!
                    if (!isEditableCandidate && string.IsNullOrEmpty(elName) && string.IsNullOrEmpty(elAutoId) && string.IsNullOrEmpty(elHelp))
                    {
                        try { current = walker.GetParent(current); } catch { break; }
                        continue;
                    }

                    string displayLabel = !string.IsNullOrEmpty(elName) ? elName : (!string.IsNullOrEmpty(elAutoId) ? elAutoId : (!string.IsNullOrEmpty(elHelp) ? elHelp : ct.ProgrammaticName.Replace("ControlType.", "")));
                    string badge = "DI Dive [UIA] · " + displayLabel;
                    if (badge.Length > 34) badge = badge.Substring(0, 34);

                    CursorMeasure cm = BeginCursorMeasure();
                    object patObj;
                    if (isEditableCandidate)
                    {
                        try
                        {
                            Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, 70, badge, true, requireVPtr);
                            current.SetFocus();
                            EndCursorMeasure(cm, 35, false);
                            EnforceZeroCursorDelta(cm, "uia_point_focus");
                            bool focusVerified = false;
                            try
                            {
                                AutomationElement focused = AutomationElement.FocusedElement;
                                if (focused != null)
                                {
                                    focusVerified = focused.Equals(current) ||
                                        (!string.IsNullOrEmpty(elName) && string.Equals((focused.Current.Name ?? "").Trim(), elName, StringComparison.OrdinalIgnoreCase)) ||
                                        (focused.Current.ControlType == ControlType.Edit || focused.Current.ControlType == ControlType.Document);
                                }
                            }
                            catch { }
                            result = new Dictionary<string, object>
                            {
                                { "clicked", true },
                                { "focused", true },
                                { "verified", focusVerified },
                                { "effectDetected", focusVerified },
                                { "verificationMethod", focusVerified ? "UiaFocusedElement" : "UiaSetFocusDispatched" },
                                { "mode", "uia_point_focus" },
                                { "pattern", "SetFocus" },
                                { "controlType", ct.ProgrammaticName },
                                { "virtualPointerId", VirtualPointerId },
                                { "virtualPointer", vPtr },
                                { "focusStolen", false },
                                { "x", x },
                                { "y", y },
                                { "name", elName },
                                { "automationId", elAutoId },
                                { "aiCursor", true }
                            };
                            AttachCursorMetrics(result, cm);
                            return true;
                        }
                        catch { }
                    }
                    if (current.TryGetCurrentPattern(TogglePattern.Pattern, out patObj))
                    {
                        TogglePattern tp = (TogglePattern)patObj;
                        ToggleState beforeState = tp.Current.ToggleState;
                        Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, 70, badge, true, requireVPtr);
                        tp.Toggle();
                        EndCursorMeasure(cm, 30, false);
                        EnforceZeroCursorDelta(cm, "uia_point_toggle");
                        ToggleState afterState = beforeState;
                        try { afterState = tp.Current.ToggleState; } catch { }
                        bool changed = afterState != beforeState;
                        if (!changed) return false;
                        result = new Dictionary<string, object>
                        {
                            { "clicked", true },
                            { "invoked", true },
                            { "verified", true },
                            { "effectDetected", true },
                            { "verificationMethod", "TogglePatternStateChange" },
                            { "toggleStateBefore", beforeState.ToString() },
                            { "toggleStateAfter", afterState.ToString() },
                            { "mode", "uia_point_invoke" },
                            { "pattern", "TogglePattern" },
                            { "controlType", ct.ProgrammaticName },
                            { "virtualPointerId", VirtualPointerId },
                            { "virtualPointer", vPtr },
                            { "focusStolen", false },
                            { "x", x },
                            { "y", y },
                            { "name", elName },
                            { "automationId", elAutoId },
                            { "aiCursor", true }
                        };
                        AttachCursorMetrics(result, cm);
                        return true;
                    }
                    if (current.TryGetCurrentPattern(SelectionItemPattern.Pattern, out patObj))
                    {
                        SelectionItemPattern sp = (SelectionItemPattern)patObj;
                        bool beforeSel = false;
                        try { beforeSel = sp.Current.IsSelected; } catch { }
                        Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, 70, badge, true, requireVPtr);
                        sp.Select();
                        EndCursorMeasure(cm, 30, false);
                        EnforceZeroCursorDelta(cm, "uia_point_select");
                        bool afterSel = false;
                        try { afterSel = sp.Current.IsSelected; } catch { }
                        if (!afterSel) return false;
                        result = new Dictionary<string, object>
                        {
                            { "clicked", true },
                            { "invoked", true },
                            { "verified", true },
                            { "effectDetected", afterSel != beforeSel || afterSel },
                            { "verificationMethod", "SelectionItemState" },
                            { "mode", "uia_point_invoke" },
                            { "pattern", "SelectionItemPattern" },
                            { "controlType", ct.ProgrammaticName },
                            { "virtualPointerId", VirtualPointerId },
                            { "virtualPointer", vPtr },
                            { "focusStolen", false },
                            { "x", x },
                            { "y", y },
                            { "name", elName },
                            { "automationId", elAutoId },
                            { "aiCursor", true }
                        };
                        AttachCursorMetrics(result, cm);
                        return true;
                    }
                    if (current.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out patObj))
                    {
                        ExpandCollapsePattern ecp = (ExpandCollapsePattern)patObj;
                        ExpandCollapseState beforeExp = ecp.Current.ExpandCollapseState;
                        Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, 70, badge, true, requireVPtr);
                        if (beforeExp == ExpandCollapseState.Collapsed) ecp.Expand();
                        else ecp.Collapse();
                        EndCursorMeasure(cm, 30, false);
                        EnforceZeroCursorDelta(cm, "uia_point_expand");
                        ExpandCollapseState afterExp = beforeExp;
                        try { afterExp = ecp.Current.ExpandCollapseState; } catch { }
                        if (afterExp == beforeExp) return false;
                        result = new Dictionary<string, object>
                        {
                            { "clicked", true },
                            { "invoked", true },
                            { "verified", true },
                            { "effectDetected", true },
                            { "verificationMethod", "ExpandCollapseStateChange" },
                            { "mode", "uia_point_invoke" },
                            { "pattern", "ExpandCollapsePattern" },
                            { "controlType", ct.ProgrammaticName },
                            { "virtualPointerId", VirtualPointerId },
                            { "virtualPointer", vPtr },
                            { "focusStolen", false },
                            { "x", x },
                            { "y", y },
                            { "name", elName },
                            { "automationId", elAutoId },
                            { "aiCursor", true }
                        };
                        AttachCursorMetrics(result, cm);
                        return true;
                    }
                    if (current.TryGetCurrentPattern(InvokePattern.Pattern, out patObj))
                    {
                        ClickVerifySnapshot snapBefore = CaptureClickVerificationBefore(elRoot, x, y, current);
                        bool uiaEventFired = false;
                        AutomationEventHandler invHandler = delegate(object src, AutomationEventArgs ev) { uiaEventFired = true; };
                        bool handlerAdded = false;
                        try
                        {
                            Automation.AddAutomationEventHandler(InvokePattern.InvokedEvent, current, TreeScope.Element, invHandler);
                            handlerAdded = true;
                        }
                        catch { }
                        Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, 130, badge, true, requireVPtr);
                        try
                        {
                            ((InvokePattern)patObj).Invoke();
                            EndCursorMeasure(cm, 65, false);
                        }
                        finally
                        {
                            if (handlerAdded)
                            {
                                try { Automation.RemoveAutomationEventHandler(InvokePattern.InvokedEvent, current, invHandler); } catch { }
                            }
                        }
                        EnforceZeroCursorDelta(cm, "uia_point_invoke");
                        Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, elRoot, x, y, current, uiaEventFired, false, null);
                        bool effectDetected = Convert.ToBoolean(ver["verified"]);
                        string rootCls = elRoot != IntPtr.Zero ? GetWindowClassName(elRoot) : "";
                        bool isChromiumShell = rootCls.StartsWith("Chrome_WidgetWin_", StringComparison.OrdinalIgnoreCase);
                        bool isNamedActionControl = !string.IsNullOrEmpty(elName) &&
                            (ct == ControlType.Button || ct == ControlType.Hyperlink || ct == ControlType.MenuItem || ct == ControlType.TabItem);
                        if (!effectDetected && string.IsNullOrEmpty(elName) && isChromiumShell)
                        {
                            return false;
                        }
                        if (!effectDetected && isChromiumShell && !isNamedActionControl)
                        {
                            return false;
                        }
                        result = new Dictionary<string, object>
                        {
                            { "clicked", true },
                            { "invoked", true },
                            { "verified", ver["verified"] },
                            { "effectDetected", ver["effectDetected"] },
                            { "verificationStatus", ver["verificationStatus"] },
                            { "verificationMethod", ver["verificationMethod"] },
                            { "verificationEvidence", ver["verificationEvidence"] },
                            { "mode", "uia_point_invoke" },
                            { "pattern", "InvokePattern" },
                            { "controlType", ct.ProgrammaticName },
                            { "virtualPointerId", VirtualPointerId },
                            { "virtualPointer", vPtr },
                            { "focusStolen", false },
                            { "x", x },
                            { "y", y },
                            { "name", elName },
                            { "automationId", elAutoId },
                            { "aiCursor", true }
                        };
                        if (ver.ContainsKey("verificationNote")) result["verificationNote"] = ver["verificationNote"];
                        AttachCursorMetrics(result, cm);
                        return true;
                    }
                    try { current = walker.GetParent(current); } catch { break; }
                }
            }
            catch { }
            return false;
        }

        private static bool TryWin32PostMessageClick(IntPtr targetRootHwnd, int screenX, int screenY, string button, int clicks, bool requireVPtr, out Dictionary<string, object> result)
        {
            result = null;
            IntPtr rootHwnd = targetRootHwnd;
            if (rootHwnd == IntPtr.Zero)
            {
                IntPtr hit = NativeWin32.WindowFromPoint(new NativeWin32.POINT { X = screenX, Y = screenY });
                rootHwnd = hit != IntPtr.Zero ? NativeWin32.GetAncestor(hit, NativeWin32.GA_ROOT) : IntPtr.Zero;
                if (rootHwnd == IntPtr.Zero) rootHwnd = hit;
            }
            if (rootHwnd == IntPtr.Zero || !NativeWin32.IsWindow(rootHwnd)) return false;

            IntPtr childHwnd = ResolveDeepestChildHwnd(rootHwnd, screenX, screenY);
            if (childHwnd == IntPtr.Zero) childHwnd = rootHwnd;
            string childClass = GetWindowClassName(childHwnd);
            string rootClass = GetWindowClassName(rootHwnd);
            if (!IsWin32PostMessageClass(childClass, false) && !IsWin32PostMessageClass(rootClass, false))
            {
                return false;
            }

            NativeWin32.POINT cpt = new NativeWin32.POINT { X = screenX, Y = screenY };
            if (!NativeWin32.ScreenToClient(childHwnd, ref cpt)) return false;
            IntPtr lParam = NativeWin32.MakeLParam(cpt.X, cpt.Y);
            AutomationElement pointEl = null;
            try { pointEl = AutomationElement.FromPoint(new System.Windows.Point(screenX, screenY)); } catch { }
            ClickVerifySnapshot snapBefore = CaptureClickVerificationBefore(rootHwnd, screenX, screenY, pointEl);
            CursorMeasure cm = BeginCursorMeasure();
            Dictionary<string, object> vPtr = SmoothVirtualMoveTo(screenX, screenY, 130, "DI Dive [Win32] · " + button, true, requireVPtr);

            string btn = (button ?? "left").ToLowerInvariant();
            uint msgDown = (uint)NativeWin32.WM_LBUTTONDOWN;
            uint msgUp = (uint)NativeWin32.WM_LBUTTONUP;
            uint msgDbl = (uint)NativeWin32.WM_LBUTTONDBLCLK;
            IntPtr wDown = new IntPtr(NativeWin32.MK_LBUTTON);
            if (btn == "right")
            {
                msgDown = (uint)NativeWin32.WM_RBUTTONDOWN;
                msgUp = (uint)NativeWin32.WM_RBUTTONUP;
                msgDbl = (uint)NativeWin32.WM_RBUTTONDBLCLK;
                wDown = new IntPtr(NativeWin32.MK_RBUTTON);
            }
            else if (btn == "middle")
            {
                msgDown = (uint)NativeWin32.WM_MBUTTONDOWN;
                msgUp = (uint)NativeWin32.WM_MBUTTONUP;
                msgDbl = (uint)NativeWin32.WM_MBUTTONDOWN;
                wDown = new IntPtr(NativeWin32.MK_MBUTTON);
            }

            int total = Math.Max(1, Math.Min(3, clicks));
            for (int i = 0; i < total; i++)
            {
                uint downToSend = (i == 1) ? msgDbl : msgDown;
                NativeWin32.PostMessage(childHwnd, downToSend, wDown, lParam);
                Thread.Sleep(18);
                NativeWin32.PostMessage(childHwnd, msgUp, IntPtr.Zero, lParam);
                if (i < total - 1) Thread.Sleep(28);
            }
            if (btn == "right")
            {
                Thread.Sleep(15);
                NativeWin32.PostMessage(childHwnd, (uint)NativeWin32.WM_CONTEXTMENU, childHwnd, NativeWin32.MakeLParam(screenX, screenY));
            }

            EndCursorMeasure(cm, 45, false);
            EnforceZeroCursorDelta(cm, "win32_postmessage_click");
            Dictionary<string, object> ver = EvaluateClickVerificationAfter(snapBefore, rootHwnd, screenX, screenY, pointEl, false, false, null);
            result = new Dictionary<string, object>
            {
                { "clicked", true },
                { "verified", ver["verified"] },
                { "effectDetected", ver["effectDetected"] },
                { "verificationStatus", ver["verificationStatus"] },
                { "verificationMethod", ver["verificationMethod"] },
                { "verificationEvidence", ver["verificationEvidence"] },
                { "mode", "win32_postmessage" },
                { "windowClass", childClass },
                { "rootWindowClass", rootClass },
                { "targetHwnd", rootHwnd.ToInt64() },
                { "childHwnd", childHwnd.ToInt64() },
                { "clientX", cpt.X },
                { "clientY", cpt.Y },
                { "x", screenX },
                { "y", screenY },
                { "button", btn },
                { "clicks", total },
                { "virtualPointerId", VirtualPointerId },
                { "virtualPointer", vPtr },
                { "focusStolen", false },
                { "aiCursor", true }
            };
            if (ver.ContainsKey("verificationNote")) result["verificationNote"] = ver["verificationNote"];
            AttachCursorMetrics(result, cm);
            return true;
        }

        private static bool TryWin32PostMessageDrag(IntPtr targetRootHwnd, int fromX, int fromY, int toX, int toY, int durationMs, bool requireVPtr, out Dictionary<string, object> result)
        {
            result = null;
            IntPtr rootHwnd = targetRootHwnd;
            if (rootHwnd == IntPtr.Zero)
            {
                IntPtr hit = NativeWin32.WindowFromPoint(new NativeWin32.POINT { X = fromX, Y = fromY });
                rootHwnd = hit != IntPtr.Zero ? NativeWin32.GetAncestor(hit, NativeWin32.GA_ROOT) : IntPtr.Zero;
                if (rootHwnd == IntPtr.Zero) rootHwnd = hit;
            }
            if (rootHwnd == IntPtr.Zero || !NativeWin32.IsWindow(rootHwnd)) return false;

            IntPtr childHwnd = ResolveDeepestChildHwnd(rootHwnd, fromX, fromY);
            if (childHwnd == IntPtr.Zero) childHwnd = rootHwnd;
            string childClass = GetWindowClassName(childHwnd);
            string rootClass = GetWindowClassName(rootHwnd);
            if (!IsWin32PostMessageClass(childClass, false) && !IsWin32PostMessageClass(rootClass, false))
            {
                return false;
            }

            NativeWin32.POINT p1 = new NativeWin32.POINT { X = fromX, Y = fromY };
            NativeWin32.POINT p2 = new NativeWin32.POINT { X = toX, Y = toY };
            if (!NativeWin32.ScreenToClient(childHwnd, ref p1) || !NativeWin32.ScreenToClient(childHwnd, ref p2)) return false;

            ulong hashBefore = ComputeWindowQuickHash(rootHwnd);
            CursorMeasure cm = BeginCursorMeasure();
            SmoothVirtualMoveTo(fromX, fromY, 60, "DI Dive [Win32] · Drag", true, requireVPtr);

            int steps = Math.Max(8, Math.Min(24, durationMs / 16));
            NativeWin32.PostMessage(childHwnd, (uint)NativeWin32.WM_LBUTTONDOWN, new IntPtr(NativeWin32.MK_LBUTTON), NativeWin32.MakeLParam(p1.X, p1.Y));
            Thread.Sleep(15);
            for (int i = 1; i <= steps; i++)
            {
                EnsureNotPaused();
                int cx = (int)Math.Round(p1.X + (double)(p2.X - p1.X) * i / steps);
                int cy = (int)Math.Round(p1.Y + (double)(p2.Y - p1.Y) * i / steps);
                int sx = (int)Math.Round(fromX + (double)(toX - fromX) * i / steps);
                int sy = (int)Math.Round(fromY + (double)(toY - fromY) * i / steps);
                NativeWin32.PostMessage(childHwnd, (uint)NativeWin32.WM_MOUSEMOVE, new IntPtr(NativeWin32.MK_LBUTTON), NativeWin32.MakeLParam(cx, cy));
                RenderDynamicAiCursor(sx, sy, "DI Dive [Win32] · Dragging", true, 16, 1200, true);
                Thread.Sleep(Math.Max(5, Math.Min(20, durationMs / steps)));
            }
            NativeWin32.PostMessage(childHwnd, (uint)NativeWin32.WM_LBUTTONUP, IntPtr.Zero, NativeWin32.MakeLParam(p2.X, p2.Y));
            _virtualPtrX = toX;
            _virtualPtrY = toY;
            _virtualPtrActive = true;

            EndCursorMeasure(cm, 35, false);
            EnforceZeroCursorDelta(cm, "win32_postmessage_drag");
            ulong hashAfter = ComputeWindowQuickHash(rootHwnd);
            result = new Dictionary<string, object>
            {
                { "dragged", true },
                { "verified", true },
                { "effectDetected", hashBefore != 0UL && hashAfter != 0UL && hashAfter != hashBefore },
                { "mode", "win32_postmessage_drag" },
                { "windowClass", childClass },
                { "targetHwnd", rootHwnd.ToInt64() },
                { "childHwnd", childHwnd.ToInt64() },
                { "fromX", fromX },
                { "fromY", fromY },
                { "toX", toX },
                { "toY", toY },
                { "virtualPointerId", VirtualPointerId },
                { "focusStolen", false }
            };
            AttachCursorMetrics(result, cm);
            return true;
        }

        private static bool TryScrollUiaAtPoint(IntPtr targetRootHwnd, int? screenX, int? screenY, int amount, bool horizontal, bool requireVPtr, out Dictionary<string, object> result)
        {
            result = null;
            try
            {
                AutomationElement el = null;
                if (screenX.HasValue && screenY.HasValue)
                {
                    el = AutomationElement.FromPoint(new System.Windows.Point(screenX.Value, screenY.Value));
                }
                else if (targetRootHwnd != IntPtr.Zero && NativeWin32.IsWindow(targetRootHwnd))
                {
                    el = AutomationElement.FromHandle(targetRootHwnd);
                }
                if (el == null) return false;

                AutomationElement scroller = null;
                TreeWalker walker = TreeWalker.ControlViewWalker;
                AutomationElement cur = el;
                object patObj = null;
                for (int depth = 0; depth < 10 && cur != null; depth++)
                {
                    if (cur.TryGetCurrentPattern(ScrollPattern.Pattern, out patObj))
                    {
                        ScrollPattern cand = (ScrollPattern)patObj;
                        bool canScroll = horizontal ? cand.Current.HorizontallyScrollable : cand.Current.VerticallyScrollable;
                        if (canScroll) { scroller = cur; break; }
                    }
                    if (cur == AutomationElement.RootElement) break;
                    try { cur = walker.GetParent(cur); } catch { break; }
                }
                if (scroller == null && targetRootHwnd != IntPtr.Zero)
                {
                    // Search descendants of targetRootHwnd for a scrollable container
                    AutomationElement rootEl = AutomationElement.FromHandle(targetRootHwnd);
                    if (rootEl != null)
                    {
                        AutomationElementCollection all = rootEl.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsScrollPatternAvailableProperty, true));
                        foreach (AutomationElement candEl in all)
                        {
                            if (candEl.TryGetCurrentPattern(ScrollPattern.Pattern, out patObj))
                            {
                                ScrollPattern spCand = (ScrollPattern)patObj;
                                bool canScroll = horizontal ? spCand.Current.HorizontallyScrollable : spCand.Current.VerticallyScrollable;
                                if (canScroll) { scroller = candEl; break; }
                            }
                        }
                    }
                }
                if (scroller == null) return false;

                ScrollPattern sp = (ScrollPattern)scroller.GetCurrentPattern(ScrollPattern.Pattern);
                double beforePct = horizontal ? sp.Current.HorizontalScrollPercent : sp.Current.VerticalScrollPercent;
                bool large = Math.Abs(amount) >= 360;
                // Negative amount scrolls down/right (increment); positive scrolls up/left (decrement)
                ScrollAmount step = amount < 0
                    ? (large ? ScrollAmount.LargeIncrement : ScrollAmount.SmallIncrement)
                    : (large ? ScrollAmount.LargeDecrement : ScrollAmount.SmallDecrement);

                CursorMeasure cm = BeginCursorMeasure();
                if (screenX.HasValue && screenY.HasValue)
                {
                    SmoothVirtualMoveTo(screenX.Value, screenY.Value, 55, "DI Dive [UIA] · Scroll", false, requireVPtr);
                }
                if (horizontal) sp.Scroll(step, ScrollAmount.NoAmount);
                else sp.Scroll(ScrollAmount.NoAmount, step);
                EndCursorMeasure(cm, 30, false);
                EnforceZeroCursorDelta(cm, "uia_scroll_pattern");

                double afterPct = horizontal ? sp.Current.HorizontalScrollPercent : sp.Current.VerticalScrollPercent;
                bool atBoundary = (amount < 0 && beforePct >= 99.5) || (amount > 0 && beforePct <= 0.5);
                bool moved = Math.Abs(afterPct - beforePct) > 0.01;
                if (!moved && !atBoundary)
                {
                    return false;
                }
                result = new Dictionary<string, object>
                {
                    { "scrolled", true },
                    { "verified", moved || atBoundary },
                    { "effectDetected", moved },
                    { "atBoundary", atBoundary },
                    { "mode", "uia_scroll_pattern" },
                    { "amount", amount },
                    { "horizontal", horizontal },
                    { "scrollPercentBefore", Math.Round(beforePct, 2) },
                    { "scrollPercentAfter", Math.Round(afterPct, 2) },
                    { "virtualPointerId", VirtualPointerId },
                    { "focusStolen", false }
                };
                AttachCursorMetrics(result, cm);
                return true;
            }
            catch { return false; }
        }

        private static bool TryWin32PostMessageScroll(IntPtr targetRootHwnd, int screenX, int screenY, int amount, bool horizontal, bool requireVPtr, out Dictionary<string, object> result)
        {
            result = null;
            IntPtr rootHwnd = targetRootHwnd;
            if (rootHwnd == IntPtr.Zero)
            {
                IntPtr hit = NativeWin32.WindowFromPoint(new NativeWin32.POINT { X = screenX, Y = screenY });
                rootHwnd = hit != IntPtr.Zero ? NativeWin32.GetAncestor(hit, NativeWin32.GA_ROOT) : IntPtr.Zero;
                if (rootHwnd == IntPtr.Zero) rootHwnd = hit;
            }
            if (rootHwnd == IntPtr.Zero || !NativeWin32.IsWindow(rootHwnd)) return false;

            IntPtr childHwnd = ResolveDeepestChildHwnd(rootHwnd, screenX, screenY);
            if (childHwnd == IntPtr.Zero) childHwnd = rootHwnd;
            string childClass = GetWindowClassName(childHwnd);
            string rootClass = GetWindowClassName(rootHwnd);
            if (!IsWin32PostMessageClass(childClass, true) && !IsWin32PostMessageClass(rootClass, true))
            {
                return false;
            }

            ulong hashBefore = ComputeWindowQuickHash(rootHwnd);
            CursorMeasure cm = BeginCursorMeasure();
            SmoothVirtualMoveTo(screenX, screenY, 55, "DI Dive [Win32] · Scroll", false, requireVPtr);

            // WM_MOUSEWHEEL uses screen coords in lParam and signed wheel delta in HIWORD(wParam).
            int clampedDelta = Math.Max(-3600, Math.Min(3600, amount));
            IntPtr wParam = NativeWin32.MakeWParam(0, (short)clampedDelta);
            IntPtr lParam = NativeWin32.MakeLParam(screenX, screenY);
            uint msg = horizontal ? (uint)NativeWin32.WM_MOUSEHWHEEL : (uint)NativeWin32.WM_MOUSEWHEEL;
            NativeWin32.PostMessage(childHwnd, msg, wParam, lParam);
            if (childHwnd != rootHwnd)
            {
                // Some WinForms panels handle wheel on child, others on parent container; send once to child only.
            }

            EndCursorMeasure(cm, 40, false);
            EnforceZeroCursorDelta(cm, "win32_postmessage_scroll");
            ulong hashAfter = ComputeWindowQuickHash(rootHwnd);
            result = new Dictionary<string, object>
            {
                { "scrolled", true },
                { "verified", true },
                { "effectDetected", hashBefore != 0UL && hashAfter != 0UL && hashAfter != hashBefore },
                { "mode", "win32_postmessage_wheel" },
                { "windowClass", childClass },
                { "targetHwnd", rootHwnd.ToInt64() },
                { "childHwnd", childHwnd.ToInt64() },
                { "amount", clampedDelta },
                { "horizontal", horizontal },
                { "x", screenX },
                { "y", screenY },
                { "virtualPointerId", VirtualPointerId },
                { "focusStolen", false }
            };
            AttachCursorMetrics(result, cm);
            return true;
        }

        private static bool TryWin32EditSetText(IntPtr hwnd, string text, bool clearFirst)
        {
            if (hwnd == IntPtr.Zero || !NativeWin32.IsWindow(hwnd)) return false;
            string cls = GetWindowClassName(hwnd).ToLowerInvariant();
            if (!cls.Contains("edit") && !cls.Contains("richedit") && !cls.Contains("scintilla")) return false;
            try
            {
                IntPtr res;
                if (clearFirst)
                {
                    // EM_SETSEL (0x00B1) select-all + EM_REPLACESEL fires EN_CHANGE/TextChanged cleanly on Win32 & WinForms
                    NativeWin32.SendMessageTimeout(hwnd, 0x00B1, IntPtr.Zero, new IntPtr(-1), NativeWin32.SMTO_ABORTIFHUNG, 500, out res);
                    if (NativeWin32.SendMessageTimeout(hwnd, (uint)NativeWin32.EM_REPLACESEL, new IntPtr(1), text ?? "", NativeWin32.SMTO_ABORTIFHUNG, 500, out res) != IntPtr.Zero)
                        return true;
                    return NativeWin32.SendMessageTimeout(hwnd, (uint)NativeWin32.WM_SETTEXT, IntPtr.Zero, text ?? "", NativeWin32.SMTO_ABORTIFHUNG, 500, out res) != IntPtr.Zero;
                }
                return NativeWin32.SendMessageTimeout(hwnd, (uint)NativeWin32.EM_REPLACESEL, new IntPtr(1), text ?? "", NativeWin32.SMTO_ABORTIFHUNG, 500, out res) != IntPtr.Zero;
            }
            catch { return false; }
        }

        private static bool TryWin32PostMessageKey(IntPtr rootHwnd, string keys, out Dictionary<string, object> result)
        {
            result = null;
            if (rootHwnd == IntPtr.Zero || !NativeWin32.IsWindow(rootHwnd)) return false;
            string raw = (keys ?? "").Trim();
            if (string.IsNullOrEmpty(raw) || raw.Contains("+")) return false; // modifier chords cannot reliably use PostMessage
            string rootClass = GetWindowClassName(rootHwnd);
            if (!IsWin32PostMessageClass(rootClass, false)) return false;
            ushort vk;
            try { vk = ResolveVk(raw); } catch { return false; }

            CursorMeasure cm = BeginCursorMeasure();
            NativeWin32.PostMessage(rootHwnd, (uint)NativeWin32.WM_KEYDOWN, new IntPtr(vk), IntPtr.Zero);
            Thread.Sleep(15);
            NativeWin32.PostMessage(rootHwnd, (uint)NativeWin32.WM_KEYUP, new IntPtr(vk), IntPtr.Zero);
            EndCursorMeasure(cm, 25, false);
            EnforceZeroCursorDelta(cm, "win32_postmessage_key");
            result = new Dictionary<string, object>
            {
                { "sent", true },
                { "verified", true },
                { "keys", raw },
                { "mode", "win32_postmessage_key" },
                { "targetHwnd", rootHwnd.ToInt64() },
                { "focusStolen", false }
            };
            AttachCursorMetrics(result, cm);
            return true;
        }

        private static Dictionary<string, object> HandleClick(Dictionary<string, object> p)
        {
            if (GetBool(p, "dryRun", false))
            {
                return HandleProbePoint(p);
            }
            EnsureNotPaused();
            string button = GetStr(p, "button", "left").ToLowerInvariant();
            int clicks = Math.Max(1, Math.Min(3, GetInt(p, "clicks", GetBool(p, "doubleClick", false) ? 2 : 1)));
            bool requireVPtr = IsVirtualPointerRequired(p);
            bool physicalAllowed = IsPhysicalMouseExplicit(p);
            IntPtr targetHwnd = ResolveOptionalTargetHwnd(p);
            Dictionary<string, object> expect = p.ContainsKey("expect") ? GetDict(p, "expect") : null;
            Dictionary<string, object> hitMeta = null;
            Dictionary<string, object> captureMeta = null;
            int x = 0;
            int y = 0;
            string label = "";

            // 1. Named / UIA ref click -> Live re-resolution + TryGetClickablePoint/3x3 hit test FIRST!
            if (p.ContainsKey("ref") || p.ContainsKey("name"))
            {
                RefEntry entry = LookupRef(p);
                if (entry == null) throw new Exception("[TARGET_GONE] UIA target not found in cache. Refresh UIA tree.");
                AutomationElement liveEl;
                ResolveAndVerifyRefPoint(entry, targetHwnd, out x, out y, out liveEl, out hitMeta);
                label = entry.RefId + " " + entry.Name;
                if (targetHwnd == IntPtr.Zero && entry.Hwnd != 0) targetHwnd = new IntPtr(entry.Hwnd);

                if (expect != null && expect.Count > 0)
                {
                    VerifyRawPointExpectations(x, y, targetHwnd, expect);
                }

                if (button == "left" && clicks == 1)
                {
                    try
                    {
                        Dictionary<string, object> invP = new Dictionary<string, object>(p);
                        invP["noPhysicalMouse"] = !physicalAllowed;
                        invP["backgroundOnly"] = !physicalAllowed;
                        invP["movePointer"] = false;
                        invP["fallbackClick"] = false;
                        invP["_preVerified"] = true;
                        invP["_verifiedX"] = x;
                        invP["_verifiedY"] = y;
                        Dictionary<string, object> invRes = HandleInvoke(invP);
                        invRes["clicked"] = true;
                        invRes["mode"] = "uia_background_invoke";
                        invRes["hitTest"] = hitMeta;
                        return invRes;
                    }
                    catch (Exception invEx)
                    {
                        if (invEx.Message.Contains("[TARGET_MISMATCH]") || invEx.Message.Contains("[TARGET_OCCLUDED]") || invEx.Message.Contains("[TARGET_GONE]") || invEx.Message.Contains("[PHYSICAL_MOUSE_MOVED]"))
                        {
                            throw;
                        }
                        if (!physicalAllowed)
                        {
                            throw new Exception("[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] UIA invoke failed for target ref=\"" + entry.RefId + "\" (\"" + entry.Name + "\") and physicalMouse is disabled: " + invEx.Message);
                        }
                    }
                }
            }
            else if (p.ContainsKey("captureId") && !string.IsNullOrEmpty(GetStr(p, "captureId", "")))
            {
                IntPtr capHwnd;
                ResolveCapturePoint(GetStr(p, "captureId", ""), Convert.ToDouble(p["x"]), Convert.ToDouble(p["y"]), out x, out y, out capHwnd, out captureMeta);
                if (targetHwnd == IntPtr.Zero && capHwnd != IntPtr.Zero) targetHwnd = capHwnd;
                label = "capture:" + GetStr(p, "captureId", "");
                VerifyRawPointExpectations(x, y, targetHwnd, expect);
            }
            else
            {
                ResolveCoordinates(p, out x, out y, out label);
                VerifyRawPointExpectations(x, y, targetHwnd, expect);
            }

            if (!physicalAllowed)
            {
                // Tier B.2: UIA FromPoint Invoke/Toggle/Selection/ExpandCollapse (left single-click)
                Dictionary<string, object> uiaPtRes;
                if (button == "left" && clicks == 1 && GetBool(p, "uiaPointFirst", true) &&
                    TryInvokeUiaAtPoint(x, y, clicks, targetHwnd, requireVPtr, out uiaPtRes))
                {
                    if (hitMeta != null) uiaPtRes["hitTest"] = hitMeta;
                    if (captureMeta != null) uiaPtRes["capture"] = captureMeta;
                    if (GetBool(p, "visualHint", true))
                    {
                        ShowQuickRing(x, y, string.IsNullOrEmpty(label) ? "UIA Invoke" : label);
                    }
                    return uiaPtRes;
                }

                // Tier B.3: Classic Win32 / WinForms Child HWND PostMessage (left, right, middle, double!)
                Dictionary<string, object> w32Res;
                if (TryWin32PostMessageClick(targetHwnd, x, y, button, clicks, requireVPtr, out w32Res))
                {
                    if (hitMeta != null) w32Res["hitTest"] = hitMeta;
                    if (captureMeta != null) w32Res["capture"] = captureMeta;
                    if (GetBool(p, "visualHint", true))
                    {
                        ShowQuickRing(x, y, string.IsNullOrEmpty(label) ? ("Win32 " + button) : label);
                    }
                    return w32Res;
                }

                // Tier B.4: Touch injection ONLY if window class is in the empirically verified allow-list!
                IntPtr hitHwnd = targetHwnd != IntPtr.Zero ? targetHwnd : NativeWin32.GetAncestor(NativeWin32.WindowFromPoint(new NativeWin32.POINT { X = x, Y = y }), NativeWin32.GA_ROOT);
                string targetClass = GetWindowClassName(hitHwnd);
                if (button == "left" && IsTouchClassAllowed(targetClass))
                {
                    AutomationElement tEl = null;
                    try { tEl = AutomationElement.FromPoint(new System.Windows.Point(x, y)); } catch { }
                    ClickVerifySnapshot tSnap = CaptureClickVerificationBefore(hitHwnd, x, y, tEl);
                    CursorMeasure tcm = BeginCursorMeasure();
                    string vBadge = string.IsNullOrEmpty(label) ? "DI Dive [vPtr] · Click" : ("DI Dive [vPtr] · " + label);
                    int vDur = p.ContainsKey("durationMs") ? GetInt(p, "durationMs", 140) : 140;
                    Dictionary<string, object> vPtr = SmoothVirtualMoveTo(x, y, vDur, vBadge, true, requireVPtr);
                    if (GetBool(p, "visualHint", true))
                    {
                        ShowQuickRing(x, y, string.IsNullOrEmpty(label) ? "vPtr Click" : label);
                    }
                    if (!SendVirtualTouchClick(x, y, clicks))
                    {
                        throw new Exception("[NO_BACKGROUND_PATH] Touch injection failed on allow-listed class '" + targetClass + "'.");
                    }
                    EndCursorMeasure(tcm, 35, false);
                    EnforceZeroCursorDelta(tcm, "virtual_pointer_touch", targetClass);
                    Dictionary<string, object> tVer = EvaluateClickVerificationAfter(tSnap, hitHwnd, x, y, tEl, false, false, null);
                    Dictionary<string, object> tRes = new Dictionary<string, object>
                    {
                        { "clicked", true },
                        { "verified", tVer["verified"] },
                        { "effectDetected", tVer["effectDetected"] },
                        { "verificationStatus", tVer["verificationStatus"] },
                        { "verificationMethod", tVer["verificationMethod"] },
                        { "verificationEvidence", tVer["verificationEvidence"] },
                        { "mode", "virtual_pointer_touch" },
                        { "windowClass", targetClass },
                        { "virtualPointerId", VirtualPointerId },
                        { "virtualPointer", vPtr },
                        { "x", x },
                        { "y", y },
                        { "button", button },
                        { "clicks", clicks },
                        { "aiCursor", true }
                    };
                    if (tVer.ContainsKey("verificationNote")) tRes["verificationNote"] = tVer["verificationNote"];
                    if (hitMeta != null) tRes["hitTest"] = hitMeta;
                    if (captureMeta != null) tRes["capture"] = captureMeta;
                    AttachCursorMetrics(tRes, tcm);
                    return tRes;
                }

                // Tier B.5: Fail closed — NEVER silently fall back to physical mouse!
                // Requirement E.15: Name the UIA ref that contains (x, y) when available!
                string cRef, cRole, cName;
                string refHint = "";
                if (FindContainingRefAtPoint(hitHwnd, x, y, out cRef, out cRole, out cName))
                {
                    refHint = " Containing UIA element at (" + x + "," + y + "): ref=\"" + cRef + "\" (" + cRole + " \"" + cName + "\"). Retry with desktop_click({ ref: \"" + cRef + "\" }) or desktop_invoke({ ref: \"" + cRef + "\" }).";
                }
                throw new Exception(
                    "[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] No verified background click path for button='" + button +
                    "' on window class '" + targetClass + "' (CDP unavailable, UIA pattern unavailable/unverified, Win32 PostMessage unsupported, class not in touch allow-list). Stopped with 0 px cursor movement." + refHint
                );
            }

            // Explicit physicalMouse: true ONLY
            _inExplicitPhysicalMouseCall = true;
            try
            {
            IntPtr physTargetRoot = targetHwnd != IntPtr.Zero ? targetHwnd : NativeWin32.GetAncestor(NativeWin32.WindowFromPoint(new NativeWin32.POINT { X = x, Y = y }), NativeWin32.GA_ROOT);
            AutomationElement physEl = null;
            try { physEl = AutomationElement.FromPoint(new System.Windows.Point(x, y)); } catch { }
            ClickVerifySnapshot physSnap = CaptureClickVerificationBefore(physTargetRoot, x, y, physEl);
            CursorMeasure pcm = BeginCursorMeasure();
            bool smooth = GetBool(p, "smooth", true);
            bool takeoverGuard = GetBool(p, "takeoverGuard", true);
            string clickBadge = string.IsNullOrEmpty(label) ? "DI Dive · Click" : ("DI Dive · " + label);
            if (clickBadge.Length > 34) clickBadge = clickBadge.Substring(0, 34);

            IntPtr foregroundBeforeMove = NativeWin32.GetForegroundWindow();
            if (smooth) SmoothMoveTo(x, y, p.ContainsKey("durationMs") ? GetInt(p, "durationMs", 180) : -1, takeoverGuard, clickBadge);
            else MoveMouseAbsolute(x, y, true);

            // Guarantee GetCursorPos equals target exactly before pressing (Item 8)
            MoveMouseAbsolute(x, y, true);
            if (takeoverGuard) VerifyPointer(x, y, 0);

            if (GetBool(p, "visualHint", true))
            {
                ShowQuickRing(x, y, string.IsNullOrEmpty(label) ? "Click" : label);
            }
            RenderDynamicAiCursor(x, y, clickBadge, true, 22, 900, true);

            uint down = NativeWin32.MOUSEEVENTF_LEFTDOWN;
            uint up = NativeWin32.MOUSEEVENTF_LEFTUP;
            if (button == "right") { down = NativeWin32.MOUSEEVENTF_RIGHTDOWN; up = NativeWin32.MOUSEEVENTF_RIGHTUP; }
            else if (button == "middle") { down = NativeWin32.MOUSEEVENTF_MIDDLEDOWN; up = NativeWin32.MOUSEEVENTF_MIDDLEUP; }

            for (int i = 0; i < clicks; i++)
            {
                EnsureNotPaused();
                if (takeoverGuard) VerifyPointer(x, y, 1);
                if (i == 0 && foregroundBeforeMove != NativeWin32.GetForegroundWindow())
                    throw new Exception("Foreground changed during pointer movement. Click cancelled.");
                SendMouseButton(down, up);
                if (i < clicks - 1) Thread.Sleep(35);
            }
            Thread.Sleep(35);
            RenderDynamicAiCursor(x, y, clickBadge, true, 34, 2200, true);
            EndCursorMeasure(pcm, 25, true);
            Dictionary<string, object> pVer = EvaluateClickVerificationAfter(physSnap, physTargetRoot, x, y, physEl, false, false, null);
            Dictionary<string, object> pRes = new Dictionary<string, object>
            {
                { "clicked", true },
                { "verified", pVer["verified"] },
                { "effectDetected", pVer["effectDetected"] },
                { "verificationStatus", pVer["verificationStatus"] },
                { "verificationMethod", pVer["verificationMethod"] },
                { "verificationEvidence", pVer["verificationEvidence"] },
                { "mode", "physical_mouse" },
                { "x", x },
                { "y", y },
                { "button", button },
                { "clicks", clicks },
                { "aiCursor", true }
            };
            if (pVer.ContainsKey("verificationNote")) pRes["verificationNote"] = pVer["verificationNote"];
            if (hitMeta != null) pRes["hitTest"] = hitMeta;
            if (captureMeta != null) pRes["capture"] = captureMeta;
            AttachCursorMetrics(pRes, pcm);
            return pRes;
            }
            finally { _inExplicitPhysicalMouseCall = false; }
        }

        private static Dictionary<string, object> HandleDrag(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            int fromX = GetInt(p, "fromX", 0);
            int fromY = GetInt(p, "fromY", 0);
            int toX = GetInt(p, "toX", 0);
            int toY = GetInt(p, "toY", 0);
            int dur = GetInt(p, "durationMs", 220);
            bool physicalAllowed = IsPhysicalMouseExplicit(p);
            bool requireVPtr = IsVirtualPointerRequired(p);
            IntPtr targetHwnd = ResolveOptionalTargetHwnd(p);
            Dictionary<string, object> expect = p.ContainsKey("expect") ? GetDict(p, "expect") : null;
            Dictionary<string, object> fromExpect = p.ContainsKey("fromExpect") ? GetDict(p, "fromExpect") : expect;
            Dictionary<string, object> toExpect = p.ContainsKey("toExpect") ? GetDict(p, "toExpect") : null;

            // Resolve captureId coordinates for drag endpoints (refuses on stale capture!)
            string capId = GetStr(p, "captureId", "");
            if (!string.IsNullOrEmpty(capId))
            {
                IntPtr capHwnd1, capHwnd2;
                Dictionary<string, object> m1, m2;
                ResolveCapturePoint(capId, Convert.ToDouble(p["fromX"]), Convert.ToDouble(p["fromY"]), out fromX, out fromY, out capHwnd1, out m1);
                ResolveCapturePoint(capId, Convert.ToDouble(p["toX"]), Convert.ToDouble(p["toY"]), out toX, out toY, out capHwnd2, out m2);
                if (targetHwnd == IntPtr.Zero && capHwnd1 != IntPtr.Zero) targetHwnd = capHwnd1;
            }

            // Live re-resolution & pre-drag hit test for fromRef / toRef (never trust stale cached coordinates!)
            if (p.ContainsKey("fromRef") && !string.IsNullOrEmpty(GetStr(p, "fromRef", "")))
            {
                RefEntry src = LookupRef(new Dictionary<string, object> { { "ref", GetStr(p, "fromRef", "") } });
                if (src == null) throw new Exception("[TARGET_GONE] Source UIA ref not found: " + GetStr(p, "fromRef", ""));
                AutomationElement srcEl;
                Dictionary<string, object> srcMeta;
                ResolveAndVerifyRefPoint(src, targetHwnd, out fromX, out fromY, out srcEl, out srcMeta);
                if (targetHwnd == IntPtr.Zero && src.Hwnd != 0) targetHwnd = new IntPtr(src.Hwnd);
            }
            if (p.ContainsKey("toRef") && !string.IsNullOrEmpty(GetStr(p, "toRef", "")))
            {
                RefEntry dst = LookupRef(new Dictionary<string, object> { { "ref", GetStr(p, "toRef", "") } });
                if (dst == null) throw new Exception("[TARGET_GONE] Destination UIA ref not found: " + GetStr(p, "toRef", ""));
                AutomationElement dstEl;
                Dictionary<string, object> dstMeta;
                ResolveAndVerifyRefPoint(dst, targetHwnd, out toX, out toY, out dstEl, out dstMeta);
            }

            if (fromExpect != null && fromExpect.Count > 0) VerifyRawPointExpectations(fromX, fromY, targetHwnd, fromExpect);
            if (toExpect != null && toExpect.Count > 0) VerifyRawPointExpectations(toX, toY, targetHwnd, toExpect);

            if (targetHwnd != IntPtr.Zero)
            {
                CheckPointNotOccluded(targetHwnd, fromX, fromY);
                CheckPointNotOccluded(targetHwnd, toX, toY);
            }

            if (!physicalAllowed)
            {
                // Tier B.3: Classic Win32 / WinForms PostMessage drag
                Dictionary<string, object> w32Res;
                if (TryWin32PostMessageDrag(targetHwnd, fromX, fromY, toX, toY, dur, requireVPtr, out w32Res))
                {
                    return w32Res;
                }

                // Tier B.4: Touch drag ONLY if window class is in verified allow-list
                IntPtr hitHwnd = targetHwnd != IntPtr.Zero ? targetHwnd : NativeWin32.GetAncestor(NativeWin32.WindowFromPoint(new NativeWin32.POINT { X = fromX, Y = fromY }), NativeWin32.GA_ROOT);
                string targetClass = GetWindowClassName(hitHwnd);
                if (IsTouchClassAllowed(targetClass))
                {
                    CursorMeasure tcm = BeginCursorMeasure();
                    SmoothVirtualMoveTo(fromX, fromY, 90, "DI Dive [vPtr] · Drag", true, requireVPtr);
                    if (!SendVirtualTouchDrag(fromX, fromY, toX, toY, dur, "DI Dive [vPtr] · Dragging"))
                    {
                        throw new Exception("[NO_BACKGROUND_PATH] Touch drag failed on allow-listed class '" + targetClass + "'.");
                    }
                    EndCursorMeasure(tcm, 24, false);
                    EnforceZeroCursorDelta(tcm, "virtual_pointer_touch_drag", targetClass);
                    Dictionary<string, object> tRes = new Dictionary<string, object>
                    {
                        { "dragged", true },
                        { "verified", true },
                        { "mode", "virtual_pointer_touch" },
                        { "virtualPointerId", VirtualPointerId },
                        { "fromX", fromX },
                        { "fromY", fromY },
                        { "toX", toX },
                        { "toY", toY }
                    };
                    AttachCursorMetrics(tRes, tcm);
                    return tRes;
                }

                throw new Exception("[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] No verified background drag path on window class '" + targetClass + "'. Stopped with 0 px cursor movement.");
            }

            CursorMeasure pcm = BeginCursorMeasure();
            SmoothMoveTo(fromX, fromY, 110, true, "DI Dive · Drag");
            NativeWin32.INPUT[] down = new NativeWin32.INPUT[1];
            down[0].type = NativeWin32.INPUT_MOUSE;
            down[0].U.mi.dwFlags = NativeWin32.MOUSEEVENTF_LEFTDOWN;
            NativeWin32.SendInput(1, down, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            Thread.Sleep(35);
            try
            {
                SmoothMoveTo(toX, toY, dur, true, "DI Dive · Dragging");
            }
            finally
            {
                NativeWin32.INPUT[] up = new NativeWin32.INPUT[1];
                up[0].type = NativeWin32.INPUT_MOUSE;
                up[0].U.mi.dwFlags = NativeWin32.MOUSEEVENTF_LEFTUP;
                NativeWin32.SendInput(1, up, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            }
            EndCursorMeasure(pcm, 15, true);
            Dictionary<string, object> pRes = new Dictionary<string, object> { { "dragged", true }, { "mode", "physical_mouse" }, { "fromX", fromX }, { "fromY", fromY }, { "toX", toX }, { "toY", toY } };
            AttachCursorMetrics(pRes, pcm);
            return pRes;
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
            bool clearFirst = GetBool(p, "clearFirst", false);
            bool pressEnter = GetBool(p, "pressEnter", false);
            bool allowFocus = GetBool(p, "focus", false);
            IntPtr targetHwnd = ResolveOptionalTargetHwnd(p);
            CursorMeasure cm = BeginCursorMeasure();

            // 1. Background-first UIA ValuePattern or Win32 Edit control on explicit targetHwnd (zero focus steal!)
            if (targetHwnd != IntPtr.Zero)
            {
                try
                {
                    AutomationElement rootEl = AutomationElement.FromHandle(targetHwnd);
                    if (rootEl != null)
                    {
                        AutomationElement editEl = rootEl.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
                        if (editEl == null) editEl = rootEl.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
                        if (editEl != null)
                        {
                            object patObj;
                            if (editEl.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                            {
                                ValuePattern vp = (ValuePattern)patObj;
                                if (!vp.Current.IsReadOnly)
                                {
                                    string existing = "";
                                    try { existing = vp.Current.Value ?? ""; } catch { }
                                    string nextVal = clearFirst ? text : (existing + text);
                                    vp.SetValue(nextVal);
                                    if (pressEnter)
                                    {
                                        int eh = 0;
                                        try { eh = editEl.Current.NativeWindowHandle; } catch { }
                                        if (eh != 0)
                                        {
                                            NativeWin32.PostMessage(new IntPtr(eh), (uint)NativeWin32.WM_KEYDOWN, new IntPtr(0x0D), IntPtr.Zero);
                                            NativeWin32.PostMessage(new IntPtr(eh), (uint)NativeWin32.WM_KEYUP, new IntPtr(0x0D), IntPtr.Zero);
                                        }
                                    }
                                    EndCursorMeasure(cm, 20, false);
                                    EnforceZeroCursorDelta(cm, "desktop_type_uia");
                                    string readBack = "";
                                    try { readBack = vp.Current.Value ?? ""; } catch { }
                                    Dictionary<string, object> uRes = new Dictionary<string, object>
                                    {
                                        { "typed", true },
                                        { "verified", string.IsNullOrEmpty(text) || readBack.Replace("\r\n", "\n").Contains(text.Replace("\r\n", "\n")) },
                                        { "mode", "uia_value_pattern" },
                                        { "length", text.Length },
                                        { "readBack", readBack.Length > 240 ? readBack.Substring(0, 240) : readBack },
                                        { "focusStolen", false }
                                    };
                                    AttachCursorMetrics(uRes, cm);
                                    return uRes;
                                }
                            }
                            int nativeEditHwnd = 0;
                            try { nativeEditHwnd = editEl.Current.NativeWindowHandle; } catch { }
                            if (nativeEditHwnd != 0 && TryWin32EditSetText(new IntPtr(nativeEditHwnd), text, clearFirst))
                            {
                                EndCursorMeasure(cm, 20, false);
                                EnforceZeroCursorDelta(cm, "desktop_type_win32");
                                string readBack = TryReadWin32Text(new IntPtr(nativeEditHwnd)) ?? "";
                                Dictionary<string, object> wRes = new Dictionary<string, object>
                                {
                                    { "typed", true },
                                    { "verified", string.IsNullOrEmpty(text) || readBack.Replace("\r\n", "\n").Contains(text.Replace("\r\n", "\n")) },
                                    { "mode", "win32_edit_message" },
                                    { "length", text.Length },
                                    { "readBack", readBack.Length > 240 ? readBack.Substring(0, 240) : readBack },
                                    { "focusStolen", false }
                                };
                                AttachCursorMetrics(wRes, cm);
                                return wRes;
                            }
                        }
                    }
                }
                catch { }

                // Target window specified, no background path succeeded -> do NOT silently steal focus unless focus=true!
                if (NativeWin32.GetForegroundWindow() != targetHwnd)
                {
                    if (!allowFocus)
                    {
                        throw new Exception("[FOCUS_REQUIRED] [NO_BACKGROUND_PATH] Target window hwnd=" + targetHwnd.ToInt64() + " is not foreground and exposed no background ValuePattern/Win32 Edit path. Pass focus=true to explicitly focus it.");
                    }
                    EnsureWindowForeground(targetHwnd);
                    Thread.Sleep(35);
                }
            }

            // 2. Try UIA ValuePattern on currently focused element when not pressing special multiline/enter
            try
            {
                AutomationElement focused = AutomationElement.FocusedElement;
                object patObj;
                if (focused != null && !pressEnter && !text.Contains("\n") && focused.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                {
                    ValuePattern vp = (ValuePattern)patObj;
                    if (!vp.Current.IsReadOnly)
                    {
                        string existing = "";
                        try { existing = vp.Current.Value ?? ""; } catch { }
                        vp.SetValue(clearFirst ? text : (existing + text));
                        EndCursorMeasure(cm, 20, false);
                        EnforceZeroCursorDelta(cm, "desktop_type_focused_value");
                        string readBack = "";
                        try { readBack = vp.Current.Value ?? ""; } catch { }
                        Dictionary<string, object> fRes = new Dictionary<string, object>
                        {
                            { "typed", true },
                            { "verified", string.IsNullOrEmpty(text) || readBack.Contains(text) },
                            { "mode", "uia_value_pattern" },
                            { "length", text.Length },
                            { "readBack", readBack.Length > 240 ? readBack.Substring(0, 240) : readBack },
                            { "focusStolen", false }
                        };
                        AttachCursorMetrics(fRes, cm);
                        return fRes;
                    }
                }
            }
            catch { }

            GlideCursorToWindowIfOutside(NativeWin32.GetForegroundWindow(), "DI Dive · Writing...", 180);
            if (clearFirst)
            {
                SendKeyChord("Ctrl+A");
                Thread.Sleep(25);
                SendKeyChord("Backspace");
                Thread.Sleep(25);
            }
            SendUnicodeText(text);
            if (pressEnter)
            {
                Thread.Sleep(25);
                SendKeyChord("Enter");
            }
            EndCursorMeasure(cm, 20, false);
            EnforceZeroCursorDelta(cm, "desktop_type");
            Dictionary<string, object> res = new Dictionary<string, object>
            {
                { "typed", true },
                { "mode", "sendinput_unicode" },
                { "length", text.Length },
                { "focusStolen", targetHwnd != IntPtr.Zero && allowFocus }
            };
            AttachCursorMetrics(res, cm);
            return res;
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

        private static bool IsExtendedVirtualKey(ushort vk)
        {
            return vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 ||
                   vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 ||
                   vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C;
        }

        private static void SendKeyChord(string chord)
        {
            string[] parts = chord.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) throw new Exception("Empty hotkey chord.");
            List<ushort> vks = new List<ushort>();
            foreach (string part in parts) vks.Add(ResolveVk(part));

            // Item 4: Populate real hardware scan codes via MapVirtualKey (e.g. 0x1C for Enter)
            // and separate KEYDOWN / KEYUP with 24ms dwell so Chromium/Electron/React/Monaco reliably register Enter!
            List<NativeWin32.INPUT> downInputs = new List<NativeWin32.INPUT>();
            for (int i = 0; i < vks.Count; i++)
            {
                ushort vk = vks[i];
                ushort scan = (ushort)(NativeWin32.MapVirtualKey(vk, 0) & 0xFF);
                uint ext = IsExtendedVirtualKey(vk) ? NativeWin32.KEYEVENTF_EXTENDEDKEY : 0;
                NativeWin32.INPUT inp = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                inp.U.ki.wVk = vk;
                inp.U.ki.wScan = scan;
                inp.U.ki.dwFlags = ext;
                downInputs.Add(inp);
            }
            List<NativeWin32.INPUT> upInputs = new List<NativeWin32.INPUT>();
            for (int i = vks.Count - 1; i >= 0; i--)
            {
                ushort vk = vks[i];
                ushort scan = (ushort)(NativeWin32.MapVirtualKey(vk, 0) & 0xFF);
                uint ext = IsExtendedVirtualKey(vk) ? NativeWin32.KEYEVENTF_EXTENDEDKEY : 0;
                NativeWin32.INPUT inp = new NativeWin32.INPUT { type = NativeWin32.INPUT_KEYBOARD };
                inp.U.ki.wVk = vk;
                inp.U.ki.wScan = scan;
                inp.U.ki.dwFlags = ext | NativeWin32.KEYEVENTF_KEYUP;
                upInputs.Add(inp);
            }
            NativeWin32.SendInput((uint)downInputs.Count, downInputs.ToArray(), Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            Thread.Sleep(24);
            NativeWin32.SendInput((uint)upInputs.Count, upInputs.ToArray(), Marshal.SizeOf(typeof(NativeWin32.INPUT)));
        }

        private static Dictionary<string, object> HandleHotkey(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            string keys = GetStr(p, "keys", GetStr(p, "chord", ""));
            bool allowFocus = GetBool(p, "focus", false);
            IntPtr targetHwnd = ResolveOptionalTargetHwnd(p);
            CursorMeasure cm = BeginCursorMeasure();

            if (targetHwnd != IntPtr.Zero && NativeWin32.GetForegroundWindow() != targetHwnd)
            {
                Dictionary<string, object> w32KeyRes;
                if (TryWin32PostMessageKey(targetHwnd, keys, out w32KeyRes))
                {
                    return w32KeyRes;
                }
                if (!allowFocus)
                {
                    throw new Exception("[FOCUS_REQUIRED] [NO_BACKGROUND_PATH] Target window hwnd=" + targetHwnd.ToInt64() + " is not foreground and chord '" + keys + "' cannot be sent in background without focus=true.");
                }
                if (!EnsureWindowForeground(targetHwnd))
                {
                    throw new Exception("[FOCUS_REQUIRED] Could not bring target window hwnd=" + targetHwnd.ToInt64() + " to foreground before sending '" + keys + "'.");
                }
                Thread.Sleep(60);
            }

            string lower = keys.ToLowerInvariant();
            if (!lower.Contains("alt+tab") && !lower.Contains("win"))
            {
                GlideCursorToWindowIfOutside(NativeWin32.GetForegroundWindow(), "DI Dive · " + keys, 180);
            }
            bool fgVerified = (targetHwnd == IntPtr.Zero || NativeWin32.GetForegroundWindow() == targetHwnd);
            SendKeyChord(keys);
            EndCursorMeasure(cm, 30, false);
            EnforceZeroCursorDelta(cm, "desktop_hotkey");
            Dictionary<string, object> res = new Dictionary<string, object>
            {
                { "sent", true },
                { "keys", keys },
                { "mode", "sendinput_keyboard" },
                { "scanCodesUsed", true },
                { "foregroundVerified", fgVerified },
                { "targetHwnd", targetHwnd.ToInt64() },
                { "focusStolen", targetHwnd != IntPtr.Zero && allowFocus }
            };
            AttachCursorMetrics(res, cm);
            return res;
        }

        private static Dictionary<string, object> HandleScroll(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            int amount = GetInt(p, "amount", -360);
            bool horizontal = GetBool(p, "horizontal", false);
            bool physicalAllowed = IsPhysicalMouseExplicit(p);
            bool requireVPtr = IsVirtualPointerRequired(p);
            IntPtr targetHwnd = ResolveOptionalTargetHwnd(p);

            int? sx = null;
            int? sy = null;
            string lbl = "";
            if (p.ContainsKey("captureId") && !string.IsNullOrEmpty(GetStr(p, "captureId", "")))
            {
                int cx, cy;
                IntPtr capHwnd;
                Dictionary<string, object> capMeta;
                ResolveCapturePoint(GetStr(p, "captureId", ""), Convert.ToDouble(p["x"]), Convert.ToDouble(p["y"]), out cx, out cy, out capHwnd, out capMeta);
                sx = cx;
                sy = cy;
                if (targetHwnd == IntPtr.Zero && capHwnd != IntPtr.Zero) targetHwnd = capHwnd;
                lbl = "capture:" + GetStr(p, "captureId", "");
            }
            else if (p.ContainsKey("x") && p.ContainsKey("y"))
            {
                sx = GetInt(p, "x", 0);
                sy = GetInt(p, "y", 0);
            }
            else if (p.ContainsKey("ref") || p.ContainsKey("name"))
            {
                int rx, ry;
                ResolveCoordinates(p, out rx, out ry, out lbl);
                sx = rx;
                sy = ry;
            }
            else if (targetHwnd != IntPtr.Zero)
            {
                NativeWin32.RECT rc;
                if (NativeWin32.GetAccurateWindowRect(targetHwnd, out rc))
                {
                    sx = (rc.Left + rc.Right) / 2;
                    sy = (rc.Top + rc.Bottom) / 2;
                }
            }

            if (p.ContainsKey("expect") && sx.HasValue && sy.HasValue)
            {
                VerifyRawPointExpectations(sx.Value, sy.Value, targetHwnd, GetDict(p, "expect"));
            }
            if (targetHwnd != IntPtr.Zero && sx.HasValue && sy.HasValue && !GetBool(p, "allowOccluded", false))
            {
                CheckPointNotOccluded(targetHwnd, sx.Value, sy.Value);
            }

            if (!physicalAllowed)
            {
                // Tier B.2: UIA ScrollPattern
                Dictionary<string, object> uiaScrollRes;
                if (TryScrollUiaAtPoint(targetHwnd, sx, sy, amount, horizontal, requireVPtr, out uiaScrollRes))
                {
                    return uiaScrollRes;
                }

                // Tier B.3: Classic Win32 / WinForms / WPF PostMessage WM_MOUSEWHEEL / WM_MOUSEHWHEEL
                int wx = sx.HasValue ? sx.Value : 0;
                int wy = sy.HasValue ? sy.Value : 0;
                if (!sx.HasValue || !sy.HasValue)
                {
                    IntPtr fg = NativeWin32.GetForegroundWindow();
                    NativeWin32.RECT rc;
                    if (fg != IntPtr.Zero && NativeWin32.GetAccurateWindowRect(fg, out rc))
                    {
                        wx = (rc.Left + rc.Right) / 2;
                        wy = (rc.Top + rc.Bottom) / 2;
                    }
                }
                Dictionary<string, object> w32ScrollRes;
                if (TryWin32PostMessageScroll(targetHwnd, wx, wy, amount, horizontal, requireVPtr, out w32ScrollRes))
                {
                    return w32ScrollRes;
                }

                throw new Exception("[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] No verified background scroll path (CDP, UIA ScrollPattern, or Win32 WM_MOUSEWHEEL) available for target. Stopped with 0 px cursor movement.");
            }

            CursorMeasure pcm = BeginCursorMeasure();
            if (sx.HasValue && sy.HasValue)
            {
                SmoothMoveTo(sx.Value, sy.Value, 220, true, string.IsNullOrEmpty(lbl) ? "DI Dive · Scroll" : ("DI Dive · Scroll " + lbl));
            }
            else
            {
                GlideCursorToWindowIfOutside(NativeWin32.GetForegroundWindow(), "DI Dive · Scroll", 200);
            }
            NativeWin32.INPUT[] inputs = new NativeWin32.INPUT[1];
            inputs[0].type = NativeWin32.INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = horizontal ? NativeWin32.MOUSEEVENTF_HWHEEL : NativeWin32.MOUSEEVENTF_WHEEL;
            inputs[0].U.mi.mouseData = unchecked((uint)amount);
            NativeWin32.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeWin32.INPUT)));
            EndCursorMeasure(pcm, 20, true);
            Dictionary<string, object> pRes = new Dictionary<string, object>
            {
                { "scrolled", true },
                { "mode", "physical_mouse_wheel" },
                { "amount", amount },
                { "horizontal", horizontal }
            };
            AttachCursorMetrics(pRes, pcm);
            return pRes;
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

        private static IntPtr ResolveWindowAtPoint(int x, int y)
        {
            IntPtr overlayHandle = _overlayForm != null && !_overlayForm.IsDisposed ? _overlayForm.Handle : IntPtr.Zero;
            IntPtr hkHandle = _hotkeyWindow != null && !_hotkeyWindow.IsDisposed ? _hotkeyWindow.Handle : IntPtr.Zero;
            IntPtr dockHandle = _companionDock != null && !_companionDock.IsDisposed ? _companionDock.Handle : IntPtr.Zero;

            try
            {
                NativeWin32.POINT pt = new NativeWin32.POINT { X = x, Y = y };
                IntPtr ptHwnd = NativeWin32.WindowFromPoint(pt);
                if (ptHwnd != IntPtr.Zero)
                {
                    IntPtr rootHwnd = NativeWin32.GetAncestor(ptHwnd, NativeWin32.GA_ROOT);
                    IntPtr candidate = rootHwnd != IntPtr.Zero ? rootHwnd : ptHwnd;
                    if (candidate != IntPtr.Zero &&
                        candidate != overlayHandle &&
                        candidate != hkHandle &&
                        candidate != dockHandle &&
                        NativeWin32.IsWindow(candidate))
                    {
                        return candidate;
                    }
                }
            }
            catch { }
            return NativeWin32.GetForegroundWindow();
        }

        private static Bitmap CaptureRegionToBitmap(
            Dictionary<string, object> p,
            out int originX,
            out int originY,
            out int capW,
            out int capH,
            out string targetKey,
            out string captureEngine,
            out long captureMs)
        {
            IntPtr ignoredHwnd;
            return CaptureRegionToBitmap(p, out originX, out originY, out capW, out capH, out targetKey, out captureEngine, out captureMs, out ignoredHwnd);
        }

        private static byte[] ExtractBitmapRgb24(Bitmap bmp, out int strideOut)
        {
            strideOut = 0;
            if (bmp == null) return null;
            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                int stride = Math.Abs(bd.Stride);
                strideOut = stride;
                byte[] buf = new byte[stride * bmp.Height];
                for (int y = 0; y < bmp.Height; y++)
                {
                    Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), buf, y * stride, stride);
                }
                return buf;
            }
            finally
            {
                bmp.UnlockBits(bd);
            }
        }

        private static string StoreCaptureRecord(
            IntPtr targetHwnd,
            NativeWin32.RECT winRect,
            bool hasWinRect,
            int originX,
            int originY,
            int physW,
            int physH,
            int outW,
            int outH,
            string captureEngine,
            Bitmap physicalBmp)
        {
            int stride;
            byte[] rgb = ExtractBitmapRgb24(physicalBmp, out stride);
            long seq = Interlocked.Increment(ref _captureSeq);
            string id = "cap_" + seq + "_" + (DateTime.UtcNow.Ticks % 1000000L).ToString("D6");
            CaptureRecord rec = new CaptureRecord
            {
                CaptureId = id,
                TargetHwnd = targetHwnd != IntPtr.Zero ? targetHwnd.ToInt64() : 0L,
                WindowRect = winRect,
                HasWindowRect = hasWinRect,
                OriginX = originX,
                OriginY = originY,
                PhysicalWidth = physW,
                PhysicalHeight = physH,
                OutputWidth = outW,
                OutputHeight = outH,
                ScaleX = (double)physW / Math.Max(1, outW),
                ScaleY = (double)physH / Math.Max(1, outH),
                CaptureEngine = captureEngine ?? "gdi_bitblt",
                CapturedAtUtc = DateTime.UtcNow,
                RawRgb24 = rgb,
                RawStride = stride
            };
            lock (CaptureLock)
            {
                CaptureCache[id] = rec;
                CaptureOrder.Add(id);
                while (CaptureOrder.Count > MaxCaptureRecords)
                {
                    string oldest = CaptureOrder[0];
                    CaptureOrder.RemoveAt(0);
                    CaptureCache.Remove(oldest);
                }
            }
            return id;
        }

        private static ulong ComputeRegionPatchHash(IntPtr hwnd, int screenX, int screenY, int radiusPx = 18)
        {
            try
            {
                int vx = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
                int vy = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
                int vw = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN));
                int vh = Math.Max(1, NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN));
                int rx = Math.Max(vx, screenX - radiusPx);
                int ry = Math.Max(vy, screenY - radiusPx);
                int rr = Math.Min(vx + vw, screenX + radiusPx + 1);
                int rb = Math.Min(vy + vh, screenY + radiusPx + 1);
                int w = Math.Max(1, rr - rx);
                int h = Math.Max(1, rb - ry);

                using (Bitmap patch = CapturePatchBitmap(hwnd, rx, ry, w, h, hwnd != IntPtr.Zero && _overlayForm != null && _overlayForm.ShowPointerInRecordings))
                {
                    if (patch == null) return 0UL;
                    int stride;
                    byte[] rgb = ExtractBitmapRgb24(patch, out stride);
                    if (rgb == null) return 0UL;
                    ulong hash = 14695981039346656037UL;
                    for (int y = 0; y < patch.Height; y++)
                    {
                        int rowOff = y * stride;
                        for (int x = 0; x < patch.Width; x++)
                        {
                            int off = rowOff + x * 3;
                            if (off + 2 < rgb.Length)
                            {
                                hash ^= (ulong)(rgb[off] >> 2); hash *= 1099511628211UL;
                                hash ^= (ulong)(rgb[off + 1] >> 2); hash *= 1099511628211UL;
                                hash ^= (ulong)(rgb[off + 2] >> 2); hash *= 1099511628211UL;
                            }
                        }
                    }
                    return hash;
                }
            }
            catch { return 0UL; }
        }

        private static Bitmap CaptureWindowCroppedToDwm(IntPtr targetHwnd, out NativeWin32.RECT extRc)
        {
            extRc = new NativeWin32.RECT();
            if (targetHwnd == IntPtr.Zero || !NativeWin32.IsWindow(targetHwnd)) return null;
            if (!NativeWin32.GetAccurateWindowRect(targetHwnd, out extRc)) return null;
            int extW = Math.Max(1, extRc.Right - extRc.Left);
            int extH = Math.Max(1, extRc.Bottom - extRc.Top);
            NativeWin32.RECT winRc;
            if (!NativeWin32.GetWindowRect(targetHwnd, out winRc)) winRc = extRc;
            int winW = Math.Max(1, winRc.Right - winRc.Left);
            int winH = Math.Max(1, winRc.Bottom - winRc.Top);

            using (Bitmap fullWinBmp = new Bitmap(winW, winH, PixelFormat.Format24bppRgb))
            {
                bool ok;
                using (Graphics g = Graphics.FromImage(fullWinBmp))
                {
                    IntPtr hdc = g.GetHdc();
                    try
                    {
                        ok = NativeWin32.PrintWindow(targetHwnd, hdc, NativeWin32.PW_RENDERFULLCONTENT);
                        if (!ok) ok = NativeWin32.PrintWindow(targetHwnd, hdc, 0);
                    }
                    finally { g.ReleaseHdc(hdc); }
                }
                if (!ok) return null;

                int dx = Math.Max(0, extRc.Left - winRc.Left);
                int dy = Math.Max(0, extRc.Top - winRc.Top);
                int cw = Math.Max(1, Math.Min(extW, winW - dx));
                int ch = Math.Max(1, Math.Min(extH, winH - dy));
                Bitmap cropped = new Bitmap(extW, extH, PixelFormat.Format24bppRgb);
                using (Graphics gc = Graphics.FromImage(cropped))
                {
                    gc.DrawImage(fullWinBmp, new Rectangle(0, 0, cw, ch), new Rectangle(dx, dy, cw, ch), GraphicsUnit.Pixel);
                }
                return cropped;
            }
        }

        private static Bitmap CapturePatchBitmap(IntPtr targetHwnd, int screenX, int screenY, int width, int height, bool preferPrintWindow)
        {
            int w = Math.Max(1, width);
            int h = Math.Max(1, height);
            if (preferPrintWindow && targetHwnd != IntPtr.Zero && NativeWin32.IsWindow(targetHwnd))
            {
                NativeWin32.RECT extRc;
                using (Bitmap winBmp = CaptureWindowCroppedToDwm(targetHwnd, out extRc))
                {
                    if (winBmp != null)
                    {
                        Bitmap patch = new Bitmap(w, h, PixelFormat.Format24bppRgb);
                        using (Graphics g = Graphics.FromImage(patch))
                        {
                            g.Clear(Color.Black);
                            int srcX = screenX - extRc.Left;
                            int srcY = screenY - extRc.Top;
                            g.DrawImage(winBmp, new Rectangle(0, 0, w, h), new Rectangle(srcX, srcY, w, h), GraphicsUnit.Pixel);
                        }
                        return patch;
                    }
                }
            }
            Bitmap screenPatch = new Bitmap(w, h, PixelFormat.Format24bppRgb);
            using (Graphics g = Graphics.FromImage(screenPatch))
            {
                g.CopyFromScreen(screenX, screenY, 0, 0, new System.Drawing.Size(w, h), CopyPixelOperation.SourceCopy);
            }
            return screenPatch;
        }

        private static void ResolveCapturePoint(
            string captureId,
            double imgX,
            double imgY,
            out int screenX,
            out int screenY,
            out IntPtr captureHwnd,
            out Dictionary<string, object> meta)
        {
            CaptureRecord rec;
            lock (CaptureLock)
            {
                if (!CaptureCache.TryGetValue(captureId ?? "", out rec) || rec == null)
                {
                    throw new Exception("[CAPTURE_STALE] Capture '" + (captureId ?? "") + "' not found or expired. Take a fresh desktop_screenshot before acting.");
                }
            }

            if (double.IsNaN(imgX) || double.IsInfinity(imgX) || double.IsNaN(imgY) || double.IsInfinity(imgY) ||
                imgX < 0 || imgY < 0 || imgX >= rec.OutputWidth || imgY >= rec.OutputHeight)
            {
                throw new Exception("[CAPTURE_OUT_OF_BOUNDS] Image point (" + imgX + "," + imgY + ") is outside capture '" + rec.CaptureId + "' bounds (" + rec.OutputWidth + "x" + rec.OutputHeight + ").");
            }

            captureHwnd = rec.TargetHwnd != 0 ? new IntPtr(rec.TargetHwnd) : IntPtr.Zero;
            if (captureHwnd != IntPtr.Zero)
            {
                if (!NativeWin32.IsWindow(captureHwnd) || NativeWin32.IsIconic(captureHwnd) || !NativeWin32.IsWindowVisible(captureHwnd))
                {
                    throw new Exception("[CAPTURE_STALE] Window hwnd=" + rec.TargetHwnd + " was closed, minimized, or hidden since capture '" + rec.CaptureId + "'. Take a fresh desktop_screenshot.");
                }
                if (rec.HasWindowRect)
                {
                    NativeWin32.RECT curRc;
                    if (!NativeWin32.GetAccurateWindowRect(captureHwnd, out curRc) ||
                        Math.Abs(curRc.Left - rec.WindowRect.Left) > 1 ||
                        Math.Abs(curRc.Top - rec.WindowRect.Top) > 1 ||
                        Math.Abs(curRc.Right - rec.WindowRect.Right) > 1 ||
                        Math.Abs(curRc.Bottom - rec.WindowRect.Bottom) > 1)
                    {
                        throw new Exception(
                            "[CAPTURE_STALE] Window hwnd=" + rec.TargetHwnd + " moved or resized since capture '" + rec.CaptureId +
                            "' (was " + rec.WindowRect.Left + "," + rec.WindowRect.Top + " " + (rec.WindowRect.Right - rec.WindowRect.Left) + "x" + (rec.WindowRect.Bottom - rec.WindowRect.Top) +
                            ", now " + curRc.Left + "," + curRc.Top + " " + (curRc.Right - curRc.Left) + "x" + (curRc.Bottom - curRc.Top) +
                            "). Take a fresh desktop_screenshot."
                        );
                    }
                }
            }

            // Center-of-pixel image-to-physical conversion (<= 1 px error across 100%, 125%, 150% and negative-origin monitors)
            double relPhysX = (rec.OutputWidth == rec.PhysicalWidth) ? imgX : ((imgX + 0.5) * rec.ScaleX - 0.5);
            double relPhysY = (rec.OutputHeight == rec.PhysicalHeight) ? imgY : ((imgY + 0.5) * rec.ScaleY - 0.5);
            int clampedRelX = Math.Max(0, Math.Min(rec.PhysicalWidth - 1, (int)Math.Round(relPhysX)));
            int clampedRelY = Math.Max(0, Math.Min(rec.PhysicalHeight - 1, (int)Math.Round(relPhysY)));
            screenX = rec.OriginX + clampedRelX;
            screenY = rec.OriginY + clampedRelY;

            // Verify local 25x25 pixel neighborhood around the target did not change since capture
            double patchMad = 0.0;
            double changedFrac = 0.0;
            if (rec.RawRgb24 != null && rec.RawStride > 0)
            {
                const int radius = 12;
                int px0 = Math.Max(0, clampedRelX - radius);
                int py0 = Math.Max(0, clampedRelY - radius);
                int px1 = Math.Min(rec.PhysicalWidth - 1, clampedRelX + radius);
                int py1 = Math.Min(rec.PhysicalHeight - 1, clampedRelY + radius);
                int pw = Math.Max(1, px1 - px0 + 1);
                int ph = Math.Max(1, py1 - py0 + 1);

                bool usePrint = captureHwnd != IntPtr.Zero &&
                    (rec.CaptureEngine == "gdi_printwindow" || (_overlayForm != null && _overlayForm.ShowPointerInRecordings));
                using (Bitmap livePatch = CapturePatchBitmap(captureHwnd, rec.OriginX + px0, rec.OriginY + py0, pw, ph, usePrint))
                {
                    int liveStride;
                    byte[] liveRgb = ExtractBitmapRgb24(livePatch, out liveStride);
                    if (liveRgb != null)
                    {
                        long totalDiff = 0;
                        int totalPixels = 0;
                        int changedPixels = 0;
                        for (int y = 0; y < ph; y++)
                        {
                            int storedRow = (py0 + y) * rec.RawStride;
                            int liveRow = y * liveStride;
                            for (int x = 0; x < pw; x++)
                            {
                                int sOff = storedRow + (px0 + x) * 3;
                                int lOff = liveRow + x * 3;
                                if (sOff + 2 < rec.RawRgb24.Length && lOff + 2 < liveRgb.Length)
                                {
                                    int db = Math.Abs((int)liveRgb[lOff] - (int)rec.RawRgb24[sOff]);
                                    int dg = Math.Abs((int)liveRgb[lOff + 1] - (int)rec.RawRgb24[sOff + 1]);
                                    int dr = Math.Abs((int)liveRgb[lOff + 2] - (int)rec.RawRgb24[sOff + 2]);
                                    totalDiff += db + dg + dr;
                                    totalPixels++;
                                    if (db > 25 || dg > 25 || dr > 25) changedPixels++;
                                }
                            }
                        }
                        if (totalPixels > 0)
                        {
                            patchMad = (double)totalDiff / (totalPixels * 3.0);
                            changedFrac = (double)changedPixels / totalPixels;
                        }
                    }
                }
                if (patchMad > 12.0 || changedFrac > 0.18)
                {
                    throw new Exception(
                        "[CAPTURE_STALE] Pixels around (" + screenX + "," + screenY + ") changed since capture '" + rec.CaptureId +
                        "' (patchMad=" + Math.Round(patchMad, 1) + ", changedPct=" + Math.Round(changedFrac * 100.0, 1) + "%). Take a fresh desktop_screenshot before acting."
                    );
                }
            }

            meta = new Dictionary<string, object>
            {
                { "captureId", rec.CaptureId },
                { "imageX", imgX },
                { "imageY", imgY },
                { "x", screenX },
                { "y", screenY },
                { "originX", rec.OriginX },
                { "originY", rec.OriginY },
                { "scaleX", rec.ScaleX },
                { "scaleY", rec.ScaleY },
                { "hwnd", rec.TargetHwnd },
                { "patchMad", Math.Round(patchMad, 2) },
                { "patchChangedPct", Math.Round(changedFrac * 100.0, 2) },
                { "ageMs", (long)Math.Max(0, (DateTime.UtcNow - rec.CapturedAtUtc).TotalMilliseconds) }
            };
        }

        private static Dictionary<string, object> HandleResolveCapturePoint(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            string captureId = GetStr(p, "captureId", "");
            double imgX = p.ContainsKey("x") ? Convert.ToDouble(p["x"]) : 0;
            double imgY = p.ContainsKey("y") ? Convert.ToDouble(p["y"]) : 0;
            int sx, sy;
            IntPtr chwnd;
            Dictionary<string, object> meta;
            ResolveCapturePoint(captureId, imgX, imgY, out sx, out sy, out chwnd, out meta);
            meta["ok"] = true;
            return meta;
        }

        private static Bitmap CaptureRegionToBitmap(
            Dictionary<string, object> p,
            out int originX,
            out int originY,
            out int capW,
            out int capH,
            out string targetKey,
            out string captureEngine,
            out long captureMs,
            out IntPtr resolvedTargetHwnd)
        {
            originX = NativeWin32.GetSystemMetrics(NativeWin32.SM_XVIRTUALSCREEN);
            originY = NativeWin32.GetSystemMetrics(NativeWin32.SM_YVIRTUALSCREEN);
            capW = NativeWin32.GetSystemMetrics(NativeWin32.SM_CXVIRTUALSCREEN);
            capH = NativeWin32.GetSystemMetrics(NativeWin32.SM_CYVIRTUALSCREEN);
            targetKey = "screen";
            resolvedTargetHwnd = IntPtr.Zero;

            IntPtr targetHwnd = IntPtr.Zero;
            NativeWin32.RECT targetExtRc = new NativeWin32.RECT();
            if (p.ContainsKey("hwnd") || p.ContainsKey("titleContains") || p.ContainsKey("processName") || GetBool(p, "activeWindowOnly", false))
            {
                targetHwnd = ResolveTargetHwnd(p);
                resolvedTargetHwnd = targetHwnd;
                if (targetHwnd != IntPtr.Zero)
                {
                    if (NativeWin32.GetAccurateWindowRect(targetHwnd, out targetExtRc) && targetExtRc.Right > targetExtRc.Left && targetExtRc.Bottom > targetExtRc.Top)
                    {
                        originX = targetExtRc.Left;
                        originY = targetExtRc.Top;
                        capW = targetExtRc.Right - targetExtRc.Left;
                        capH = targetExtRc.Bottom - targetExtRc.Top;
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
                resolvedTargetHwnd = ResolveWindowAtPoint(originX + (capW / 2), originY + (capH / 2));
            }
            else
            {
                resolvedTargetHwnd = NativeWin32.GetForegroundWindow();
            }

            Stopwatch capSw = Stopwatch.StartNew();
            Bitmap rawBmp = null;
            try
            {
                bool capturedByPrint = false;
                bool strictWindowOnly = GetBool(p, "strictWindowOnly", false);
                if (targetHwnd != IntPtr.Zero && (GetBool(p, "backgroundCapture", false) || strictWindowOnly))
                {
                    NativeWin32.RECT printExt;
                    Bitmap croppedWin = CaptureWindowCroppedToDwm(targetHwnd, out printExt);
                    if (croppedWin != null)
                    {
                        rawBmp = croppedWin;
                        originX = printExt.Left;
                        originY = printExt.Top;
                        capW = rawBmp.Width;
                        capH = rawBmp.Height;
                        capturedByPrint = true;
                    }
                }
                if (!capturedByPrint)
                {
                    if (strictWindowOnly)
                    {
                        throw new Exception("[WINDOW_ONLY_CAPTURE_FAILED] PrintWindow could not capture safe target hwnd=" + targetHwnd.ToInt64() + "; refusing desktop BitBlt fallback while a sensitive window is visible.");
                    }
                    rawBmp = new Bitmap(Math.Max(1, capW), Math.Max(1, capH), PixelFormat.Format24bppRgb);
                    using (Graphics g = Graphics.FromImage(rawBmp))
                    {
                        g.CopyFromScreen(originX, originY, 0, 0, new System.Drawing.Size(capW, capH), CopyPixelOperation.SourceCopy);
                    }
                }
                capSw.Stop();
                captureEngine = capturedByPrint ? "gdi_printwindow" : "gdi_bitblt";
                captureMs = capSw.ElapsedMilliseconds;
                return rawBmp;
            }
            catch
            {
                if (rawBmp != null) rawBmp.Dispose();
                throw;
            }
        }

        private static Dictionary<string, object> HandleScreenshot(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            Stopwatch sw = Stopwatch.StartNew();
            int originX;
            int originY;
            int capW;
            int capH;
            string targetKey;
            string captureEngine;
            long captureMs;
            IntPtr capturedTargetHwnd;
            Bitmap rawBmp = CaptureRegionToBitmap(p, out originX, out originY, out capW, out capH, out targetKey, out captureEngine, out captureMs, out capturedTargetHwnd);
            bool isWindowCapture = targetKey.StartsWith("hwnd_", StringComparison.Ordinal) && capturedTargetHwnd != IntPtr.Zero;
            NativeWin32.RECT winRectAtCapture = new NativeWin32.RECT();
            bool hasWinRect = isWindowCapture && NativeWin32.GetAccurateWindowRect(capturedTargetHwnd, out winRectAtCapture);
            try
            {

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

                // Store clean un-annotated physical pixels for captureId staleness verification BEFORE SoM marks are drawn!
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
                int outW = workBmp.Width > maxWidth ? maxWidth : workBmp.Width;
                int outH = workBmp.Width > maxWidth ? Math.Max(1, (int)Math.Round((double)workBmp.Height * maxWidth / workBmp.Width)) : workBmp.Height;

                string captureId = StoreCaptureRecord(
                    isWindowCapture ? capturedTargetHwnd : IntPtr.Zero,
                    winRectAtCapture,
                    hasWinRect,
                    originX,
                    originY,
                    capW,
                    capH,
                    outW,
                    outH,
                    captureEngine,
                    workBmp
                );

                if (GetBool(p, "annotateSom", false))
                {
                    DrawSetOfMarks(workBmp, originX, originY);
                }

                Bitmap finalBmp = workBmp;
                if (workBmp.Width > maxWidth)
                {
                    Bitmap scaled = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
                    using (Graphics gs = Graphics.FromImage(scaled))
                    {
                        gs.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        gs.DrawImage(workBmp, 0, 0, outW, outH);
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

                outW = finalBmp.Width;
                outH = finalBmp.Height;
                if (finalBmp != workBmp) finalBmp.Dispose();
                if (workBmp != rawBmp) workBmp.Dispose();

                sw.Stop();
                Dictionary<string, object> shotRes = new Dictionary<string, object>
                {
                    { "captureId", captureId },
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
                    { "captureEngine", captureEngine },
                    { "captureMs", captureMs },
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
                if (hasWinRect)
                {
                    shotRes["hwnd"] = capturedTargetHwnd.ToInt64();
                    shotRes["windowBounds"] = new Dictionary<string, object>
                    {
                        { "x", winRectAtCapture.Left },
                        { "y", winRectAtCapture.Top },
                        { "width", winRectAtCapture.Right - winRectAtCapture.Left },
                        { "height", winRectAtCapture.Bottom - winRectAtCapture.Top },
                        { "boundsSource", "DWMWA_EXTENDED_FRAME_BOUNDS" }
                    };
                }
                return shotRes;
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
            else if (p.ContainsKey("x") && p.ContainsKey("y") || (p.ContainsKey("fromX") && p.ContainsKey("toX")))
            {
                shapes.Add(new AnnotationShape
                {
                    Kind = GetStr(p, "kind", p.ContainsKey("fromX") ? "arrow" : "ring"),
                    X = GetInt(p, "x", GetInt(p, "toX", 0)),
                    Y = GetInt(p, "y", GetInt(p, "toY", 0)),
                    FromX = GetInt(p, "fromX", 0),
                    FromY = GetInt(p, "fromY", 0),
                    ToX = GetInt(p, "toX", 0),
                    ToY = GetInt(p, "toY", 0),
                    Width = GetInt(p, "width", 48),
                    Height = GetInt(p, "height", 48),
                    Label = GetStr(p, "label", ""),
                    Color = Color.FromArgb(255, 34, 211, 238)
                });
            }

            if (p.ContainsKey("shapes") && p["shapes"] is ArrayList)
            {
                ArrayList rawShapes = (ArrayList)p["shapes"];
                int limit = Math.Min(16, rawShapes.Count);
                for (int i = 0; i < limit; i++)
                {
                    Dictionary<string, object> sh = rawShapes[i] as Dictionary<string, object>;
                    if (sh == null) continue;
                    string shKind = GetStr(sh, "kind", "ring");
                    shapes.Add(new AnnotationShape
                    {
                        Kind = shKind,
                        X = GetInt(sh, "x", GetInt(sh, "toX", 0)),
                        Y = GetInt(sh, "y", GetInt(sh, "toY", 0)),
                        FromX = GetInt(sh, "fromX", 0),
                        FromY = GetInt(sh, "fromY", 0),
                        ToX = GetInt(sh, "toX", 0),
                        ToY = GetInt(sh, "toY", 0),
                        Width = GetInt(sh, "width", 48),
                        Height = GetInt(sh, "height", 48),
                        Label = GetStr(sh, "label", ""),
                        Color = Color.FromArgb(255, 34, 211, 238)
                    });
                }
            }

            if (shapes.Count == 0)
            {
                shapes.Add(new AnnotationShape { Kind = "banner", Label = "DI Dive Overlay Active", Color = Color.FromArgb(255, 34, 211, 238) });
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

        private static byte[] ReadStreamToBytes(Stream stream)
        {
            if (stream == null) return null;
            if (stream.CanSeek)
            {
                try { stream.Position = 0; } catch { }
            }
            using (MemoryStream ms = new MemoryStream())
            {
                byte[] buf = new byte[8192];
                int read;
                while ((read = stream.Read(buf, 0, buf.Length)) > 0)
                {
                    ms.Write(buf, 0, read);
                }
                return ms.ToArray();
            }
        }

        private static System.Windows.Forms.IDataObject GetClipboardDataObjectWithRetry()
        {
            Exception lastEx = null;
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try
                {
                    return System.Windows.Forms.Clipboard.GetDataObject();
                }
                catch (ExternalException ex)
                {
                    lastEx = ex;
                    Thread.Sleep(25);
                }
            }
            if (lastEx != null) throw lastEx;
            return null;
        }

        private static void AdvanceMatchingSnapshotSequences(uint seqBefore, uint seqAfter)
        {
            foreach (ClipboardSnapshot snap in _clipboardSnapshots.Values)
            {
                if (snap != null && snap.ExpectedSequenceNumber == seqBefore)
                {
                    snap.ExpectedSequenceNumber = seqAfter;
                }
            }
        }

        private static ClipboardSnapshot CaptureClipboardSnapshotOnSta()
        {
            uint seq = NativeWin32.GetClipboardSequenceNumber();
            System.Windows.Forms.IDataObject dataObj = GetClipboardDataObjectWithRetry();

            ClipboardSnapshot snap = new ClipboardSnapshot
            {
                SnapshotId = "clip_" + Guid.NewGuid().ToString("N").Substring(0, 12),
                SequenceNumber = seq,
                ExpectedSequenceNumber = seq,
                CapturedAtUtc = DateTime.UtcNow
            };

            if (dataObj != null)
            {
                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.UnicodeText, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.UnicodeText, false);
                        if (o is string)
                        {
                            snap.UnicodeText = (string)o;
                            snap.HasUnicodeText = true;
                            snap.Formats.Add("UnicodeText");
                        }
                    }
                }
                catch { }

                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.Text, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.Text, false);
                        if (o is string)
                        {
                            snap.AnsiText = (string)o;
                            snap.HasAnsiText = true;
                            snap.Formats.Add("Text");
                        }
                    }
                }
                catch { }

                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.Html, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.Html, false);
                        if (o is string)
                        {
                            snap.HtmlText = (string)o;
                            snap.HasHtml = true;
                            snap.Formats.Add("Html");
                        }
                        else if (o is Stream)
                        {
                            snap.HtmlBytes = ReadStreamToBytes((Stream)o);
                            if (snap.HtmlBytes != null && snap.HtmlBytes.Length > 0)
                            {
                                snap.HasHtml = true;
                                snap.Formats.Add("Html");
                            }
                        }
                    }
                }
                catch { }

                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.Rtf, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.Rtf, false);
                        if (o is string)
                        {
                            snap.RtfText = (string)o;
                            snap.HasRtf = true;
                            snap.Formats.Add("Rtf");
                        }
                        else if (o is Stream)
                        {
                            snap.RtfBytes = ReadStreamToBytes((Stream)o);
                            if (snap.RtfBytes != null && snap.RtfBytes.Length > 0)
                            {
                                snap.HasRtf = true;
                                snap.Formats.Add("Rtf");
                            }
                        }
                    }
                }
                catch { }

                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.FileDrop, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.FileDrop, false);
                        string[] files = o as string[];
                        if (files != null && files.Length > 0)
                        {
                            snap.FileDrop = (string[])files.Clone();
                            snap.HasFileDrop = true;
                            snap.Formats.Add("FileDrop");
                        }
                    }
                }
                catch { }

                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.Bitmap, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.Bitmap, false);
                        Image img = o as Image;
                        if (img != null)
                        {
                            using (MemoryStream ms = new MemoryStream())
                            {
                                img.Save(ms, ImageFormat.Png);
                                snap.BitmapPngBytes = ms.ToArray();
                                snap.HasBitmap = snap.BitmapPngBytes.Length > 0;
                                if (snap.HasBitmap) snap.Formats.Add("Bitmap");
                            }
                        }
                    }
                }
                catch { }

                try
                {
                    if (dataObj.GetDataPresent(System.Windows.Forms.DataFormats.Dib, false))
                    {
                        object o = dataObj.GetData(System.Windows.Forms.DataFormats.Dib, false);
                        if (o is Stream)
                        {
                            snap.DibBytes = ReadStreamToBytes((Stream)o);
                            if (snap.DibBytes != null && snap.DibBytes.Length > 0)
                            {
                                snap.HasDib = true;
                                snap.Formats.Add("Dib");
                            }
                        }
                        else if (o is byte[])
                        {
                            byte[] raw = (byte[])o;
                            if (raw.Length > 0)
                            {
                                snap.DibBytes = (byte[])raw.Clone();
                                snap.HasDib = true;
                                snap.Formats.Add("Dib");
                            }
                        }
                    }
                }
                catch { }
            }

            if (!snap.HasBitmap && !snap.HasDib)
            {
                try
                {
                    if (System.Windows.Forms.Clipboard.ContainsImage())
                    {
                        using (Image img = System.Windows.Forms.Clipboard.GetImage())
                        {
                            if (img != null)
                            {
                                using (MemoryStream ms = new MemoryStream())
                                {
                                    img.Save(ms, ImageFormat.Png);
                                    snap.BitmapPngBytes = ms.ToArray();
                                    snap.HasBitmap = snap.BitmapPngBytes.Length > 0;
                                    if (snap.HasBitmap) snap.Formats.Add("Bitmap");
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            snap.HadData = snap.Formats.Count > 0;

            _clipboardSnapshots[snap.SnapshotId] = snap;
            _clipboardSnapshotOrder.Add(snap.SnapshotId);
            _lastClipboardSnapshotId = snap.SnapshotId;
            while (_clipboardSnapshotOrder.Count > MaxClipboardSnapshots)
            {
                string evictId = _clipboardSnapshotOrder[0];
                _clipboardSnapshotOrder.RemoveAt(0);
                _clipboardSnapshots.Remove(evictId);
            }
            return snap;
        }

        private static List<string> RestoreClipboardSnapshotOnSta(ClipboardSnapshot snap)
        {
            List<string> restoredFormats = new List<string>();
            if (!snap.HadData)
            {
                System.Windows.Forms.Clipboard.Clear();
                return restoredFormats;
            }

            System.Windows.Forms.DataObject restoreObj = new System.Windows.Forms.DataObject();
            List<IDisposable> disposables = new List<IDisposable>();
            try
            {
                if (snap.HasUnicodeText && snap.UnicodeText != null)
                {
                    restoreObj.SetData(System.Windows.Forms.DataFormats.UnicodeText, false, snap.UnicodeText);
                    restoredFormats.Add("UnicodeText");
                }
                if (snap.HasAnsiText && snap.AnsiText != null)
                {
                    restoreObj.SetData(System.Windows.Forms.DataFormats.Text, false, snap.AnsiText);
                    restoredFormats.Add("Text");
                }
                if (snap.HasHtml)
                {
                    if (snap.HtmlText != null)
                    {
                        restoreObj.SetData(System.Windows.Forms.DataFormats.Html, false, snap.HtmlText);
                        restoredFormats.Add("Html");
                    }
                    else if (snap.HtmlBytes != null && snap.HtmlBytes.Length > 0)
                    {
                        MemoryStream hms = new MemoryStream(snap.HtmlBytes);
                        disposables.Add(hms);
                        restoreObj.SetData(System.Windows.Forms.DataFormats.Html, false, hms);
                        restoredFormats.Add("Html");
                    }
                }
                if (snap.HasRtf)
                {
                    if (snap.RtfText != null)
                    {
                        restoreObj.SetData(System.Windows.Forms.DataFormats.Rtf, false, snap.RtfText);
                        restoredFormats.Add("Rtf");
                    }
                    else if (snap.RtfBytes != null && snap.RtfBytes.Length > 0)
                    {
                        MemoryStream rms = new MemoryStream(snap.RtfBytes);
                        disposables.Add(rms);
                        restoreObj.SetData(System.Windows.Forms.DataFormats.Rtf, false, rms);
                        restoredFormats.Add("Rtf");
                    }
                }
                if (snap.HasFileDrop && snap.FileDrop != null && snap.FileDrop.Length > 0)
                {
                    restoreObj.SetData(System.Windows.Forms.DataFormats.FileDrop, false, (string[])snap.FileDrop.Clone());
                    restoredFormats.Add("FileDrop");
                }
                if (snap.HasBitmap && snap.BitmapPngBytes != null && snap.BitmapPngBytes.Length > 0)
                {
                    using (MemoryStream bms = new MemoryStream(snap.BitmapPngBytes))
                    using (Image tmpImg = Image.FromStream(bms))
                    {
                        Bitmap bmpClone = new Bitmap(tmpImg);
                        disposables.Add(bmpClone);
                        restoreObj.SetData(System.Windows.Forms.DataFormats.Bitmap, false, bmpClone);
                        restoredFormats.Add("Bitmap");
                    }
                }
                if (snap.HasDib && snap.DibBytes != null && snap.DibBytes.Length > 0)
                {
                    MemoryStream dms = new MemoryStream(snap.DibBytes);
                    disposables.Add(dms);
                    restoreObj.SetData(System.Windows.Forms.DataFormats.Dib, false, dms);
                    restoredFormats.Add("Dib");
                }

                if (restoredFormats.Count > 0)
                {
                    System.Windows.Forms.Clipboard.SetDataObject(restoreObj, true, 5, 50);
                }
                else
                {
                    System.Windows.Forms.Clipboard.Clear();
                }
            }
            finally
            {
                for (int i = 0; i < disposables.Count; i++)
                {
                    try { disposables[i].Dispose(); } catch { }
                }
            }
            return restoredFormats;
        }

        private static Dictionary<string, object> HandleClipboard(Dictionary<string, object> p)
        {
            string action = GetStr(p, "action", "get").ToLowerInvariant();
            Dictionary<string, object> result = null;
            Exception capEx = null;
            _hotkeyWindow.Invoke(new Action(delegate
            {
                try
                {
                    if (action == "set")
                    {
                        EnsureNotPaused();
                        uint seqBefore = NativeWin32.GetClipboardSequenceNumber();
                        string val = GetStr(p, "text", "");
                        if (string.IsNullOrEmpty(val)) System.Windows.Forms.Clipboard.Clear();
                        else System.Windows.Forms.Clipboard.SetText(val, System.Windows.Forms.TextDataFormat.UnicodeText);
                        uint seqAfter = NativeWin32.GetClipboardSequenceNumber();
                        AdvanceMatchingSnapshotSequences(seqBefore, seqAfter);
                        result = new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "action", "set" },
                            { "text", val },
                            { "length", val.Length },
                            { "previousSequenceNumber", (long)seqBefore },
                            { "sequenceNumber", (long)seqAfter }
                        };
                    }
                    else if (action == "clear")
                    {
                        EnsureNotPaused();
                        uint seqBefore = NativeWin32.GetClipboardSequenceNumber();
                        System.Windows.Forms.Clipboard.Clear();
                        uint seqAfter = NativeWin32.GetClipboardSequenceNumber();
                        AdvanceMatchingSnapshotSequences(seqBefore, seqAfter);
                        result = new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "action", "clear" },
                            { "text", "" },
                            { "length", 0 },
                            { "previousSequenceNumber", (long)seqBefore },
                            { "sequenceNumber", (long)seqAfter }
                        };
                    }
                    else if (action == "snapshot")
                    {
                        ClipboardSnapshot snap = CaptureClipboardSnapshotOnSta();
                        string textPreview = snap.HasUnicodeText
                            ? (snap.UnicodeText ?? "")
                            : (snap.HasAnsiText ? (snap.AnsiText ?? "") : "");
                        result = new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "action", "snapshot" },
                            { "snapshotId", snap.SnapshotId },
                            { "sequenceNumber", (long)snap.SequenceNumber },
                            { "formats", snap.Formats },
                            { "formatCount", snap.Formats.Count },
                            { "hadData", snap.HadData },
                            { "isEmpty", !snap.HadData },
                            { "hasText", snap.HasUnicodeText || snap.HasAnsiText },
                            { "hasHtml", snap.HasHtml },
                            { "hasRtf", snap.HasRtf },
                            { "hasFileDrop", snap.HasFileDrop },
                            { "hasImage", snap.HasBitmap || snap.HasDib },
                            { "text", textPreview },
                            { "length", textPreview.Length }
                        };
                    }
                    else if (action == "restore_snapshot" || action == "restore")
                    {
                        EnsureNotKillSwitched();
                        string snapshotId = GetStr(p, "snapshotId", "");
                        if (string.IsNullOrWhiteSpace(snapshotId)) snapshotId = _lastClipboardSnapshotId;
                        uint currentSeq = NativeWin32.GetClipboardSequenceNumber();

                        ClipboardSnapshot snap;
                        if (string.IsNullOrWhiteSpace(snapshotId) || !_clipboardSnapshots.TryGetValue(snapshotId, out snap) || snap == null)
                        {
                            result = new Dictionary<string, object>
                            {
                                { "ok", false },
                                { "action", action },
                                { "snapshotId", snapshotId ?? "" },
                                { "restored", false },
                                { "skipped", true },
                                { "reason", "snapshot_not_found" },
                                { "currentSequenceNumber", (long)currentSeq },
                                { "formatsRestored", new List<string>() }
                            };
                            return;
                        }

                        bool forceRestore = GetBool(p, "force", false);
                        bool hasExplicitExpected = p.ContainsKey("expectedSequenceNumber") && p["expectedSequenceNumber"] != null;
                        bool hasExplicitSeq = p.ContainsKey("sequenceNumber") && p["sequenceNumber"] != null;
                        long explicitExpected = hasExplicitExpected ? GetLong(p, "expectedSequenceNumber", -1) : -1;
                        long explicitSeq = hasExplicitSeq ? GetLong(p, "sequenceNumber", -1) : -1;

                        bool sequenceMatches;
                        long checkedExpectedSeq = (long)snap.ExpectedSequenceNumber;
                        if (forceRestore)
                        {
                            sequenceMatches = true;
                        }
                        else if (hasExplicitExpected && explicitExpected >= 0)
                        {
                            checkedExpectedSeq = explicitExpected;
                            sequenceMatches = ((long)currentSeq == explicitExpected);
                        }
                        else if (hasExplicitSeq && explicitSeq >= 0)
                        {
                            sequenceMatches = ((long)currentSeq == explicitSeq) ||
                                (explicitSeq == (long)snap.SequenceNumber && currentSeq == snap.ExpectedSequenceNumber);
                        }
                        else
                        {
                            sequenceMatches = (currentSeq == snap.ExpectedSequenceNumber) || (currentSeq == snap.SequenceNumber);
                        }

                        if (!sequenceMatches)
                        {
                            result = new Dictionary<string, object>
                            {
                                { "ok", true },
                                { "action", action },
                                { "snapshotId", snap.SnapshotId },
                                { "restored", false },
                                { "skipped", true },
                                { "reason", "clipboard_modified_by_user" },
                                { "snapshotSequenceNumber", (long)snap.SequenceNumber },
                                { "expectedSequenceNumber", checkedExpectedSeq },
                                { "currentSequenceNumber", (long)currentSeq },
                                { "formatsRestored", new List<string>() }
                            };
                            return;
                        }

                        List<string> restoredFormats = RestoreClipboardSnapshotOnSta(snap);
                        uint afterRestoreSeq = NativeWin32.GetClipboardSequenceNumber();
                        bool keepSnapshot = GetBool(p, "keep", false);
                        if (!keepSnapshot)
                        {
                            _clipboardSnapshots.Remove(snap.SnapshotId);
                            _clipboardSnapshotOrder.Remove(snap.SnapshotId);
                            if (_lastClipboardSnapshotId == snap.SnapshotId)
                            {
                                _lastClipboardSnapshotId = _clipboardSnapshotOrder.Count > 0
                                    ? _clipboardSnapshotOrder[_clipboardSnapshotOrder.Count - 1]
                                    : "";
                            }
                        }
                        else
                        {
                            snap.ExpectedSequenceNumber = afterRestoreSeq;
                        }

                        result = new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "action", action },
                            { "snapshotId", snap.SnapshotId },
                            { "restored", true },
                            { "skipped", false },
                            { "hadData", snap.HadData },
                            { "snapshotSequenceNumber", (long)snap.SequenceNumber },
                            { "expectedSequenceNumber", checkedExpectedSeq },
                            { "previousSequenceNumber", (long)currentSeq },
                            { "sequenceNumber", (long)afterRestoreSeq },
                            { "formatsRestored", restoredFormats },
                            { "formatCount", restoredFormats.Count }
                        };
                    }
                    else
                    {
                        uint seq = NativeWin32.GetClipboardSequenceNumber();
                        string resultText = System.Windows.Forms.Clipboard.ContainsText()
                            ? System.Windows.Forms.Clipboard.GetText(System.Windows.Forms.TextDataFormat.UnicodeText)
                            : "";
                        result = new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "action", action },
                            { "text", resultText },
                            { "length", resultText.Length },
                            { "sequenceNumber", (long)seq }
                        };
                    }
                }
                catch (Exception ex) { capEx = ex; }
            }));
            if (capEx != null) throw capEx;
            return result;
        }

        private static string ResolveStateDir()
        {
            string dir = Path.GetDirectoryName(ResolveSafetyStatePath());
            if (string.IsNullOrWhiteSpace(dir))
            {
                string primaryState = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".di-dive");
                string legacyState = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".di-drive");
                dir = (!Directory.Exists(primaryState) && Directory.Exists(legacyState)) ? legacyState : primaryState;
            }
            return dir;
        }

        private static void WriteMono16kWav(string path, short[] samples)
        {
            string dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
            int sampleCount = samples != null ? samples.Length : 0;
            uint dataBytes = (uint)(sampleCount * 2);
            const uint sampleRate = 16000;
            const ushort channels = 1;
            const ushort bitsPerSample = 16;
            const ushort blockAlign = (ushort)(channels * (bitsPerSample / 8));
            const uint byteRate = sampleRate * blockAlign;

            using (FileStream fs = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None))
            using (BinaryWriter bw = new BinaryWriter(fs))
            {
                bw.Write(Encoding.ASCII.GetBytes("RIFF"));
                bw.Write((uint)(36u + dataBytes));
                bw.Write(Encoding.ASCII.GetBytes("WAVE"));
                bw.Write(Encoding.ASCII.GetBytes("fmt "));
                bw.Write((uint)16u);
                bw.Write((ushort)1);
                bw.Write(channels);
                bw.Write(sampleRate);
                bw.Write(byteRate);
                bw.Write(blockAlign);
                bw.Write(bitsPerSample);
                bw.Write(Encoding.ASCII.GetBytes("data"));
                bw.Write(dataBytes);
                for (int i = 0; i < sampleCount; i++)
                {
                    bw.Write(samples[i]);
                }
            }
        }

        private static Dictionary<string, object> HandleCaptureSystemAudio(Dictionary<string, object> p)
        {
            EnsureNotPaused();
            double durationSec = GetDouble(p, "durationSec", 10.0);
            if (durationSec < 1.0) durationSec = 1.0;
            if (durationSec > 60.0) durationSec = 60.0;
            long targetMs = (long)Math.Round(durationSec * 1000.0);

            string outputPath = GetStr(p, "outputPath", "");
            if (string.IsNullOrWhiteSpace(outputPath))
            {
                string stamp = DateTime.UtcNow.ToString("yyyyMMdd_HHmmss_fff");
                outputPath = Path.Combine(ResolveStateDir(), "voice", "loopback_" + stamp + ".wav");
            }

            object enumObj = null;
            WasapiInterop.IMMDeviceEnumerator enumerator = null;
            WasapiInterop.IMMDevice device = null;
            object audioClientObj = null;
            WasapiInterop.IAudioClient audioClient = null;
            object captureClientObj = null;
            WasapiInterop.IAudioCaptureClient captureClient = null;
            IntPtr pFormat = IntPtr.Zero;
            bool started = false;
            bool abortedByKillSwitch = false;
            int captureErrorHr = 0;
            string captureStatus = "ok";
            string captureErrorDetail = "";
            long capturedFrames = 0;
            long requestedDurationMs = targetMs;
            long actualDurationMs = 0;

            int srcSampleRate = 48000;
            int srcChannels = 2;
            int srcBitsPerSample = 32;
            int srcBlockAlign = 8;
            bool isFloat = true;
            bool isPcm = false;
            List<float> monoSrc = new List<float>();

            try
            {
                Type enumType = Type.GetTypeFromCLSID(WasapiInterop.CLSID_MMDeviceEnumerator, true);
                enumObj = Activator.CreateInstance(enumType);
                enumerator = (WasapiInterop.IMMDeviceEnumerator)enumObj;

                int hr = enumerator.GetDefaultAudioEndpoint(WasapiInterop.eRender, WasapiInterop.eConsole, out device);
                if (hr < 0 || device == null)
                {
                    throw new Exception(string.Format("WASAPI GetDefaultAudioEndpoint failed (HRESULT 0x{0:X8}).", hr));
                }

                Guid iidAudioClient = WasapiInterop.IID_IAudioClient;
                hr = device.Activate(ref iidAudioClient, WasapiInterop.CLSCTX_ALL, IntPtr.Zero, out audioClientObj);
                if (hr < 0 || audioClientObj == null)
                {
                    throw new Exception(string.Format("WASAPI IMMDevice.Activate(IAudioClient) failed (HRESULT 0x{0:X8}).", hr));
                }
                audioClient = (WasapiInterop.IAudioClient)audioClientObj;

                hr = audioClient.GetMixFormat(out pFormat);
                if (hr < 0 || pFormat == IntPtr.Zero)
                {
                    throw new Exception(string.Format("WASAPI GetMixFormat failed (HRESULT 0x{0:X8}).", hr));
                }

                byte[] fmtBytes = new byte[40];
                Marshal.Copy(pFormat, fmtBytes, 0, 18);
                ushort wFormatTag = BitConverter.ToUInt16(fmtBytes, 0);
                srcChannels = BitConverter.ToUInt16(fmtBytes, 2);
                srcSampleRate = (int)BitConverter.ToUInt32(fmtBytes, 4);
                srcBlockAlign = BitConverter.ToUInt16(fmtBytes, 12);
                srcBitsPerSample = BitConverter.ToUInt16(fmtBytes, 14);
                ushort cbSize = BitConverter.ToUInt16(fmtBytes, 16);

                if (wFormatTag == WasapiInterop.WAVE_FORMAT_IEEE_FLOAT)
                {
                    isFloat = true;
                    isPcm = false;
                }
                else if (wFormatTag == WasapiInterop.WAVE_FORMAT_PCM)
                {
                    isFloat = false;
                    isPcm = true;
                }
                else if (wFormatTag == WasapiInterop.WAVE_FORMAT_EXTENSIBLE && cbSize >= 22)
                {
                    Marshal.Copy(pFormat, fmtBytes, 0, 40);
                    byte[] subGuidBytes = new byte[16];
                    Array.Copy(fmtBytes, 24, subGuidBytes, 0, 16);
                    Guid subFormat = new Guid(subGuidBytes);
                    if (subFormat == WasapiInterop.KSDATAFORMAT_SUBTYPE_IEEE_FLOAT)
                    {
                        isFloat = true;
                        isPcm = false;
                    }
                    else if (subFormat == WasapiInterop.KSDATAFORMAT_SUBTYPE_PCM)
                    {
                        isFloat = false;
                        isPcm = true;
                    }
                    else
                    {
                        throw new Exception("Unsupported WASAPI extensible mix subformat: " + subFormat.ToString());
                    }
                }
                else
                {
                    throw new Exception(string.Format("Unsupported WASAPI mix format tag: 0x{0:X4}", wFormatTag));
                }

                if (srcChannels <= 0 || srcSampleRate <= 0 || srcBlockAlign <= 0)
                {
                    throw new Exception("Invalid WASAPI mix format parameters.");
                }
                if (isFloat && srcBitsPerSample != 32)
                {
                    throw new Exception("Unsupported IEEE float bit depth: " + srcBitsPerSample);
                }
                if (isPcm && srcBitsPerSample != 16 && srcBitsPerSample != 24 && srcBitsPerSample != 32)
                {
                    throw new Exception("Unsupported PCM bit depth: " + srcBitsPerSample);
                }

                long hnsBufferDuration = 10000000L; // 1.0 second buffer
                hr = audioClient.Initialize(
                    WasapiInterop.AUDCLNT_SHAREMODE_SHARED,
                    WasapiInterop.AUDCLNT_STREAMFLAGS_LOOPBACK,
                    hnsBufferDuration,
                    0,
                    pFormat,
                    IntPtr.Zero);
                if (hr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED)
                {
                    captureErrorHr = hr;
                    captureStatus = "device_invalidated";
                    captureErrorDetail = string.Format("WASAPI IAudioClient.Initialize(loopback) device invalidated (HRESULT 0x{0:X8}).", hr);
                }
                else if (hr < 0)
                {
                    throw new Exception(string.Format("WASAPI IAudioClient.Initialize(loopback) failed (HRESULT 0x{0:X8}).", hr));
                }

                if (captureErrorHr == 0)
                {
                    Guid iidCapture = WasapiInterop.IID_IAudioCaptureClient;
                    hr = audioClient.GetService(ref iidCapture, out captureClientObj);
                    if (hr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED)
                    {
                        captureErrorHr = hr;
                        captureStatus = "device_invalidated";
                        captureErrorDetail = string.Format("WASAPI GetService(IAudioCaptureClient) device invalidated (HRESULT 0x{0:X8}).", hr);
                    }
                    else if (hr < 0 || captureClientObj == null)
                    {
                        throw new Exception(string.Format("WASAPI GetService(IAudioCaptureClient) failed (HRESULT 0x{0:X8}).", hr));
                    }
                    else
                    {
                        captureClient = (WasapiInterop.IAudioCaptureClient)captureClientObj;
                    }
                }

                if (captureErrorHr == 0)
                {
                    hr = audioClient.Start();
                    if (hr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED)
                    {
                        captureErrorHr = hr;
                        captureStatus = "device_invalidated";
                        captureErrorDetail = string.Format("WASAPI IAudioClient.Start device invalidated (HRESULT 0x{0:X8}).", hr);
                    }
                    else if (hr < 0)
                    {
                        throw new Exception(string.Format("WASAPI IAudioClient.Start failed (HRESULT 0x{0:X8}).", hr));
                    }
                    else
                    {
                        started = true;
                    }
                }

                if (started && captureErrorHr == 0)
                {
                    byte[] packetBuf = new byte[srcBlockAlign * 4096];
                    Stopwatch sw = Stopwatch.StartNew();
                    long lastPacketMs = 0;
                    long lastSafetySyncMs = 0;

                    while (sw.ElapsedMilliseconds < targetMs)
                    {
                        long nowMs = sw.ElapsedMilliseconds;
                        if (nowMs - lastSafetySyncMs >= 50)
                        {
                            SyncSharedSafetyState();
                            lastSafetySyncMs = nowMs;
                        }
                        if (_killSwitchLatched || _paused)
                        {
                            abortedByKillSwitch = true;
                            captureStatus = "aborted_kill_switch";
                            captureErrorDetail = "System audio capture aborted by kill switch or pause.";
                            break;
                        }

                        uint packetLength = 0;
                        hr = captureClient.GetNextPacketSize(out packetLength);
                        if (hr < 0)
                        {
                            captureErrorHr = hr;
                            captureStatus = (hr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED) ? "device_invalidated" : "capture_error";
                            captureErrorDetail = string.Format("WASAPI GetNextPacketSize failed (HRESULT 0x{0:X8}).", hr);
                            break;
                        }

                        bool gotFrames = false;
                        while (packetLength > 0)
                        {
                            if (_killSwitchLatched || _paused)
                            {
                                abortedByKillSwitch = true;
                                captureStatus = "aborted_kill_switch";
                                captureErrorDetail = "System audio capture aborted by kill switch or pause.";
                                break;
                            }
                            IntPtr dataPtr;
                            uint numFramesRead;
                            uint flags;
                            ulong devPos;
                            ulong qpcPos;
                            hr = captureClient.GetBuffer(out dataPtr, out numFramesRead, out flags, out devPos, out qpcPos);
                            if (hr == WasapiInterop.AUDCLNT_S_BUFFER_EMPTY)
                            {
                                break;
                            }
                            if (hr < 0)
                            {
                                captureErrorHr = hr;
                                captureStatus = (hr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED) ? "device_invalidated" : "capture_error";
                                captureErrorDetail = string.Format("WASAPI GetBuffer failed (HRESULT 0x{0:X8}).", hr);
                                break;
                            }
                            try
                            {
                                if (numFramesRead > 0)
                                {
                                    gotFrames = true;
                                    capturedFrames += (long)numFramesRead;
                                    if ((flags & WasapiInterop.AUDCLNT_BUFFERFLAGS_SILENT) != 0 || dataPtr == IntPtr.Zero)
                                    {
                                        for (uint f = 0; f < numFramesRead; f++) monoSrc.Add(0f);
                                    }
                                    else
                                    {
                                        int bytesToCopy = (int)(numFramesRead * (uint)srcBlockAlign);
                                        if (packetBuf.Length < bytesToCopy) packetBuf = new byte[bytesToCopy];
                                        Marshal.Copy(dataPtr, packetBuf, 0, bytesToCopy);

                                        for (uint f = 0; f < numFramesRead; f++)
                                        {
                                            int frameOff = (int)f * srcBlockAlign;
                                            float sum = 0f;
                                            for (int ch = 0; ch < srcChannels; ch++)
                                            {
                                                float s = 0f;
                                                if (isFloat)
                                                {
                                                    s = BitConverter.ToSingle(packetBuf, frameOff + ch * 4);
                                                    if (float.IsNaN(s) || float.IsInfinity(s)) s = 0f;
                                                }
                                                else if (srcBitsPerSample == 16)
                                                {
                                                    s = BitConverter.ToInt16(packetBuf, frameOff + ch * 2) / 32768.0f;
                                                }
                                                else if (srcBitsPerSample == 32)
                                                {
                                                    s = BitConverter.ToInt32(packetBuf, frameOff + ch * 4) / 2147483648.0f;
                                                }
                                                else if (srcBitsPerSample == 24)
                                                {
                                                    int b0 = packetBuf[frameOff + ch * 3];
                                                    int b1 = packetBuf[frameOff + ch * 3 + 1];
                                                    int b2 = (sbyte)packetBuf[frameOff + ch * 3 + 2];
                                                    int v24 = (b2 << 16) | (b1 << 8) | b0;
                                                    s = v24 / 8388608.0f;
                                                }
                                                sum += s;
                                            }
                                            float mono = sum / srcChannels;
                                            if (mono > 1.0f) mono = 1.0f;
                                            else if (mono < -1.0f) mono = -1.0f;
                                            monoSrc.Add(mono);
                                        }
                                    }
                                }
                            }
                            finally
                            {
                                int relHr = captureClient.ReleaseBuffer(numFramesRead);
                                if (relHr < 0 && captureErrorHr == 0)
                                {
                                    captureErrorHr = relHr;
                                    captureStatus = (relHr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED) ? "device_invalidated" : "capture_error";
                                    captureErrorDetail = string.Format("WASAPI ReleaseBuffer failed (HRESULT 0x{0:X8}).", relHr);
                                }
                            }

                            if (captureErrorHr < 0) break;
                            if (sw.ElapsedMilliseconds >= targetMs) break;
                            hr = captureClient.GetNextPacketSize(out packetLength);
                            if (hr < 0)
                            {
                                captureErrorHr = hr;
                                captureStatus = (hr == WasapiInterop.AUDCLNT_E_DEVICE_INVALIDATED) ? "device_invalidated" : "capture_error";
                                captureErrorDetail = string.Format("WASAPI GetNextPacketSize failed (HRESULT 0x{0:X8}).", hr);
                                break;
                            }
                        }

                        if (abortedByKillSwitch || captureErrorHr < 0) break;

                        if (gotFrames)
                        {
                            lastPacketMs = sw.ElapsedMilliseconds;
                        }
                        else
                        {
                            long idleMs = sw.ElapsedMilliseconds - lastPacketMs;
                            if (idleMs >= 120)
                            {
                                int silenceChunkFrames = Math.Max(1, srcSampleRate / 10);
                                for (int s = 0; s < silenceChunkFrames; s++) monoSrc.Add(0f);
                                lastPacketMs += 100;
                            }
                            Thread.Sleep(10);
                        }
                    }
                    sw.Stop();
                    actualDurationMs = sw.ElapsedMilliseconds;
                }
            }
            finally
            {
                if (started && audioClient != null)
                {
                    try { audioClient.Stop(); } catch { }
                }
                if (pFormat != IntPtr.Zero)
                {
                    Marshal.FreeCoTaskMem(pFormat);
                }
                if (captureClient != null)
                {
                    try { Marshal.ReleaseComObject(captureClient); } catch { }
                }
                if (audioClient != null)
                {
                    try { Marshal.ReleaseComObject(audioClient); } catch { }
                }
                if (device != null)
                {
                    try { Marshal.ReleaseComObject(device); } catch { }
                }
                if (enumerator != null)
                {
                    try { Marshal.ReleaseComObject(enumerator); } catch { }
                }
            }

            const int targetRate = 16000;
            int outCount = 0;
            if (monoSrc.Count > 0 && srcSampleRate > 0)
            {
                outCount = (int)Math.Round((double)monoSrc.Count * targetRate / srcSampleRate);
                int maxSamples = (int)Math.Round(durationSec * targetRate);
                if (!abortedByKillSwitch && outCount > maxSamples) outCount = maxSamples;
            }
            short[] pcmOut = new short[outCount];
            double sumSq = 0.0;
            double peak = 0.0;
            for (int i = 0; i < outCount; i++)
            {
                double pos = (double)i * srcSampleRate / targetRate;
                int idx0 = (int)Math.Floor(pos);
                if (idx0 >= monoSrc.Count) idx0 = monoSrc.Count - 1;
                int idx1 = idx0 + 1;
                float frac = (float)(pos - idx0);
                float s0 = monoSrc[idx0];
                float s1 = idx1 < monoSrc.Count ? monoSrc[idx1] : s0;
                float val = s0 + (s1 - s0) * frac;
                if (val > 1.0f) val = 1.0f;
                else if (val < -1.0f) val = -1.0f;
                double absV = Math.Abs(val);
                if (absV > peak) peak = absV;
                sumSq += val * val;
                pcmOut[i] = (short)Math.Round(val * 32767.0f);
            }

            double rms = outCount > 0 ? Math.Sqrt(sumSq / outCount) : 0.0;
            double rmsRounded = Math.Round(rms, 6);
            double peakRounded = Math.Round(peak, 6);
            bool silent = peak < 0.005;

            bool captureOk = (captureErrorHr == 0 && !abortedByKillSwitch);
            bool recoverable = (captureErrorHr < 0);
            long fileBytes = 0;
            if (captureOk || outCount > 0)
            {
                WriteMono16kWav(outputPath, pcmOut);
                fileBytes = new FileInfo(outputPath).Length;
            }
            long durationMs = (long)Math.Round(outCount * 1000.0 / targetRate);

            Dictionary<string, object> audioRes = new Dictionary<string, object>
            {
                { "ok", captureOk },
                { "captureStatus", captureStatus },
                { "captureErrorHr", captureErrorHr },
                { "recoverable", recoverable },
                { "capturedFrames", capturedFrames },
                { "requestedDurationMs", requestedDurationMs },
                { "actualDurationMs", actualDurationMs },
                { "path", outputPath },
                { "durationMs", durationMs },
                { "sampleRate", targetRate },
                { "channels", 1 },
                { "bytes", fileBytes },
                { "rmsLevel", rmsRounded },
                { "peakLevel", peakRounded },
                { "silent", silent },
                { "abortedByKillSwitch", abortedByKillSwitch },
                { "engine", "wasapi_loopback" }
            };
            if (captureErrorHr != 0)
            {
                audioRes["captureErrorHrHex"] = string.Format("0x{0:X8}", captureErrorHr);
            }
            if (!captureOk)
            {
                audioRes["reason"] = captureStatus;
                audioRes["error"] = string.IsNullOrEmpty(captureErrorDetail)
                    ? ("WASAPI loopback capture ended with status: " + captureStatus)
                    : captureErrorDetail;
            }
            return audioRes;
        }

        private static Dictionary<string, object> HandleRequestConfirm(Dictionary<string, object> p)
        {
            bool dryRun = GetBool(p, "dryRun", false);
            if (dryRun)
            {
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "approved", false },
                    { "dryRun", true },
                    { "physicalInputGuardActive", true },
                    { "injectedFlags", new Dictionary<string, object>
                    {
                        { "mouse", 1 },
                        { "mouseLowerIl", 2 },
                        { "keyboard", 16 }
                    }}
                };
            }

            SyncSharedSafetyState();
            if (_killSwitchLatched)
            {
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "approved", false },
                    { "physicalInputVerified", false },
                    { "syntheticRejectedCount", 0 },
                    { "reason", "kill_switch_latched" },
                    { "elapsedMs", 0L }
                };
            }

            string title = GetStr(p, "title", "Confirm Action");
            string detail = GetStr(p, "detail", "Please verify this action with a physical mouse click or Enter key.");
            string riskTier = GetStr(p, "riskTier", "tier_c");
            int timeoutMs = Math.Max(3000, Math.Min(60000, GetInt(p, "timeoutMs", 20000)));

            if (_hotkeyWindow == null || _hotkeyWindow.IsDisposed)
            {
                throw new Exception("UI thread is unavailable for physical confirmation modal.");
            }

            bool approved = false;
            bool physicalInputVerified = false;
            int syntheticRejectedCount = 0;
            string reason = "cancelled";
            long elapsedMs = 0;
            Exception uiEx = null;

            _hotkeyWindow.Invoke(new Action(delegate
            {
                ConfirmHudForm form = null;
                try
                {
                    form = new ConfirmHudForm(title, detail, riskTier, timeoutMs, delegate
                    {
                        SyncSharedSafetyState();
                        return _killSwitchLatched || _paused;
                    });
                    form.ShowDialog();
                    approved = form.Approved;
                    physicalInputVerified = form.PhysicalInputVerified;
                    syntheticRejectedCount = form.SyntheticRejectedCount;
                    reason = form.ResultReason;
                    elapsedMs = form.ElapsedMs;
                }
                catch (Exception ex)
                {
                    uiEx = ex;
                }
                finally
                {
                    if (form != null)
                    {
                        form.UninstallHooks();
                        form.Dispose();
                    }
                }
            }));

            if (uiEx != null) throw uiEx;
            return new Dictionary<string, object>
            {
                { "ok", true },
                { "approved", approved },
                { "physicalInputVerified", physicalInputVerified },
                { "syntheticRejectedCount", syntheticRejectedCount },
                { "reason", reason },
                { "elapsedMs", elapsedMs }
            };
        }

        private static Dictionary<string, object> HandleOcrRegion(Dictionary<string, object> p)
        {
            EnsureNotKillSwitched();
            Stopwatch sw = Stopwatch.StartNew();
            string requestedLanguage = GetStr(p, "language", "").Trim();
            int timeoutMs = Math.Max(3000, Math.Min(30000, GetInt(p, "timeoutMs", 15000)));

            int originX;
            int originY;
            int capW;
            int capH;
            string targetKey;
            string captureEngine;
            long captureMs;
            IntPtr resolvedTargetHwnd;
            Dictionary<string, object> capturedWindow = null;
            string tempPng = Path.Combine(Path.GetTempPath(), "di_drive_ocr_" + Guid.NewGuid().ToString("N") + ".png");

            try
            {
                Bitmap rawBmp = CaptureRegionToBitmap(p, out originX, out originY, out capW, out capH, out targetKey, out captureEngine, out captureMs, out resolvedTargetHwnd);
                try
                {
                    capturedWindow = GetWindowInfo(resolvedTargetHwnd);
                    if (capturedWindow == null)
                    {
                        capturedWindow = GetWindowInfo(NativeWin32.GetForegroundWindow());
                    }
                    if (capturedWindow == null)
                    {
                        capturedWindow = new Dictionary<string, object>
                        {
                            { "hwnd", 0L },
                            { "title", "" },
                            { "processName", "" },
                            { "pid", 0 }
                        };
                    }
                    rawBmp.Save(tempPng, ImageFormat.Png);
                }
                finally
                {
                    rawBmp.Dispose();
                }

                string psScript =
                    "$ErrorActionPreference = 'Stop'\n" +
                    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n" +
                    "Add-Type -AssemblyName System.Runtime.WindowsRuntime\n" +
                    "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]\n" +
                    "function Await($WinRtTask, $ResultType) {\n" +
                    "  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)\n" +
                    "  $netTask = $asTask.Invoke($null, @($WinRtTask))\n" +
                    "  $netTask.Wait(-1) | Out-Null\n" +
                    "  $netTask.Result\n" +
                    "}\n" +
                    "[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null\n" +
                    "[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null\n" +
                    "[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null\n" +
                    "[Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null\n" +
                    "[Windows.Media.Ocr.OcrResult,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null\n" +
                    "[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null\n" +
                    "[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null\n" +
                    "$imgPath = $env:DI_OCR_PATH\n" +
                    "$reqLang = $env:DI_OCR_LANG\n" +
                    "$engine = $null\n" +
                    "if (-not [string]::IsNullOrWhiteSpace($reqLang)) {\n" +
                    "  try {\n" +
                    "    $langObj = [Windows.Globalization.Language]::new($reqLang)\n" +
                    "    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langObj)\n" +
                    "  } catch { $engine = $null }\n" +
                    "}\n" +
                    "if ($engine -eq $null) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }\n" +
                    "if ($engine -eq $null) {\n" +
                    "  $avail = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages\n" +
                    "  if ($avail -ne $null -and $avail.Count -gt 0) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($avail[0]) }\n" +
                    "}\n" +
                    "if ($engine -eq $null) { throw 'No Windows.Media.Ocr language pack is installed.' }\n" +
                    "$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])\n" +
                    "$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])\n" +
                    "$softBmp = $null\n" +
                    "try {\n" +
                    "  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])\n" +
                    "  $softBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])\n" +
                    "  $ocr = Await ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])\n" +
                    "  $lines = @()\n" +
                    "  foreach ($ln in $ocr.Lines) { $lines += [string]$ln.Text }\n" +
                    "  $out = @{ text = [string]$ocr.Text; lines = $lines; language = [string]$engine.RecognizerLanguage.LanguageTag }\n" +
                    "  [Console]::Out.Write(($out | ConvertTo-Json -Compress -Depth 3))\n" +
                    "} finally {\n" +
                    "  if ($softBmp -ne $null) { $softBmp.Dispose() }\n" +
                    "  if ($stream -ne $null) { $stream.Dispose() }\n" +
                    "}\n";

                string encodedCmd = Convert.ToBase64String(Encoding.Unicode.GetBytes(psScript));
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand " + encodedCmd,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = new UTF8Encoding(false),
                    StandardErrorEncoding = new UTF8Encoding(false)
                };
                psi.EnvironmentVariables["DI_OCR_PATH"] = tempPng;
                psi.EnvironmentVariables["DI_OCR_LANG"] = requestedLanguage;

                StringBuilder stdoutSb = new StringBuilder();
                StringBuilder stderrSb = new StringBuilder();
                using (Process proc = new Process())
                {
                    proc.StartInfo = psi;
                    proc.OutputDataReceived += delegate(object sender, DataReceivedEventArgs ev)
                    {
                        if (ev.Data != null) stdoutSb.AppendLine(ev.Data);
                    };
                    proc.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs ev)
                    {
                        if (ev.Data != null) stderrSb.AppendLine(ev.Data);
                    };
                    proc.Start();
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    if (!proc.WaitForExit(timeoutMs))
                    {
                        try { proc.Kill(); } catch { }
                        throw new Exception("Windows WinRT OCR timed out after " + timeoutMs + " ms.");
                    }
                    proc.WaitForExit();
                    if (proc.ExitCode != 0)
                    {
                        string errText = stderrSb.ToString().Trim();
                        throw new Exception("Windows WinRT OCR failed (exit " + proc.ExitCode + "): " + (errText.Length > 300 ? errText.Substring(0, 300) : errText));
                    }
                }

                string rawJson = stdoutSb.ToString().Trim();
                if (string.IsNullOrEmpty(rawJson))
                {
                    throw new Exception("Windows WinRT OCR returned empty output.");
                }
                Dictionary<string, object> parsed = Json.Deserialize<Dictionary<string, object>>(rawJson);
                string ocrText = GetStr(parsed, "text", "");
                string usedLanguage = GetStr(parsed, "language", requestedLanguage);
                List<string> linesList = new List<string>();
                if (parsed != null && parsed.ContainsKey("lines") && parsed["lines"] != null)
                {
                    ArrayList arr = parsed["lines"] as ArrayList;
                    if (arr != null)
                    {
                        foreach (object item in arr)
                        {
                            if (item != null) linesList.Add(item.ToString());
                        }
                    }
                    else if (parsed["lines"] is string)
                    {
                        string singleLine = parsed["lines"].ToString();
                        if (!string.IsNullOrEmpty(singleLine)) linesList.Add(singleLine);
                    }
                }

                sw.Stop();
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "text", ocrText },
                    { "lines", linesList },
                    { "language", usedLanguage },
                    { "elapsedMs", sw.ElapsedMilliseconds },
                    { "engine", "windows_winrt_ocr" },
                    { "captureEngine", captureEngine },
                    { "targetKey", targetKey },
                    { "window", capturedWindow },
                    { "bounds", new Dictionary<string, object>
                    {
                        { "x", originX },
                        { "y", originY },
                        { "width", capW },
                        { "height", capH }
                    }}
                };
            }
            finally
            {
                try
                {
                    if (File.Exists(tempPng)) File.Delete(tempPng);
                }
                catch { }
            }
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

        private static double GetDouble(Dictionary<string, object> d, string k, double def)
        {
            if (d != null && d.ContainsKey(k) && d[k] != null)
            {
                double v;
                if (double.TryParse(d[k].ToString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v)) return v;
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

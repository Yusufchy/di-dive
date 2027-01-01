'use strict';

/**
 * DI Dive v0.8.1 Follow-Up Fixes Regression Suite (Items 1–5):
 *   1. Item 1: Payment/banking titles refuse ONLY the single call (SENSITIVE_WINDOW_BLOCKED, NO global pause);
 *      explicit safe hwnd actions & window-only PrintWindow captures keep working while payment window is in front;
 *      NO full-screen capture while a payment/sensitive window is visible;
 *      password managers & Windows Security/UAC KEEP global pause + HUMAN_RESUME_REQUIRED;
 *      human mouse movement NEVER pauses in no_physical_mouse mode;
 *      Double-Esc is keyboard-hooked, armed only during automation, ignores normal typing & auto-repeat;
 *      MCP agents cannot resume or weaken safety rules.
 *   2. Item 2: Chromium/Electron deep UIA accessibility wake-up + FindAll + auto-CDP command-line discovery.
 *   3. Item 3: desktop_smart_paste returns honest verificationStatus='unverified' (ok: true) on unreadable
 *      Chromium/Electron inputs while still failing PASTE_NOT_VERIFIED on readable Win32/UIA controls.
 *   4. Item 4: Scancode-backed Enter via SendKeyChord + CDP char event + honest foreground verification.
 *   5. Item 5: Human-only "Show pointer in recordings" toggle (WDA_EXCLUDEFROMCAPTURE default vs WDA_NONE),
 *      rejecting MCP agents and unverified HTTP callers with HUMAN_CONTROL_REQUIRED.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DiDriveHub } = require('../src/hub');
const { checkWindowSafety, isGlobalPauseCategory } = require('../src/security');
const { extractDebugPortFromCmdline } = require('../src/cdp-direct');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeNativeMock(onCall) {
  const calls = [];
  let listeners = {};
  return {
    isReady: true,
    calls,
    on(evt, fn) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(fn);
    },
    emit(evt, data) {
      for (const fn of listeners[evt] || []) fn(data);
    },
    stop() {},
    async start() { return true; },
    async call(method, params) {
      calls.push({ method, params });
      if (typeof onCall === 'function') {
        const res = await onCall(method, params);
        if (res !== undefined) return res;
      }
      if (method === 'get_cursor_pos') return { x: 500, y: 500, lastInputTimeMs: 1000, humanMouseEventSeq: 1 };
      if (method === 'get_active_window') return { hwnd: 1001, title: 'Safe Workspace', processName: 'notepad', isForeground: true };
      if (method === 'list_windows') {
        return {
          count: 1,
          windows: [{ hwnd: 1001, title: 'Safe Workspace', processName: 'notepad', isForeground: true, isMinimized: false }]
        };
      }
      if (method === 'clipboard') {
        if (params.action === 'get') return { ok: true, text: 'ORIG' };
        if (params.action === 'set') return { ok: true };
      }
      if (method === 'notify') return { sent: true };
      if (method === 'safety') return { paused: false, killSwitchLatched: false, pauseReason: '', showPointerInRecordings: Boolean(params?.showPointerInRecordings), overlayExcludeFromCapture: !params?.showPointerInRecordings };
      if (method === 'annotate') return { ok: true };
      return { ok: true, method, params };
    }
  };
}

describe('DI Dive v0.8.1 Follow-Up Fixes (Items 1-5)', () => {
  it('Item 1: payment title refuses ONLY that call with ZERO global pause, while allowing explicit safe hwnd actions and window-only captures, and blocking full-screen capture', async () => {
    const dir = makeTmpDir('di-dive-v081-item1-');
    const paymentWin = {
      hwnd: 7777,
      title: 'DIR Stripe billing activation and cutover — Claude',
      processName: 'claude',
      isForeground: true,
      isMinimized: false
    };
    const safeWin = {
      hwnd: 2002,
      title: 'Super app - Play console — Antigravity',
      processName: 'Antigravity',
      isForeground: false,
      isMinimized: false
    };
    const bankWin = {
      hwnd: 8888,
      title: 'Account Summary - Online Banking - Google Chrome',
      processName: 'chrome',
      isForeground: false,
      isMinimized: false
    };

    const native = makeNativeMock(async (method) => {
      if (method === 'get_active_window') return paymentWin;
      if (method === 'list_windows') return { count: 3, windows: [paymentWin, safeWin, bankWin] };
      if (method === 'screenshot') return { ok: true, width: 800, height: 600, captureEngine: 'gdi_printwindow' };
      return undefined;
    });

    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // Check security classification split
      const payCheck = checkWindowSafety(paymentWin);
      assert.equal(payCheck.blocked, true);
      assert.equal(payCheck.category, 'banking_payment');
      assert.equal(payCheck.globalPause, false);
      assert.equal(payCheck.enforcement, 'call_refusal');
      assert.equal(isGlobalPauseCategory('banking_payment'), false);
      assert.equal(isGlobalPauseCategory('password_manager'), true);
      assert.equal(isGlobalPauseCategory('windows_security'), true);

      // 1. Un-targeted click while payment window is foreground -> REFUSED, NO global pause!
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_BLOCKED' && /Sensitive Window Blocked/i.test(err.message)
      );
      assert.equal(hub.paused, false, 'Payment title must NEVER globally pause DI Dive');
      assert.equal(hub.killSwitchLatched, false);
      assert.equal(native.calls.some((c) => c.method === 'click'), false, 'Payment window must NEVER be clicked');

      // 2. Explicit click/type targeting payment or banking HWND -> REFUSED, NO global pause!
      await assert.rejects(
        () => hub.executeTool('desktop_click', { hwnd: 7777, x: 100, y: 100 }),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_BLOCKED'
      );
      await assert.rejects(
        () => hub.executeTool('desktop_type', { hwnd: 8888, text: 'secret' }),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_BLOCKED'
      );
      await assert.rejects(
        () => hub.executeTool('desktop_screenshot', { hwnd: 8888 }),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_BLOCKED'
      );
      assert.equal(hub.paused, false);
      assert.equal(native.calls.some((c) => c.method === 'type_text'), false, 'Banking window must NEVER be typed into');
      assert.equal(native.calls.some((c) => c.method === 'screenshot'), false, 'Banking window must NEVER be captured');

      // 3. Full-screen screenshot while payment window is visible -> REFUSED, NO global pause!
      await assert.rejects(
        () => hub.executeTool('desktop_screenshot', {}),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_BLOCKED'
      );
      assert.equal(hub.paused, false);
      assert.equal(native.calls.some((c) => c.method === 'screenshot'), false, 'Full-screen capture must NEVER run while payment window is visible');

      // 4. Action with explicit safe HWND keeps working EVEN WHILE payment window is in front!
      const clickSafe = await hub.executeTool('desktop_click', { hwnd: 2002, x: 300, y: 300 });
      assert.equal(clickSafe.ok, true);
      assert.equal(hub.paused, false);

      // 5. Window-only screenshot of explicit safe HWND keeps working via strict PrintWindow!
      const shotSafe = await hub.executeTool('desktop_screenshot', { hwnd: 2002 });
      assert.equal(shotSafe.ok, true);
      const shotCall = native.calls.find((c) => c.method === 'screenshot');
      assert.ok(shotCall, 'Safe hwnd screenshot must execute');
      assert.equal(shotCall.params.hwnd, 2002);
      assert.equal(shotCall.params.backgroundCapture, true);
      assert.equal(shotCall.params.strictWindowOnly, true);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Item 1: visible background payment window blocks full-screen capture even when a safe window is foreground', async () => {
    const dir = makeTmpDir('di-dive-v081-item1-bgvis-');
    const safeFg = { hwnd: 1001, title: 'Notepad', processName: 'notepad', isForeground: true, isMinimized: false };
    const visiblePay = { hwnd: 7777, title: 'Stripe Checkout - Pay Now', processName: 'chrome', isForeground: false, isMinimized: false };
    const native = makeNativeMock(async (method) => {
      if (method === 'get_active_window') return safeFg;
      if (method === 'list_windows') return { count: 2, windows: [safeFg, visiblePay] };
      if (method === 'screenshot') return { ok: true };
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      await assert.rejects(
        () => hub.executeTool('desktop_screenshot', {}),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_BLOCKED'
      );
      assert.equal(hub.paused, false);
      assert.equal(native.calls.some((c) => c.method === 'screenshot'), false);

      // Explicit safe hwnd window-only capture still succeeds
      const okShot = await hub.executeTool('desktop_screenshot', { hwnd: 1001 });
      assert.equal(okShot.ok, true);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Item 1: password managers and Windows Security/UAC KEEP global stop + human-only resume; user mouse move NEVER pauses in no_physical_mouse mode; agents cannot change rules', async () => {
    const dir = makeTmpDir('di-dive-v081-item1-global-');
    let active = { hwnd: 9001, title: '1Password — Personal Vault', processName: '1Password', isForeground: true };
    const native = makeNativeMock(async (method) => {
      if (method === 'get_active_window') return active;
      if (method === 'list_windows') return { count: 1, windows: [active] };
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // User moving their own mouse emits human_mouse_takeover -> MUST NOT pause in no_physical_mouse mode!
      native.emit('safety_paused', { reason: 'human_mouse_takeover', paused: true });
      assert.equal(hub.paused, false, 'Human mouse move must not pause anything in no_physical_mouse mode');

      // Agent cannot change input safety rules
      await assert.rejects(
        () => hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'physical_allowed' }, 5000, { callerSource: 'mcp_agent' }),
        (err) => err.errorCode === 'HUMAN_CONTROL_REQUIRED'
      );

      // Password manager triggers GLOBAL pause
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_AUTO_PAUSE' && /Sensitive Window Auto-Pause/i.test(err.message)
      );
      assert.equal(hub.paused, true);
      assert.equal(hub.pauseDetails.category, 'password_manager');
      assert.equal(native.calls.some((c) => c.method === 'click'), false);

      // MCP agent cannot resume
      await assert.rejects(
        () => hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'mcp_agent' }),
        (err) => err.errorCode === 'HUMAN_RESUME_REQUIRED'
      );
      assert.equal(hub.paused, true);

      // Human UI resume succeeds
      const r1 = await hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'human_ui', humanInitiated: true });
      assert.equal(r1.paused, false);

      // Windows Security / UAC triggers GLOBAL pause even if explicit safe hwnd is passed
      active = { hwnd: 9002, title: 'User Account Control', processName: 'consent.exe', isForeground: true };
      await assert.rejects(
        () => hub.executeTool('desktop_click', { hwnd: 1001, x: 50, y: 50 }),
        (err) => err.errorCode === 'SENSITIVE_WINDOW_AUTO_PAUSE'
      );
      assert.equal(hub.paused, true);
      assert.equal(hub.pauseDetails.category, 'windows_security');
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Item 3: desktop_smart_paste returns honest unverified (ok: true) on unreadable Chromium/Electron inputs while still failing PASTE_NOT_VERIFIED on readable Win32/UIA inputs', async () => {
    const dir = makeTmpDir('di-dive-v081-item3-');
    let scenario = 'chromium_unreadable';
    const native = makeNativeMock(async (method) => {
      if (method === 'inspect_focused_editable') {
        if (scenario === 'chromium_unreadable') {
          return {
            editable: true,
            readable: false,
            isChromiumHost: true,
            controlType: 'ControlType.Edit',
            className: 'Chrome_RenderWidgetHostHWND',
            name: 'Chat Input',
            readSource: 'chromium_unreadable',
            text: ''
          };
        }
        if (scenario === 'chromium_uia_verified') {
          return {
            editable: true,
            readable: true,
            isChromiumHost: true,
            controlType: 'ControlType.Edit',
            className: 'Chrome_RenderWidgetHostHWND',
            name: 'Search Tools',
            readSource: 'ValuePattern',
            text: 'Hello Antigravity'
          };
        }
        if (scenario === 'win32_genuinely_missing') {
          return {
            editable: true,
            readable: true,
            isChromiumHost: false,
            controlType: 'ControlType.Edit',
            className: 'Edit',
            name: 'Notepad',
            readSource: 'WM_GETTEXT',
            text: ''
          };
        }
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // 1. Unreadable Chromium input -> ok: true, pasteVerified: false, verificationStatus: 'unverified' (NO false PASTE_NOT_VERIFIED!)
      const unv = await hub.executeTool('desktop_smart_paste', { text: 'Hello Electron' });
      assert.equal(unv.ok, true);
      assert.equal(unv.pasted, true);
      assert.equal(unv.pasteVerified, false);
      assert.equal(unv.verificationStatus, 'unverified');
      assert.equal(unv.verificationMethod, 'unverified');

      // 2. Readable Chromium UIA input with matching text -> verified!
      scenario = 'chromium_uia_verified';
      const ver = await hub.executeTool('desktop_smart_paste', { text: 'Hello Antigravity' });
      assert.equal(ver.ok, true);
      assert.equal(ver.pasteVerified, true);
      assert.equal(ver.verificationStatus, 'verified');
      assert.equal(ver.verificationMethod, 'ValuePattern');

      // 3. Readable Win32 Edit control where text genuinely failed to arrive -> STILL throws PASTE_NOT_VERIFIED!
      scenario = 'win32_genuinely_missing';
      await assert.rejects(
        () => hub.executeTool('desktop_smart_paste', { text: 'Must Arrive' }),
        (err) => err.errorCode === 'PASTE_NOT_VERIFIED'
      );
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Item 5: "Show pointer in recordings" switch is strictly human-only (blocks MCP agents and unverified HTTP) and toggles WDA affinity cleanly', async () => {
    const dir = makeTmpDir('di-dive-v081-item5-');
    const native = makeNativeMock();
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      assert.equal(hub.showPointerInRecordings, false);
      assert.equal(hub._buildSafetySnapshot().showPointerInRecordings, false);
      assert.equal(hub._buildSafetySnapshot().overlayExcludeFromCapture, true);

      // MCP agent CANNOT enable recording visibility
      await assert.rejects(
        () => hub.executeTool('desktop_safety', { action: 'set_recording_visibility', showPointerInRecordings: true }, 5000, { callerSource: 'mcp_agent' }),
        (err) => err.errorCode === 'HUMAN_CONTROL_REQUIRED'
      );
      assert.equal(hub.showPointerInRecordings, false);

      // Unverified HTTP API caller CANNOT enable recording visibility
      await assert.rejects(
        () => hub.executeTool('desktop_safety', { action: 'set_recording_visibility', showPointerInRecordings: true }, 5000, { callerSource: 'http_api', humanInitiated: false }),
        (err) => err.errorCode === 'HUMAN_CONTROL_REQUIRED'
      );
      assert.equal(hub.showPointerInRecordings, false);

      // Human UI CAN toggle ON and OFF
      const onRes = await hub.executeTool(
        'desktop_safety',
        { action: 'set_recording_visibility', showPointerInRecordings: true },
        5000,
        { callerSource: 'human_ui', humanInitiated: true }
      );
      assert.equal(onRes.showPointerInRecordings, true);
      assert.equal(onRes.overlayExcludeFromCapture, false);
      const nativeToggle = native.calls.find((c) => c.method === 'safety' && c.params?.action === 'set_recording_visibility');
      assert.ok(nativeToggle && nativeToggle.params.showPointerInRecordings === true);

      const offRes = await hub.executeTool(
        'desktop_safety',
        { action: 'set_recording_visibility', showPointerInRecordings: false },
        5000,
        { callerSource: 'human_ui', humanInitiated: true }
      );
      assert.equal(offRes.showPointerInRecordings, false);
      assert.equal(offRes.overlayExcludeFromCapture, true);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Items 1, 2, 4, 5: verifies native C# invariants and auto-CDP command-line parsing', () => {
    assert.equal(extractDebugPortFromCmdline('"Antigravity.exe" --remote-debugging-port=9223 --foo'), 9223);
    assert.equal(extractDebugPortFromCmdline('"Claude.exe" --remote-debugging-port 9224'), 9224);
    assert.equal(extractDebugPortFromCmdline('"Antigravity.exe" --no-sandbox'), null);

    const cs = fs.readFileSync(path.join(REPO_ROOT, 'native', 'windows', 'DiDriveNative.cs'), 'utf8');
    // Item 1: WH_KEYBOARD_LL Double-Esc armed check + no_physical_mouse takeover guard + strictWindowOnly PrintWindow
    assert.match(cs, /HumanKeyboardHookCallback/);
    assert.match(cs, /IsDoubleEscapeArmed/);
    assert.match(cs, /_inExplicitPhysicalMouseCall/);
    assert.match(cs, /WINDOW_ONLY_CAPTURE_FAILED/);
    // Item 2: Chromium accessibility wake-up + FindAll interactive + UIA point SetFocus
    assert.match(cs, /WakeChromiumAccessibility/);
    assert.match(cs, /AppendChromiumFindAllInteractive/);
    assert.match(cs, /uia_point_focus/);
    // Item 4: Scancode-backed Enter
    assert.match(cs, /MapVirtualKey/);
    assert.match(cs, /scanCodesUsed/);
    // Item 5: SetShowPointerInRecordings toggle
    assert.match(cs, /SetShowPointerInRecordings/);
    assert.match(cs, /set_recording_visibility/);
  });
});

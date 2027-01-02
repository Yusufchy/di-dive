'use strict';

/**
 * DI Dive v0.8.0 Regression Suite:
 *   - Default noPhysicalMouse mode & zero silent physical fallbacks
 *   - Real cursor measurement contract (no hard-coded false claims)
 *   - Smart paste editability pre-check (TARGET_NOT_EDITABLE) & read-back verification (PASTE_NOT_VERIFIED)
 *   - Explicit hwnd/title targeting & occlusion refusal (TARGET_OCCLUDED) + zero-focus-steal typing/hotkeys
 *   - Background scroll routing (B.1 CDP -> B.2 UIA -> B.3 Win32 -> B.5 NO_BACKGROUND_PATH)
 *   - WDA_EXCLUDEFROMCAPTURE & TouchSafeWindowClasses invariants in DiDriveNative.cs
 *   - Safety pause visibility (pauseDetails + Windows notification) & human-only resume (HUMAN_RESUME_REQUIRED)
 *   - Unchanged SENSITIVE_WINDOW_PATTERNS pending owner decision
 *   - Child-Session PiP status & limits + direct CDP target selection
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DiDriveHub } = require('../src/hub');
const { checkWindowSafety } = require('../src/security');
const { selectCdpPageTarget } = require('../src/cdp-direct');
const { getChildSessionStatus, CHILD_SESSION_LIMITS } = require('../src/child-session');
const { TOOLS } = require('../src/tools');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeNativeMock(onCall) {
  const calls = [];
  return {
    isReady: true,
    calls,
    on() {},
    stop() {},
    async start() { return true; },
    async call(method, params) {
      calls.push({ method, params });
      if (typeof onCall === 'function') {
        const res = await onCall(method, params);
        if (res !== undefined) return res;
      }
      if (method === 'get_cursor_pos') return { x: 500, y: 500, lastInputTimeMs: 1000, humanMouseEventSeq: 1 };
      if (method === 'get_active_window') return { hwnd: 1001, title: 'Editor', processName: 'notepad', isForeground: true };
      if (method === 'clipboard') {
        if (params.action === 'get') return { ok: true, text: 'ORIG' };
        if (params.action === 'set') return { ok: true };
      }
      if (method === 'notify') return { sent: true };
      if (method === 'safety') return { paused: false, killSwitchLatched: false, pauseReason: '' };
      if (method === 'annotate') return { ok: true };
      return { ok: true, method, params };
    }
  };
}

describe('v0.8.0 Zero-Physical-Mouse, Verification, Targeting, Safety & Child-Session Guards', () => {
  it('defaults DiDriveHub to noPhysicalMouseDefault=true and exposes hwnd/title/physicalMouse on all input tools', () => {
    const dir = makeTmpDir('di-dive-v08-def-');
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: makeNativeMock(), antigravityHostEnabled: false });
    try {
      assert.equal(hub.noPhysicalMouseDefault, true);
      const safety = hub._buildSafetySnapshot();
      assert.equal(safety.inputMode, 'no_physical_mouse');
      assert.equal(safety.noPhysicalMouseDefault, true);
    } finally {
      hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }

    assert.equal(TOOLS.length, 28);
    for (const toolName of ['desktop_click', 'desktop_move', 'desktop_drag', 'desktop_scroll', 'desktop_type', 'desktop_hotkey']) {
      const schema = TOOLS.find((t) => t.name === toolName);
      assert.ok(schema, `missing tool ${toolName}`);
      assert.ok(schema.inputSchema.properties.hwnd, `${toolName} must accept hwnd`);
      assert.ok(schema.inputSchema.properties.titleContains, `${toolName} must accept titleContains`);
      assert.ok(schema.inputSchema.properties.title, `${toolName} must accept title`);
    }
    const clickTool = TOOLS.find((t) => t.name === 'desktop_click');
    assert.ok(clickTool.inputSchema.properties.physicalMouse, 'desktop_click must expose explicit physicalMouse opt-in');
  });

  it('desktop_smart_paste rejects non-editable focused element (TARGET_NOT_EDITABLE) and rejects unverified paste (PASTE_NOT_VERIFIED)', async () => {
    const dir = makeTmpDir('di-dive-v08-paste-');
    let mode = 'not_editable';
    const native = makeNativeMock(async (method) => {
      if (method === 'inspect_focused_editable') {
        if (mode === 'not_editable') {
          return { editable: false, controlType: 'ControlType.Button', name: 'Send', text: '' };
        }
        if (mode === 'arrived_nowhere') {
          return { editable: true, controlType: 'ControlType.Edit', name: 'Composer', readSource: 'ValuePattern', text: '' };
        }
        if (mode === 'arrived_ok') {
          return { editable: true, controlType: 'ControlType.Edit', name: 'Composer', readSource: 'ValuePattern', text: 'Hello Verified Paste' };
        }
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      await assert.rejects(
        () => hub.executeTool('desktop_smart_paste', { text: 'Hello' }),
        (err) => err.errorCode === 'TARGET_NOT_EDITABLE'
      );

      mode = 'arrived_nowhere';
      await assert.rejects(
        () => hub.executeTool('desktop_smart_paste', { text: 'Hello Missing Paste' }),
        (err) => err.errorCode === 'PASTE_NOT_VERIFIED'
      );

      mode = 'arrived_ok';
      const ok = await hub.executeTool('desktop_smart_paste', { text: 'Hello Verified Paste' });
      assert.equal(ok.ok, true);
      assert.equal(ok.pasted, true);
      assert.equal(ok.pasteVerified, true);
      assert.equal(ok.verificationMethod, 'ValuePattern');
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('propagates TARGET_OCCLUDED, NO_BACKGROUND_PATH, PHYSICAL_MOUSE_MOVED, and FOCUS_REQUIRED structured errors cleanly', async () => {
    const dir = makeTmpDir('di-dive-v08-errs-');
    let nextErr = '';
    const native = makeNativeMock(async (method) => {
      if (method === 'click' || method === 'scroll' || method === 'type_text') {
        throw new Error(nextErr);
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      nextErr = '[TARGET_OCCLUDED] Window covered by another foreground app';
      await assert.rejects(
        () => hub.executeTool('desktop_click', { hwnd: 1001, x: 200, y: 200 }),
        (err) => err.errorCode === 'TARGET_OCCLUDED'
      );

      nextErr = '[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] Unsupported GPU canvas';
      await assert.rejects(
        () => hub.executeTool('desktop_scroll', { hwnd: 1001, amount: -240 }),
        (err) => err.errorCode === 'NO_BACKGROUND_PATH'
      );

      nextErr = '[PHYSICAL_MOUSE_MOVED] Cursor moved by 42px without user input';
      await assert.rejects(
        () => hub.executeTool('desktop_click', { hwnd: 1001, x: 200, y: 200 }),
        (err) => err.errorCode === 'PHYSICAL_MOUSE_MOVED'
      );

      nextErr = '[FOCUS_REQUIRED] Target not foreground';
      await assert.rejects(
        () => hub.executeTool('desktop_type', { hwnd: 1001, text: 'hi' }),
        (err) => err.errorCode === 'FOCUS_REQUIRED'
      );
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses payment title per-call without global pause, while password manager triggers rich global pauseDetails + notification + HUMAN_RESUME_REQUIRED', async () => {
    const dir = makeTmpDir('di-dive-v08-safety-');
    const prevNodeEnv = process.env.NODE_ENV;
    const prevNoNotify = process.env.DI_DRIVE_NO_NOTIFY;
    process.env.NODE_ENV = 'development';
    delete process.env.DI_DRIVE_NO_NOTIFY;
    let activeWin = { hwnd: 7777, title: 'DIR Stripe billing activation and cutover — Claude', processName: 'claude', isForeground: true };
    const native = makeNativeMock(async (method) => {
      if (method === 'get_active_window') return activeWin;
      if (method === 'list_windows') return { count: 1, windows: [activeWin] };
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // Payment title refuses ONLY that call (no global pause)
      const check = checkWindowSafety(activeWin);
      assert.equal(check.blocked, true);
      assert.equal(check.matchedPattern, 'payment_checkout');
      assert.equal(check.globalPause, false);

      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        /Sensitive Window Blocked/i
      );
      assert.equal(hub.paused, false);

      // Password manager triggers GLOBAL pause + rich pauseDetails + Windows notification + HUMAN_RESUME_REQUIRED
      activeWin = { hwnd: 8888, title: '1Password — Personal Vault', processName: '1Password', isForeground: true };
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        /Sensitive Window Auto-Pause/i
      );
      assert.equal(hub.paused, true);
      assert.equal(hub.pauseDetails.ruleId, '1password');
      assert.equal(hub.pauseDetails.category, 'password_manager');
      assert.equal(hub.pauseDetails.windowTitle, '1Password — Personal Vault');
      assert.equal(hub.pauseDetails.processName, '1Password');

      // Native Windows notification must have been dispatched
      const notifyCall = native.calls.find((c) => c.method === 'notify');
      assert.ok(notifyCall, 'Windows notification must be dispatched on safety pause');
      assert.match(notifyCall.params.title, /1password/);
      assert.match(notifyCall.params.message, /1Password/);

      // MCP agent caller CANNOT resume itself!
      await assert.rejects(
        () => hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'mcp_agent' }),
        (err) => err.errorCode === 'HUMAN_RESUME_REQUIRED'
      );
      assert.equal(hub.paused, true);

      // Non-UI HTTP API caller without humanInitiated=true CANNOT resume!
      await assert.rejects(
        () => hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'http_api', humanInitiated: false }),
        (err) => err.errorCode === 'HUMAN_RESUME_REQUIRED'
      );
      assert.equal(hub.paused, true);

      // Human UI one-click resume SUCCEEDS
      const resumed = await hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'human_ui', humanInitiated: true });
      assert.equal(resumed.paused, false);
      assert.equal(resumed.pauseDetails, null);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevNoNotify === undefined) delete process.env.DI_DRIVE_NO_NOTIFY;
      else process.env.DI_DRIVE_NO_NOTIFY = prevNoNotify;
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('verifies DiDriveNative.cs static invariants for WDA_EXCLUDEFROMCAPTURE, real cursor measurement, allow-list-only touch, and Child Sessions', () => {
    const cs = fs.readFileSync(path.join(REPO_ROOT, 'native', 'windows', 'DiDriveNative.cs'), 'utf8');
    assert.match(cs, /WDA_EXCLUDEFROMCAPTURE\s*=\s*0x00000011/);
    assert.match(cs, /SetWindowDisplayAffinity/);
    assert.match(cs, /GetLastInputInfo/);
    assert.match(cs, /BeginCursorMeasure/);
    assert.match(cs, /EndCursorMeasure/);
    assert.match(cs, /EnforceZeroCursorDelta/);
    assert.match(cs, /TouchSafeWindowClasses/);
    assert.match(cs, /CheckPointNotOccluded/);
    assert.match(cs, /TryWin32PostMessageClick/);
    assert.match(cs, /TryWin32PostMessageDrag/);
    assert.match(cs, /TryWin32PostMessageScroll/);
    assert.match(cs, /TryScrollUiaAtPoint/);
    assert.match(cs, /WTSIsChildSessionsEnabled/);
    assert.match(cs, /WTSEnableChildSessions/);
    assert.match(cs, /ConnectToChildSession/);
  });

  it('selects direct CDP targets and reports Child-Session prototype limits cleanly', async () => {
    const picked = selectCdpPageTarget(
      [
        { type: 'background_page', url: 'chrome-extension://abc', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/1' },
        { type: 'page', title: 'Other', url: 'https://example.com', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/2' },
        { type: 'page', title: 'Harness', url: 'http://127.0.0.1:8080/harness.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/3' }
      ],
      { targetUrlContains: 'harness.html' }
    );
    assert.equal(picked.webSocketDebuggerUrl, 'ws://127.0.0.1:9222/3');

    assert.ok(CHILD_SESSION_LIMITS.some((l) => /already open/i.test(l)));
    const st = await getChildSessionStatus(
      makeNativeMock(async (method) => {
        if (method === 'child_session') {
          return { supported: true, enabled: false, hasMstscAx: true, pipActive: false };
        }
        return undefined;
      })
    );
    assert.equal(st.supported, true);
    assert.equal(st.futureWatch, 'Microsoft Agent Workspace (preview)');
  });
});

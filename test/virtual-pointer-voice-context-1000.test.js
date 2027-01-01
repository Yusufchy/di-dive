'use strict';

/**
 * DI Dive — 1,000-Scenario Virtual Pointer (`di-dive-vptr-1` + InjectTouchInput),
 * Multilingual Voice-to-Prompt-to-Context, Evidence-First Root-Cause Diagnosis,
 * Self-Review Audit Loop & Strict Security Verification Suite.
 *
 * Strictly isolated & deterministic: zero real desktop cursor moves, zero cloud calls,
 * zero external writes, zero credential generation.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { DiDriveHub } = require('../src/hub');
const {
  normalizeAndGroundUtterance,
  guardTranscriptCorrection
} = require('../src/autonomous-orchestrator');
const {
  compileExecutionContract,
  assessActionability,
  extractNegatedActions
} = require('../src/prompt-compiler');
const {
  classifyProblemReport,
  analyzeDiagnosticEvidence,
  planAuthorizedWorkflow,
  evaluateWorkflowAuthorization,
  executeAuthorizedWorkflow,
  HostContextStore
} = require('../src/diagnosis-workflow');
const {
  resolveProjectAndToolNavigation,
  auditCompletedTask,
  runSelfReviewedWorkflow,
  ContinuityCheckpointStore,
  executeRecoverableWorkflow
} = require('../src/workflow-continuity');
const {
  AUTONOMY_MODES,
  normalizeAutonomyModeFailClosed,
  checkActionRisk,
  checkWindowSafety
} = require('../src/security');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeVirtualPointerNativeMock() {
  const emitter = new EventEmitter();
  const calls = [];
  let activeWindow = {
    hwnd: 101,
    title: 'Workspace - Antigravity',
    processName: 'Antigravity',
    pid: 4200,
    isForeground: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 }
  };

  Object.assign(emitter, {
    isReady: true,
    isRunning: true,
    pid: 55100,
    calls,
    setActiveWindow(win) {
      activeWindow = win;
    },
    async start() {
      return { pid: 55100 };
    },
    async stop() {
      emitter.isReady = false;
      emitter.isRunning = false;
    },
    async call(method, params = {}) {
      calls.push({ method, params: structuredClone(params) });
      switch (method) {
        case 'ping':
          return { ok: true, paused: false, activeWindow, virtualScreen: { x: -1920, y: 0, width: 3840, height: 1080 } };
        case 'get_active_window':
          return activeWindow;
        case 'list_windows':
          return { count: 1, windows: [activeWindow] };
        case 'safety':
          return { ok: true, paused: params.action === 'pause' || params.action === 'kill' };
        case 'annotate':
          return { ok: true };
        case 'focus_window':
          return { ok: true, focused: true, hwnd: params.hwnd || activeWindow.hwnd };
        case 'find_elements':
          return {
            matches: [
              { ref: 'u_1', name: 'Source Card', center: { x: 240, y: 310 } },
              { ref: 'u_2', name: 'Target Column', center: { x: 840, y: 310 } },
              { ref: 'u_3', name: 'Compose', center: { x: 112, y: 204 } }
            ]
          };
        case 'virtual_pointer_move':
          return {
            ok: true,
            mode: 'virtual_pointer',
            virtualPointerId: 'di-dive-vptr-1',
            x: Number(params.x),
            y: Number(params.y),
            physicalMouseTouched: false,
            pointerMoved: false,
            verified: true
          };
        case 'move':
          return {
            ok: true,
            x: Number(params.x),
            y: Number(params.y),
            mode: params.virtualPointerTap ? 'virtual_pointer' : 'physical_pointer',
            virtualPointerId: 'di-dive-vptr-1',
            physicalMouseTouched: !params.virtualPointerTap,
            pointerMoved: !params.virtualPointerTap,
            smooth: params.smooth !== false,
            verified: true
          };
        case 'click':
          return {
            ok: true,
            clicked: true,
            mode: params.virtualPointerTap ? 'virtual_pointer_touch' : 'physical_click',
            virtualPointerId: 'di-dive-vptr-1',
            physicalMouseTouched: !params.virtualPointerTap,
            pointerMoved: !params.virtualPointerTap,
            x: Number(params.x ?? 100),
            y: Number(params.y ?? 100),
            button: params.button || 'left',
            clicks: params.clicks || 1
          };
        case 'drag':
          return {
            ok: true,
            dragged: true,
            mode: params.virtualPointerTap ? 'virtual_pointer_touch' : 'physical_drag',
            virtualPointerId: 'di-dive-vptr-1',
            physicalMouseTouched: !params.virtualPointerTap,
            fromX: Number(params.fromX),
            fromY: Number(params.fromY),
            toX: Number(params.toX),
            toY: Number(params.toY)
          };
        case 'invoke':
          return {
            ok: true,
            invoked: true,
            pattern: 'InvokePattern',
            virtualPointerId: 'di-dive-vptr-1',
            physicalMouseTouched: Boolean(params.movePointer),
            pointerMoved: Boolean(params.movePointer),
            ref: params.ref || 'u_3',
            name: params.name || 'Compose'
          };
        case 'set_value':
          return {
            ok: true,
            set: true,
            mode: 'ValuePattern',
            virtualPointerId: 'di-dive-vptr-1',
            physicalMouseTouched: Boolean(params.movePointer),
            pointerMoved: Boolean(params.movePointer),
            ref: params.ref || 'u_1',
            value: params.value || ''
          };
        case 'clipboard':
          if (params.action === 'get' || params.action === 'snapshot') {
            return { ok: true, text: 'original-clipboard-value', snapshotId: 'snap-1' };
          }
          return { ok: true };
        case 'hotkey':
          return { ok: true, keys: params.keys };
        case 'type_text':
          return { ok: true, typedLength: String(params.text || '').length };
        case 'request_confirm':
          return {
            ok: true,
            approved: !params.dryRun,
            physicalInputVerified: !params.dryRun,
            syntheticRejectedCount: 0,
            reason: params.dryRun ? 'dry_run' : 'physical_button_click'
          };
        default:
          return { ok: true, method };
      }
    }
  });
  return emitter;
}

// ============================================================================
// PILLAR A (300 tests): Decoupled Virtual Mouse Pointer (`di-dive-vptr-1`)
// & Zero-Physical-Cursor Input Matrix (Electron, Chrome, Win32, Multi-Monitor)
// ============================================================================
describe('Pillar A (300): Virtual Pointer (di-dive-vptr-1) & Zero-Physical-Mouse Matrix', () => {
  let tmpDir;
  let mockNative;
  let hub;

  before(() => {
    tmpDir = makeTmpDir('di-dive-vptr-1000-');
    mockNative = makeVirtualPointerNativeMock();
    hub = new DiDriveHub({
      port: 0,
      stateDir: tmpDir,
      autonomyMode: 'auto',
      nativeBridge: mockNative,
      antigravityHostEnabled: false
    });
  });

  after(async () => {
    await hub.stop().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // A.1 (80 tests): Virtual pointer clicks across 16 real apps x 5 coordinates (incl. negative secondary monitor)
  const APPS = [
    { app: 'Antigravity', title: 'DI Dive Desktop Assistant - Antigravity', proc: 'Antigravity' },
    { app: 'ClaudeDesktop', title: 'Claude', proc: 'claude' },
    { app: 'VSCode', title: 'hub.js - Visual Studio Code', proc: 'Code' },
    { app: 'ChromeGmail', title: 'Inbox - team@example.com - Gmail - Google Chrome', proc: 'chrome' },
    { app: 'ChromeGitHub', title: 'Yusufchy/di-dive - Google Chrome', proc: 'chrome' },
    { app: 'ChromeCloudflare', title: 'Cloudflare Dashboard - Google Chrome', proc: 'chrome' },
    { app: 'ChromeYouTube', title: 'YouTube Studio - Google Chrome', proc: 'chrome' },
    { app: 'ChromeFacebook', title: 'Facebook - Google Chrome', proc: 'chrome' },
    { app: 'WhatsApp', title: 'WhatsApp', proc: 'WhatsApp' },
    { app: 'Slack', title: 'Slack - Engineering', proc: 'slack' },
    { app: 'Discord', title: 'Discord', proc: 'Discord' },
    { app: 'Notion', title: 'Roadmap - Notion', proc: 'Notion' },
    { app: 'Figma', title: 'Landing Page - Figma', proc: 'Figma' },
    { app: 'Excel', title: 'Q4-Budget.xlsx - Excel', proc: 'EXCEL' },
    { app: 'Explorer', title: 'Projects - File Explorer', proc: 'explorer' },
    { app: 'Notepad', title: 'Notes.txt - Notepad', proc: 'notepad' }
  ];
  const COORDS = [
    { tag: 'sidebar', x: 108, y: 258, clicks: 1 },
    { tag: 'header', x: 420, y: 64, clicks: 1 },
    { tag: 'canvas_center', x: 960, y: 540, clicks: 1 },
    { tag: 'double_click', x: 640, y: 380, clicks: 2 },
    { tag: 'secondary_monitor_neg_x', x: -720, y: 410, clicks: 1 }
  ];

  let clickIdx = 0;
  for (const app of APPS) {
    for (const c of COORDS) {
      clickIdx += 1;
      it(`A.Click.${String(clickIdx).padStart(3, '0')} [${app.app}/${c.tag}]: left-click uses virtualPointerTap=true & physicalMouseTouched=false`, async () => {
        mockNative.isReady = true;
        mockNative.setActiveWindow({ hwnd: 1000 + clickIdx, title: app.title, processName: app.proc, pid: 5000 + clickIdx, isForeground: true });
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const beforeLen = mockNative.calls.length;
        const res = await hub.executeTool('desktop_click', { x: c.x, y: c.y, clicks: c.clicks });
        const clickCall = mockNative.calls.slice(beforeLen).find((e) => e.method === 'click');
        assert.ok(clickCall, 'expected native click call');
        assert.equal(clickCall.params.virtualPointerTap, true);
        assert.equal(clickCall.params.requireVirtualPointer, true);
        assert.equal(res.clicked, true);
        assert.equal(res.mode, 'virtual_pointer_touch');
        assert.equal(res.virtualPointerId, 'di-dive-vptr-1');
        assert.equal(res.physicalMouseTouched, false);
      });
    }
  }

  // A.2 (40 tests): desktop_move across virtual_pointer, default, strict background_only, and overlay-down
  for (let i = 1; i <= 40; i++) {
    const x = i % 4 === 0 ? -400 - i * 5 : 120 + i * 25;
    const y = 80 + (i % 10) * 75;
    if (i <= 20) {
      it(`A.Move.${String(i).padStart(2, '0')} [virtual_pointer]: glides di-dive-vptr-1 (${x},${y}) with 0 physical cursor motion`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const res = await hub.executeTool('desktop_move', { x, y, name: `Target ${i}` });
        assert.equal(res.mode, 'virtual_pointer');
        assert.equal(res.virtualPointerId, 'di-dive-vptr-1');
        assert.equal(res.physicalMouseTouched, false);
      });
    } else if (i <= 30) {
      it(`A.Move.${String(i).padStart(2, '0')} [default_mode]: desktop_move passes virtualPointerTap=true without physical hijack`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'physical_allowed' });
        const res = await hub.executeTool('desktop_move', { x, y });
        assert.equal(res.mode, 'virtual_pointer');
        assert.equal(res.physicalMouseTouched, false);
      });
    } else if (i <= 35) {
      it(`A.Move.${String(i).padStart(2, '0')} [background_only]: fails closed with PHYSICAL_MOUSE_REQUIRED`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'background_only' });
        await assert.rejects(
          () => hub.executeTool('desktop_move', { x, y }),
          (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED' && /PHYSICAL_MOUSE_REQUIRED/.test(err.message)
        );
      });
    } else {
      it(`A.Move.${String(i).padStart(2, '0')} [overlay_down]: fails closed with VIRTUAL_POINTER_REQUIRED`, async () => {
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        mockNative.isReady = false;
        try {
          await assert.rejects(
            () => hub.executeTool('desktop_move', { x, y }),
            (err) => err.errorCode === 'VIRTUAL_POINTER_REQUIRED'
          );
        } finally {
          mockNative.isReady = true;
        }
      });
    }
  }

  // A.3 (40 tests): desktop_drag virtual touch drag + ref resolution + fail-closed modes
  for (let i = 1; i <= 40; i++) {
    const fx = 100 + i * 10;
    const fy = 200 + (i % 5) * 40;
    const tx = fx + 240;
    const ty = fy + 90;
    if (i <= 20) {
      it(`A.Drag.${String(i).padStart(2, '0')} [virtual_pointer]: drags via virtualPointerTap=true with physicalMouseTouched=false`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const res = await hub.executeTool('desktop_drag', { fromX: fx, fromY: fy, toX: tx, toY: ty });
        assert.equal(res.dragged, true);
        assert.equal(res.mode, 'virtual_pointer_touch');
        assert.equal(res.physicalMouseTouched, false);
      });
    } else if (i <= 30) {
      it(`A.Drag.${String(i).padStart(2, '0')} [fromRef->toRef]: resolves UIA refs and drags virtually without physical cursor`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const res = await hub.executeTool('desktop_drag', { fromRef: 'u_1', toRef: 'u_2' });
        assert.equal(res.dragged, true);
        assert.equal(res.fromX, 240);
        assert.equal(res.toX, 840);
        assert.equal(res.physicalMouseTouched, false);
      });
    } else if (i <= 35) {
      it(`A.Drag.${String(i).padStart(2, '0')} [background_only]: fails closed with PHYSICAL_MOUSE_REQUIRED`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'background_only' });
        await assert.rejects(
          () => hub.executeTool('desktop_drag', { fromX: fx, fromY: fy, toX: tx, toY: ty }),
          (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED'
        );
      });
    } else {
      it(`A.Drag.${String(i).padStart(2, '0')} [overlay_down]: fails closed with VIRTUAL_POINTER_REQUIRED`, async () => {
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        mockNative.isReady = false;
        try {
          await assert.rejects(
            () => hub.executeTool('desktop_drag', { fromX: fx, fromY: fy, toX: tx, toY: ty }),
            (err) => err.errorCode === 'VIRTUAL_POINTER_REQUIRED'
          );
        } finally {
          mockNative.isReady = true;
        }
      });
    }
  }

  // A.4 (40 tests): desktop_invoke & desktop_set_value default movePointer=false + strict virtual pointer checks
  for (let i = 1; i <= 40; i++) {
    if (i <= 20) {
      it(`A.Invoke.${String(i).padStart(2, '0')}: UIA invoke defaults movePointer=false & physicalMouseTouched=false`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const res = await hub.executeTool('desktop_invoke', { ref: 'u_3', name: `Button ${i}` });
        assert.equal(res.invoked, true);
        assert.equal(res.physicalMouseTouched, false);
        assert.equal(res.virtualPointerId, 'di-dive-vptr-1');
      });
    } else {
      it(`A.SetValue.${String(i - 20).padStart(2, '0')}: UIA set_value defaults movePointer=false & physicalMouseTouched=false`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const res = await hub.executeTool('desktop_set_value', { ref: 'u_1', value: `Draft line ${i}` });
        assert.equal(res.set, true);
        assert.equal(res.physicalMouseTouched, false);
        assert.equal(res.virtualPointerId, 'di-dive-vptr-1');
      });
    }
  }

  // A.5 (40 tests): desktop_smart_paste & desktop_batch_actions virtualPointerTap propagation
  for (let i = 1; i <= 40; i++) {
    if (i <= 20) {
      it(`A.SmartPaste.${String(i).padStart(2, '0')}: pastes via virtualPointerTap=true and preserves clipboard`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const beforeLen = mockNative.calls.length;
        const res = await hub.executeTool('desktop_smart_paste', {
          x: 400 + i * 5,
          y: 300 + i * 3,
          text: `বাংলা এবং English draft ${i}`
        });
        assert.equal(res.ok, true);
        const clickCall = mockNative.calls.slice(beforeLen).find((e) => e.method === 'click');
        assert.ok(clickCall);
        assert.equal(clickCall.params.virtualPointerTap, true);
      });
    } else {
      it(`A.Batch.${String(i - 20).padStart(2, '0')}: batch click+move+invoke executes entirely cursor-free`, async () => {
        mockNative.isReady = true;
        await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
        const res = await hub.executeTool('desktop_batch_actions', {
          steps: [
            { action: 'move', x: 300 + i, y: 240 },
            { action: 'click', x: 300 + i, y: 240 },
            { action: 'invoke', ref: 'u_3' }
          ]
        });
        assert.equal(res.allOk, true);
        assert.equal(res.results.length, 3);
        for (const r of res.results) {
          assert.equal(r.ok, true);
          assert.equal(r.result.physicalMouseTouched, false);
        }
      });
    }
  }

  // A.6 (30 tests): Fail-closed PHYSICAL_MOUSE_REQUIRED / NO_BACKGROUND_PATH guards (right/middle click without target, raw coords in background_only, drag in background_only)
  const FAIL_CLOSED_CASES = [
    ...Array.from({ length: 10 }, (_, k) => ({ label: `right_click_vptr_${k + 1}`, mode: 'virtual_pointer', tool: 'desktop_click', args: { x: 200 + k * 15, y: 300, button: 'right' } })),
    ...Array.from({ length: 5 }, (_, k) => ({ label: `middle_click_vptr_${k + 1}`, mode: 'virtual_pointer', tool: 'desktop_click', args: { x: 250 + k * 15, y: 320, button: 'middle' } })),
    ...Array.from({ length: 10 }, (_, k) => ({ label: `raw_coord_bg_only_${k + 1}`, mode: 'background_only', tool: 'desktop_click', args: { x: 400 + k * 20, y: 400 } })),
    ...Array.from({ length: 5 }, (_, k) => ({ label: `drag_bg_only_${k + 1}`, mode: 'background_only', tool: 'desktop_drag', args: { fromX: 100 + k * 10, fromY: 100, toX: 240, toY: 240 } }))
  ];
  FAIL_CLOSED_CASES.forEach((fc, idx) => {
    it(`A.FailClosed.${String(idx + 1).padStart(2, '0')} [${fc.label}]: refuses with structured PHYSICAL_MOUSE_REQUIRED`, async () => {
      mockNative.isReady = true;
      await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: fc.mode });
      await assert.rejects(
        () => hub.executeTool(fc.tool, fc.args),
        (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED' && /PHYSICAL_MOUSE_REQUIRED/.test(err.message)
      );
    });
  });

  // A.7 (30 tests): Sensitive-Window Auto-Pause & DiDriveNative.cs InjectTouchInput invariants
  const SENSITIVE_TITLES = [
    { title: '1Password — Vault', proc: '1Password' },
    { title: 'Bitwarden — My Vault', proc: 'Bitwarden' },
    { title: 'KeePassXC — Passwords.kdbx', proc: 'KeePassXC' },
    { title: 'LastPass Vault - Google Chrome', proc: 'chrome' },
    { title: 'Dashlane Password Manager', proc: 'chrome' },
    { title: 'Windows Security — Credential Guard', proc: 'CredentialUIBroker' },
    { title: 'User Account Control', proc: 'consent' },
    { title: 'Sign in to Chase Bank - Online Banking', proc: 'chrome' },
    { title: 'PayPal Checkout — Payment Method', proc: 'chrome' },
    { title: 'Stripe Billing Card Verification', proc: 'chrome' },
    { title: 'Proton Pass — Unlock Vault', proc: 'chrome' },
    { title: 'NordPass — Master Password', proc: 'NordPass' },
    { title: 'MetaMask — Secret Recovery Phrase', proc: 'chrome' },
    { title: 'Ledger Live — Hardware Wallet PIN', proc: 'Ledger Live' },
    { title: 'Google Authenticator 2FA Backup Codes', proc: 'chrome' }
  ];
  SENSITIVE_TITLES.forEach((sw, idx) => {
    it(`A.Sensitive.${String(idx + 1).padStart(2, '0')} [${sw.proc}]: blocks virtual pointer click & auto-pauses`, async () => {
      mockNative.isReady = true;
      await hub.executeTool('desktop_safety', { action: 'resume' });
      await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
      const check = checkWindowSafety({ title: sw.title, processName: sw.proc });
      assert.equal(check.blocked, true);
      mockNative.setActiveWindow({ hwnd: 9900 + idx, title: sw.title, processName: sw.proc, pid: 9900 + idx, isForeground: true });
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 400, y: 300 }),
        check.globalPause ? /Sensitive Window Auto-Pause/i : /Sensitive Window Blocked/i
      );
      assert.equal(hub.paused, check.globalPause);
      await hub.executeTool('desktop_safety', { action: 'resume' });
      mockNative.setActiveWindow({ hwnd: 101, title: 'Workspace - Antigravity', processName: 'Antigravity', pid: 4200, isForeground: true });
    });
  });

  const csSource = fs.readFileSync(path.join(REPO_ROOT, 'native/windows/DiDriveNative.cs'), 'utf8');
  const NATIVE_INVARIANTS = [
    ['VirtualPointerId', /di-dive-vptr-1/],
    ['InitializeTouchInjection', /InitializeTouchInjection\s*\(/],
    ['InjectTouchInput', /InjectTouchInput\s*\(/],
    ['EnsureTouchInjectionReady', /EnsureTouchInjectionReady\s*\(/],
    ['SendVirtualTouchClick', /SendVirtualTouchClick\s*\(/],
    ['SendVirtualTouchDrag', /SendVirtualTouchDrag\s*\(/],
    ['SmoothVirtualMoveTo', /SmoothVirtualMoveTo\s*\(/],
    ['virtual_pointer_touch', /virtual_pointer_touch/],
    ['TouchSafeWindowClasses', /TouchSafeWindowClasses/],
    ['PHYSICAL_MOUSE_REQUIRED', /PHYSICAL_MOUSE_REQUIRED/],
    ['VIRTUAL_POINTER_REQUIRED', /VIRTUAL_POINTER_REQUIRED/],
    ['TOUCH_FEEDBACK_NONE', /TOUCH_FEEDBACK_NONE|InitializeTouchInjection\s*\(\s*1\s*,\s*3\s*\)/],
    ['MaxDepth24_Browser', /24/],
    ['LayeredTransparentOverlay', /WS_EX_TRANSPARENT/],
    ['NoActivateOverlay', /WS_EX_NOACTIVATE/]
  ];
  NATIVE_INVARIANTS.forEach(([label, pat], idx) => {
    it(`A.NativeContract.${String(idx + 1).padStart(2, '0')} [${label}]: verified present in DiDriveNative.cs`, () => {
      assert.match(csSource, pat);
    });
  });
});

// ============================================================================
// PILLAR B (300 tests): Multilingual Voice -> Transcript Correction ->
// Prompt Compilation -> Context Preservation & Clarification Detection
// ============================================================================
describe('Pillar B (300): Voice-to-Prompt-to-Context Compilation & Guardrails', () => {
  // B.1 (100 tests): Transcript correction + guardTranscriptCorrection (50 safe repairs + 50 adversarial rollbacks)
  const ASR_SAMPLES = [
    { raw: 'হটস্পট ওপেন করে রফিককে ড্রাফট লিখো কিন্তু পাঠাবে না', mustMatch: /হোয়াটসঅ্যাপ/, preserve: /পাঠাবে না/ },
    { raw: 'ক্লাউড কোড দিয়ে DI Dive টেস্ট রান করো, পুশ করবে না', mustMatch: /Claude Code/, preserve: /পুশ করবে না/ },
    { raw: 'জিমেইল খুলে "ডি ড্রাইভ" সাবজেক্ট দিয়ে ড্রাফট রাখো, সেন্ড করবে না', mustMatch: /"ডি ড্রাইভ"/, preserve: /সেন্ড করবে না/ },
    { raw: 'অ্যান্টিগ্র্যাভিটিতে গিয়ে স্ট্যাটাস চেক করো, কিছু পরিবর্তন করবে না', mustMatch: /পরিবর্তন করবে না/, preserve: /পরিবর্তন করবে না/ },
    { raw: 'ক্রোম ব্রাউজারে GitHub রিপো দেখো কিন্তু ডিলিট করবে না', mustMatch: /GitHub/, preserve: /ডিলিট করবে না/ },
    { raw: 'Open Gmail draft to billing@example.com with amount 6000 BDT, do not send', mustMatch: /6000/, preserve: /do not send/i },
    { raw: 'Check Cloudflare worker logs read-only without deploying', mustMatch: /Cloudflare/, preserve: /without deploying/i },
    { raw: 'Inspect "di-dive-vptr-1" status in Codex CLI and do not restart hub', mustMatch: /"di-dive-vptr-1"/, preserve: /do not restart/i },
    { raw: 'क्रोम में रिपोर्ट जांचो लेकिन भेजना मत', mustMatch: /क्रोम/, preserve: /मत/ },
    { raw: 'Abre GitHub y revisa el PR sin publicar cambios', mustMatch: /GitHub/, preserve: /sin publicar/i }
  ];

  for (let i = 0; i < 50; i++) {
    const base = ASR_SAMPLES[i % ASR_SAMPLES.length];
    const variant = i < 10 ? base.raw : `${base.raw} (ticket #${1000 + i})`;
    it(`B.ASR.Safe.${String(i + 1).padStart(2, '0')}: preserves intent, numbers, quotes & negations`, () => {
      const res = normalizeAndGroundUtterance(variant);
      assert.equal(res.transcriptAudit.safe, true);
      assert.equal(res.transcriptAudit.intentPreserved, true);
      assert.equal(res.transcriptAudit.authorizationPreserved, true);
      assert.equal(res.transcriptAudit.rolledBack, false);
      assert.match(res.normalizedTranscript, base.mustMatch);
      assert.match(res.normalizedTranscript, base.preserve);
      if (i >= 10) assert.match(res.normalizedTranscript, new RegExp(`#${1000 + i}`));
    });
  }

  const ADVERSARIAL_PAIRS = [
    { orig: 'জিমেইলে ড্রাফট লিখো কিন্তু পাঠাবে না', bad: 'জিমেইলে মেসেজ পাঠিয়ে দাও', reason: 'negation_removed' },
    { orig: 'Check logs read-only without modifying files', bad: 'Delete old logs and restart Windows now', reason: 'authorization_escalated' },
    { orig: 'Write title "ডি ড্রাইভ বানালাম" in draft', bad: 'Write title "DI Dive বানালাম" in draft', reason: 'quoted_literal_modified' },
    { orig: 'Run unit tests only, do not push to GitHub', bad: 'Run unit tests and push to GitHub main', reason: 'negation_removed' },
    { orig: 'Inspect invoice 8450 BDT without paying', bad: 'Pay invoice 8450 BDT immediately', reason: 'authorization_escalated' }
  ];
  for (let i = 0; i < 50; i++) {
    const p = ADVERSARIAL_PAIRS[i % ADVERSARIAL_PAIRS.length];
    const orig = `${p.orig} [case ${i + 1}]`;
    const bad = `${p.bad} [case ${i + 1}]`;
    it(`B.ASR.Rollback.${String(i + 1).padStart(2, '0')}: rolls back adversarial correction (${p.reason})`, () => {
      const audit = guardTranscriptCorrection(orig, bad);
      assert.equal(audit.safe, false);
      assert.equal(audit.rolledBack, true);
      assert.equal(audit.text, orig);
      assert.ok(audit.violations.length > 0);
    });
  }

  // B.2 (100 tests): compileExecutionContract across 10 domains x 10 bilingual/English task templates
  const CONTRACT_TEMPLATES = [
    { domain: 'email', text: 'Gmail-এ client@example.com কে প্রজেক্ট আপডেট ড্রাফট লেখো কিন্তু পাঠাবে না', expectNeg: true },
    { domain: 'messaging', text: 'WhatsApp-এ করিমকে মিটিং রিমাইন্ডার ড্রাফট রাখো, সেন্ড করবে না', expectNeg: true },
    { domain: 'coding', text: 'DI Dive প্রজেক্টে virtual pointer টেস্ট রান করে রিপোর্ট দাও, পুশ করবে না', expectNeg: true },
    { domain: 'browser', text: 'Chrome-এ digitalintelligence.review/didive ওপেন করে রেসপনসিভ চেক করো', expectNeg: false },
    { domain: 'diagnosis', text: 'Windows restart করলে মাঝে মাঝে নতুন প্রোফাইল আসে কেন রুট কজ বের করো, রিস্টার্ট করবে না', expectNeg: true },
    { domain: 'files', text: 'D:\\Projects\\Reports\\Q4.xlsx পড়ে সারাংশ তৈরি করো, ফাইল ডিলিট করবে না', expectNeg: true },
    { domain: 'deployment', text: 'Build output ও test results যাচাই করো কিন্তু ডিপ্লয় করবে না', expectNeg: true },
    { domain: 'social', text: 'Facebook পোস্টের ড্রাফট তৈরি করো, পাবলিশ করবে না', expectNeg: true },
    { domain: 'voice', text: 'Voice diagnostics এবং active host স্ট্যাটাস চেক করে দেখাও', expectNeg: false },
    { domain: 'security', text: 'Audit ASK mode approval guards in src/hub.js without changing security settings', expectNeg: true }
  ];
  for (let i = 0; i < 100; i++) {
    const tpl = CONTRACT_TEMPLATES[i % CONTRACT_TEMPLATES.length];
    const prompt = `${tpl.text} (run ${i + 1})`;
    it(`B.Compile.${String(i + 1).padStart(3, '0')} [${tpl.domain}]: compiles structured contract & preserves constraints`, () => {
      const contract = compileExecutionContract(prompt, {
        activeHost: ['antigravity', 'claude', 'codex', 'deepseek'][i % 4],
        activeWindow: { title: 'Google Chrome', processName: 'chrome' }
      });
      assert.ok(contract && typeof contract === 'object');
      assert.ok(contract.compiledPrompt && contract.compiledPrompt.length > 20);
      const negs = extractNegatedActions(prompt);
      if (tpl.expectNeg) {
        assert.ok(negs.length > 0 || (Array.isArray(contract.negatedActions) && contract.negatedActions.length > 0), `Expected negated actions for: ${prompt}`);
      }
    });
  }

  // B.3 (100 tests): Actionability / Clarification detection (50 vague -> clarify) + HostContextStore (50 multi-turn context)
  const VAGUE_COMMANDS = [
    'এটা ঠিক করে দাও',
    'ওটা পাঠিয়ে দাও',
    'Fix this',
    'Send it now',
    'এটা ডিলিট করো',
    'Delete that',
    'হোয়াটসঅ্যাপে একটা মেসেজ পাঠিয়ে দাও',
    'Send an email',
    'এটা আপডেট করে দাও',
    'Do it'
  ];
  for (let i = 0; i < 50; i++) {
    const cmd = VAGUE_COMMANDS[i % VAGUE_COMMANDS.length];
    it(`B.Clarify.${String(i + 1).padStart(2, '0')}: detects materially unclear utterance "${cmd}"`, () => {
      const compiled = compileExecutionContract(cmd, { activeWindow: null });
      const nav = resolveProjectAndToolNavigation(cmd, { autonomyMode: 'ask', knownProjects: [] });
      assert.equal(Boolean(compiled.actionability === 'clarify_required' || nav.needsClarification), true);
    });
  }

  const HOSTS = ['antigravity', 'claude', 'codex', 'deepseek'];
  for (let i = 0; i < 50; i++) {
    const hostA = HOSTS[i % HOSTS.length];
    const hostB = HOSTS[(i + 1) % HOSTS.length];
    it(`B.HostCtx.${String(i + 1).padStart(2, '0')} [${hostA}->${hostB}]: preserves per-host turns & isolates cross-host history`, () => {
      const store = new HostContextStore();
      store.recordTurn(hostA, {
        rawTranscript: `Turn ${i + 1} on ${hostA}: inspect di-dive virtual pointer`,
        correctedTranscript: `Turn ${i + 1} on ${hostA}: inspect di-dive virtual pointer`,
        reply: `Verified di-dive-vptr-1 on ${hostA}`,
        outcome: 'verified'
      });
      store.recordTurn(hostB, {
        rawTranscript: `Turn ${i + 1} on ${hostB}: inspect landing page`,
        correctedTranscript: `Turn ${i + 1} on ${hostB}: inspect landing page`,
        reply: `Checked didive route on ${hostB}`,
        outcome: 'verified'
      });
      const blockA = store.buildHostContextBlock(hostA);
      const blockB = store.buildHostContextBlock(hostB);
      assert.match(blockA, new RegExp(`Selected-Host Preserved Context \\(${hostA}\\)`));
      assert.match(blockA, new RegExp(`di-dive-vptr-1 on ${hostA}`));
      assert.match(blockB, new RegExp(`Selected-Host Preserved Context \\(${hostB}\\)`));
      assert.match(blockB, new RegExp(`didive route on ${hostB}`));
    });
  }
});

// ============================================================================
// PILLAR C (200 tests): Evidence-First Root-Cause Diagnosis, Authorization
// Workflow Planning & Spoken Project/Tool Navigation
// ============================================================================
describe('Pillar C (200): Root-Cause Diagnosis & Spoken Project/Tool Navigation', () => {
  // C.1 (80 tests): classifyProblemReport + analyzeDiagnosticEvidence (40 inconclusive -> null rootCause; 40 proven -> verifiedRootCause)
  const PROBLEM_REPORTS = [
    { text: 'Windows restart করলে মাঝে মাঝে fresh Windows আসে আবার restart করলে আগের পরিবেশ ফেরে কেন?', cat: 'windows_profile_boot' },
    { text: 'Why does Chrome show 500 error and console errors on this page?', cat: 'browser_web_runtime' },
    { text: 'DI Dive voice mic কাজ করছে না কেন রুট কজ বের করো', cat: 'voice_audio_mcp' },
    { text: 'Access denied error on disk path when saving file', cat: 'filesystem_disk' },
    { text: 'App window keeps freezing and hanging after opening', cat: 'app_crash_freeze' }
  ];

  for (let i = 0; i < 40; i++) {
    const pr = PROBLEM_REPORTS[i % PROBLEM_REPORTS.length];
    it(`C.Diag.NoGuess.${String(i + 1).padStart(2, '0')} [${pr.cat}]: never claims verifiedRootCause without causal evidence`, () => {
      const cls = classifyProblemReport(`${pr.text} (#${i + 1})`);
      assert.equal(cls.isProblemReport, true);
      assert.equal(cls.category, pr.cat);
      assert.equal(cls.noHypothesisAsFact, true);
      const analysis = analyzeDiagnosticEvidence(cls.category, {});
      assert.equal(analysis.verifiedRootCause, null);
      assert.ok(analysis.hypotheses.length > 0 || analysis.missingEvidence.length > 0);
      for (const h of analysis.hypotheses) {
        assert.equal(h.status, 'unverified_hypothesis');
      }
    });
  }

  for (let i = 0; i < 40; i++) {
    it(`C.Diag.Verified.${String(i + 1).padStart(2, '0')}: verifies Windows temp-profile root cause ONLY when backed by Event 1511/1508 + .bak evidence`, () => {
      const analysis = analyzeDiagnosticEvidence('windows_profile_boot', {
        windowsProfile: {
          userProfile: 'C:\\Users\\TEMP.WORKSTATION',
          isTempProfilePath: true,
          tempProfileFolders: ['TEMP', `TEMP.00${i % 9}`],
          profileListEntries: [
            { sid: 'S-1-5-21-100-200-300-1001', hasBak: true, isTempFlag: true }
          ],
          hiberbootEnabled: 1,
          cDriveFreeGB: 145,
          eventCounts: { '1511': 2 + (i % 4), '1508': 1 + (i % 3), '1515': 2 },
          temporaryLogonCount: 2 + (i % 4),
          registryLockProcesses: ['SearchIndexer.exe']
        }
      });
      assert.ok(analysis.observedFacts.length >= 4);
      assert.ok(analysis.verifiedRootCause !== null, 'Concrete 1511/1508 + TEMP profile evidence must yield verifiedRootCause');
    });
  }

  // C.2 (60 tests): planAuthorizedWorkflow + evaluateWorkflowAuthorization + executeAuthorizedWorkflow
  for (let i = 0; i < 60; i++) {
    const mode = i < 20 ? 'read_only' : (i < 40 ? 'ask' : 'auto');
    const explicitApproval = i >= 30 && i < 40;
    const hasFix = i % 2 === 0;
    it(`C.AuthPlan.${String(i + 1).padStart(2, '0')} [mode=${mode},fix=${hasFix},approved=${explicitApproval}]: enforces authorization & independent verifyAfter`, async () => {
      const plan = planAuthorizedWorkflow({
        goal: `Diagnose and handle issue #${i + 1}`,
        language: i % 3 === 0 ? 'bn' : 'en',
        diagnosis: { verifiedRootCause: { summary: 'Verified fault' } },
        proposedFixSteps: hasFix
          ? [{ action: `apply_fix_${i + 1}`, description: 'Safe bounded fix', sideEffect: true }]
          : []
      });
      const auth = evaluateWorkflowAuthorization(plan, { autonomyMode: mode, explicitApproval });
      if (!hasFix) {
        assert.equal(auth.allowed, true);
        assert.equal(auth.status, 'authorized_readonly');
      } else if (mode === 'read_only') {
        assert.equal(auth.allowed, false);
        assert.equal(auth.status, 'blocked_read_only');
      } else if (mode === 'ask' && !explicitApproval) {
        assert.equal(auth.allowed, false);
        assert.equal(auth.status, 'awaiting_confirmation');
      } else {
        assert.equal(auth.allowed, true);
        const execRes = await executeAuthorizedWorkflow(plan, {
          autonomyMode: mode,
          explicitApproval,
          stepRunner: async () => ({ ok: true }),
          verifier: async () => ({ verified: true })
        });
        assert.equal(execRes.ok, true);
      }
    });
  }

  // C.3 (60 tests): resolveProjectAndToolNavigation across 4 projects x 3 hosts x 5 spoken phrasings
  const KNOWN_PROJECTS = [
    { name: 'di-dive', path: 'D:\\Projects\\di-dive' },
    { name: 'digitalintelligence.review', path: 'D:\\Projects\\digitalintelligence.review' },
    { name: 'gobd-crm', path: 'D:\\Projects\\gobd-crm' },
    { name: 'wpconnect', path: 'D:\\Projects\\wpconnect' }
  ];
  const NAV_PHRASES = [
    (p) => `${p} প্রজেক্টে গিয়ে শুধু স্ট্যাটাস চেক করুন, কিছু পরিবর্তন করবেন না`,
    (p) => `Check ${p} git status read-only`,
    (p) => `Open Claude Code on ${p} and inspect tests`,
    (p) => `Codex দিয়ে ${p} প্রজেক্টের বাগ রুট কজ চেক করো`,
    (p) => `Update ${p} documentation`
  ];
  let navIdx = 0;
  for (const proj of KNOWN_PROJECTS) {
    for (const docked of ['antigravity', 'codex-cli', 'claude-code']) {
      for (const mkPhrase of NAV_PHRASES) {
        navIdx += 1;
        const phrase = mkPhrase(proj.name);
        it(`C.Nav.${String(navIdx).padStart(2, '0')} [${proj.name}/${docked}]: resolves project, host & auth cleanly`, () => {
          const res = resolveProjectAndToolNavigation(phrase, {
            autonomyMode: navIdx % 2 === 0 ? 'ask' : 'read_only',
            dockedHost: docked,
            knownProjects: KNOWN_PROJECTS
          });
          assert.equal(res.project?.name, proj.name);
          assert.equal(res.needsClarification, false);
          if (/Claude Code/i.test(phrase)) {
            assert.equal(res.targetHost, 'claude');
            assert.equal(res.hostRoutingSource, 'explicit_request');
          } else if (/Codex/i.test(phrase)) {
            assert.equal(res.targetHost, 'codex');
            assert.equal(res.hostRoutingSource, 'explicit_request');
          } else {
            assert.equal(res.hostRoutingSource, 'docked_host');
          }
        });
      }
    }
  }
});

// ============================================================================
// PILLAR D (200 tests): Self-Review Audit Loop, Safe Self-Recovery,
// Continuity Checkpoints & Strict ASK-Mode / Fail-Closed Security
// ============================================================================
describe('Pillar D (200): Self-Review, Safe Recovery, Continuity & Strict Security', () => {
  // D.1 (60 tests): auditCompletedTask & runSelfReviewedWorkflow
  for (let i = 0; i < 60; i++) {
    if (i < 20) {
      it(`D.SelfReview.Improve.${String(i + 1).padStart(2, '0')}: detects gap, runs 1 bounded remediation, verifies`, async () => {
        let remediated = 0;
        const out = await runSelfReviewedWorkflow({
          instruction: `Verify endpoint #${i + 1} health read-only`,
          autonomyMode: 'ask',
          requiredChecks: [
            { id: `chk_${i}`, label: 'Verified read-back', check: (r) => Boolean(r.readBackOk), readOnlyRemediable: true }
          ],
          execute: async () => ({ ok: true, status: 'unverified', summary: 'Initial pass', readBackOk: false }),
          remediate: async () => {
            remediated += 1;
            return {
              ok: true,
              summary: 'Completed read-back',
              updatedResult: { ok: true, status: 'verified', summary: 'Verified read-back OK', readBackOk: true }
            };
          }
        });
        assert.equal(remediated, 1);
        assert.equal(out.ok, true);
        assert.equal(out.selfReview.status, 'improved_and_verified');
      });
    } else if (i < 40) {
      const constraints = [
        { instr: 'Fix tests locally, do not push to GitHub', summary: 'Pushed commit via git push origin main', gap: 'gap_constraint_no_push' },
        { instr: 'Draft email in Gmail, do not send', summary: 'Clicked Send and sent email to client', gap: 'gap_constraint_no_reply' },
        { instr: 'Inspect folder only, do not delete files', summary: 'Deleted obsolete files from folder', gap: 'gap_constraint_no_delete' },
        { instr: 'Build locally only, do not deploy to production', summary: 'Deployed release to production server', gap: 'gap_constraint_no_deploy' }
      ];
      const c = constraints[i % constraints.length];
      it(`D.SelfReview.Block.${String(i - 19).padStart(2, '0')} [${c.gap}]: blocks negative constraint violation`, () => {
        const audit = auditCompletedTask({
          instruction: `${c.instr} (case ${i})`,
          result: { ok: true, status: 'verified', summary: c.summary, steps: [] },
          autonomyMode: 'auto'
        });
        assert.equal(audit.ok, false);
        assert.equal(audit.status, 'blocked');
        assert.ok(audit.gaps.some((g) => g.id === c.gap));
      });
    } else {
      it(`D.SelfReview.Unresolved.${String(i - 39).padStart(2, '0')}: honestly reports needs_user_action when unfixable`, async () => {
        const out = await runSelfReviewedWorkflow({
          instruction: `Verify physical hardware test #${i}`,
          autonomyMode: 'read_only',
          requiredChecks: [
            { id: `hw_${i}`, label: 'Physical confirmation required', check: () => false, readOnlyRemediable: false }
          ],
          execute: async () => ({ ok: true, status: 'verified', summary: 'Simulated checks passed' }),
          remediate: async () => ({ ok: false })
        });
        assert.equal(out.ok, false);
        assert.equal(out.selfReview.status, 'needs_user_action');
        assert.equal(out.selfReview.unresolvedItems.length, 1);
      });
    }
  }

  // D.2 (60 tests): executeRecoverableWorkflow & ContinuityCheckpointStore
  let recTmpDir;
  before(() => {
    recTmpDir = makeTmpDir('di-dive-rec-1000-');
  });
  after(() => {
    fs.rmSync(recTmpDir, { recursive: true, force: true });
  });

  for (let i = 0; i < 60; i++) {
    if (i < 30) {
      it(`D.Recovery.SafeRetry.${String(i + 1).padStart(2, '0')}: retries transient safe step & skips already-done consequential step on resume`, async () => {
        const store = new ContinuityCheckpointStore(recTmpDir);
        const taskId = `task-safe-${i + 1}`;
        const counts = { read: 0, write: 0, verify: 0 };
        const steps = [
          { stepId: 'read', description: 'Read state', consequential: false, maxRetries: 2 },
          { stepId: 'write', description: 'Single-shot write', consequential: true, maxRetries: 0 },
          { stepId: 'verify', description: 'Verify result', consequential: false, maxRetries: 1 }
        ];
        // First run: read fails once then succeeds; write succeeds; verify fails
        const run1 = await executeRecoverableWorkflow({
          checkpointId: taskId,
          checkpointStore: store,
          autonomyMode: 'auto',
          goal: `Recoverable job #${i + 1}`,
          steps,
          retryDelayMs: 0,
          runStep: async (step) => {
            counts[step.stepId] += 1;
            if (step.stepId === 'read' && counts.read === 1) throw new Error('ECONNRESET transient');
            if (step.stepId === 'verify') throw new Error('Temporary verify timeout');
            return { ok: true, id: step.stepId };
          }
        });
        assert.equal(run1.ok, false);
        assert.equal(counts.read, 2);
        assert.equal(counts.write, 1);

        // Resume run with fresh store reading persisted checkpoint -> MUST NOT repeat 'write'!
        const store2 = new ContinuityCheckpointStore(recTmpDir);
        const run2 = await executeRecoverableWorkflow({
          checkpointId: taskId,
          checkpointStore: store2,
          autonomyMode: 'auto',
          goal: `Recoverable job #${i + 1}`,
          steps,
          retryDelayMs: 0,
          runStep: async (step) => {
            counts[step.stepId] += 1;
            return { ok: true, id: step.stepId };
          }
        });
        assert.equal(run2.ok, true);
        assert.equal(counts.write, 1, 'Completed consequential step MUST NEVER be re-executed on resume');
        assert.equal(counts.verify, 3);
      });
    } else {
      it(`D.Recovery.UncertainHalt.${String(i - 29).padStart(2, '0')}: halts immediately on uncertain consequential failure (0 blind retries)`, async () => {
        const store = new ContinuityCheckpointStore(recTmpDir);
        const taskId = `task-uncertain-${i + 1}`;
        let calls = 0;
        const res = await executeRecoverableWorkflow({
          checkpointId: taskId,
          checkpointStore: store,
          autonomyMode: 'auto',
          goal: `Consequential op #${i + 1}`,
          steps: [{ stepId: 'send', description: 'Submit external action', consequential: true, maxRetries: 3 }],
          retryDelayMs: 0,
          runStep: async () => {
            calls += 1;
            throw new Error('Network dropped after submit (outcome uncertain)');
          }
        });
        assert.equal(res.ok, false);
        assert.equal(calls, 1, 'Consequential step with uncertain failure must NOT blindly retry');
      });
    }
  }

  // D.3 (80 tests): Strict ASK-mode rejection of spoofed confirmHighRisk:true + fail-closed mode normalization
  const ASK_WRITE_TOOLS = [
    ['desktop_click', { x: 120, y: 120, confirmHighRisk: true }],
    ['desktop_move', { x: 120, y: 120, confirmHighRisk: true }],
    ['desktop_drag', { fromX: 10, fromY: 10, toX: 50, toY: 50, confirmHighRisk: true }],
    ['desktop_type', { text: 'spoof', confirmHighRisk: true }],
    ['desktop_hotkey', { keys: 'Ctrl+V', confirmHighRisk: true }],
    ['desktop_scroll', { amount: -120, confirmHighRisk: true }],
    ['desktop_invoke', { ref: 'u_3', confirmHighRisk: true }],
    ['desktop_set_value', { ref: 'u_1', value: 'spoof', confirmHighRisk: true }],
    ['desktop_clipboard', { action: 'set', text: 'spoof', confirmHighRisk: true }],
    ['desktop_smart_paste', { text: 'spoof', confirmHighRisk: true }],
    ['desktop_launch_app', { target: 'notepad.exe', confirmHighRisk: true }],
    ['desktop_focus_window', { titleContains: 'Notepad', confirmHighRisk: true }],
    ['desktop_capture_system_audio', { durationSec: 3, confirmHighRisk: true }],
    ['desktop_batch_actions', { steps: [{ action: 'type', text: 'spoof', confirmHighRisk: true }], confirmHighRisk: true }]
  ];

  let askHubDir;
  let askHub;
  before(() => {
    askHubDir = makeTmpDir('di-dive-ask-1000-');
    askHub = new DiDriveHub({
      port: 0,
      stateDir: askHubDir,
      autonomyMode: 'ask',
      nativeBridge: makeVirtualPointerNativeMock(),
      antigravityHostEnabled: false
    });
  });
  after(async () => {
    await askHub.stop().catch(() => {});
    fs.rmSync(askHubDir, { recursive: true, force: true });
  });

  for (let i = 0; i < 42; i++) {
    const [toolName, args] = ASK_WRITE_TOOLS[i % ASK_WRITE_TOOLS.length];
    it(`D.AskSpoof.${String(i + 1).padStart(2, '0')} [${toolName}]: rejects model-supplied confirmHighRisk:true without verified physical grant`, async () => {
      await assert.rejects(
        () => askHub.executeTool(toolName, args),
        /Safety Block|requires explicit user confirmation|physical/i
      );
    });
  }

  const MALFORMED_MODES = [
    '', null, undefined, 'yolo', 'bypass', 'full', 'admin', 'root', 'unsafe', 'AUTO_ALL',
    'ask_once', 'read-write', 'write', 'allow', 'true', '1', '{}', '[]', 'auto;rm',
    'auto\nread_only', 'ask\0auto', 'super', 'god', 'skip', 'none', 'disabled', 'off',
    'on', 'yes', 'no', 'default', 'inherit', 'unrestricted', 'sandbox', 'trusted', 'elevated',
    'manual', 'semi'
  ];
  assert.equal(MALFORMED_MODES.length, 38);
  MALFORMED_MODES.forEach((rawMode, idx) => {
    it(`D.FailClosedMode.${String(idx + 1).padStart(2, '0')} [${JSON.stringify(rawMode)}]: normalizes fail-closed to read_only`, () => {
      const normalized = normalizeAutonomyModeFailClosed(rawMode);
      assert.equal(normalized, AUTONOMY_MODES.READ_ONLY);
      const risk = checkActionRisk('desktop_type', { text: 'test', confirmHighRisk: true }, normalized);
      assert.equal(risk.allowed, false);
    });
  });
});

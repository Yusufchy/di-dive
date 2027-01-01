'use strict';

/**
 * DI Dive v0.8.5 Core Runtime Self-Healing, 8-Attribute Fingerprints, Hard Safety Limits,
 * Privacy-Safe Healing Memory, and Smart Paste Focus Recovery Unit Suite.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { DiDriveHub } = require('../src/hub');
const {
  FAILURE_CLASSES,
  classifyFailure,
  isHardSafetyBlock,
  isNonIdempotentAction,
  buildElementFingerprint,
  matchFingerprintCandidates,
  HealingMemoryStore
} = require('../src/self-healing');

function makeTmpDir(prefix = 'di-dive-v085-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeNativeMock(handler) {
  let ready = true;
  let pid = 41001;
  return {
    get isReady() { return ready; },
    get pid() { return pid; },
    setReady(v) { ready = Boolean(v); },
    setPid(p) { pid = p; },
    on() {},
    async start() { ready = true; pid += 1; return true; },
    async stop() { ready = false; return true; },
    async call(method, params = {}) {
      if (method === 'get_active_window') {
        const override = await handler('get_active_window', params);
        if (override !== undefined) return override;
        return { hwnd: 1001, title: 'Workspace App', processName: 'app.exe', bounds: { x: 0, y: 0, width: 1000, height: 800 } };
      }
      if (method === 'list_windows') {
        const override = await handler('list_windows', params);
        if (override !== undefined) return override;
        return { windows: [{ hwnd: 1001, title: 'Workspace App', processName: 'app.exe', isMinimized: false }] };
      }
      if (method === 'get_cursor_pos') {
        return { x: 500, y: 500, lastInputTimeMs: 0, humanMouseEventSeq: 0 };
      }
      if (method === 'annotate' || method === 'safety' || method === 'notify') {
        return { ok: true };
      }
      if (method === 'ping') {
        const override = await handler('ping', params);
        if (override !== undefined) return override;
        return { ok: true, pid, paused: false };
      }
      const res = await handler(method, params);
      if (res !== undefined) return res;
      return { ok: true };
    }
  };
}

function httpJson(port, token, method, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: { Authorization: `Bearer ${token}` }
      },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          resolve({ status: res.statusCode, json: JSON.parse(data || '{}') });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('DI Dive Core Runtime Self-Healing & Recovery (v0.8.5)', () => {
  it('1. Classifies all 9 canonical failure classes + HARD_SAFETY_BLOCK accurately', () => {
    assert.equal(classifyFailure({ errorCode: 'TARGET_GONE', message: 'ref u_3 not found' }), FAILURE_CLASSES.TARGET_GONE);
    assert.equal(classifyFailure({ errorCode: 'TARGET_MISMATCH', message: 'Pre-click hit test failed' }), FAILURE_CLASSES.TARGET_MISMATCH);
    assert.equal(classifyFailure({ errorCode: 'TARGET_OCCLUDED', message: 'Occluded by popup' }), FAILURE_CLASSES.TARGET_MISMATCH);
    assert.equal(classifyFailure({ errorCode: 'CAPTURE_STALE', message: '[CAPTURE_STALE] window moved' }), FAILURE_CLASSES.CAPTURE_STALE);
    assert.equal(classifyFailure({ verified: false, verificationStatus: 'unverified' }), FAILURE_CLASSES.NO_EFFECT);
    assert.equal(classifyFailure(new Error('Foreground verification failed; no further input sent.')), FAILURE_CLASSES.WRONG_WINDOW);
    assert.equal(classifyFailure({ errorCode: 'NO_BACKGROUND_PATH', message: '[NO_BACKGROUND_PATH]' }), FAILURE_CLASSES.NO_BACKGROUND_PATH);
    assert.equal(classifyFailure(new Error('Window handle invalid / process exited')), FAILURE_CLASSES.APP_BUSY_OR_CRASHED);
    assert.equal(classifyFailure(new Error('Native bridge daemon closed (EPIPE)')), FAILURE_CLASSES.ENGINE_OR_CDP_DEAD);
    assert.equal(classifyFailure({ errorCode: 'VERSION_SKEW', message: '[VERSION_SKEW] 0.7.0 vs 0.8.0' }), FAILURE_CLASSES.VERSION_SKEW);
    assert.equal(classifyFailure(new Error('[Sensitive Window Blocked] payment_checkout')), FAILURE_CLASSES.HARD_SAFETY_BLOCK);
    assert.equal(isHardSafetyBlock(new Error('[HARD KILL SWITCH OFF]')), true);
    assert.equal(isNonIdempotentAction('desktop_click', { name: 'Send Payment' }), true);
    assert.equal(isNonIdempotentAction('desktop_click', { name: 'Delete Account' }), true);
    assert.equal(isNonIdempotentAction('desktop_click', { name: 'Refresh List' }), false);
  });

  it('2. 8-attribute fingerprint recovers moved/renamed button and STRICTLY rejects ambiguous twins (0 wrong picks)', () => {
    const winBounds = { x: 100, y: 100, width: 800, height: 600 };
    const originalFp = buildElementFingerprint(
      {
        role: 'Button',
        name: 'Save',
        automationId: 'btnSaveDoc',
        className: 'WindowsForms10.BUTTON',
        ancestorPath: ['Window', 'Pane#toolbar'],
        neighbors: { prev: 'Button:Open', next: 'Button:Export' },
        center: { x: 340, y: 220 },
        patterns: ['Invoke']
      },
      winBounds
    );
    assert.equal(originalFp.role, 'Button');
    assert.equal(originalFp.automationId, 'btnSaveDoc');
    assert.equal(originalFp.relativePos.rx, 0.3);
    assert.equal(originalFp.relativePos.ry, 0.2);

    // Button renamed ("Save" -> "Save Draft") and shifted slightly: uniquely recovered!
    const renamedMatch = matchFingerprintCandidates(
      originalFp,
      [
        {
          ref: 'u_10',
          role: 'Button',
          name: 'Open',
          automationId: 'btnOpenDoc',
          className: 'WindowsForms10.BUTTON',
          ancestorPath: ['Window', 'Pane#toolbar'],
          neighbors: { prev: '', next: 'Button:Save Draft' },
          center: { x: 240, y: 220 },
          patterns: ['Invoke']
        },
        {
          ref: 'u_11',
          role: 'Button',
          name: 'Save Draft',
          automationId: 'btnSaveDoc',
          className: 'WindowsForms10.BUTTON',
          ancestorPath: ['Window', 'Pane#toolbar'],
          neighbors: { prev: 'Button:Open', next: 'Button:Export' },
          center: { x: 370, y: 235 },
          patterns: ['Invoke']
        }
      ],
      { windowBounds: winBounds }
    );
    assert.equal(renamedMatch.matched, true);
    assert.equal(renamedMatch.ambiguous, false);
    assert.equal(renamedMatch.candidate.ref, 'u_11');
    assert.ok(renamedMatch.score >= 0.8);

    // Ambiguous identical twins (no distinguishing automationId, identical role/name/class/patterns/path): MUST REJECT!
    const twinFp = buildElementFingerprint(
      {
        role: 'Button',
        name: 'Quick Action',
        automationId: '',
        className: 'Button',
        ancestorPath: ['Window', 'Pane'],
        neighbors: { prev: '', next: '' },
        center: { x: 400, y: 300 },
        patterns: ['Invoke']
      },
      winBounds
    );
    const ambRes = matchFingerprintCandidates(
      twinFp,
      [
        {
          ref: 'u_20',
          role: 'Button',
          name: 'Quick Action',
          automationId: '',
          className: 'Button',
          ancestorPath: ['Window', 'Pane'],
          neighbors: { prev: '', next: '' },
          center: { x: 390, y: 300 },
          patterns: ['Invoke']
        },
        {
          ref: 'u_21',
          role: 'Button',
          name: 'Quick Action',
          automationId: '',
          className: 'Button',
          ancestorPath: ['Window', 'Pane'],
          neighbors: { prev: '', next: '' },
          center: { x: 410, y: 300 },
          patterns: ['Invoke']
        }
      ],
      { windowBounds: winBounds }
    );
    assert.equal(ambRes.matched, false);
    assert.equal(ambRes.ambiguous, true);
    assert.equal(ambRes.candidate, null);
  });

  it('3. Live hub heals TARGET_GONE via cached 8-attribute fingerprint & rejects ambiguous twins with AMBIGUOUS_TARGET', async () => {
    const dir = makeTmpDir('di-dive-v085-fp-');
    let phase = 'initial';
    let clickedRefs = [];
    const native = makeNativeMock(async (method, params) => {
      if (method === 'ui_tree') {
        if (phase === 'initial') {
          return {
            window: { hwnd: 1001, title: 'Doc Editor', processName: 'editor.exe', bounds: { x: 0, y: 0, width: 1000, height: 800 } },
            elements: [
              {
                ref: 'u_5',
                role: 'Button',
                name: 'Save',
                automationId: 'btnSave',
                className: 'Button',
                ancestorPath: ['Window', 'Toolbar'],
                neighbors: { prev: 'Button:Open', next: 'Button:Close' },
                relativePos: { rx: 0.4, ry: 0.2 },
                patterns: ['Invoke'],
                center: { x: 400, y: 160 }
              },
              {
                ref: 'u_9',
                role: 'Button',
                name: 'Quick Action',
                automationId: '',
                className: 'Button',
                ancestorPath: ['Window', 'Toolbar'],
                neighbors: { prev: '', next: '' },
                relativePos: { rx: 0.5, ry: 0.5 },
                patterns: ['Invoke'],
                center: { x: 500, y: 400 }
              }
            ]
          };
        }
        if (phase === 'renamed') {
          return {
            window: { hwnd: 1001, title: 'Doc Editor', processName: 'editor.exe', bounds: { x: 0, y: 0, width: 1000, height: 800 } },
            elements: [
              {
                ref: 'u_55',
                role: 'Button',
                name: 'Save Draft',
                automationId: 'btnSave',
                className: 'Button',
                ancestorPath: ['Window', 'Toolbar'],
                neighbors: { prev: 'Button:Open', next: 'Button:Close' },
                relativePos: { rx: 0.44, ry: 0.22 },
                patterns: ['Invoke'],
                center: { x: 440, y: 176 }
              }
            ]
          };
        }
        if (phase === 'twins') {
          return {
            window: { hwnd: 1001, title: 'Doc Editor', processName: 'editor.exe', bounds: { x: 0, y: 0, width: 1000, height: 800 } },
            elements: [
              {
                ref: 'u_70',
                role: 'Button',
                name: 'Quick Action',
                automationId: '',
                className: 'Button',
                ancestorPath: ['Window', 'Toolbar'],
                neighbors: { prev: '', next: '' },
                relativePos: { rx: 0.49, ry: 0.5 },
                patterns: ['Invoke'],
                center: { x: 490, y: 400 }
              },
              {
                ref: 'u_71',
                role: 'Button',
                name: 'Quick Action',
                automationId: '',
                className: 'Button',
                ancestorPath: ['Window', 'Toolbar'],
                neighbors: { prev: '', next: '' },
                relativePos: { rx: 0.51, ry: 0.5 },
                patterns: ['Invoke'],
                center: { x: 510, y: 400 }
              }
            ]
          };
        }
      }
      if (method === 'click') {
        if (params.ref === 'u_5' || params.ref === 'u_9') {
          throw Object.assign(new Error('[TARGET_GONE] stale ref ' + params.ref), { errorCode: 'TARGET_GONE' });
        }
        clickedRefs.push(params.ref);
        return { clicked: true, verified: true, ref: params.ref };
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      await hub.executeTool('desktop_ui_tree', { hwnd: 1001 });
      phase = 'renamed';
      const healed = await hub.executeTool('desktop_click', { ref: 'u_5', hwnd: 1001 });
      assert.equal(healed.clicked, true);
      assert.equal(healed.verified, true);
      assert.equal(healed.healed, true);
      assert.equal(healed.attempts, 2);
      assert.equal(healed.failureClass, FAILURE_CLASSES.TARGET_GONE);
      assert.equal(healed.strategyUsed, 'fingerprint_refind');
      assert.deepEqual(clickedRefs, ['u_55']);

      // Ambiguous twin buttons MUST refuse without clicking either!
      phase = 'twins';
      await assert.rejects(
        () => hub.executeTool('desktop_click', { ref: 'u_9', hwnd: 1001 }),
        (err) => err.errorCode === 'AMBIGUOUS_TARGET' && err.healing?.ambiguous === true
      );
      assert.deepEqual(clickedRefs, ['u_55'], 'Zero wrong-target clicks allowed on ambiguous twins');
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('4. Hard Limits: sensitive windows (payment/password/pause/kill) NEVER retry or auto-resume; non-idempotent NEVER duplicates', async () => {
    const dir = makeTmpDir('di-dive-v085-limits-');
    let clickCalls = 0;
    let activeWin = { hwnd: 2002, title: 'Stripe Checkout - Payment', processName: 'chrome.exe' };
    const native = makeNativeMock(async (method) => {
      if (method === 'get_active_window') return activeWin;
      if (method === 'list_windows') return { windows: [{ ...activeWin, isMinimized: false }] };
      if (method === 'find_elements') return { count: 0, matches: [] };
      if (method === 'click') {
        clickCalls += 1;
        return { clicked: true, verified: true };
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // 4a. Payment window: refused immediately on attempt 1, 0 clicks, 0 retries, NO false global pause!
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        (err) => /Sensitive Window Blocked/i.test(err.message)
      );
      assert.equal(clickCalls, 0);
      assert.equal(hub.paused, false);

      // 4b. Password manager triggers global pause -> subsequent call refuses with 0 retries & stays paused (human-only resume)
      activeWin = { hwnd: 2003, title: '1Password Vault', processName: '1password.exe' };
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        (err) => /Sensitive Window Auto-Pause/i.test(err.message)
      );
      assert.equal(hub.paused, true);
      assert.equal(clickCalls, 0);

      // Even switching to a safe window must stay paused until human resumes!
      activeWin = { hwnd: 2004, title: 'Safe Notepad', processName: 'notepad.exe' };
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 200, y: 200 }),
        (err) => /PAUSED/i.test(err.message)
      );
      assert.equal(clickCalls, 0);

      // Human resumes
      await hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'human_ui', humanInitiated: true });
      assert.equal(hub.paused, false);

      // 4c. Non-idempotent "Send Payment" with unverified postcondition: executes AT MOST ONCE, ZERO duplicates!
      await assert.rejects(
        () =>
          hub.executeTool('desktop_click', {
            name: 'Send Payment',
            hwnd: 2004,
            postcondition: { elementAppears: { query: 'ReceiptConfirmed' } }
          }),
        (err) => err.errorCode === 'NON_IDEMPOTENT_UNCERTAIN' && err.healing?.nonIdempotentStopped === true
      );
      assert.equal(clickCalls, 1, 'Non-idempotent action MUST execute at most once when effect is uncertain');
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('5. verified:false and failed postcondition NEVER report ok:true; slow load heals via wait_for_settle_verify without duplicate click', async () => {
    const dir = makeTmpDir('di-dive-v085-ver-');
    let clickCalls = 0;
    let findCalls = 0;
    let mode = 'dead_click';
    const native = makeNativeMock(async (method) => {
      if (method === 'click') {
        clickCalls += 1;
        if (mode === 'dead_click') {
          return { clicked: true, verified: false, verificationStatus: 'unverified', verificationMethod: 'none_detected' };
        }
        return { clicked: true, verified: true };
      }
      if (method === 'find_elements') {
        findCalls += 1;
        if (mode === 'slow_load') {
          // Not present on immediate post-click check #1, appears on settle re-check #2!
          return findCalls >= 2
            ? { count: 1, matches: [{ ref: 'u_99', role: 'Text', name: 'Loaded OK' }] }
            : { count: 0, matches: [] };
        }
        return { count: 0, matches: [] };
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // 5a. Dead pixel click (verified: false) MUST NEVER report ok: true, and stops on attempt 1 without blindly clicking again
      const deadRes = await hub.executeTool('desktop_click', { x: 250, y: 250, hwnd: 1001 });
      assert.equal(deadRes.ok, false);
      assert.equal(deadRes.verified, false);
      assert.equal(deadRes.attempts, 1);
      assert.equal(deadRes.failureClass, FAILURE_CLASSES.NO_EFFECT);
      assert.equal(clickCalls, 1);

      // 5b. Slow load: initial check fails, settle re-check succeeds with ONLY 1 click (healed: true, wait_for_settle_verify)
      clickCalls = 0;
      findCalls = 0;
      mode = 'slow_load';
      const slowRes = await hub.executeTool('desktop_click', {
        ref: 'u_1',
        hwnd: 1001,
        postcondition: { elementAppears: { query: 'Loaded OK' } }
      });
      assert.equal(slowRes.ok, true);
      assert.equal(slowRes.verified, true);
      assert.equal(slowRes.healed, true);
      assert.equal(slowRes.strategyUsed, 'wait_for_settle_verify');
      assert.equal(clickCalls, 1, 'Slow-load recovery must verify without duplicate clicking');

      // 5c. Postcondition that genuinely never becomes true -> ok: false, verified: false (never ok: true!)
      mode = 'never_appears';
      const failPost = await hub.executeTool('desktop_click', {
        x: 300,
        y: 300,
        hwnd: 1001,
        postcondition: { elementAppears: { query: 'NeverThere' } },
        healing: { maxAttempts: 1 }
      });
      assert.equal(failPost.ok, false);
      assert.equal(failPost.verified, false);
      assert.equal(failPost.errorCode, 'POSTCONDITION_FAILED');
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('6. Popup cover: default reports blocker without dismissing; allowDismissPopups:true dismisses harmless popup (never sensitive)', async () => {
    const dir = makeTmpDir('di-dive-v085-popup-');
    let popupVisible = true;
    let popupTitle = 'Welcome Tip';
    let dismissed = false;
    const native = makeNativeMock(async (method, params) => {
      if (method === 'get_active_window') {
        return popupVisible
          ? { hwnd: 5555, title: popupTitle, processName: 'app.exe' }
          : { hwnd: 1001, title: 'Workspace App', processName: 'app.exe' };
      }
      if (method === 'list_windows') {
        return {
          windows: [
            { hwnd: 1001, title: 'Workspace App', processName: 'app.exe', isMinimized: false },
            ...(popupVisible ? [{ hwnd: 5555, title: popupTitle, processName: 'app.exe', isMinimized: false }] : [])
          ]
        };
      }
      if (method === 'ui_tree' && params.hwnd === 5555) {
        return {
          window: { hwnd: 5555, title: popupTitle, processName: 'app.exe' },
          elements: [{ ref: 'u_dismiss', role: 'Button', name: 'Dismiss', patterns: ['Invoke'] }]
        };
      }
      if (method === 'invoke' && params.ref === 'u_dismiss') {
        popupVisible = false;
        dismissed = true;
        return { invoked: true, verified: true };
      }
      if (method === 'click') {
        if (popupVisible) {
          throw Object.assign(new Error('[TARGET_OCCLUDED] Covered by popup hwnd=5555'), { errorCode: 'TARGET_OCCLUDED' });
        }
        return { clicked: true, verified: true };
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      // Default: refuses and reports blocker WITHOUT dismissing popup!
      await assert.rejects(
        () => hub.executeTool('desktop_click', { ref: 'u_1', hwnd: 1001 }),
        (err) => err.errorCode === 'TARGET_OCCLUDED' && err.healing?.evidence?.some((e) => e.phase === 'blocker_detected' && e.blockerHwnd === 5555)
      );
      assert.equal(dismissed, false, 'Default mode must NEVER auto-dismiss popups');

      // Explicit allowDismissPopups: true -> dismisses harmless popup and heals click cleanly!
      const healed = await hub.executeTool('desktop_click', {
        ref: 'u_1',
        hwnd: 1001,
        healing: { allowDismissPopups: true }
      });
      assert.equal(dismissed, true);
      assert.equal(healed.clicked, true);
      assert.equal(healed.healed, true);
      assert.equal(healed.strategyUsed, 'dismiss_allowed_popup');
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('7. desktop_smart_paste recovers from "Foreground verification failed" via safe 1x re-focus retry (MASTER-HANDOFF Sec 4)', async () => {
    const dir = makeTmpDir('di-dive-v085-focus-');
    let focusCalls = 0;
    const native = makeNativeMock(async (method, params) => {
      if (method === 'focus_window') {
        focusCalls += 1;
        if (focusCalls === 1) {
          throw new Error('Foreground verification failed; no further input sent.');
        }
        return { ok: true, hwnd: params.hwnd };
      }
      if (method === 'clipboard') {
        if (params.action === 'snapshot') return { ok: true, snapshotId: 'snap_1' };
        return { ok: true, text: 'prev' };
      }
      if (method === 'inspect_focused_editable') {
        return { editable: true, readable: true, readSource: 'WM_GETTEXT', text: 'Recovered paste text' };
      }
      if (method === 'hotkey') {
        return { ok: true, pasteVerified: true };
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      const res = await hub.executeTool('desktop_smart_paste', {
        hwnd: 1001,
        text: 'Recovered paste text'
      });
      assert.equal(res.ok, true);
      assert.equal(res.pasteVerified, true);
      assert.equal(res.focusRecovered, true);
      assert.equal(res.healed, true);
      assert.equal(res.failureClass, FAILURE_CLASSES.WRONG_WINDOW);
      assert.equal(res.strategyUsed, 'refocus_window');
      assert.equal(focusCalls, 2);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('8. Watchdog restarts dead native engine (ENGINE_OR_CDP_DEAD), self-tests ping, and heals action cleanly', async () => {
    const dir = makeTmpDir('di-dive-v085-watchdog-');
    let calls = 0;
    const native = makeNativeMock(async (method) => {
      if (method === 'click') {
        calls += 1;
        if (calls === 1) {
          native.setReady(false);
          throw new Error('Native bridge daemon closed (EPIPE)');
        }
        return { clicked: true, verified: true };
      }
      return undefined;
    });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    try {
      const res = await hub.executeTool('desktop_click', { ref: 'u_2', hwnd: 1001 });
      assert.equal(res.clicked, true);
      assert.equal(res.healed, true);
      assert.equal(res.failureClass, FAILURE_CLASSES.ENGINE_OR_CDP_DEAD);
      assert.equal(res.strategyUsed, 'watchdog_native_restart');
      assert.equal(native.isReady, true);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('9. Local HealingMemoryStore promotes after 2 verified wins, expires on appVersion change/TTL, stores ZERO PII, and supports HTTP inspect/clear', async () => {
    const dir = makeTmpDir('di-dive-v085-mem-');
    const store = new HealingMemoryStore(dir, { ttlMs: 120000, promoteAfter: 2 });
    const fp = buildElementFingerprint({
      role: 'Button',
      name: 'Save Draft',
      automationId: 'btnSave',
      className: 'Button',
      patterns: ['Invoke']
    });

    const first = store.recordOutcome({
      appName: 'Code.exe',
      appVersion: '1.100.0',
      windowPattern: 'user@example.com — https://secret.site/token/99887766 — Editor',
      fingerprint: fp,
      failureClass: FAILURE_CLASSES.TARGET_GONE,
      strategy: 'fingerprint_refind',
      verifiedSuccess: true,
      nowMs: 1_000_000
    });
    assert.equal(first.status, 'suggested');
    assert.equal(first.successes, 1);

    const second = store.recordOutcome({
      appName: 'Code.exe',
      appVersion: '1.100.0',
      windowPattern: 'user@example.com — https://secret.site/token/99887766 — Editor',
      fingerprint: fp,
      failureClass: FAILURE_CLASSES.TARGET_GONE,
      strategy: 'fingerprint_refind',
      verifiedSuccess: true,
      nowMs: 1_001_000
    });
    assert.equal(second.status, 'promoted');
    assert.equal(second.successes, 2);

    // Privacy check: disk file MUST NOT contain raw email, URL, or 4+ digit token!
    const rawDisk = fs.readFileSync(path.join(dir, 'healing-memory.json'), 'utf8');
    assert.equal(rawDisk.includes('user@example.com'), false);
    assert.equal(rawDisk.includes('secret.site'), false);
    assert.equal(rawDisk.includes('99887766'), false);

    // App version update expires old memory!
    const afterUpgrade = store.lookup({
      appName: 'Code.exe',
      appVersion: '1.101.0',
      windowPattern: 'user@example.com — https://secret.site/token/99887766 — Editor',
      fingerprintHash: second.fingerprintHash,
      failureClass: FAILURE_CLASSES.TARGET_GONE,
      nowMs: 1_002_000
    });
    assert.equal(afterUpgrade, null);

    // Re-add and verify HTTP GET/DELETE /api/healing/memory on real loopback DiDriveHub
    const native = makeNativeMock(async () => undefined);
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    await hub.start({ startHttp: true, startNative: false });
    try {
      hub.healingMemory.recordOutcome({
        appName: 'Notepad.exe',
        appVersion: '11.0',
        windowPattern: 'Notes',
        fingerprint: fp,
        failureClass: FAILURE_CLASSES.WRONG_WINDOW,
        strategy: 'refocus_window',
        verifiedSuccess: true
      });
      const getRes = await httpJson(hub.port, hub.token, 'GET', '/api/healing/memory');
      assert.equal(getRes.status, 200);
      assert.equal(getRes.json.total, 1);

      const delRes = await httpJson(hub.port, hub.token, 'DELETE', '/api/healing/memory');
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.cleared, 1);

      const getAfter = await httpJson(hub.port, hub.token, 'GET', '/api/healing/memory');
      assert.equal(getAfter.json.total, 0);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

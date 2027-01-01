'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DiDriveHub } = require('../src/hub');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeNativeStub({ onCall } = {}) {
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
        const out = await onCall(method, params);
        if (out !== undefined) return out;
      }
      if (method === 'status') return { ok: true, activeWindow: { title: 'Gmail - Google Chrome', processName: 'chrome' } };
      if (method === 'ui_tree') return { ok: true, window: { title: 'Gmail - Google Chrome', processName: 'chrome' }, elements: [], elementCount: 0 };
      if (method === 'invoke') return { ok: true, invoked: true, pointerMoved: false, backgroundSafe: true, pattern: 'InvokePattern' };
      if (method === 'set_value') return { ok: true, updated: true, pointerMoved: false, backgroundSafe: true, mode: 'ValuePattern' };
      if (method === 'annotate') return { ok: true };
      return { ok: true, method, params };
    }
  };
}

test('Test D.1: desktop_invoke and desktop_set_value default to movePointer=false (zero physical cursor hijack)', async () => {
  const dir = makeTmpDir('di-dive-bg-default-');
  const native = makeNativeStub();
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'auto', nativeBridge: native, antigravityHostEnabled: false });

  try {
    const inv = await hub.executeTool('desktop_invoke', { ref: 'u_43' });
    assert.equal(inv.invoked, true);
    const invCall = native.calls.find((c) => c.method === 'invoke');
    assert.equal(invCall.params.movePointer, false, 'desktop_invoke must NOT move physical mouse by default');

    const sv = await hub.executeTool('desktop_set_value', { ref: 'u_44', value: 'Hello' });
    assert.equal(sv.updated, true);
    const svCall = native.calls.find((c) => c.method === 'set_value');
    assert.equal(svCall.params.movePointer, false, 'desktop_set_value must NOT move physical mouse by default');
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Test D.2: background_only mode (set_input_mode / noPhysicalMouse) returns structured PHYSICAL_MOUSE_REQUIRED error code instead of moving mouse', async () => {
  const dir = makeTmpDir('di-dive-bg-only-');
  const native = makeNativeStub({
    onCall: async (method, params) => {
      if (method === 'invoke' && params.ref === 'u_canvas_only') {
        throw new Error('[PHYSICAL_MOUSE_REQUIRED] Target UIA element does not expose Invoke/Toggle/Selection/ExpandCollapse patterns.');
      }
      return undefined;
    }
  });
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'auto', nativeBridge: native, antigravityHostEnabled: false });

  try {
    // Switch hub to background_only mode via desktop_safety(action="set_input_mode")
    const safety = await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'background_only' });
    assert.equal(safety.inputMode, 'background_only');
    assert.equal(safety.backgroundInputOnly, true);

    // 1. Raw coordinate desktop_click MUST fail with errorCode='PHYSICAL_MOUSE_REQUIRED' and NEVER call native click!
    await assert.rejects(
      () => hub.executeTool('desktop_click', { x: 500, y: 400 }),
      (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED' && /PHYSICAL_MOUSE_REQUIRED/.test(err.message)
    );
    assert.equal(native.calls.filter((c) => c.method === 'click').length, 0);

    // 2. desktop_move and desktop_drag without explicit Win32/CDP target MUST fail with PHYSICAL_MOUSE_REQUIRED;
    //    desktop_scroll now routes through background tiers (CDP -> UIA ScrollPattern -> Win32 WM_MOUSEWHEEL) with noPhysicalMouse=true!
    for (const [tool, args] of [
      ['desktop_move', { x: 300, y: 300 }],
      ['desktop_drag', { fromX: 100, fromY: 100, toX: 200, toY: 200 }]
    ]) {
      await assert.rejects(
        () => hub.executeTool(tool, args),
        (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED'
      );
    }
    const bgScroll = await hub.executeTool('desktop_scroll', { amount: -240 });
    assert.equal(bgScroll.ok, true);
    const scrollCall = native.calls.find((c) => c.method === 'scroll');
    assert.ok(scrollCall);
    assert.equal(scrollCall.params.noPhysicalMouse, true);
    assert.equal(scrollCall.params.physicalMouse, false);

    // 3. desktop_click with a UIA ref routes cursor-free via UIA invoke (fallbackClick=false, movePointer=false)
    const uiaClick = await hub.executeTool('desktop_click', { ref: 'u_43' });
    assert.equal(uiaClick.clicked, true);
    assert.equal(uiaClick.mode, 'uia_background_invoke');
    const lastInv = native.calls.filter((c) => c.method === 'invoke').pop();
    assert.equal(lastInv.params.fallbackClick, false);
    assert.equal(lastInv.params.movePointer, false);
    assert.equal(lastInv.params.noPhysicalMouse, true);

    // 4. UIA element without InvokePattern fails cleanly with PHYSICAL_MOUSE_REQUIRED (never stale click)
    await assert.rejects(
      () => hub.executeTool('desktop_click', { ref: 'u_canvas_only' }),
      (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED'
    );

    // 5. desktop_ui_tree raises default maxDepth to 24 for Chrome/browser targets
    await hub.executeTool('desktop_ui_tree', { processName: 'chrome' });
    const uiCall = native.calls.find((c) => c.method === 'ui_tree');
    assert.equal(uiCall.params.maxDepth, 24);
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Test D.3: virtual_pointer mode requires identified virtual pointer (di-dive-vptr-1), glides virtually without touching physical mouse, and fails closed with VIRTUAL_POINTER_REQUIRED when overlay is unavailable', async () => {
  const dir = makeTmpDir('di-dive-vptr-');
  const native = makeNativeStub({
    onCall: async (method, params) => {
      if (method === 'virtual_pointer_move') {
        return {
          ok: true,
          virtualPointerId: 'di-dive-vptr-1',
          visible: true,
          physicalMouseTouched: false,
          x: params.x,
          y: params.y
        };
      }
      if (method === 'invoke' && params.ref === 'u_no_overlay') {
        throw new Error('[VIRTUAL_POINTER_REQUIRED] DI Dive cannot operate without its own identified, visible virtual mouse pointer (di-dive-vptr-1).');
      }
      return undefined;
    }
  });
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'auto', nativeBridge: native, antigravityHostEnabled: false });

  try {
    const modeRes = await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
    assert.equal(modeRes.inputMode, 'virtual_pointer');
    assert.equal(modeRes.requireVirtualPointer, true);
    assert.equal(modeRes.virtualPointer.id, 'di-dive-vptr-1');
    assert.equal(modeRes.virtualPointer.separateFromPhysicalMouse, true);

    // 1. desktop_move in virtual_pointer mode routes to decoupled virtual_pointer_move (ZERO physical mouse move)
    const mv = await hub.executeTool('desktop_move', { x: 610, y: 390, name: 'Compose' });
    assert.equal(mv.virtualPointerId, 'di-dive-vptr-1');
    assert.equal(mv.physicalMouseTouched, false);
    assert.equal(native.calls.filter((c) => c.method === 'move').length, 0);
    assert.equal(native.calls.filter((c) => c.method === 'virtual_pointer_move').length, 1);

    // 1b. desktop_click (left) in virtual_pointer mode enables virtualPointerTap (di-dive-vptr-1 + Windows InjectTouchInput, 0px physical mouse)
    const tapClick = await hub.executeTool('desktop_click', { x: 108, y: 285 });
    assert.equal(tapClick.ok, true);
    const clickCall = native.calls.find((c) => c.method === 'click');
    assert.equal(clickCall.params.virtualPointerTap, true);
    assert.equal(clickCall.params.requireVirtualPointer, true);

    // 1c. Right-click in virtual_pointer mode refuses with PHYSICAL_MOUSE_REQUIRED (touch cannot right-click)
    await assert.rejects(
      () => hub.executeTool('desktop_click', { x: 108, y: 285, button: 'right' }),
      (err) => err.errorCode === 'PHYSICAL_MOUSE_REQUIRED'
    );

    // 2. If native overlay reports unavailable, fails closed with VIRTUAL_POINTER_REQUIRED
    await assert.rejects(
      () => hub.executeTool('desktop_invoke', { ref: 'u_no_overlay' }),
      (err) => err.errorCode === 'VIRTUAL_POINTER_REQUIRED' && /VIRTUAL_POINTER_REQUIRED/.test(err.message)
    );

    // 3. If native bridge itself is not ready, hub immediately rejects with VIRTUAL_POINTER_REQUIRED
    native.isReady = false;
    await assert.rejects(
      () => hub.executeTool('desktop_invoke', { ref: 'u_43' }),
      (err) => err.errorCode === 'VIRTUAL_POINTER_REQUIRED'
    );
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

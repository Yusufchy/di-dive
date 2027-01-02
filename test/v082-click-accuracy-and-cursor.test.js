/**
 * DI Dive — Click Accuracy, captureId Coordinate Mapping, Pre-Click Hit Test,
 * Straight-Line Cursor (Zero Trail), and Electron Edit Matching Unit & Hub Tests
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DiDriveHub } = require('../src/hub');
const { TOOLS, validateToolArgs } = require('../src/tools');
const { isWriteTool, checkActionRisk } = require('../src/security');
const { formatToolResult } = require('../src/mcp-protocol');
const {
  imagePointToScreen,
  screenPointToImage,
  screenPointToAbsoluteMouse,
  minimumJerkProfile,
  computeStraightLineDurationMs,
  sampleStraightLineTrajectory
} = require('../src/capture-coords');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeNativeStub(onCall) {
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
      if (method === 'get_active_window') {
        return { hwnd: 5555, title: 'Notepad', processName: 'notepad', bounds: { x: 100, y: 100, width: 800, height: 600 } };
      }
      if (method === 'get_cursor_pos') return { x: 400, y: 400 };
      if (method === 'list_windows') return { count: 1, windows: [{ hwnd: 5555, title: 'Notepad', processName: 'notepad', isMinimized: false }] };
      if (method === 'annotate') return { ok: true };
      return { ok: true, method, params };
    }
  };
}

test('B.6 & B.8: 50 random captureId points land within <= 1 px at 100%, 125%, and 150% scaling AND negative-origin secondary monitors', () => {
  const scenarios = [
    { label: '100% primary 1920x1080 -> 1920x1080', originX: 0, originY: 0, physicalWidth: 1920, physicalHeight: 1080, width: 1920, height: 1080 },
    { label: '125% downscaled 1600x1000 -> 1280x800', originX: 120, originY: 80, physicalWidth: 1600, physicalHeight: 1000, width: 1280, height: 800 },
    { label: '150% downscaled 1920x1080 -> 1280x720', originX: 0, originY: 0, physicalWidth: 1920, physicalHeight: 1080, width: 1280, height: 720 },
    { label: 'Negative-origin left monitor 125% (-1920, -180)', originX: -1920, originY: -180, physicalWidth: 1600, physicalHeight: 1000, width: 1280, height: 800 },
    { label: 'Negative-origin left monitor 150% (-2560, -240)', originX: -2560, originY: -240, physicalWidth: 1920, physicalHeight: 1080, width: 1280, height: 720 }
  ];

  // Deterministic PRNG for reproducible 50-point verification per scenario
  let seed = 20270102;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (const sc of scenarios) {
    let maxErr = 0;
    for (let i = 0; i < 50; i++) {
      const trueX = sc.originX + Math.floor(rand() * sc.physicalWidth);
      const trueY = sc.originY + Math.floor(rand() * sc.physicalHeight);
      const imgPt = screenPointToImage(sc, trueX, trueY);
      const mapped = imagePointToScreen(sc, imgPt.x, imgPt.y);
      const err = Math.max(Math.abs(mapped.x - trueX), Math.abs(mapped.y - trueY));
      if (err > maxErr) maxErr = err;
      assert.ok(err <= 1, `${sc.label} point #${i}: expected <=1px, got err=${err} (true=${trueX},${trueY} mapped=${mapped.x},${mapped.y})`);
    }
    assert.ok(maxErr <= 1, `${sc.label} maxErr=${maxErr}`);
  }
});

test('B.8: SendInput absolute virtual-desktop mapping lands within <= 1 px (0 px after correction) across multi-monitor negative origins', () => {
  const desktops = [
    { x: 0, y: 0, width: 1920, height: 1080 },
    { x: -1920, y: 0, width: 3840, height: 1080 },
    { x: -2560, y: -360, width: 4480, height: 1440 }
  ];
  for (const vs of desktops) {
    for (let i = 0; i < 50; i++) {
      const tx = vs.x + Math.floor(((i * 97) % vs.width));
      const ty = vs.y + Math.floor(((i * 53) % vs.height));
      const m = screenPointToAbsoluteMouse(tx, ty, vs);
      assert.ok(Math.abs(m.errX) <= 1 && Math.abs(m.errY) <= 1, `Absolute coord error > 1px at (${tx},${ty}): err=(${m.errX},${m.errY})`);
    }
  }
});

test('D.10-D.11: Straight-line minimum-jerk trajectory has 0 Bezier arc and 120-250ms duration', () => {
  assert.equal(minimumJerkProfile(0), 0);
  assert.equal(minimumJerkProfile(0.5), 0.5);
  assert.equal(minimumJerkProfile(1), 1);

  assert.equal(computeStraightLineDurationMs(50, -1), 126);
  assert.equal(computeStraightLineDurationMs(2000, -1), 250);
  assert.equal(computeStraightLineDurationMs(500, 0), 0);
  assert.equal(computeStraightLineDurationMs(500, 40), 120);
  assert.equal(computeStraightLineDurationMs(500, 900), 250);

  const pts = sampleStraightLineTrajectory(120, 180, 940, 620, 20);
  assert.deepEqual({ x: pts[0].x, y: pts[0].y }, { x: 120, y: 180 });
  assert.deepEqual({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y }, { x: 940, y: 620 });

  const dx = 940 - 120;
  const dy = 620 - 180;
  const len = Math.hypot(dx, dy);
  let maxPerp = 0;
  for (const p of pts) {
    const perp = Math.abs((p.x - 120) * dy - (p.y - 180) * dx) / len;
    if (perp > maxPerp) maxPerp = perp;
  }
  assert.ok(maxPerp <= 0.75, `Straight-line trajectory must have zero Bezier curve; maxPerp=${maxPerp}`);
});

test('D.10-D.12 & A-E static native invariants: breadcrumb trail completely removed, straight-line motion, click-through WM_NCHITTEST, DWM bounds, and hit-test helpers present', () => {
  const cs = fs.readFileSync(path.join(__dirname, '..', 'native', 'windows', 'DiDriveNative.cs'), 'utf8');
  assert.equal(cs.includes('_cursorTrail'), false, '_cursorTrail must be completely removed');
  assert.equal(cs.includes('struct TrailPoint'), false, 'TrailPoint struct must be completely removed');
  assert.equal(cs.includes('brDot'), false, 'Breadcrumb dot painter must be completely removed');
  assert.equal(cs.includes('arcOffset'), false, 'Bezier arcOffset must be completely removed');
  assert.ok(cs.includes('WM_NCHITTEST') && cs.includes('HTTRANSPARENT'), 'VisualOverlayForm must return HTTRANSPARENT on WM_NCHITTEST');
  assert.ok(cs.includes('DWMWA_EXTENDED_FRAME_BOUNDS') && cs.includes('GetAccurateWindowRect'), 'Must use DWMWA_EXTENDED_FRAME_BOUNDS');
  assert.ok(cs.includes('TryGetClickablePoint') && cs.includes('grid_3x3') && cs.includes('[TARGET_MISMATCH]'), 'Must implement pre-click hit-test ladder');
  assert.ok(cs.includes('[CAPTURE_STALE]') && cs.includes('ResolveCapturePoint'), 'Must enforce captureId staleness checks');
  assert.ok(cs.includes('IsEditableInputElement') && cs.includes('FindContainingRefAtPoint'), 'Must include Electron Edit matching and containing-ref hints');
  assert.ok(cs.includes('InvokePattern.InvokedEvent') && cs.includes('EvaluateClickVerificationAfter'), 'Must perform honest 5-signal post-click verification');
});

test('A.5: desktop_click({ dryRun: true }) is read-only, allowed in read_only mode, preserves 27 tools, and formats crosshair PNG crop in MCP protocol', async () => {
  assert.equal(TOOLS.length, 28, 'Must preserve exact 28-tool contract (27 existing + desktop_tool_search)');
  assert.equal(isWriteTool('desktop_click', { dryRun: true, x: 100, y: 100 }), false);
  assert.equal(isWriteTool('desktop_click', { x: 100, y: 100 }), true);

  const roRisk = checkActionRisk('desktop_click', { dryRun: true, x: 100, y: 100 }, 'read_only');
  assert.equal(roRisk.allowed, true);
  assert.equal(roRisk.riskTier || roRisk.tier, 'tier_a');

  const schemaCheck = validateToolArgs('desktop_click', {
    captureId: 'cap_1_000001',
    x: 200,
    y: 150,
    dryRun: true,
    expect: { name: 'Save', role: 'Button', hwnd: 5555 }
  });
  assert.equal(schemaCheck.ok, true);

  const dir = makeTmpDir('di-dive-dryrun-');
  const native = makeNativeStub(async (method, params) => {
    if (method === 'probe_point') {
      return {
        dryRun: true,
        probed: true,
        clicked: false,
        wouldClick: true,
        x: 300,
        y: 225,
        element: { role: 'Button', name: 'Save', ref: 'u_7' },
        window: { hwnd: 5555, title: 'Notepad', processName: 'notepad' },
        crop: { width: 120, height: 120, crosshairX: 60, crosshairY: 60, format: 'png', mimeType: 'image/png', base64: 'iVBORw0KGgo=' },
        physicalMouseTouched: false,
        cursorDeltaPx: 0
      };
    }
    return undefined;
  });
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'read_only', nativeBridge: native, antigravityHostEnabled: false });

  try {
    const res = await hub.executeTool('desktop_click', { dryRun: true, captureId: 'cap_1_000001', x: 200, y: 150, expect: { name: 'Save', role: 'Button' } });
    assert.equal(res.dryRun, true);
    assert.equal(res.clicked, false);
    assert.equal(res.wouldClick, true);
    assert.equal(native.calls.filter((c) => c.method === 'click').length, 0, 'dryRun must never call native click');

    const formatted = formatToolResult('desktop_click', res);
    assert.equal(formatted.content[0].type, 'image');
    assert.equal(formatted.content[0].mimeType, 'image/png');
    assert.equal(formatted.structuredContent.crop.base64, undefined);
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('A.5 & B.6-B.7: hub resolves captureId across click/drag/scroll/smart_paste, refuses CAPTURE_STALE, and enforces expect before CDP click', async () => {
  const dir = makeTmpDir('di-dive-capid-');
  let cdpClickCount = 0;
  const native = makeNativeStub(async (method, params) => {
    if (method === 'resolve_capture_point') {
      if (params.captureId === 'cap_stale') {
        throw new Error('[CAPTURE_STALE] Window moved since capture.');
      }
      return {
        ok: true,
        captureId: params.captureId,
        imageX: params.x,
        imageY: params.y,
        x: Math.round(params.x * 1.5),
        y: Math.round(params.y * 1.5),
        hwnd: 5555,
        scaleX: 1.5,
        scaleY: 1.5
      };
    }
    if (method === 'probe_point') {
      return {
        dryRun: true,
        wouldClick: false,
        errorCode: 'TARGET_MISMATCH',
        mismatchReason: '[TARGET_MISMATCH] Expected Button "Send", found Pane "Sidebar".'
      };
    }
    if (method === 'click') {
      return { clicked: true, verified: true, x: params.x, y: params.y, hwnd: params.hwnd, physicalMouseTouched: false, cursorDeltaPx: 0 };
    }
    if (method === 'scroll') {
      return { scrolled: true, verified: true, x: params.x, y: params.y, physicalMouseTouched: false, cursorDeltaPx: 0 };
    }
    return undefined;
  });

  const hub = new DiDriveHub({
    port: 0,
    stateDir: dir,
    autonomyMode: 'auto',
    nativeBridge: native,
    antigravityHostEnabled: false,
    chromeCdpClicker: async () => {
      cdpClickCount++;
      return { matched: true, verified: true };
    }
  });

  try {
    // 1. captureId resolves image pixels -> physical screen pixels on click & scroll
    const clickRes = await hub.executeTool('desktop_click', { captureId: 'cap_fresh', x: 100, y: 80 });
    assert.equal(clickRes.x, 150);
    assert.equal(clickRes.y, 120);
    assert.equal(clickRes.capture.captureId, 'cap_fresh');

    const scrollRes = await hub.executeTool('desktop_scroll', { captureId: 'cap_fresh', x: 200, y: 100, amount: -240 });
    assert.equal(scrollRes.x, 300);
    assert.equal(scrollRes.y, 150);
    assert.equal(scrollRes.capture.captureId, 'cap_fresh');

    // 2. Stale captureId fails closed with CAPTURE_STALE on click, drag, scroll, and smart_paste
    for (const [tool, args] of [
      ['desktop_click', { captureId: 'cap_stale', x: 10, y: 10 }],
      ['desktop_drag', { captureId: 'cap_stale', fromX: 10, fromY: 10, toX: 50, toY: 50 }],
      ['desktop_scroll', { captureId: 'cap_stale', x: 10, y: 10, amount: -120 }],
      ['desktop_smart_paste', { captureId: 'cap_stale', x: 10, y: 10, text: 'hello' }]
    ]) {
      await assert.rejects(
        () => hub.executeTool(tool, args),
        (err) => err.errorCode === 'CAPTURE_STALE' && /CAPTURE_STALE/.test(err.message)
      );
    }

    // 3. expect mismatch blocks BEFORE Tier B.1 CDP click ever fires!
    await assert.rejects(
      () => hub.executeTool('desktop_click', { x: 400, y: 300, cdpPort: 9222, expect: { name: 'Send', role: 'Button' } }),
      (err) => err.errorCode === 'TARGET_MISMATCH'
    );
    assert.equal(cdpClickCount, 0, 'CDP click must NOT fire when expect fails');
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

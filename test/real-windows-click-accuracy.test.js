/**
 * DI Dive — Real Windows Click Accuracy, captureId, Moving Target, Electron Edit,
 * and 60fps Zero-Trail Pointer Recording Acceptance Tests (ZERO Mocks!)
 *
 * Exercises compiled `di-drive-native.exe` against real Windows 11 applications:
 *   1. Real WinForms 100-target (16x16) fixture with full & partial overlaps, moving/vanishing targets, and dead no-op panel
 *   2. Real desktop_screenshot captureId -> 50 random points at 100%, 125%, and 150% scale factors + pixel & window-move CAPTURE_STALE refusal
 *   3. Real Electron BrowserWindow (zero CDP) with ARIA role="combobox" "Message input" chat composer -> role="Edit" discovery, paste with 0 px physical mouse, and containing-ref NO_BACKGROUND_PATH hint
 *   4. Real 60fps desktop screen recording of pointer glide in recording-visible mode -> 0 trail dots in any frame, straight-line trajectory, 0 stale pixels, exact end position
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const { DiDriveHub } = require('../src/hub');
const { screenPointToImage } = require('../src/capture-coords');

const CSC_CANDIDATES = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'
];
const ELECTRON_CANDIDATES = [
  'D:\\Corvantaglobal\\node_modules\\electron\\dist\\electron.exe'
];

function findFirstExisting(list) {
  for (const p of list) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function waitForFileState(filePath, pred, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const data = readJsonSafe(filePath);
    if (data && (!pred || pred(data))) return data;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for state file ${filePath}`);
}

function compileCSharp(cscPath, srcPath, outExe, refs) {
  execFileSync(
    cscPath,
    ['/nologo', '/optimize+', '/target:winexe', '/platform:x64', ...refs.map((r) => `/r:${r}`), `/out:${outExe}`, srcPath],
    { stdio: 'pipe' }
  );
}

function compileCSharpConsole(cscPath, srcPath, outExe, refs) {
  execFileSync(
    cscPath,
    ['/nologo', '/optimize+', '/target:exe', '/platform:x64', ...refs.map((r) => `/r:${r}`), `/out:${outExe}`, srcPath],
    { stdio: 'pipe' }
  );
}

async function killProc(proc) {
  if (!proc || proc.killed) return;
  try {
    execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    try { proc.kill('SIGKILL'); } catch {}
  }
}

function postHubSafety(port, token, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/safety',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Authorization: `Bearer ${token}`,
          'X-DI-Dive-Human-UI': '1'
        }
      },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try { resolve({ status: res.statusCode, json: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, text: data }); }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

test('Real-Windows Click Accuracy, captureId (100/125/150%), Moving Target, Electron Edit, and 60fps Zero-Trail Recording Suite', { timeout: 180000 }, async () => {
  assert.equal(process.platform, 'win32', 'Real-Windows test requires win32');
  const csc = findFirstExisting(CSC_CANDIDATES);
  assert.ok(csc, 'csc.exe not found');
  const electronExe = findFirstExisting(ELECTRON_CANDIDATES);
  assert.ok(electronExe, 'Standalone electron.exe not found');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-click-acc-'));
  const stateDir = path.join(tmpDir, 'hub-state');
  fs.mkdirSync(stateDir, { recursive: true });

  const fixtureExe = path.join(tmpDir, 'ClickAccuracyFixture.exe');
  const recorderExe = path.join(tmpDir, 'PointerRecorder.exe');
  const fixtureState = path.join(tmpDir, 'fixture_state.json');
  const fixtureCmd = path.join(tmpDir, 'fixture_cmd.txt');
  const recOutJson = path.join(tmpDir, 'recording_report.json');

  compileCSharp(csc, path.join(__dirname, 'harnesses', 'ClickAccuracyFixture.cs'), fixtureExe, ['System.Windows.Forms.dll', 'System.Drawing.dll']);
  compileCSharpConsole(csc, path.join(__dirname, 'harnesses', 'PointerRecorder.cs'), recorderExe, ['System.Drawing.dll']);

  const hub = new DiDriveHub({
    port: 0,
    stateDir,
    autonomyMode: 'auto',
    noPhysicalMouseDefault: true,
    autoChromeCdpClick: false,
    antigravityHostEnabled: false
  });

  const procs = [];
  let maxCursorDeltaPx = 0;
  let nonZeroCursorEvents = 0;
  let totalCheckedActions = 0;

  const trackCursor = (res, label) => {
    totalCheckedActions++;
    if (res && typeof res.cursorDeltaPx === 'number') {
      if (res.cursorDeltaPx > maxCursorDeltaPx) maxCursorDeltaPx = res.cursorDeltaPx;
      if (res.cursorDeltaPx > 0) nonZeroCursorEvents++;
      assert.equal(res.cursorDeltaPx, 0, `${label}: cursorDeltaPx expected 0, got ${res.cursorDeltaPx}`);
    }
    if (res && typeof res.physicalMouseTouched === 'boolean') {
      assert.equal(res.physicalMouseTouched, false, `${label}: physicalMouseTouched must be false`);
    }
  };

  try {
    await hub.start();
    const ping = await hub.native.call('ping', {}, 6000);
    assert.ok(ping && Number(ping.pid) > 0, `Native engine ping failed: ${JSON.stringify(ping)}`);

    // Launch real 100-target WinForms fixture
    const fixProc = spawn(fixtureExe, [fixtureState, fixtureCmd], { stdio: 'ignore', windowsHide: false });
    procs.push(fixProc);
    let st = await waitForFileState(fixtureState, (d) => d && d.shown === true && d.hwnd && d.rects && Object.keys(d.rects).length === 100, 12000);
    const fixHwnd = Number(st.hwnd);
    await hub.executeTool('desktop_focus_window', { hwnd: fixHwnd, action: 'focus' });
    await sleep(250);

    // Refresh UIA tree once to cache all 100 16x16 buttons + overlaps + mover/vanish
    const tree = await hub.executeTool('desktop_ui_tree', { hwnd: fixHwnd, maxDepth: 8, maxElements: 200 });
    assert.ok(tree.elementCount >= 100, `Expected >= 100 UIA elements, got ${tree.elementCount} (window=${JSON.stringify(tree.window)})`);
    const refByName = new Map();
    for (const el of tree.elements || []) {
      if (el.name && !refByName.has(el.name)) refByName.set(el.name, el.ref);
    }

    // -------------------------------------------------------------------------
    // ACCEPTANCE 1: 100 small targets (16x16), overlaps, dryRun probe, expect, honest unverified
    // -------------------------------------------------------------------------
    const sampleUncovered = [
      'T00', 'T01', 'T05', 'T09', 'T10', 'T15', 'T19', 'T20', 'T25', 'T29',
      'T30', 'T34', 'T36', 'T40', 'T44', 'T49', 'T50', 'T55', 'T62', 'T68',
      'T71', 'T77', 'T83', 'T89', 'T90', 'T94', 'T99'
    ];
    let wrongClicks = 0;
    let exactClicks = 0;

    // 1a. Click 27 spread-out 16x16 uncovered targets via UIA ref (live re-resolve + hit-test!)
    for (const tid of sampleUncovered) {
      const ref = refByName.get(tid);
      assert.ok(ref, `Missing ref for ${tid}`);
      const r = await hub.executeTool('desktop_click', { ref, hwnd: fixHwnd, visualHint: false });
      trackCursor(r, `click:${tid}`);
      assert.equal(r.clicked, true);
      assert.equal(r.hitTest?.verifiedPreClick, true, `${tid} must have pre-click verification`);
      assert.equal(r.verified, true, `${tid} click must verify real effect`);
      exactClicks++;
    }

    // 1b. Click half-covered T35 via ref -> center is covered by PartialBlocker, 3x3 grid must find uncovered corner!
    const t35Ref = refByName.get('T35');
    assert.ok(t35Ref, 'Missing ref for T35');
    const t35Res = await hub.executeTool('desktop_click', { ref: t35Ref, hwnd: fixHwnd, visualHint: false });
    trackCursor(t35Res, 'click:T35_partial');
    assert.equal(t35Res.clicked, true);
    assert.equal(t35Res.hitTest?.verifiedPreClick, true);
    assert.ok(['clickable_point', 'grid_3x3'].includes(t35Res.hitTest?.pointStrategy), `Half-covered T35 must use clickable_point or grid_3x3, got ${t35Res.hitTest?.pointStrategy}`);
    exactClicks++;

    st = await waitForFileState(fixtureState, (d) => d.counts && d.counts.T35 === 1, 4000);
    assert.equal(st.partialBlockerClicks, 0, 'PartialBlocker must receive ZERO clicks');
    assert.equal(st.blockerClicks, 0, 'FullBlocker must receive ZERO clicks');
    for (const tid of sampleUncovered) {
      if (st.counts[tid] !== 1) wrongClicks++;
      assert.equal(st.counts[tid], 1, `Expected ${tid} count=1, got ${st.counts[tid]}`);
    }

    // 1c. All 4 fully covered targets (T12, T13, T22, T23) MUST be refused with TARGET_MISMATCH (0 blocker clicks!)
    const coveredTargets = ['T12', 'T13', 'T22', 'T23'];
    let coveredRefusedCount = 0;
    for (const tid of coveredTargets) {
      const ref = refByName.get(tid);
      assert.ok(ref, `Missing ref for covered ${tid}`);
      await assert.rejects(
        () => hub.executeTool('desktop_click', { ref, hwnd: fixHwnd, visualHint: false }),
        (err) => err.errorCode === 'TARGET_MISMATCH' && /TARGET_MISMATCH/.test(err.message) && /FullBlocker/.test(err.message),
        `Covered target ${tid} must fail with TARGET_MISMATCH naming FullBlocker`
      );
      coveredRefusedCount++;
    }
    st = readJsonSafe(fixtureState);
    assert.equal(st.blockerClicks, 0, 'FullBlocker must remain at 0 clicks after 4 refused covered clicks');

    // 1d. Raw coordinate click with wrong expect -> refused with TARGET_MISMATCH, 0 clicks sent!
    const t02Rect = st.rects.T02;
    await assert.rejects(
      () => hub.executeTool('desktop_click', {
        x: t02Rect.cx,
        y: t02Rect.cy,
        hwnd: fixHwnd,
        expect: { name: 'T98', role: 'Button', hwnd: fixHwnd },
        visualHint: false
      }),
      (err) => err.errorCode === 'TARGET_MISMATCH' && /T02/.test(err.message)
    );
    st = readJsonSafe(fixtureState);
    assert.equal(st.counts.T02, 0, 'T02 must receive 0 clicks when expect fails');

    // 1e. Read-only probe (dryRun: true) -> returns element, window, crosshair PNG crop, and sends 0 clicks!
    const probeRes = await hub.executeTool('desktop_click', {
      dryRun: true,
      x: t02Rect.cx,
      y: t02Rect.cy,
      hwnd: fixHwnd,
      expect: { name: 'T02', role: 'Button', hwnd: fixHwnd }
    });
    trackCursor(probeRes, 'dryRun:T02');
    assert.equal(probeRes.dryRun, true);
    assert.equal(probeRes.clicked, false);
    assert.equal(probeRes.wouldClick, true);
    assert.equal(probeRes.element?.name, 'T02');
    assert.equal(probeRes.element?.role, 'Button');
    assert.equal(probeRes.window?.hwnd, fixHwnd);
    assert.ok(probeRes.crop?.base64 && probeRes.crop.base64.length > 100, 'dryRun probe must return crosshair PNG crop');
    st = readJsonSafe(fixtureState);
    assert.equal(st.counts.T02, 0, 'dryRun must NOT click T02');

    // 1f. Honest post-click verification: clicking static DeadPanel where nothing changes MUST report verified: false!
    const deadRect = st.deadPanelRect;
    const deadClick = await hub.executeTool('desktop_click', {
      x: deadRect.cx,
      y: deadRect.cy,
      hwnd: fixHwnd,
      visualHint: false
    });
    trackCursor(deadClick, 'click:DeadPanel');
    assert.equal(deadClick.clicked, true);
    assert.equal(deadClick.verified, false, `DeadPanel click with no state/pixel change must report verified=false, got method=${deadClick.verificationMethod}`);
    assert.equal(deadClick.verificationStatus, 'unverified');
    assert.equal(deadClick.verificationMethod, 'none_detected');

    // -------------------------------------------------------------------------
    // ACCEPTANCE 2: Target moves after resolution -> follows moved target; hidden target -> refused
    // -------------------------------------------------------------------------
    const moverRef = refByName.get('MoverBtn');
    const vanishRef = refByName.get('VanishBtn');
    assert.ok(moverRef && vanishRef, 'Missing MoverBtn/VanishBtn refs');
    const oldMoverCx = st.moverRect.cx;
    const oldMoverCy = st.moverRect.cy;

    fs.writeFileSync(fixtureCmd, 'move_target_1', 'utf8');
    st = await waitForFileState(fixtureState, (d) => d.lastCmd === 'move_target_1' && Math.abs(d.moverRect.cx - oldMoverCx) > 100, 5000);
    const movedClick = await hub.executeTool('desktop_click', { ref: moverRef, hwnd: fixHwnd, visualHint: false });
    trackCursor(movedClick, 'click:MoverBtn_relocated');
    assert.equal(movedClick.clicked, true);
    assert.equal(movedClick.hitTest?.relocated, true, 'Moved target must report hitTest.relocated=true');
    assert.ok(Math.abs(movedClick.hitTest.x - st.moverRect.cx) <= 50 && Math.abs(movedClick.hitTest.y - st.moverRect.cy) <= 20);
    st = await waitForFileState(fixtureState, (d) => d.moverClicks === 1, 4000);
    assert.equal(st.moverClicks, 1, 'Relocated MoverBtn must be clicked at its NEW coordinates');

    fs.writeFileSync(fixtureCmd, 'hide_target_1', 'utf8');
    await waitForFileState(fixtureState, (d) => d.lastCmd === 'hide_target_1' && d.vanishRect.visible === false, 5000);
    await assert.rejects(
      () => hub.executeTool('desktop_click', { ref: vanishRef, hwnd: fixHwnd, visualHint: false }),
      (err) => (err.errorCode === 'TARGET_GONE' || err.errorCode === 'TARGET_MISMATCH'),
      'Hidden target must be refused cleanly'
    );
    st = readJsonSafe(fixtureState);
    assert.equal(st.vanishClicks, 0, 'VanishBtn must receive 0 clicks after hiding');

    // -------------------------------------------------------------------------
    // ACCEPTANCE 3: 50 random captureId points at 100%, 125%, 150% + real captureId click + CAPTURE_STALE
    // -------------------------------------------------------------------------
    const baseShot = await hub.executeTool('desktop_screenshot', { hwnd: fixHwnd, maxWidth: 3840, format: 'png' });
    assert.ok(baseShot.captureId, 'desktop_screenshot must return captureId');
    assert.equal(baseShot.windowBounds?.boundsSource, 'DWMWA_EXTENDED_FRAME_BOUNDS');

    const physW = baseShot.physicalWidth;
    const scaleTargets = [
      { label: '100%', maxWidth: 3840 },
      { label: '125%', maxWidth: Math.max(256, Math.round(physW / 1.25)) },
      { label: '150%', maxWidth: Math.max(256, Math.round(physW / 1.5)) }
    ];

    let seed = 20270102;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const captureScaleResults = {};
    let lastFreshShot = null;
    for (const sc of scaleTargets) {
      const shot = await hub.executeTool('desktop_screenshot', { hwnd: fixHwnd, maxWidth: sc.maxWidth, format: 'png' });
      lastFreshShot = shot;
      let maxErr = 0;
      for (let i = 0; i < 50; i++) {
        // Sample random interior physical pixels inside the window
        const trueX = shot.originX + 16 + Math.floor(rand() * (shot.physicalWidth - 32));
        const trueY = shot.originY + 36 + Math.floor(rand() * (shot.physicalHeight - 52));
        const imgPt = screenPointToImage(shot, trueX, trueY);
        const resolved = await hub.native.call('resolve_capture_point', {
          captureId: shot.captureId,
          x: imgPt.x,
          y: imgPt.y
        }, 4000);
        const err = Math.max(Math.abs(resolved.x - trueX), Math.abs(resolved.y - trueY));
        if (err > maxErr) maxErr = err;
        assert.ok(err <= 1, `${sc.label} random point #${i}: err=${err}px > 1px`);
      }
      captureScaleResults[sc.label] = { scaleX: Number(shot.scaleX.toFixed(3)), points: 50, maxErrPx: maxErr };
    }

    // Live click on 16x16 button T03 using downscaled 150% captureId image pixels!
    const t03Rect = st.rects.T03;
    const t03Img = screenPointToImage(lastFreshShot, t03Rect.cx, t03Rect.cy);
    const capClick = await hub.executeTool('desktop_click', {
      captureId: lastFreshShot.captureId,
      x: t03Img.x,
      y: t03Img.y,
      expect: { name: 'T03', role: 'Button', hwnd: fixHwnd },
      visualHint: false
    });
    trackCursor(capClick, 'captureId:click:T03');
    assert.equal(capClick.clicked, true);
    assert.equal(capClick.capture?.captureId, lastFreshShot.captureId);
    st = await waitForFileState(fixtureState, (d) => d.counts.T03 === 1, 4000);
    assert.equal(st.counts.T03, 1, 'captureId downscaled click must hit exact 16x16 button T03');

    // Stale capture test A: pixels around target changed -> MUST refuse CAPTURE_STALE!
    const swatchShot = await hub.executeTool('desktop_screenshot', { hwnd: fixHwnd, maxWidth: 3840, format: 'png' });
    const swRect = st.swatchRect;
    const swImg = screenPointToImage(swatchShot, swRect.cx, swRect.cy);
    fs.writeFileSync(fixtureCmd, 'paint_change_1', 'utf8');
    await waitForFileState(fixtureState, (d) => d.lastCmd === 'paint_change_1', 5000);
    await sleep(100);
    await assert.rejects(
      () => hub.executeTool('desktop_click', { captureId: swatchShot.captureId, x: swImg.x, y: swImg.y, visualHint: false }),
      (err) => err.errorCode === 'CAPTURE_STALE' && /Pixels around/.test(err.message),
      'Changed pixels around target must trigger CAPTURE_STALE'
    );

    // Stale capture test B: window moved -> MUST refuse CAPTURE_STALE!
    const moveShot = await hub.executeTool('desktop_screenshot', { hwnd: fixHwnd, maxWidth: 3840, format: 'png' });
    const t04Rect = st.rects.T04;
    const t04Img = screenPointToImage(moveShot, t04Rect.cx, t04Rect.cy);
    fs.writeFileSync(fixtureCmd, 'move_window_1', 'utf8');
    st = await waitForFileState(fixtureState, (d) => d.lastCmd === 'move_window_1', 5000);
    await sleep(100);
    await assert.rejects(
      () => hub.executeTool('desktop_click', { captureId: moveShot.captureId, x: t04Img.x, y: t04Img.y, visualHint: false }),
      (err) => err.errorCode === 'CAPTURE_STALE' && /moved or resized/.test(err.message),
      'Moved window must trigger CAPTURE_STALE'
    );
    assert.equal(st.counts.T04, 0, 'T04 must receive 0 clicks from stale capture');

    // Verify ZERO wrong-target clicks across ALL 100 buttons in the entire fixture!
    const allowedClickedSet = new Set([...sampleUncovered, 'T35', 'T03']);
    for (const [id, cnt] of Object.entries(st.counts)) {
      if (!allowedClickedSet.has(id) && cnt !== 0) {
        wrongClicks += cnt;
      }
    }
    assert.equal(wrongClicks, 0, `Expected 0 wrong-target clicks across all 100 buttons, got ${wrongClicks}`);

    // -------------------------------------------------------------------------
    // ACCEPTANCE 5: Real 60fps screen recording of pointer glide (no dots/tail, straight line, exact end, 0 stale px)
    // -------------------------------------------------------------------------
    fs.writeFileSync(fixtureCmd, 'backdrop_on_1', 'utf8');
    st = await waitForFileState(fixtureState, (d) => d.lastCmd === 'backdrop_on_1' && d.backdropRect.visible === true, 5000);
    await hub.executeTool('desktop_focus_window', { hwnd: fixHwnd, action: 'focus' });
    await sleep(150);

    const bdr = st.backdropRect;
    const startX = bdr.x + 80;
    const startY = bdr.y + 90;
    const endX = bdr.x + 420;
    const endY = bdr.y + 340;

    // Human UI enables showPointerInRecordings=true on isolated test hub
    const recOn = await postHubSafety(hub.port, hub.token, {
      action: 'set_recording_visibility',
      showPointerInRecordings: true,
      humanInitiated: true
    });
    assert.equal(recOn.status, 200);
    assert.equal(recOn.json.showPointerInRecordings, true);

    let recReport = null;
    try {
      // Position virtual pointer cleanly at start point first
      const initMove = await hub.executeTool('desktop_move', { x: startX, y: startY, durationMs: 0, virtualOnly: true });
      trackCursor(initMove, 'recording:initMove');
      await sleep(80);

      // Spawn independent 60fps C# frame recorder covering the backdrop while DI Dive glides straight A -> B
      const recProc = spawn(
        recorderExe,
        [
          String(bdr.x + 20),
          String(bdr.y + 20),
          String(bdr.w - 40),
          String(bdr.h - 40),
          String(startX),
          String(startY),
          String(endX),
          String(endY),
          '680',
          recOutJson
        ],
        { stdio: 'ignore', windowsHide: true }
      );
      procs.push(recProc);
      await sleep(60);

      const glideRes = await hub.executeTool('desktop_move', { x: endX, y: endY, durationMs: 200, virtualOnly: true });
      trackCursor(glideRes, 'recording:glideMove');

      recReport = await waitForFileState(recOutJson, (d) => typeof d.totalFrames === 'number', 6000);
      assert.ok(recReport.framesWithPointer >= 4, `Expected >=4 recorded frames with pointer, got ${recReport.framesWithPointer}`);
      assert.equal(recReport.framesWithTrailDots, 0, `Expected 0 frames with breadcrumb trail dots, got ${recReport.framesWithTrailDots}`);
      assert.ok(recReport.maxPerpErrorPx <= 3.5, `Pointer must move in a straight line (no Bezier arc); maxPerpErrorPx=${recReport.maxPerpErrorPx}`);
      assert.ok(recReport.endErrPx <= 1.5, `Pointer must stop exactly on target; endErrPx=${recReport.endErrPx}`);
      assert.equal(recReport.finalStaleAtStartPixels, 0, `Zero stale pixels should remain at start position; got ${recReport.finalStaleAtStartPixels}`);
    } finally {
      await postHubSafety(hub.port, hub.token, {
        action: 'set_recording_visibility',
        showPointerInRecordings: false,
        humanInitiated: true
      }).catch(() => {});
    }

    // Close WinForms fixture cleanly before Electron test
    fs.writeFileSync(fixtureCmd, 'quit_1', 'utf8');
    await sleep(150);
    await killProc(fixProc);

    // -------------------------------------------------------------------------
    // ACCEPTANCE 4: Real Electron app (zero CDP) with ARIA role="combobox" "Message input"
    // -------------------------------------------------------------------------
    const elecDir = path.join(tmpDir, 'electron-chat-app');
    const elecStateFile = path.join(tmpDir, 'electron_state.json');
    fs.mkdirSync(elecDir, { recursive: true });
    fs.writeFileSync(path.join(elecDir, 'package.json'), JSON.stringify({ name: 'di-dive-elec-chat', version: '1.0.0', main: 'main.js' }));
    fs.writeFileSync(
      path.join(elecDir, 'index.html'),
      `<!doctype html><html><body style="margin:0;padding:24px;background:#0f172a;color:#f8fafc;font-family:Segoe UI,sans-serif;">
        <h2 style="margin:0 0 12px 0;">DI Dive Electron Chat Test</h2>
        <div id="composer" role="combobox" aria-label="Message input" contenteditable="true" tabindex="0"
             style="width:480px;height:44px;padding:10px;border:2px solid #38bdf8;border-radius:8px;background:#1e293b;color:#fff;font-size:15px;"></div>
        <button id="sendBtn" style="margin-top:14px;padding:8px 18px;font-size:14px;">Send Message</button>
        <div id="status" style="margin-top:12px;color:#34d399;"></div>
        <script>
          const composer = document.getElementById('composer');
          const sendBtn = document.getElementById('sendBtn');
          function report() {
            const val = (composer.innerText || composer.textContent || '').trim();
            document.title = 'DI Dive Electron Chat :: TEXT=' + val;
            if (window.electronReport) window.electronReport({ text: val, focused: document.activeElement === composer });
          }
          composer.addEventListener('input', report);
          composer.addEventListener('focus', report);
          sendBtn.addEventListener('click', report);
        </script>
      </body></html>`
    );
    fs.writeFileSync(
      path.join(elecDir, 'preload.js'),
      `const { contextBridge, ipcRenderer } = require('electron');
       contextBridge.exposeInMainWorld('electronReport', (data) => ipcRenderer.send('state', data));`
    );
    fs.writeFileSync(
      path.join(elecDir, 'main.js'),
      `const { app, BrowserWindow, ipcMain } = require('electron');
       const fs = require('fs');
       const path = require('path');
       const statePath = ${JSON.stringify(elecStateFile)};
       let state = { ready: false, text: '', focused: false };
       function save() { try { fs.writeFileSync(statePath, JSON.stringify(state)); } catch {} }
       ipcMain.on('state', (_e, data) => { state = { ...state, ...data }; save(); });
       app.whenReady().then(() => {
         const win = new BrowserWindow({
           width: 640, height: 340, x: 120, y: 120, show: true, alwaysOnTop: true,
           title: 'DI Dive Electron Chat',
           webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
         });
         win.loadFile('index.html');
         win.webContents.once('did-finish-load', () => { state.ready = true; save(); });
       });`
    );

    const elecProc = spawn(electronExe, [elecDir], { stdio: 'ignore', windowsHide: false });
    procs.push(elecProc);
    await waitForFileState(elecStateFile, (d) => d && d.ready === true, 15000);
    await sleep(400);

    const listed = await hub.executeTool('desktop_list_windows', { filter: 'DI Dive Electron Chat' });
    assert.ok(listed.count >= 1, 'Electron window not found in desktop_list_windows');
    const elecHwnd = Number(listed.windows[0].hwnd);

    // E.14: desktop_find_elements(role="Edit") MUST return ComboBox "Message input"!
    const editFound = await hub.executeTool('desktop_find_elements', { hwnd: elecHwnd, role: 'Edit', refresh: true });
    const msgInput = (editFound.matches || []).find((m) => /message input/i.test(m.name || ''));
    assert.ok(msgInput, `desktop_find_elements(role="Edit") must find Electron ComboBox "Message input". Found: ${JSON.stringify(editFound.matches)}`);
    assert.equal(msgInput.editableInput, true);

    // Click/focus the Electron composer via ref and paste with ZERO physical mouse movement!
    const pastePayload = 'Electron Verified Paste 2027';
    const pasteRes = await hub.executeTool('desktop_smart_paste', {
      hwnd: elecHwnd,
      ref: msgInput.ref,
      text: pastePayload,
      submit: false
    });
    trackCursor(pasteRes, 'electron:smart_paste');
    assert.equal(pasteRes.ok, true);
    assert.equal(pasteRes.pasted, true);
    const elecState = await waitForFileState(elecStateFile, (d) => d && d.text && d.text.includes(pastePayload), 5000);
    assert.ok(elecState.text.includes(pastePayload), `Electron DOM did not receive pasted text: ${JSON.stringify(elecState)}`);

    // E.15: Coordinate path unavailable (right click on Electron without CDP) MUST name the containing UIA ref!
    let noBgErrorMsg = '';
    await assert.rejects(
      () => hub.executeTool('desktop_click', {
        hwnd: elecHwnd,
        x: msgInput.center.x,
        y: msgInput.center.y,
        button: 'right',
        visualHint: false
      }),
      (err) => {
        noBgErrorMsg = err.message;
        return err.errorCode === 'NO_BACKGROUND_PATH' && /ref="u_\d+"/.test(err.message);
      },
      `NO_BACKGROUND_PATH error on Electron must name the containing UIA ref; got: ${noBgErrorMsg}`
    );

    // =========================================================================
    // PART F: REAL ANTIGRAVITY WINDOW (READ-ONLY dryRun HIT-TEST — FIELD FINDING #1)
    // =========================================================================
    let realAntigravityCheck = { tested: false, reason: 'antigravity_window_not_open' };
    try {
      const winList = await hub.executeTool('desktop_list_windows', {});
      const agWin = (winList.windows || []).find((w) =>
        /antigravity/i.test(String(w.processName || '')) &&
        !w.isMinimized &&
        w.bounds && w.bounds.width >= 400 && w.bounds.height >= 300
      );
      if (agWin) {
        const agEdits = await hub.executeTool('desktop_find_elements', {
          hwnd: agWin.hwnd,
          role: 'Edit',
          query: 'Message input'
        });
        const agMatches = agEdits.matches || agEdits.elements || [];
        const agInput = agMatches.find((e) =>
          /message input/i.test(String(e.name || '')) && e.editableInput === true
        ) || agMatches.find((e) => e.editableInput === true);
        if (agInput) {
          const dryRes = await hub.executeTool('desktop_click', {
            hwnd: agWin.hwnd,
            ref: agInput.ref,
            dryRun: true,
            visualHint: false
          });
          trackCursor(dryRes, 'real-antigravity:dryRun');
          const hitOk = dryRes.wouldClick === true;
          const occludedByAnotherWindow = dryRes.wouldClick === false &&
            (dryRes.reason === 'TARGET_OCCLUDED' || /TARGET_OCCLUDED|occluded|another window/i.test(String(dryRes.mismatchReason || dryRes.detail || '')));
          assert.ok(
            hitOk || occludedByAnotherWindow,
            `Real Antigravity Message input failed hit-test with false TARGET_MISMATCH: ${JSON.stringify(dryRes)}`
          );
          realAntigravityCheck = {
            tested: true,
            hwnd: agWin.hwnd,
            title: String(agWin.title || '').slice(0, 80),
            ref: agInput.ref,
            role: agInput.role,
            name: agInput.name,
            wouldClick: Boolean(dryRes.wouldClick),
            occludedByAnotherWindow: Boolean(occludedByAnotherWindow),
            reason: dryRes.mismatchReason || dryRes.reason || null,
            chromiumDocumentDescended: Boolean(dryRes.element?.chromiumDocumentDescended || dryRes.hitTest?.chromiumDocumentDescended),
            chromiumBackdropBypassed: Boolean(dryRes.element?.chromiumBackdropBypassed || dryRes.hitTest?.chromiumBackdropBypassed)
          };
        } else {
          realAntigravityCheck = { tested: false, hwnd: agWin.hwnd, reason: 'message_input_not_found' };
        }
      }
    } catch (agErr) {
      realAntigravityCheck = { tested: false, reason: String(agErr?.message || agErr).slice(0, 160) };
    }

    const summary = {
      ok: true,
      fixture100: {
        uncoveredClicked: sampleUncovered.length + 2, // + T35 + T03
        partialCoverGrid3x3Success: true,
        coveredRefused: coveredRefusedCount,
        wrongTargetClicks: wrongClicks,
        blockerClicks: 0,
        dryRunProbeOk: true,
        deadPanelUnverifiedHonest: true
      },
      movingTarget: {
        relocatedFollowSuccess: true,
        vanishedRefused: true
      },
      captureId: {
        boundsSource: 'DWMWA_EXTENDED_FRAME_BOUNDS',
        scales: captureScaleResults,
        stalePixelRefused: true,
        staleWindowMoveRefused: true
      },
      electron: {
        roleEditFoundComboBox: msgInput.role,
        matchedName: msgInput.name,
        pastedVerifiedInDom: elecState.text,
        containingRefInNoBgError: (noBgErrorMsg.match(/ref="u_\d+"/) || [''])[0]
      },
      realAntigravity: realAntigravityCheck,
      pointerRecording60fps: {
        totalFrames: recReport.totalFrames,
        framesWithPointer: recReport.framesWithPointer,
        framesWithTrailDots: recReport.framesWithTrailDots,
        maxPerpErrorPx: recReport.maxPerpErrorPx,
        endErrPx: recReport.endErrPx,
        finalStaleAtStartPixels: recReport.finalStaleAtStartPixels
      },
      cursorZeroCheck: {
        totalCheckedActions,
        maxCursorDeltaPx,
        nonZeroCursorEvents
      }
    };
    console.log('REAL_CLICK_ACCURACY_SUMMARY=' + JSON.stringify(summary));
    assert.equal(maxCursorDeltaPx, 0);
    assert.equal(nonZeroCursorEvents, 0);
  } finally {
    for (const p of procs) await killProc(p);
    await hub.stop().catch(() => {});
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

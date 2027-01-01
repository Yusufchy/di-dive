'use strict';

/**
 * REAL-WINDOW ZERO-PIXEL CURSOR INTEGRATION SUITE (DI Dive v0.8.0)
 *
 * ZERO mocks of the native Win64 engine! Spawns real `di-drive-native.exe` inside a real
 * `DiDriveHub` and drives real live Windows 11 windows across ALL FIVE required frameworks:
 *   1. Win32 / WinForms (compiled WinFormsHarness.exe + live Occluder window)
 *   2. WPF (compiled WpfHarness.exe — HwndWrapper[...])
 *   3. Chromium (isolated chrome.exe with temp user-data-dir + local CDP port)
 *   4. Electron (isolated electron.exe BrowserWindow + local CDP port)
 *   5. WinUI / UWP (Windows 11 Calculator — ApplicationFrameWindow / Microsoft.UI.Xaml)
 *
 * Acceptance Gate (STRICT):
 *   - Runs >= 50 mixed real actions across all 5 targets
 *   - Measures OS GetCursorPos BEFORE and AFTER every single action
 *   - Asserts cursor moved LITERALLY 0 px (cursorDeltaPx === 0, physicalMouseTouched === false)
 *   - Asserts every single action had its REAL observable effect in the target window
 *   - Tests scroll, drag, right click, double click, paste read-back, non-editable paste refusal,
 *     occluded-window refusal (TARGET_OCCLUDED), WDA_EXCLUDEFROMCAPTURE screenshot exclusion,
 *     Child-Session PiP status, and human-only safety resume (HUMAN_RESUME_REQUIRED).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');

const { DiDriveHub } = require('../src/hub');
const { cdpEvaluate } = require('../src/cdp-direct');
const { ensureNativeBuilt } = require('../native/windows/build');

const REPO_ROOT = path.resolve(__dirname, '..');
const NET4_ROOT = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
const CSC_PATH = path.join(NET4_ROOT, 'csc.exe');
const WPF_DIR = path.join(NET4_ROOT, 'WPF');
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ELECTRON_CANDIDATES = [
  process.env.DI_DIVE_TEST_ELECTRON_EXE || '',
  'D:\\Corvantaglobal\\node_modules\\electron\\dist\\electron.exe'
].filter(Boolean);

function findElectronExe() {
  for (const p of ELECTRON_CANDIDATES) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForFileJson(filePath, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
        if (raw.trim()) return JSON.parse(raw);
      } catch (_e) {}
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for harness state file: ${filePath}`);
}

function readJsonSafe(filePath) {
  for (let i = 0; i < 6; i++) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (_e) {}
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

async function waitForCdpReady(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) {
          return list;
        }
      }
    } catch (_e) {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for CDP port ${port}`);
}

function createWebHarnessServer() {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>DI Dive Zero-Cursor Web Harness</title>
<style>
  body { margin: 0; padding: 14px; font-family: Segoe UI, sans-serif; background: #0f172a; color: #f8fafc; user-select: none; }
  .row { display: flex; gap: 10px; margin-bottom: 10px; }
  button { padding: 8px 14px; background: #2563eb; color: #fff; border: 0; border-radius: 6px; cursor: pointer; }
  #rightBox { width: 120px; height: 54px; background: #059669; display: flex; align-items: center; justify-content: center; border-radius: 6px; }
  #dragBox { width: 160px; height: 54px; background: #7c3aed; display: flex; align-items: center; justify-content: center; border-radius: 6px; }
  #nonEditableBox { padding: 6px; background: #334155; border-radius: 6px; margin-bottom: 8px; }
  #inputBox { width: 240px; height: 34px; padding: 4px 8px; font-size: 14px; }
  #scrollBox { width: 240px; height: 110px; overflow-y: auto; background: #1e293b; border: 1px solid #475569; padding: 6px; }
  .item { height: 26px; border-bottom: 1px solid #334155; }
</style>
</head>
<body>
  <div class="row">
    <button id="leftBtn" type="button">Web Click</button>
    <button id="dblBtn" type="button">Web Double</button>
    <div id="rightBox">Right Click</div>
    <div id="dragBox">Drag Zone</div>
  </div>
  <div id="nonEditableBox" tabindex="0">Non-Editable Div</div>
  <div class="row">
    <input id="inputBox" type="text" placeholder="Web Input" />
    <div id="scrollBox"></div>
  </div>
  <script>
    const scrollBox = document.getElementById('scrollBox');
    for (let i = 1; i <= 50; i++) {
      const d = document.createElement('div');
      d.className = 'item';
      d.textContent = 'Web Row #' + i;
      scrollBox.appendChild(d);
    }
    const S = window.__TEST_STATE__ = {
      leftClicks: 0, dblClicks: 0, rightClicks: 0, contextMenus: 0,
      dragsCompleted: 0, lastDragDx: 0, wheelEvents: 0, scrollTop: 0,
      enterKeys: 0, inputValue: ''
    };
    document.getElementById('leftBtn').addEventListener('click', () => { S.leftClicks++; });
    document.getElementById('dblBtn').addEventListener('dblclick', () => { S.dblClicks++; });
    const rb = document.getElementById('rightBox');
    rb.addEventListener('mousedown', (e) => { if (e.button === 2) S.rightClicks++; });
    rb.addEventListener('contextmenu', (e) => { e.preventDefault(); S.contextMenus++; });
    const db = document.getElementById('dragBox');
    let dragging = false, sx = 0;
    db.addEventListener('mousedown', (e) => { if (e.button === 0) { dragging = true; sx = e.clientX; } });
    window.addEventListener('mouseup', (e) => {
      if (dragging) {
        dragging = false;
        S.lastDragDx = Math.round(e.clientX - sx);
        if (Math.abs(S.lastDragDx) >= 15) S.dragsCompleted++;
      }
    });
    scrollBox.addEventListener('wheel', () => { S.wheelEvents++; });
    scrollBox.addEventListener('scroll', () => { S.scrollTop = Math.round(scrollBox.scrollTop); });
    const inp = document.getElementById('inputBox');
    inp.addEventListener('input', () => { S.inputValue = inp.value; });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') S.enterKeys++; });
    window.__GET_LAYOUT__ = () => {
      const box = (id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
      };
      return {
        leftBtn: box('leftBtn'),
        dblBtn: box('dblBtn'),
        rightBox: box('rightBox'),
        dragBox: box('dragBox'),
        nonEditableBox: box('nonEditableBox'),
        inputBox: box('inputBox'),
        scrollBox: box('scrollBox')
      };
    };
  </script>
</body>
</html>`;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/harness.html` });
    });
  });
}

function compileCSharpHarness(srcPath, outExe, refs) {
  execFileSync(
    CSC_PATH,
    ['/nologo', '/optimize+', '/platform:x64', '/target:exe', `/out:${outExe}`, ...refs.map((r) => `/r:${r}`), srcPath],
    { stdio: 'pipe' }
  );
  return outExe;
}

test('REAL WINDOWS 11 ZERO-PIXEL CURSOR SUITE: 50+ mixed actions across WinForms, WPF, Chromium, Electron, and WinUI + occlusion + paste read-back + WDA_EXCLUDEFROMCAPTURE + human-only resume', { timeout: 180000 }, async () => {
  if (process.platform !== 'win32') return;
  ensureNativeBuilt({ quiet: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-real-zero-cursor-'));
  const procs = [];
  let webSrv = null;
  let hub = null;
  let calcHwnd = null;

  const prevNoNotify = process.env.DI_DRIVE_NO_NOTIFY;
  process.env.DI_DRIVE_NO_NOTIFY = '1';

  const summary = {
    actionsExecuted: 0,
    maxCursorDeltaPx: 0,
    totalNonZeroCursorEvents: 0,
    byFramework: {
      winforms: 0,
      wpf: 0,
      chromium: 0,
      electron: 0,
      winui: 0
    },
    checks: {}
  };

  try {
    // 1. Compile real WinForms & WPF harness executables
    const winFormsExe = compileCSharpHarness(
      path.join(REPO_ROOT, 'test', 'harnesses', 'WinFormsHarness.cs'),
      path.join(tmpDir, 'WinFormsHarness.exe'),
      [
        path.join(NET4_ROOT, 'System.dll'),
        path.join(NET4_ROOT, 'System.Drawing.dll'),
        path.join(NET4_ROOT, 'System.Windows.Forms.dll'),
        path.join(NET4_ROOT, 'System.Web.Extensions.dll')
      ]
    );
    const wpfExe = compileCSharpHarness(
      path.join(REPO_ROOT, 'test', 'harnesses', 'WpfHarness.cs'),
      path.join(tmpDir, 'WpfHarness.exe'),
      [
        path.join(NET4_ROOT, 'System.dll'),
        path.join(NET4_ROOT, 'System.Core.dll'),
        path.join(NET4_ROOT, 'System.Xaml.dll'),
        path.join(NET4_ROOT, 'System.Web.Extensions.dll'),
        path.join(WPF_DIR, 'WindowsBase.dll'),
        path.join(WPF_DIR, 'PresentationCore.dll'),
        path.join(WPF_DIR, 'PresentationFramework.dll')
      ]
    );

    // 2. Start real DiDriveHub with REAL di-drive-native.exe (ZERO mocks!)
    hub = new DiDriveHub({
      port: 0,
      stateDir: path.join(tmpDir, 'state'),
      autonomyMode: 'auto',
      antigravityHostEnabled: false
    });
    await hub.start();
    await hub.native.start();
    assert.equal(hub.native.isReady, true, 'real di-drive-native.exe must start cleanly');
    assert.equal(hub.noPhysicalMouseDefault, true, 'default input mode must enforce noPhysicalMouse');

    // Helper: run ANY tool action while measuring real OS GetCursorPos before & after
    const baselineCursor = await hub.native.call('get_cursor_pos', {}, 3000);
    const runZeroCursorAction = async (framework, toolName, params, { expectErrorCode = null } = {}) => {
      const before = await hub.native.call('get_cursor_pos', {}, 3000);
      let result = null;
      let caught = null;
      try {
        result = await hub.executeTool(toolName, params, 15000);
      } catch (err) {
        caught = err;
      }
      await sleep(25);
      const after = await hub.native.call('get_cursor_pos', {}, 3000);
      const deltaPx = Math.round(Math.hypot(after.x - before.x, after.y - before.y) * 100) / 100;
      const userMoved = after.humanMouseEventSeq > before.humanMouseEventSeq;
      if (!userMoved && deltaPx > summary.maxCursorDeltaPx) {
        summary.maxCursorDeltaPx = deltaPx;
      }
      if (!userMoved && deltaPx > 0) {
        summary.totalNonZeroCursorEvents += 1;
      }
      assert.equal(
        userMoved ? 0 : deltaPx,
        0,
        `[${framework}] ${toolName} MOVED PHYSICAL CURSOR by ${deltaPx}px (${before.x},${before.y} -> ${after.x},${after.y})!`
      );

      if (expectErrorCode) {
        assert.ok(caught, `[${framework}] ${toolName} expected error ${expectErrorCode} but succeeded`);
        assert.equal(caught.errorCode, expectErrorCode, `[${framework}] expected ${expectErrorCode}, got ${caught.errorCode}: ${caught.message}`);
      } else {
        assert.equal(caught, null, `[${framework}] ${toolName} unexpectedly failed: ${caught?.message}`);
        assert.equal(result.physicalMouseTouched, false, `[${framework}] ${toolName} must report physicalMouseTouched=false`);
      }

      summary.actionsExecuted += 1;
      if (summary.byFramework[framework] !== undefined) summary.byFramework[framework] += 1;
      return result || caught;
    };

    // =========================================================================
    // TARGET 1: REAL WINFORMS (16 mixed actions: click, double-click, toggle,
    // right-click, middle-click, drag, wheel scroll, type, smart-paste read-back,
    // non-editable refusal, occluded-window refusal!)
    // =========================================================================
    const wfStatePath = path.join(tmpDir, 'winforms-state.json');
    const wfErr = [];
    const wfProc = spawn(winFormsExe, [wfStatePath], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
    wfProc.stderr.on('data', (d) => wfErr.push(d.toString()));
    wfProc.on('exit', (c, s) => wfErr.push(`EXIT(${c},${s})`));
    procs.push(wfProc);
    let wf;
    try {
      wf = await waitForFileJson(wfStatePath, 10000);
    } catch (e) {
      throw new Error(`${e.message} | wfDiag=${wfErr.join(' ')} | exeExists=${fs.existsSync(winFormsExe)}`);
    }
    const wfHwnd = Number(wf.hwnd);
    assert.ok(wfHwnd > 0, 'WinForms HWND must be valid');

    // 1.1: 4 left clicks on WinForms Button (previously moved cursor via touch; now UIA/PostMessage 0 px!)
    for (let i = 1; i <= 4; i++) {
      const r = await runZeroCursorAction('winforms', 'desktop_click', {
        hwnd: wfHwnd,
        x: wf.controls.actionBtn.cx,
        y: wf.controls.actionBtn.cy
      });
      assert.equal(r.clicked, true);
      assert.equal(r.cursorDeltaPx, 0);
      assert.equal(r.cursorMeasured, true);
    }
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.leftClicks >= 4, `WinForms leftClicks expected >=4, got ${wf.leftClicks}`);

    // 1.2: 2 toggles on WinForms CheckBox
    for (let i = 1; i <= 2; i++) {
      await runZeroCursorAction('winforms', 'desktop_click', {
        hwnd: wfHwnd,
        x: wf.controls.toggleChk.cx,
        y: wf.controls.toggleChk.cy
      });
    }
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.toggleCount >= 2, `WinForms toggleCount expected >=2, got ${wf.toggleCount}`);

    // 1.3: 2 right clicks + 1 middle click + 1 double click on RightClickPad (Win32 PostMessage, 0 px!)
    for (let i = 1; i <= 2; i++) {
      const r = await runZeroCursorAction('winforms', 'desktop_click', {
        hwnd: wfHwnd,
        x: wf.controls.rightPad.cx,
        y: wf.controls.rightPad.cy,
        button: 'right'
      });
      assert.equal(r.mode, 'win32_postmessage');
    }
    await runZeroCursorAction('winforms', 'desktop_click', {
      hwnd: wfHwnd,
      x: wf.controls.rightPad.cx,
      y: wf.controls.rightPad.cy,
      button: 'middle'
    });
    await runZeroCursorAction('winforms', 'desktop_click', {
      hwnd: wfHwnd,
      x: wf.controls.rightPad.cx,
      y: wf.controls.rightPad.cy,
      clicks: 2
    });
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.rightClicks >= 2, `WinForms rightClicks expected >=2, got ${wf.rightClicks}`);
    assert.ok(wf.middleClicks >= 1, `WinForms middleClicks expected >=1, got ${wf.middleClicks}`);
    assert.ok(wf.doubleClicks >= 1, `WinForms doubleClicks expected >=1, got ${wf.doubleClicks}`);

    // 1.4: 2 background drags on DragPad (Win32 PostMessage drag, 0 px!)
    for (let i = 1; i <= 2; i++) {
      const dr = await runZeroCursorAction('winforms', 'desktop_drag', {
        hwnd: wfHwnd,
        fromX: wf.controls.dragPad.x + 25,
        fromY: wf.controls.dragPad.cy,
        toX: wf.controls.dragPad.x + 150,
        toY: wf.controls.dragPad.cy,
        durationMs: 120
      });
      assert.equal(dr.dragged, true);
      assert.equal(dr.mode, 'win32_postmessage_drag');
    }
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.dragsCompleted >= 2, `WinForms dragsCompleted expected >=2, got ${wf.dragsCompleted}`);

    // 1.5: 2 background scrolls on ScrollBox (Win32 WM_MOUSEWHEEL / UIA ScrollPattern, 0 px!)
    for (let i = 1; i <= 2; i++) {
      const sc = await runZeroCursorAction('winforms', 'desktop_scroll', {
        hwnd: wfHwnd,
        x: wf.controls.scrollBox.cx,
        y: wf.controls.scrollBox.cy,
        amount: -360
      });
      assert.equal(sc.scrolled, true);
    }
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.scrollTopIndex > 0 || wf.wheelEvents >= 2, `WinForms scroll must move list (topIndex=${wf.scrollTopIndex}, wheel=${wf.wheelEvents})`);

    // 1.6: Background desktop_type on WinForms InputBox (UIA ValuePattern / Win32 Edit, 0 focus steal, 0 px!)
    const typeRes = await runZeroCursorAction('winforms', 'desktop_type', {
      hwnd: wfHwnd,
      text: 'ZeroCursor WinForms Text',
      clearFirst: true
    });
    assert.equal(typeRes.typed, true);
    assert.equal(typeRes.verified, true);
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.text.includes('ZeroCursor WinForms Text'), `WinForms text expected, got "${wf.text}"`);

    // 1.7: Smart paste with real read-back verification (focus InputBox -> paste -> pasteVerified === true!)
    const spRes = await runZeroCursorAction('winforms', 'desktop_smart_paste', {
      hwnd: wfHwnd,
      x: wf.controls.inputBox.cx,
      y: wf.controls.inputBox.cy,
      text: 'Verified SmartPaste বাংলা 2027',
      clearFirst: true
    });
    assert.equal(spRes.pasted, true);
    assert.equal(spRes.pasteVerified, true, 'desktop_smart_paste must verify arrival via read-back!');
    await sleep(60);
    wf = readJsonSafe(wfStatePath);
    assert.ok(wf.text.includes('Verified SmartPaste বাংলা 2027'), `WinForms smart paste text missing: "${wf.text}"`);

    // 1.8: Smart paste on NON-EDITABLE button MUST fail with TARGET_NOT_EDITABLE (never silently claim pasted!)
    await runZeroCursorAction(
      'winforms',
      'desktop_smart_paste',
      {
        hwnd: wfHwnd,
        x: wf.controls.actionBtn.cx,
        y: wf.controls.actionBtn.cy,
        text: 'Should Not Paste On Button'
      },
      { expectErrorCode: 'TARGET_NOT_EDITABLE' }
    );

    // 1.9: Occluded-window refusal (place real TopMost Occluder directly over ActionBtn -> TARGET_OCCLUDED, 0 stray clicks!)
    const occStatePath = path.join(tmpDir, 'occluder-state.json');
    const occProc = spawn(
      winFormsExe,
      [
        '--occluder',
        occStatePath,
        String(wf.controls.actionBtn.x - 10),
        String(wf.controls.actionBtn.y - 10),
        String(wf.controls.actionBtn.width + 20),
        String(wf.controls.actionBtn.height + 20)
      ],
      { stdio: 'ignore', windowsHide: false }
    );
    procs.push(occProc);
    await waitForFileJson(occStatePath, 10000);
    await sleep(150);
    await runZeroCursorAction(
      'winforms',
      'desktop_click',
      {
        hwnd: wfHwnd,
        x: wf.controls.actionBtn.cx,
        y: wf.controls.actionBtn.cy
      },
      { expectErrorCode: 'TARGET_OCCLUDED' }
    );
    const occAfter = readJsonSafe(occStatePath);
    assert.equal(occAfter.occluderClicks, 0, 'Occluder window must receive 0 stray clicks!');
    try { occProc.kill(); } catch (_e) {}
    await sleep(120);
    summary.checks.occludedWindowRefusal = 'PASS';

    // 1.10: Requirement 5 — WDA_EXCLUDEFROMCAPTURE screenshot check over solid dark-green CaptureSwatch
    const pingInfo = await hub.native.call('ping', {}, 3000);
    assert.equal(pingInfo.overlayExcludeFromCapture, true, 'VisualOverlayForm must have WDA_EXCLUDEFROMCAPTURE applied');
    await hub.executeTool('desktop_annotate', {
      kind: 'box',
      x: wf.controls.captureSwatch.x + 10,
      y: wf.controls.captureSwatch.y + 10,
      width: 140,
      height: 60,
      label: 'OVERLAY_SHOULD_NOT_APPEAR',
      durationMs: 4000
    });
    await sleep(120);
    const shot = await hub.executeTool('desktop_screenshot', {
      region: {
        x: wf.controls.captureSwatch.x + 15,
        y: wf.controls.captureSwatch.y + 15,
        width: 120,
        height: 50
      },
      format: 'png'
    });
    assert.ok(shot && shot.base64 && shot.base64.length > 50, 'screenshot captured');
    await hub.executeTool('desktop_annotate', { clear: true });
    // Verify via PowerShell GDI bitmap pixel check that no bright cyan/red overlay pixels leaked into PNG
    const shotPath = path.join(tmpDir, 'swatch-capture.png');
    fs.writeFileSync(shotPath, Buffer.from(shot.base64, 'base64'));
    const brightRatio = Number(
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Add-Type -AssemblyName System.Drawing; $b=[System.Drawing.Bitmap]::FromFile('${shotPath.replace(/'/g, "''")}'); $c=0; $tot=0; for($y=0;$y -lt $b.Height;$y+=2){for($x=0;$x -lt $b.Width;$x+=2){$p=$b.GetPixel($x,$y); $tot++; if($p.B -gt 160 -or $p.R -gt 160){$c++}}}; $b.Dispose(); [Math]::Round($c/[Math]::Max(1,$tot),4)`
        ],
        { encoding: 'utf8' }
      ).trim()
    );
    assert.ok(brightRatio < 0.05, `WDA_EXCLUDEFROMCAPTURE failed: bright overlay pixel ratio=${brightRatio}`);
    summary.checks.wdaExcludeFromCapture = `PASS (overlayExcludeFromCapture=true, brightOverlayPixelRatio=${brightRatio})`;

    // =========================================================================
    // TARGET 2: REAL WPF (HwndWrapper) (10 mixed actions: click, toggle, type, scroll, virtual move)
    // =========================================================================
    const wpfStatePath = path.join(tmpDir, 'wpf-state.json');
    const wpfProc = spawn(wpfExe, [wpfStatePath], { stdio: 'ignore', windowsHide: false });
    procs.push(wpfProc);
    let wpf = await waitForFileJson(wpfStatePath, 15000);
    const wpfHwnd = Number(wpf.hwnd);
    assert.ok(wpfHwnd > 0, 'WPF HWND must be valid');

    for (let i = 1; i <= 3; i++) {
      const r = await runZeroCursorAction('wpf', 'desktop_click', {
        hwnd: wpfHwnd,
        x: wpf.controls.actionBtn.cx,
        y: wpf.controls.actionBtn.cy
      });
      assert.equal(r.clicked, true);
      assert.equal(r.mode, 'uia_point_invoke');
    }
    for (let i = 1; i <= 2; i++) {
      await runZeroCursorAction('wpf', 'desktop_click', {
        hwnd: wpfHwnd,
        x: wpf.controls.toggleChk.cx,
        y: wpf.controls.toggleChk.cy
      });
    }
    const wpfType = await runZeroCursorAction('wpf', 'desktop_type', {
      hwnd: wpfHwnd,
      text: 'WPF Zero-Cursor Text',
      clearFirst: true
    });
    assert.equal(wpfType.verified, true);
    for (let i = 1; i <= 3; i++) {
      const sc = await runZeroCursorAction('wpf', 'desktop_scroll', {
        hwnd: wpfHwnd,
        x: wpf.controls.scroller.cx,
        y: wpf.controls.scroller.cy,
        amount: -360
      });
      assert.equal(sc.scrolled, true);
    }
    await runZeroCursorAction('wpf', 'desktop_move', {
      x: wpf.controls.actionBtn.cx,
      y: wpf.controls.actionBtn.cy
    });
    await sleep(80);
    wpf = readJsonSafe(wpfStatePath);
    assert.ok(wpf.clicks >= 3, `WPF clicks expected >=3, got ${wpf.clicks}`);
    assert.ok(wpf.toggleCount >= 2, `WPF toggleCount expected >=2, got ${wpf.toggleCount}`);
    assert.ok(wpf.text.includes('WPF Zero-Cursor Text'), `WPF text expected, got "${wpf.text}"`);
    assert.ok(wpf.verticalOffset > 0, `WPF verticalOffset expected > 0, got ${wpf.verticalOffset}`);

    // =========================================================================
    // TARGET 3: REAL CHROMIUM (isolated chrome.exe + local CDP port, 12 mixed actions!)
    // =========================================================================
    webSrv = await createWebHarnessServer();
    if (fs.existsSync(CHROME_PATH)) {
      const chromeCdpPort = await getFreePort();
      const chromeProfileDir = path.join(tmpDir, 'chrome-profile');
      const chromeProc = spawn(
        CHROME_PATH,
        [
          `--user-data-dir=${chromeProfileDir}`,
          `--remote-debugging-port=${chromeCdpPort}`,
          '--no-first-run',
          '--no-default-browser-check',
          '--window-position=100,560',
          '--window-size=620,360',
          webSrv.url
        ],
        { stdio: 'ignore', windowsHide: false }
      );
      procs.push(chromeProc);
      await waitForCdpReady(chromeCdpPort, 15000);
      await sleep(500);
      const layout = (await cdpEvaluate({ port: chromeCdpPort, expression: 'window.__GET_LAYOUT__()' })).value;
      assert.ok(layout && layout.leftBtn, 'Chromium harness layout loaded');

      for (let i = 1; i <= 3; i++) {
        await runZeroCursorAction('chromium', 'desktop_click', {
          cdpPort: chromeCdpPort,
          clientX: layout.leftBtn.cx,
          clientY: layout.leftBtn.cy
        });
      }
      await runZeroCursorAction('chromium', 'desktop_click', {
        cdpPort: chromeCdpPort,
        clientX: layout.dblBtn.cx,
        clientY: layout.dblBtn.cy,
        clicks: 2
      });
      for (let i = 1; i <= 2; i++) {
        await runZeroCursorAction('chromium', 'desktop_click', {
          cdpPort: chromeCdpPort,
          clientX: layout.rightBox.cx,
          clientY: layout.rightBox.cy,
          button: 'right'
        });
      }
      await runZeroCursorAction('chromium', 'desktop_drag', {
        cdpPort: chromeCdpPort,
        fromClientX: layout.dragBox.x + 20,
        fromClientY: layout.dragBox.cy,
        toClientX: layout.dragBox.x + 120,
        toClientY: layout.dragBox.cy
      });
      for (let i = 1; i <= 2; i++) {
        await runZeroCursorAction('chromium', 'desktop_scroll', {
          cdpPort: chromeCdpPort,
          clientX: layout.scrollBox.cx,
          clientY: layout.scrollBox.cy,
          amount: -240
        });
      }
      // Focus inputBox via CDP click -> insert text via desktop_smart_paste (CDP read-back!) -> Enter hotkey!
      await runZeroCursorAction('chromium', 'desktop_click', {
        cdpPort: chromeCdpPort,
        clientX: layout.inputBox.cx,
        clientY: layout.inputBox.cy
      });
      const cPaste = await runZeroCursorAction('chromium', 'desktop_smart_paste', {
        cdpPort: chromeCdpPort,
        text: 'Chromium CDP Verified 2027',
        clearFirst: true
      });
      assert.equal(cPaste.pasteVerified, true);
      await runZeroCursorAction('chromium', 'desktop_hotkey', {
        cdpPort: chromeCdpPort,
        keys: 'Enter'
      });

      const cState = (await cdpEvaluate({ port: chromeCdpPort, expression: 'window.__TEST_STATE__' })).value;
      assert.ok(cState.leftClicks >= 3, `Chromium leftClicks=${cState.leftClicks}`);
      assert.ok(cState.dblClicks >= 1, `Chromium dblClicks=${cState.dblClicks}`);
      assert.ok(cState.rightClicks >= 2, `Chromium rightClicks=${cState.rightClicks}`);
      assert.ok(cState.dragsCompleted >= 1, `Chromium dragsCompleted=${cState.dragsCompleted}`);
      assert.ok(cState.scrollTop > 0, `Chromium scrollTop=${cState.scrollTop}`);
      assert.equal(cState.inputValue, 'Chromium CDP Verified 2027');
      assert.ok(cState.enterKeys >= 1, `Chromium enterKeys=${cState.enterKeys}`);
    }

    // =========================================================================
    // TARGET 4: REAL ELECTRON (isolated electron.exe BrowserWindow + CDP, 10 mixed actions!)
    // =========================================================================
    const electronExe = findElectronExe();
    assert.ok(electronExe, 'Standalone electron.exe must be available for real Electron integration test');
    const electronCdpPort = await getFreePort();
    const electronAppDir = path.join(tmpDir, 'electron-harness');
    fs.mkdirSync(electronAppDir, { recursive: true });
    fs.writeFileSync(
      path.join(electronAppDir, 'package.json'),
      JSON.stringify({ name: 'didive-electron-harness', version: '1.0.0', main: 'main.js' })
    );
    fs.writeFileSync(
      path.join(electronAppDir, 'main.js'),
      `const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('remote-debugging-port', '${electronCdpPort}');
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 600, height: 360, x: 740, y: 560, title: 'DI Dive Zero-Cursor Electron Harness' });
  win.loadURL(${JSON.stringify(webSrv.url)});
});
app.on('window-all-closed', () => app.quit());
`
    );
    const electronProc = spawn(electronExe, [electronAppDir, `--user-data-dir=${path.join(tmpDir, 'electron-profile')}`], {
      stdio: 'ignore',
      windowsHide: false
    });
    procs.push(electronProc);
    await waitForCdpReady(electronCdpPort, 15000);
    await sleep(500);
    const eLayout = (await cdpEvaluate({ port: electronCdpPort, expression: 'window.__GET_LAYOUT__()' })).value;
    assert.ok(eLayout && eLayout.leftBtn, 'Electron harness layout loaded');

    for (let i = 1; i <= 2; i++) {
      await runZeroCursorAction('electron', 'desktop_click', {
        cdpPort: electronCdpPort,
        clientX: eLayout.leftBtn.cx,
        clientY: eLayout.leftBtn.cy
      });
    }
    await runZeroCursorAction('electron', 'desktop_click', {
      cdpPort: electronCdpPort,
      clientX: eLayout.dblBtn.cx,
      clientY: eLayout.dblBtn.cy,
      clicks: 2
    });
    await runZeroCursorAction('electron', 'desktop_click', {
      cdpPort: electronCdpPort,
      clientX: eLayout.rightBox.cx,
      clientY: eLayout.rightBox.cy,
      button: 'right'
    });
    await runZeroCursorAction('electron', 'desktop_drag', {
      cdpPort: electronCdpPort,
      fromClientX: eLayout.dragBox.x + 20,
      fromClientY: eLayout.dragBox.cy,
      toClientX: eLayout.dragBox.x + 120,
      toClientY: eLayout.dragBox.cy
    });
    await runZeroCursorAction('electron', 'desktop_scroll', {
      cdpPort: electronCdpPort,
      clientX: eLayout.scrollBox.cx,
      clientY: eLayout.scrollBox.cy,
      amount: -240
    });
    await runZeroCursorAction('electron', 'desktop_click', {
      cdpPort: electronCdpPort,
      clientX: eLayout.nonEditableBox.cx,
      clientY: eLayout.nonEditableBox.cy
    });
    // Smart paste on non-editable Electron div MUST fail closed with TARGET_NOT_EDITABLE
    await runZeroCursorAction(
      'electron',
      'desktop_smart_paste',
      {
        cdpPort: electronCdpPort,
        text: 'Blocked On Non-Editable'
      },
      { expectErrorCode: 'TARGET_NOT_EDITABLE' }
    );
    await runZeroCursorAction('electron', 'desktop_click', {
      cdpPort: electronCdpPort,
      clientX: eLayout.inputBox.cx,
      clientY: eLayout.inputBox.cy
    });
    const eType = await runZeroCursorAction('electron', 'desktop_type', {
      cdpPort: electronCdpPort,
      text: 'Electron CDP Verified',
      clearFirst: true,
      pressEnter: true
    });
    assert.equal(eType.verified, true);

    const eState = (await cdpEvaluate({ port: electronCdpPort, expression: 'window.__TEST_STATE__' })).value;
    assert.ok(eState.leftClicks >= 2, `Electron leftClicks=${eState.leftClicks}`);
    assert.ok(eState.dblClicks >= 1, `Electron dblClicks=${eState.dblClicks}`);
    assert.ok(eState.rightClicks >= 1, `Electron rightClicks=${eState.rightClicks}`);
    assert.ok(eState.dragsCompleted >= 1, `Electron dragsCompleted=${eState.dragsCompleted}`);
    assert.ok(eState.scrollTop > 0, `Electron scrollTop=${eState.scrollTop}`);
    assert.equal(eState.inputValue, 'Electron CDP Verified');
    assert.ok(eState.enterKeys >= 1, `Electron enterKeys=${eState.enterKeys}`);

    // =========================================================================
    // TARGET 5: REAL WINUI / UWP (Windows 11 Calculator — 7 mixed UIA actions!)
    // =========================================================================
    const beforeCalcList = (await hub.executeTool('desktop_list_windows', { filter: 'Calculator' })).windows || [];
    const beforeCalcHwnds = new Set(beforeCalcList.map((w) => Number(w.hwnd)));
    spawn('calc.exe', [], { detached: true, stdio: 'ignore' }).unref();
    let calcWin = null;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      const list = (await hub.executeTool('desktop_list_windows', { filter: 'Calculator' })).windows || [];
      calcWin = list.find((w) => !beforeCalcHwnds.has(Number(w.hwnd))) || list[0] || null;
      if (calcWin) break;
    }
    assert.ok(calcWin && calcWin.hwnd, 'Windows 11 Calculator (WinUI/UWP) window must appear');
    calcHwnd = Number(calcWin.hwnd);

    // Wait briefly for WinUI/UWP XAML content inside ApplicationFrameWindow to finish hydrating
    for (let attempt = 0; attempt < 20; attempt++) {
      await hub.executeTool('desktop_ui_tree', { hwnd: calcHwnd, maxDepth: 10, maxElements: 200 });
      const probe = await hub.executeTool('desktop_find_elements', { hwnd: calcHwnd, query: 'Seven', role: 'Button', refresh: false });
      if ((probe.matches || []).length > 0) break;
      await sleep(250);
    }
    for (const [btnName, autoId] of [
      ['Clear', 'clearButton'],
      ['Seven', 'num7Button'],
      ['Plus', 'plusButton'],
      ['Five', 'num5Button'],
      ['Equals', 'equalButton']
    ]) {
      const found = await hub.executeTool('desktop_find_elements', {
        hwnd: calcHwnd,
        automationId: autoId,
        role: 'Button',
        refresh: false
      });
      let exact = (found.matches || []).find((m) => String(m.automationId || '').toLowerCase() === autoId.toLowerCase()) || found.matches?.[0];
      if (!exact) {
        const byName = await hub.executeTool('desktop_find_elements', { hwnd: calcHwnd, query: btnName, role: 'Button', refresh: false });
        exact = (byName.matches || []).find((m) => String(m.name || '').toLowerCase() === btnName.toLowerCase()) || byName.matches?.[0];
      }
      assert.ok(exact && exact.ref, `Calculator UIA button "${btnName}" (${autoId}) must be found`);
      const inv = await runZeroCursorAction('winui', 'desktop_invoke', { ref: exact.ref });
      assert.equal(inv.invoked, true);
    }
    const calcResultEl = await hub.executeTool('desktop_find_elements', {
      hwnd: calcHwnd,
      automationId: 'CalculatorResults',
      refresh: true
    });
    const displayText = String(calcResultEl.matches?.[0]?.name || '');
    assert.match(displayText, /12/, `WinUI Calculator must compute 7 + 5 = 12 (got "${displayText}")`);

    // Clear via exact clearButton automationId so Calculator is left clean & reset to 0
    const clrFound = await hub.executeTool('desktop_find_elements', { hwnd: calcHwnd, automationId: 'clearButton', role: 'Button', refresh: false });
    const clrExact = (clrFound.matches || []).find((m) => String(m.automationId || '').toLowerCase() === 'clearbutton') || clrFound.matches?.[0];
    if (clrExact && clrExact.ref) {
      await runZeroCursorAction('winui', 'desktop_invoke', { ref: clrExact.ref });
    }
    // Verify raw right-click on WinUI Calculator (no Win32 PostMessage, no CDP, no touch) fails closed with NO_BACKGROUND_PATH!
    await runZeroCursorAction(
      'winui',
      'desktop_click',
      {
        hwnd: calcHwnd,
        x: Math.round(calcWin.bounds.x + calcWin.bounds.width / 2),
        y: Math.round(calcWin.bounds.y + calcWin.bounds.height / 2),
        button: 'right'
      },
      { expectErrorCode: 'NO_BACKGROUND_PATH' }
    );

    // =========================================================================
    // REQUIREMENT 1.C + REQUIREMENT 6: Child-Session Status & Human-Only Resume
    // =========================================================================
    const csRes = await hub.executeTool('desktop_safety', { action: 'child_session_status' });
    assert.equal(csRes.childSession.supported, true, 'Windows 11 Pro must report Child Sessions API supported');
    assert.equal(csRes.childSession.hasMstscAx, true, 'mstscax.dll must be detected');
    assert.ok(Array.isArray(csRes.childSession.limits) && csRes.childSession.limits.length >= 3);
    summary.checks.childSessionStatus = `PASS (supported=true, enabled=${csRes.childSession.enabled}, mstscax=true)`;

    // Pause and verify an MCP agent CANNOT resume itself, while human UI CAN resume!
    await hub.executeTool('desktop_safety', { action: 'pause', reason: 'sensitive_window:payment_checkout' });
    await assert.rejects(
      () => hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'mcp_agent' }),
      (err) => err.errorCode === 'HUMAN_RESUME_REQUIRED'
    );
    assert.equal(hub.paused, true, 'Hub must stay paused after agent resume attempt');
    const humanRes = await hub.executeTool('desktop_safety', { action: 'resume' }, 5000, { callerSource: 'human_ui', humanInitiated: true });
    assert.equal(humanRes.paused, false, 'Human UI resume must succeed');
    summary.checks.humanOnlyResume = 'PASS (agent blocked with HUMAN_RESUME_REQUIRED; human UI succeeded)';

    // =========================================================================
    // FINAL ACCEPTANCE GATE: >= 50 mixed actions AND 0 px cursor movement!
    // =========================================================================
    const endCursor = await hub.native.call('get_cursor_pos', {}, 3000);
    const overallDelta = Math.round(Math.hypot(endCursor.x - baselineCursor.x, endCursor.y - baselineCursor.y) * 100) / 100;
    const humanMovedDuringSuite = endCursor.humanMouseEventSeq > baselineCursor.humanMouseEventSeq;
    assert.ok(summary.actionsExecuted >= 50, `Must execute >= 50 mixed real-window actions (ran ${summary.actionsExecuted})`);
    assert.equal(summary.totalNonZeroCursorEvents, 0, 'ZERO actions may move the physical cursor!');
    if (!humanMovedDuringSuite) {
      assert.equal(overallDelta, 0, `Overall cursor delta must be 0 px (moved ${overallDelta}px)`);
    }

    console.log('REAL_WINDOW_ZERO_CURSOR_SUMMARY=' + JSON.stringify({ ...summary, overallDeltaPx: overallDelta, humanMovedDuringSuite }));
  } finally {
    if (prevNoNotify === undefined) delete process.env.DI_DRIVE_NO_NOTIFY;
    else process.env.DI_DRIVE_NO_NOTIFY = prevNoNotify;

    if (calcHwnd && hub && hub.native && hub.native.isReady) {
      await hub.native.call('focus_window', { hwnd: calcHwnd, action: 'close' }, 3000).catch(() => {});
    }
    for (const p of procs) {
      try { p.kill(); } catch (_e) {}
    }
    if (webSrv?.server) {
      try { webSrv.server.close(); } catch (_e) {}
    }
    if (hub) {
      await hub.stop().catch(() => {});
    }
    await sleep(300);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_e) {}
  }
});

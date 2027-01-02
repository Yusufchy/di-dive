'use strict';

/**
 * DI Dive v0.7.0 Verification Suite:
 *   1. Single-Hub Enforcement & Zero Duplicate `di-drive-native.exe` Daemons
 *   2. Tier-0 Chrome Auto-CDP Smart Routing + Tier-1 UIA `FromPoint` Escalation
 *   3. Multilingual Voice Capability Profile (Whisper / ONNX bn / TTS / Smart Live)
 *   4. UFO2-Style Multi-App Postcondition Verification Benchmark Harness
 *   5. Packaging SHA-256 Sync & Code-Signing Contract Verification
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { DiDriveHub } = require('../src/hub');
const {
  mapDomRectToScreen,
  mapScreenPointToDom,
  tryAutoChromeCdpClick
} = require('../src/chrome-federation');
const {
  listNativeDaemonsReadOnly,
  pruneStaleNativeDaemons,
  runDoctorReadOnly
} = require('../src/mcp-server');
const voiceEngine = require('../src/voice-engine');
const {
  parseSha256Sums,
  resolveHashesFromTexts,
  applyManifestHashes,
  verifySigningAndRegistryContract
} = require('../scripts/sync-package-manifests');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMockNative(overrides = {}) {
  const emitter = new EventEmitter();
  const calls = [];
  let activeWindow = overrides.activeWindow || {
    hwnd: 901,
    title: 'Inbox - Gmail - Google Chrome',
    processName: 'chrome',
    pid: 8800,
    isForeground: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1040 }
  };

  Object.assign(emitter, {
    isReady: true,
    isRunning: true,
    pid: 44100,
    calls,
    setActiveWindow(win) {
      activeWindow = win;
    },
    async start() { return { pid: 44100 }; },
    async stop() { emitter.isReady = false; emitter.isRunning = false; },
    async call(method, params = {}) {
      calls.push({ method, params: structuredClone(params) });
      if (typeof overrides.onCall === 'function') {
        const custom = await overrides.onCall(method, params);
        if (custom !== undefined) return custom;
      }
      switch (method) {
        case 'ping':
          return { ok: true, paused: false, activeWindow, virtualScreen: { x: 0, y: 0, width: 1920, height: 1080 } };
        case 'get_active_window':
          return activeWindow;
        case 'list_windows':
          return { count: 1, windows: [activeWindow] };
        case 'safety':
          return { ok: true, paused: params.action === 'pause' || params.action === 'kill' };
        case 'virtual_pointer_move':
          return { ok: true, mode: 'virtual_pointer', virtualPointerId: 'di-dive-vptr-1', x: params.x, y: params.y, physicalMouseTouched: false };
        case 'click':
          return {
            ok: true,
            clicked: true,
            mode: params.virtualPointerTap ? 'virtual_pointer_touch' : 'physical_click',
            virtualPointerId: 'di-dive-vptr-1',
            physicalMouseTouched: !params.virtualPointerTap,
            x: params.x ?? 100,
            y: params.y ?? 100
          };
        case 'invoke':
          return { ok: true, invoked: true, pattern: 'InvokePattern', physicalMouseTouched: false, virtualPointerId: 'di-dive-vptr-1' };
        case 'set_value':
          return { ok: true, set: true, mode: 'ValuePattern', value: params.value, physicalMouseTouched: false, virtualPointerId: 'di-dive-vptr-1' };
        case 'ui_tree':
          return { ok: true, window: activeWindow, elements: overrides.uiElements || [{ ref: 'u_1', name: 'Compose', role: 'Button' }] };
        case 'find_elements': {
          const all = overrides.uiElements || [{ ref: 'u_1', name: 'Compose', role: 'Button' }];
          const q = String(params.query || '').toLowerCase();
          const matches = q ? all.filter((e) => String(e.name || '').toLowerCase().includes(q)) : all;
          return { ok: true, count: matches.length, matches };
        }
        case 'screenshot':
          return { ok: true, base64: 'iVBORw0KGgo=', changedTiles: overrides.changedTiles ?? 8 };
        default:
          return { ok: true, method };
      }
    }
  });
  return emitter;
}

// ============================================================================
// 1. Single-Hub Enforcement & Zero Duplicate Native Daemons
// ============================================================================
describe('v0.7 Item 1: Single-Hub Enforcement & Stale Native Daemon Hygiene', () => {
  it('enforces single-hub invariants in src/mcp-server.js (no eager local native spawn on initialize, teardown on attach, virtual_pointer default)', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'mcp-server.js'), 'utf8');
    assert.match(src, /stopLocalNativeIfAttached/);
    assert.match(src, /DI_DIVE_BACKGROUND_INPUT_ONLY.*virtual_pointer/);
    assert.match(src, /DI_DIVE_REQUIRE_VIRTUAL_POINTER/);
    assert.match(src, /prune-stale-native/);
    assert.match(src, /listNativeDaemonsReadOnly/);

    // Extract initialize handler block and verify it does NOT eagerly call ensureLocalNativeStarted() in shared-hub path
    const initBlock = src.slice(src.indexOf("if (msg.method === 'initialize')"), src.indexOf('// Forward mutating/live tool calls'));
    const sharedBranch = initBlock.slice(0, initBlock.indexOf('} else {'));
    assert.doesNotMatch(sharedBranch, /ensureLocalNativeStarted\s*\(/, 'initialize must NOT eagerly spawn duplicate di-drive-native.exe in shared-hub mode');
  });

  it('pruneStaleNativeDaemons({ dryRun: true }) reports stale daemons safely without killing anything', () => {
    const snap = listNativeDaemonsReadOnly();
    assert.equal(typeof snap.count, 'number');
    assert.ok(Array.isArray(snap.daemons));
    const keep = snap.daemons.map((d) => d.pid);

    // 1. Live Windows dryRun must NEVER select any kept PID and NEVER kill anything
    // (Under parallel `node --test`, sibling test files may transiently spawn a short-lived native PID
    // between `listNativeDaemonsReadOnly()` and `pruneStaleNativeDaemons()`, so assert race-free invariants.)
    const liveDry = pruneStaleNativeDaemons({ keepPids: keep, dryRun: true });
    assert.equal(liveDry.ok, true);
    assert.equal(liveDry.dryRun, true);
    const keepSet = new Set(keep);
    for (const entry of liveDry.killed) {
      assert.equal(entry.dryRun, true);
      assert.equal(keepSet.has(entry.pid), false, `kept PID ${entry.pid} must never be selected for pruning`);
    }
    assert.equal(liveDry.prunedCount, liveDry.killed.length);

    // 2. Deterministic snapshot verification: keeping every PID in the captured snapshot prunes 0,
    // and excluding a non-kept PID reports it strictly as dryRun without killing any process.
    const fixedDryZero = pruneStaleNativeDaemons({ keepPids: keep, dryRun: true, snapshot: snap });
    assert.equal(fixedDryZero.ok, true);
    assert.equal(fixedDryZero.dryRun, true);
    assert.equal(fixedDryZero.prunedCount, 0);

    const syntheticSnap = {
      count: 2,
      daemons: [
        { pid: 41001, parentPid: 40000, isSharedHubNative: true },
        { pid: 41002, parentPid: 40001, isSharedHubNative: false }
      ]
    };
    const syntheticDry = pruneStaleNativeDaemons({ keepPids: [41001], dryRun: true, snapshot: syntheticSnap });
    assert.equal(syntheticDry.ok, true);
    assert.equal(syntheticDry.dryRun, true);
    assert.equal(syntheticDry.prunedCount, 1);
    assert.deepEqual(syntheticDry.killed, [{ pid: 41002, parentPid: 40001, dryRun: true }]);
  });

  it('runDoctorReadOnly exposes nativeDaemons telemetry without creating tokens or mutating state', async () => {
    const tmp = makeTmpDir('di-dive-doc-v07-');
    try {
      const report = await runDoctorReadOnly({
        stateDir: tmp,
        hubPort: 19999,
        fetchImpl: async () => { throw new Error('offline'); }
      });
      assert.equal(report.readOnlyCheck, true);
      assert.equal(report.tokenReady, false);
      assert.ok(report.nativeDaemons && typeof report.nativeDaemons.count === 'number');
      assert.equal(fs.existsSync(path.join(tmp, 'token')), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// 2. Tier-0 Chrome Auto-CDP & Tier-1 UIA FromPoint Smart Routing
// ============================================================================
describe('v0.7 Item 2: Tier-0 Chrome Auto-CDP & Tier-1 UIA FromPoint Zero-Mouse Routing', () => {
  const DPR_CASES = [
    { dpr: 1, winX: 0, winY: 0, outerW: 1920, outerH: 1040, innerW: 1904, innerH: 920 },
    { dpr: 1.25, winX: 0, winY: 0, outerW: 1920, outerH: 1040, innerW: 1520, innerH: 736 },
    { dpr: 1.5, winX: -1920, winY: 0, outerW: 1920, outerH: 1080, innerW: 1264, innerH: 630 },
    { dpr: 2, winX: 100, winY: 40, outerW: 2560, outerH: 1400, innerW: 1264, innerH: 640 }
  ];

  DPR_CASES.forEach((cfg, idx) => {
    it(`mapScreenPointToDom is exact inverse of mapDomRectToScreen (DPR=${cfg.dpr}, case ${idx + 1})`, () => {
      const domRect = { x: 220, y: 180, width: 120, height: 40 };
      const screen = mapDomRectToScreen(domRect, {
        dpr: cfg.dpr,
        windowX: cfg.winX,
        windowY: cfg.winY,
        outerWidth: cfg.outerW,
        outerHeight: cfg.outerH,
        innerWidth: cfg.innerW,
        innerHeight: cfg.innerH
      });
      const back = mapScreenPointToDom(screen.cx, screen.cy, {
        dpr: cfg.dpr,
        windowX: cfg.winX,
        windowY: cfg.winY,
        outerWidth: cfg.outerW,
        outerHeight: cfg.outerH,
        innerWidth: cfg.innerW,
        innerHeight: cfg.innerH
      });
      assert.equal(back.inViewport, true);
      assert.ok(Math.abs(back.clientX - (domRect.x + domRect.width / 2)) <= 2);
      assert.ok(Math.abs(back.clientY - (domRect.y + domRect.height / 2)) <= 2);
    });
  });

  it('mapScreenPointToDom rejects points on Chrome tab/address bar (outside_viewport)', () => {
    const res = mapScreenPointToDom(400, 22, {
      dpr: 1,
      windowX: 0,
      windowY: 0,
      outerWidth: 1920,
      outerHeight: 1040,
      innerWidth: 1904,
      innerHeight: 920
    });
    assert.equal(res.inViewport, false);
    assert.equal(res.reason, 'outside_viewport');
  });

  it('tryAutoChromeCdpClick routes Chrome viewport click via chrome_evaluate and rejects non-browser windows', async () => {
    const nonBrowser = await tryAutoChromeCdpClick({
      x: 100,
      y: 200,
      activeWindow: { processName: 'notepad', title: 'Notes.txt - Notepad' }
    });
    assert.equal(nonBrowser.matched, false);
    assert.equal(nonBrowser.reason, 'not_browser_window');

    const called = [];
    const chromeRes = await tryAutoChromeCdpClick({
      x: 420,
      y: 280,
      activeWindow: { processName: 'chrome', title: 'Inbox - Gmail - Google Chrome', bounds: { x: 0, y: 0, width: 1920, height: 1040 } },
      callChromeToolImpl: async (opts) => {
        called.push(opts);
        return {
          ok: true,
          hub: { id: 'antigravity', port: 17380 },
          data: { matched: true, cx: 412, cy: 160, tag: 'button', role: 'button', label: 'Compose', rect: { x: 380, y: 145, width: 96, height: 32 } }
        };
      }
    });
    assert.equal(chromeRes.matched, true);
    assert.equal(chromeRes.mode, 'chrome_cdp_auto_click');
    assert.equal(chromeRes.focusStolen, false);
    assert.equal(chromeRes.label, 'Compose');
    assert.equal(called.length, 1);
    assert.equal(called[0].toolName, 'chrome_evaluate');
  });

  it('DiDriveHub desktop_click escalates Tier-0 Chrome Auto-CDP -> glides di-dive-vptr-1 -> falls back cleanly on tab bar, and blocks sensitive Chrome tabs', async () => {
    const tmp = makeTmpDir('di-dive-cdp-hub-');
    const mockNative = makeMockNative();
    let cdpReply = {
      matched: true,
      mode: 'chrome_cdp_auto_click',
      strategy: 'viewport_element_from_point',
      hub: { id: 'antigravity', port: 17380 },
      tag: 'button',
      label: 'Compose',
      clientX: 112,
      clientY: 164,
      physicalMouseTouched: false,
      focusStolen: false
    };
    const hub = new DiDriveHub({
      port: 0,
      stateDir: tmp,
      autonomyMode: 'auto',
      nativeBridge: mockNative,
      antigravityHostEnabled: false,
      autoChromeCdpClick: true,
      chromeCdpClicker: async () => cdpReply
    });
    try {
      await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });

      // 1. Inside Chrome Gmail viewport -> Tier-0 Chrome Auto-CDP handles it (zero native click call!)
      const beforeNativeClicks = mockNative.calls.filter((c) => c.method === 'click').length;
      const res1 = await hub.executeTool('desktop_click', { x: 112, y: 264 });
      assert.equal(res1.clicked, true);
      assert.equal(res1.mode, 'chrome_cdp_auto_click');
      assert.equal(res1.physicalMouseTouched, false);
      assert.equal(res1.focusStolen, false);
      assert.equal(mockNative.calls.filter((c) => c.method === 'click').length, beforeNativeClicks);

      // 2. Outside viewport (tab bar) -> falls through seamlessly to native virtualPointerTap (UIA FromPoint / Touch)
      cdpReply = { matched: false, reason: 'outside_viewport' };
      const res2 = await hub.executeTool('desktop_click', { x: 240, y: 20 });
      assert.equal(res2.clicked, true);
      assert.equal(res2.mode, 'virtual_pointer_touch');
      assert.equal(res2.physicalMouseTouched, false);

      // 3. Sensitive Chrome payment tab (PayPal) -> refused BEFORE Chrome Auto-CDP ever runs, without global pause!
      cdpReply = { matched: true, mode: 'chrome_cdp_auto_click' };
      mockNative.setActiveWindow({ hwnd: 999, title: 'PayPal Checkout — Payment Method - Google Chrome', processName: 'chrome', isForeground: true });
      await assert.rejects(
        () => hub.executeTool('desktop_click', { x: 500, y: 400 }),
        /Sensitive Window Blocked/i
      );
      assert.equal(hub.paused, false);
    } finally {
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('DiDriveNative.cs implements Tier-1 TryInvokeUiaAtPoint with AutomationElement.FromPoint & broad-container guard', () => {
    const cs = fs.readFileSync(path.join(REPO_ROOT, 'native', 'windows', 'DiDriveNative.cs'), 'utf8');
    assert.match(cs, /TryInvokeUiaAtPoint\s*\(/);
    assert.match(cs, /AutomationElement\.FromPoint\s*\(/);
    assert.match(cs, /uia_point_invoke/);
    assert.match(cs, /IsNonInteractiveContainerControlType/);
    assert.match(cs, /focusStolen/);
  });
});

// ============================================================================
// 3. Voice Capability Profile & Multilingual Routing
// ============================================================================
describe('v0.7 Item 3: Voice Capability Profile & Offline ONNX / TTS Telemetry', () => {
  it('getVoiceCapabilityProfile reports local Whisper, optional Bengali ONNX, TTS cultures & honest routing advice', () => {
    const profMultimodal = voiceEngine.getVoiceCapabilityProfile({ hostStatus: { supportsAudioInput: true } });
    assert.equal(profMultimodal.recommendedBengaliRoute, 'multimodal_host_direct_audio');
    assert.ok(profMultimodal.whisper && typeof profMultimodal.whisper.ready === 'boolean');
    assert.ok(profMultimodal.bengaliOnnx && Array.isArray(profMultimodal.bengaliOnnx.supportedEngines));
    assert.ok(profMultimodal.tts && typeof profMultimodal.tts.hasBengaliVoice === 'boolean');

    // Text-only host without cloud keys or ONNX model recommends browser_smart_live_bn_bd
    const prevGem = process.env.GEMINI_API_KEY;
    const prevGoo = process.env.GOOGLE_API_KEY;
    const prevOai = process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const profText = voiceEngine.getVoiceCapabilityProfile({ hostStatus: { supportsAudioInput: false } });
      assert.ok(['browser_smart_live_bn_bd', 'local_onnx_bn_stt'].includes(profText.recommendedBengaliRoute));
    } finally {
      if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
      if (prevGoo !== undefined) process.env.GOOGLE_API_KEY = prevGoo;
      if (prevOai !== undefined) process.env.OPENAI_API_KEY = prevOai;
    }
  });
});

// ============================================================================
// 4. UFO2-Style Multi-App Postcondition Verification Benchmark Harness
// ============================================================================
describe('v0.7 Item 4A: UFO2-Style Multi-App Postcondition Verification Benchmark', () => {
  const BENCHMARK_TASKS = [
    { id: 'BM01', app: 'Chrome Gmail', tool: 'desktop_click', args: { x: 112, y: 264 }, expectMode: 'chrome_cdp_auto_click', verify: (r) => r.clicked && !r.physicalMouseTouched && !r.focusStolen },
    { id: 'BM02', app: 'Chrome Gmail UIA Compose', tool: 'desktop_invoke', args: { ref: 'u_1', name: 'Compose' }, expectMode: null, verify: (r) => r.invoked && !r.physicalMouseTouched },
    { id: 'BM03', app: 'Chrome Gmail UIA Subject', tool: 'desktop_set_value', args: { ref: 'u_1', value: 'v0.7.0 Status' }, expectMode: null, verify: (r) => r.set && r.value === 'v0.7.0 Status' && !r.physicalMouseTouched },
    { id: 'BM04', app: 'Antigravity Electron Sidebar', tool: 'desktop_click', args: { x: 108, y: 258 }, win: { hwnd: 502, processName: 'Antigravity', title: 'DI Dive - Antigravity', isForeground: true }, expectMode: 'virtual_pointer_touch', verify: (r) => r.clicked && !r.physicalMouseTouched },
    { id: 'BM05', app: 'Virtual Pointer Glide', tool: 'desktop_move', args: { x: 640, y: 360, virtualOnly: true }, expectMode: 'virtual_pointer', verify: (r) => !r.physicalMouseTouched && r.virtualPointerId === 'di-dive-vptr-1' },
    { id: 'BM06', app: 'Atomic Batch Verified Postcondition', tool: 'desktop_batch_actions', args: { steps: [{ action: 'invoke', ref: 'u_1' }, { action: 'set_value', ref: 'u_1', value: 'OK', verifyAfter: { elementExists: 'Compose', timeoutMs: 300 } }] }, expectMode: null, verify: (r) => r.allOk === true && r.results.every((s) => s.ok) }
  ];

  let tmp;
  let mockNative;
  let hub;
  before(() => {
    tmp = makeTmpDir('di-dive-ufo2-bm-');
    mockNative = makeMockNative();
    hub = new DiDriveHub({
      port: 0,
      stateDir: tmp,
      autonomyMode: 'auto',
      nativeBridge: mockNative,
      antigravityHostEnabled: false,
      autoChromeCdpClick: true,
      chromeCdpClicker: async () => ({
        matched: true,
        mode: 'chrome_cdp_auto_click',
        strategy: 'viewport_element_from_point',
        hub: { id: 'antigravity', port: 17380 },
        label: 'Compose',
        physicalMouseTouched: false,
        focusStolen: false
      })
    });
  });
  after(async () => {
    await hub.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  for (const bm of BENCHMARK_TASKS) {
    it(`UFO2 Benchmark [${bm.id} · ${bm.app}]: satisfies zero-mouse & state postconditions`, async () => {
      await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
      mockNative.setActiveWindow(bm.win || { hwnd: 901, title: 'Inbox - Gmail - Google Chrome', processName: 'chrome', isForeground: true, bounds: { x: 0, y: 0, width: 1920, height: 1040 } });
      const res = await hub.executeTool(bm.tool, bm.args);
      if (bm.expectMode) assert.equal(res.mode, bm.expectMode);
      assert.equal(bm.verify(res), true);
    });
  }

  it('UFO2 Benchmark [BM07 · False-Positive Guard]: fails batch when verifyAfter postcondition is NOT met', async () => {
    await hub.executeTool('desktop_safety', { action: 'set_input_mode', inputMode: 'virtual_pointer' });
    const res = await hub.executeTool('desktop_batch_actions', {
      steps: [
        { action: 'invoke', ref: 'u_1', verifyAfter: { elementExists: 'NonExistentConfirmationModal', timeoutMs: 250 } }
      ]
    });
    assert.equal(res.allOk, false);
    assert.equal(res.results[0].ok, false);
  });
});

// ============================================================================
// 5. Packaging SHA-256 Sync & Code-Signing Contract Verification
// ============================================================================
describe('v0.7 Item 4B: Packaging SHA-256 Sync & Code-Signing Readiness Contract', () => {
  it('parses SHA256SUMS and updates WinGet & Homebrew manifests atomically in an isolated copy', () => {
    const winHash = 'A'.repeat(64);
    const macHash = 'b'.repeat(64);
    const parsed = resolveHashesFromTexts({
      windowsSumsText: `${winHash}  DI-Dive-Setup-x64-0.7.0.exe\n`,
      macosSumsText: `${macHash}  DI-Dive-Universal.dmg\n`,
      version: '0.7.0'
    });
    assert.equal(parsed.windowsSha256, winHash);
    assert.equal(parsed.macosSha256, macHash);

    const tmp = makeTmpDir('di-dive-manifest-sync-');
    try {
      fs.cpSync(path.join(REPO_ROOT, 'packaging'), path.join(tmp, 'packaging'), { recursive: true });
      const res = applyManifestHashes({
        repoRoot: tmp,
        version: '0.7.0',
        windowsSha256: winHash,
        macosSha256: macHash,
        releaseDate: '2027-01-01'
      });
      assert.equal(res.ok, true);
      assert.ok(res.updatedFiles.length >= 2);
      const wingetText = fs.readFileSync(path.join(tmp, 'packaging', 'winget', 'DigitalIntelligenceReview.DIDive.installer.yaml'), 'utf8');
      const brewText = fs.readFileSync(path.join(tmp, 'packaging', 'homebrew', 'di-dive.rb'), 'utf8');
      assert.match(wingetText, new RegExp(`InstallerSha256:\\s*${winHash}`));
      assert.match(brewText, new RegExp(`sha256\\s+"${macHash}"`));

      // Invalid SHA-256 fails closed
      assert.throws(() => applyManifestHashes({ repoRoot: tmp, version: '0.7.0', windowsSha256: 'not-a-hash' }), /Invalid Windows SHA-256/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('verifySigningAndRegistryContract passes on live repository manifests & CI workflow', () => {
    const report = verifySigningAndRegistryContract({ repoRoot: REPO_ROOT });
    assert.equal(report.ok, true);
    assert.equal(report.azureTrustedSigningContractReady, true);
    assert.equal(report.appleNotarizationContractReady, true);
    assert.equal(report.wingetManifestPresent, true);
    assert.equal(report.homebrewManifestPresent, true);
    assert.ok(report.externalPrerequisites.length >= 3);
  });
});

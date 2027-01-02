'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const { DiDriveHub } = require('../src/hub');
const { HostSessionRouter, normalizeHostChoice, canonicalHostToDockHost } = require('../src/host-router');
const voiceEngine = require('../src/voice-engine');
const codexAdapter = require('../src/hosts/codex');
const claudeAdapter = require('../src/hosts/claude');
const deepseekAdapter = require('../src/hosts/deepseek');

const MCP_SERVER_PATH = path.resolve(__dirname, '..', 'src', 'mcp-server.js');

function createMockNativeBridge() {
  const emitter = new EventEmitter();
  const calls = [];
  let paused = false;
  let killSwitchLatched = false;
  Object.assign(emitter, {
    isReady: true,
    isRunning: false,
    pid: 55100,
    calls,
    async start() {},
    async stop() {},
    async call(method, params = {}) {
      calls.push({ method, params });
      if (method === 'ping') {
        return {
          pid: 55100,
          paused,
          killSwitchLatched,
          activeWindow: { hwnd: 101, title: 'Notepad - Test', processName: 'notepad', isForeground: true }
        };
      }
      if (method === 'safety') {
        if (params.action === 'kill') {
          paused = true;
          killSwitchLatched = true;
        } else if (params.action === 'pause') {
          paused = true;
        } else if (params.action === 'resume') {
          paused = false;
          killSwitchLatched = false;
        }
        return { paused, killSwitchLatched };
      }
      if (method === 'get_active_window') {
        return { hwnd: 101, title: 'Notepad - Test', processName: 'notepad', isForeground: true };
      }
      if (method === 'list_windows') {
        return { windows: [{ hwnd: 101, title: 'Notepad - Test', processName: 'notepad', isForeground: true }] };
      }
      if (method === 'dock_companion') {
        return {
          visible: params.action !== 'hide',
          host: params.host || 'auto',
          side: params.side || 'right',
          mode: params.mode || 'auto'
        };
      }
      if (method === 'type_text') {
        return { ok: true, typedLength: String(params.text || '').length };
      }
      return { ok: true };
    }
  });
  return emitter;
}

function createMockAdapters(readyMap = { antigravity: true, claude: true, codex: true, deepseek: true }, dispatchLog = []) {
  const defs = [
    { id: 'antigravity', label: 'Antigravity', supportsAudioInput: true, chromePort: 17380 },
    { id: 'claude', label: 'Claude Code', supportsAudioInput: false, chromePort: 17410 },
    { id: 'codex', label: 'Codex', supportsAudioInput: false, chromePort: 17400 },
    { id: 'deepseek', label: 'DeepSeek', supportsAudioInput: false, chromePort: 17390 }
  ];
  const out = {};
  for (const d of defs) {
    const isReady = Boolean(readyMap[d.id]);
    out[d.id] = {
      id: d.id,
      label: d.label,
      supportsAudioInput: d.supportsAudioInput,
      chromePort: d.chromePort,
      detect: () => ({
        id: d.id,
        label: d.label,
        supportsAudioInput: d.supportsAudioInput,
        zeroApiKey: true,
        chromePort: d.chromePort,
        installed: true,
        running: isReady,
        ready: isReady,
        executable: `mock-${d.id}.exe`
      }),
      dispatch: async ({ prompt, autonomyMode, hubPort, onDispatched }) => {
        onDispatched?.({ transport: `mock_${d.id}` });
        dispatchLog.push({ host: d.id, autonomyMode, hubPort, prompt });
        const output = d.supportsAudioInput
          ? `[Heard: চেক করো প্রজেক্টের স্ট্যাটাস]\nCompleted via ${d.label}.`
          : `Completed via ${d.label}.`;
        return {
          ok: true,
          status: 'verified',
          outcome: 'verified',
          host: d.id,
          hostLabel: d.label,
          supportsAudioInput: d.supportsAudioInput,
          output,
          conversationId: `sess-${d.id}-001`,
          executionReceipt: {
            accepted: true,
            hostAcknowledged: true,
            executionStarted: true,
            actionCount: 1,
            verifiedActionCount: 1,
            status: 'verified'
          }
        };
      },
      sendEmergencyStop: () => true
    };
  }
  return out;
}

function createStdioMcpClient(envOverrides = {}) {
  const child = spawn(process.execPath, [MCP_SERVER_PATH], {
    env: { ...process.env, ...envOverrides },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  let buf = '';
  let nextId = 1;
  const pending = new Map();
  let stderr = '';

  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const w = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(w.timer);
          w.resolve(msg);
        }
      } catch (_e) {}
    }
  });

  function sendRpc(method, params = {}, timeoutMs = 10000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout for ${method} (stderr=${stderr.slice(-300)})`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  function sendNotification(method, params = {}) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async function close() {
    for (const w of pending.values()) clearTimeout(w.timer);
    pending.clear();
    try { child.stdin.end(); } catch (_e) {}
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { child.kill(); } catch (_e) {}
        resolve();
      }, 2500);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
  }

  return { sendRpc, sendNotification, close, getStderr: () => stderr };
}

describe('DI Dive Dual-Path Verification: (Path 1) Voice -> Docked/Selected Primary Host & (Path 2) Direct MCP Without Dock', () => {
  it('Path 1.1: Honors Docked host ("codex-cli") when host-preference.json is absent, and routes voice directly to Codex (even when HUD sends host:"auto")', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-path1-docked-'));
    // Exact reproduction of live user state: companion-dock.json docked to codex-cli, NO host-preference.json
    fs.writeFileSync(
      path.join(tmp, 'companion-dock.json'),
      JSON.stringify({ enabled: true, host: 'codex-cli', side: 'right', updatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );

    const origReady = voiceEngine.localModelReady;
    const origProcess = voiceEngine.voiceProcess;
    const dispatchLog = [];
    let whisperCalls = 0;

    voiceEngine.localModelReady = () => true;
    voiceEngine.voiceProcess = (mode) => {
      assert.equal(mode, 'transcribe');
      whisperCalls += 1;
      return {
        promise: Promise.resolve({
          type: 'transcript',
          transcript: 'হোয়াটসঅ্যাপ ওপেন করে টিমকে আজকের আপডেট পাঠানোর ড্রাফট লেখো',
          lowQuality: false,
          detectedLang: 'bn',
          bcp47: 'bn-BD'
        })
      };
    };

    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters({ antigravity: true, claude: true, codex: true, deepseek: true }, dispatchLog)
    });

    try {
      await hub.start({ startHttp: true, startNative: false });
      const auth = { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' };

      // Verify /health, /api/hosts/status, /api/voice/diagnostics, and desktop_status all truthfully report Codex via docked_host
      const health = await (await fetch(`${hub.url}/health`)).json();
      assert.equal(health.preferredHost, 'auto');
      assert.equal(health.dockedHost, 'codex');
      assert.equal(health.activeHost, 'codex');
      assert.equal(health.activeHostLabel, 'Codex');
      assert.equal(health.routingSource, 'docked_host');

      const statusTool = await hub.executeTool('desktop_status', { probeChrome: false });
      assert.equal(statusTool.activeHost, 'codex');
      assert.equal(statusTool.dockedHost, 'codex');
      assert.equal(statusTool.routingSource, 'docked_host');

      // Send voice command with host:"auto" (simulating HUD default) -> MUST route to Codex, NOT Antigravity!
      const voiceRes = await (await fetch(`${hub.url}/api/voice/command`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          audioBase64: Buffer.alloc(1200, 7).toString('base64'),
          mimeType: 'audio/wav',
          host: 'auto',
          voiceInput: { explicit: true, source: 'hud_mic' }
        })
      })).json();

      assert.equal(voiceRes.ok, true);
      assert.equal(voiceRes.activeHost, 'codex');
      assert.equal(voiceRes.mode, 'codex_host');
      assert.equal(voiceRes.routingSource, 'docked_host');
      assert.equal(whisperCalls, 1);
      assert.equal(dispatchLog.length, 1);
      assert.equal(dispatchLog[0].host, 'codex');
      assert.equal(dispatchLog[0].hubPort, hub.port);
      assert.match(dispatchLog[0].prompt, /হোয়াটসঅ্যাপ ওপেন করে/);
    } finally {
      voiceEngine.localModelReady = origReady;
      voiceEngine.voiceProcess = origProcess;
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Path 1.2: Switching primary host via Settings (/api/hosts/select), Companion Dock (dock_show / /api/companion/dock), or select_host immediately redirects voice commands', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-path1-switch-'));
    const origReady = voiceEngine.localModelReady;
    const origProcess = voiceEngine.voiceProcess;
    const dispatchLog = [];
    let whisperCalls = 0;

    voiceEngine.localModelReady = () => true;
    voiceEngine.voiceProcess = () => {
      whisperCalls += 1;
      return {
        promise: Promise.resolve({
          type: 'transcript',
          transcript: 'চেক করো প্রজেক্টের স্ট্যাটাস এবং রিপোর্ট দেখাও',
          lowQuality: false,
          detectedLang: 'bn',
          bcp47: 'bn-BD'
        })
      };
    };

    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters({ antigravity: true, claude: true, codex: true, deepseek: true }, dispatchLog)
    });

    try {
      await hub.start({ startHttp: true, startNative: false });
      const auth = { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' };
      const sendVoice = async () =>
        (await fetch(`${hub.url}/api/voice/command`, {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({
            audioBase64: Buffer.alloc(1200, 5).toString('base64'),
            mimeType: 'audio/wav',
            voiceInput: { explicit: true, source: 'hud_mic' }
          })
        })).json();

      // 1) Switch primary via Settings HTTP endpoint using connector alias "claude-code"
      const selClaude = await (await fetch(`${hub.url}/api/hosts/select`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ host: 'claude-code' })
      })).json();
      assert.equal(selClaude.preferredHost, 'claude');
      assert.equal(selClaude.activeHost, 'claude');
      assert.equal(selClaude.companionDock.host, 'claude-code');

      const r1 = await sendVoice();
      assert.equal(r1.ok, true);
      assert.equal(r1.activeHost, 'claude');
      assert.equal(r1.routingSource, 'selected_primary');
      assert.equal(dispatchLog.at(-1).host, 'claude');

      // 2) Switch via Companion UI dock_show("deepseek-harness") -> must sync primary host AND route next voice to DeepSeek
      const dockDsh = await hub.executeTool('desktop_safety', { action: 'dock_show', host: 'deepseek-harness', side: 'right' });
      assert.equal(dockDsh.hostStatus.preferredHost, 'deepseek');
      assert.equal(dockDsh.hostStatus.activeHost, 'deepseek');

      const r2 = await sendVoice();
      assert.equal(r2.ok, true);
      assert.equal(r2.activeHost, 'deepseek');
      assert.equal(dispatchLog.at(-1).host, 'deepseek');

      // 3) Switch via POST /api/companion/dock { action: "show", host: "antigravity" } -> switches cleanly to Path A multimodal (0 extra Whisper calls!)
      const whisperBeforeAg = whisperCalls;
      const dockAg = await (await fetch(`${hub.url}/api/companion/dock`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ action: 'show', host: 'antigravity', side: 'right' })
      })).json();
      assert.equal(dockAg.hostStatus.activeHost, 'antigravity');

      const r3 = await sendVoice();
      assert.equal(r3.ok, true);
      assert.equal(r3.activeHost, 'antigravity');
      assert.equal(r3.voiceEngine, 'antigravity_multimodal_direct');
      assert.equal(whisperCalls, whisperBeforeAg);
      assert.equal(dispatchLog.at(-1).host, 'antigravity');

      // 4) Switch via desktop_safety({ action: "select_host", host: "codex-cli" }) -> back to Codex
      const selCodex = await hub.executeTool('desktop_safety', { action: 'select_host', host: 'codex-cli' });
      assert.equal(selCodex.hostStatus.activeHost, 'codex');
      assert.equal(selCodex.companionDock.host, 'codex-cli');

      const r4 = await sendVoice();
      assert.equal(r4.ok, true);
      assert.equal(r4.activeHost, 'codex');
      assert.equal(dispatchLog.at(-1).host, 'codex');
    } finally {
      voiceEngine.localModelReady = origReady;
      voiceEngine.voiceProcess = origProcess;
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Path 1.3: Floating sidebar voice_toggle routes to docked/selected host, respects switching, and halts on Kill Switch', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-path1-sidebar-'));
    fs.writeFileSync(
      path.join(tmp, 'companion-dock.json'),
      JSON.stringify({ enabled: true, host: 'codex-cli', side: 'right' }, null, 2),
      'utf8'
    );

    const origReady = voiceEngine.localModelReady;
    const origProcess = voiceEngine.voiceProcess;
    const origWarmup = voiceEngine.warmupLocalWorker;
    const dispatchLog = [];

    voiceEngine.localModelReady = () => true;
    voiceEngine.warmupLocalWorker = () => ({ ok: true });
    voiceEngine.voiceProcess = (mode) => {
      if (mode === 'capture') {
        return {
          finish() {},
          promise: Promise.resolve({
            type: 'audio',
            audioBase64: Buffer.alloc(1200, 3).toString('base64'),
            device: 'MockMic'
          })
        };
      }
      return {
        promise: Promise.resolve({
          type: 'transcript',
          transcript: 'ব্রাউজার খুলে প্রজেক্ট ড্যাশবোর্ড চেক করো',
          lowQuality: false,
          detectedLang: 'bn',
          bcp47: 'bn-BD'
        })
      };
    };

    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters({ antigravity: true, claude: true, codex: true, deepseek: true }, dispatchLog)
    });

    try {
      // 1) Sidebar voice click with empty attached host -> honors docked codex-cli
      await hub._runCompanionDockVoiceToggle('');
      assert.equal(dispatchLog.length, 1);
      assert.equal(dispatchLog[0].host, 'codex');

      // 2) Switch primary host to Claude -> next sidebar voice click routes to Claude even if native sent old hint
      hub.hostRouter.setPreferredHost('claude');
      await hub._runCompanionDockVoiceToggle('codex-cli');
      assert.equal(dispatchLog.length, 2);
      assert.equal(dispatchLog[1].host, 'claude');

      // 3) Kill Switch ON -> sidebar voice click MUST NOT dispatch anything
      await hub.executeTool('desktop_safety', { action: 'kill', reason: 'test_kill' });
      await hub._runCompanionDockVoiceToggle('');
      assert.equal(dispatchLog.length, 2);
    } finally {
      voiceEngine.localModelReady = origReady;
      voiceEngine.voiceProcess = origProcess;
      voiceEngine.warmupLocalWorker = origWarmup;
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Path 1.4: Offline selected or docked primary host fails honestly (NEVER silently executes on another AI tool)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-path1-offline-'));
    fs.writeFileSync(
      path.join(tmp, 'companion-dock.json'),
      JSON.stringify({ enabled: true, host: 'codex-cli', side: 'right' }, null, 2),
      'utf8'
    );
    const dispatchLog = [];
    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;
    // Codex is OFFLINE, Antigravity & Claude are ONLINE
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters({ antigravity: true, claude: true, codex: false, deepseek: true }, dispatchLog)
    });

    try {
      await hub.start({ startHttp: true, startNative: false });
      const auth = { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' };

      const health = await (await fetch(`${hub.url}/health`)).json();
      assert.equal(health.activeHost, null);
      assert.equal(health.dockedHost, 'codex');
      assert.equal(health.routingSource, 'docked_host_unavailable');
      assert.equal(health.unavailableTargetHost, 'codex');
      assert.match(health.unavailableReason, /Codex/i);

      const voiceRes = await (await fetch(`${hub.url}/api/voice/command`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          audioBase64: Buffer.alloc(1200, 4).toString('base64'),
          mimeType: 'audio/wav',
          voiceInput: { explicit: true, source: 'hud_mic' }
        })
      })).json();
      assert.equal(voiceRes.ok, false);
      assert.equal(voiceRes.hostUnavailable, true);
      assert.equal(voiceRes.targetHost, 'codex');
      assert.equal(dispatchLog.length, 0);

      const nativeVoiceRes = await (await fetch(`${hub.url}/api/voice/native/command`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ voiceInput: { explicit: true, source: 'hud_mic' } })
      })).json();
      assert.equal(nativeVoiceRes.ok, false);
      assert.equal(nativeVoiceRes.hostUnavailable, true);
      assert.equal(nativeVoiceRes.targetHost, 'codex');
      assert.equal(dispatchLog.length, 0);
    } finally {
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Path 1.5: Host adapters preserve approval/sandbox safety flags, propagate Shared-Hub port & autonomyMode, and UI scripts parse cleanly', () => {
    assert.equal(normalizeHostChoice('codex-cli'), 'codex');
    assert.equal(normalizeHostChoice('claude-code'), 'claude');
    assert.equal(normalizeHostChoice('claude-desktop'), 'claude');
    assert.equal(normalizeHostChoice('deepseek-harness'), 'deepseek');
    assert.equal(normalizeHostChoice('unknown-tool'), null);
    assert.equal(canonicalHostToDockHost('codex'), 'codex-cli');
    assert.equal(canonicalHostToDockHost('claude'), 'claude-code');

    // Codex args across read_only / ask / auto — asking ('on-request') is default even in auto; NEVER uses --dangerously-bypass-approvals-and-sandbox
    for (const mode of ['read_only', 'ask', 'auto']) {
      const args = codexAdapter.buildCodexExecArgs({
        autonomyMode: mode,
        outMsgFile: 'out.md',
        hubPort: 17420,
        stateDir: 'C:\\tmp\\didive',
        env: {}
      });
      assert.equal(args.includes('--dangerously-bypass-approvals-and-sandbox'), false);
      assert.ok(args.some((a) => a.includes(`DI_DIVE_AUTONOMY_MODE="${mode}"`)));
      assert.ok(args.some((a) => a.includes('DI_DIVE_PORT="17420"')));
      assert.ok(args.includes('approval_policy="on-request"'), `Codex must ask by default in mode=${mode}`);
      assert.equal(args.includes('approval_policy="never"'), false);
      if (mode === 'read_only') {
        assert.ok(args.includes('sandbox_mode="read-only"'));
      } else {
        assert.ok(args.includes('sandbox_mode="workspace-write"'));
      }
    }
    assert.ok(
      codexAdapter.buildCodexExecArgs({ autonomyMode: 'auto', allowDangerousSkipPermissions: true, outMsgFile: 'out.md', env: {} })
        .includes('approval_policy="never"')
    );

    // Claude args across read_only / ask / auto — asking ('plan'/'manual') is default; NEVER uses --dangerously-skip-permissions
    for (const [mode, expectedPerm] of [['read_only', 'plan'], ['ask', 'manual'], ['auto', 'manual']]) {
      const args = claudeAdapter.buildClaudeExecArgs({ autonomyMode: mode, mcpCfgPath: 'mcp.json', env: {} });
      assert.equal(args.includes('--dangerously-skip-permissions'), false);
      const pmIdx = args.indexOf('--permission-mode');
      assert.ok(pmIdx !== -1 && args[pmIdx + 1] === expectedPerm, `Expected ${expectedPerm} for mode=${mode}`);
      const cfgObj = claudeAdapter.buildMcpConfigObject({ autonomyMode: mode, hubPort: 17420, claudeChromeMcp: null });
      assert.equal(cfgObj.mcpServers['di-dive'].env.DI_DIVE_AUTONOMY_MODE, mode);
      assert.equal(cfgObj.mcpServers['di-dive'].env.DI_DIVE_PORT, '17420');
    }
    {
      const optInArgs = claudeAdapter.buildClaudeExecArgs({ autonomyMode: 'auto', allowDangerousSkipPermissions: true, mcpCfgPath: 'mcp.json', env: {} });
      assert.equal(optInArgs.includes('--dangerously-skip-permissions'), false);
      assert.equal(optInArgs[optInArgs.indexOf('--permission-mode') + 1], 'auto');
    }

    // DeepSeek args across read_only / ask / auto — asking ('ask') is default even in auto; 'never' requires explicit opt-in
    assert.ok(deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: 'read_only', env: {} }).includes('ask'));
    assert.ok(deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: 'ask', env: {} }).includes('ask'));
    assert.ok(deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: 'auto', env: {} }).includes('ask'));
    assert.equal(deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: 'auto', env: {} }).includes('never'), false);
    assert.ok(deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: 'auto', allowDangerousSkipPermissions: true, env: {} }).includes('never'));

    // Verify both HUD and Companion HTML inline scripts parse with zero syntax errors
    for (const rel of ['ui/hud.html', 'ui/companion-app.html']) {
      const html = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
      const m = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(m, `Expected inline script in ${rel}`);
      assert.doesNotThrow(() => new vm.Script(m[1]), `Syntax error in ${rel}`);
    }
  });

  it('Path 2: Direct MCP invocation from non-docked clients (Claude Code, Antigravity, DeepSeek) works WITHOUT being Docked and preserves Docked/Voice target & safety gates', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-path2-direct-'));
    // Dock is explicitly set to Codex CLI, and primary voice host is Codex
    fs.writeFileSync(
      path.join(tmp, 'companion-dock.json'),
      JSON.stringify({ enabled: true, host: 'codex-cli', side: 'right' }, null, 2),
      'utf8'
    );

    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: false });
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters({ antigravity: true, claude: true, codex: true, deepseek: true }, [])
    });
    hub.hostRouter.setPreferredHost('codex');

    const clients = [];
    try {
      await hub.start({ startHttp: true, startNative: false });

      // Spawn 3 NON-DOCKED clients calling DI Dive directly via stdio MCP -> Shared-Hub Proxy
      const nonDockedClients = [
        { name: 'claude-code', autonomy: 'auto' },
        { name: 'antigravity', autonomy: 'auto' },
        { name: 'deepseek-harness', autonomy: 'read_only' }
      ];
      for (const spec of nonDockedClients) {
        const c = createStdioMcpClient({
          DI_DRIVE_STATE_DIR: tmp,
          DI_DRIVE_PORT: String(hub.port),
          DI_DRIVE_AUTONOMY_MODE: spec.autonomy
        });
        clients.push({ ...spec, client: c });
      }

      // 1) All 3 non-docked clients independently initialize, list 27 tools, and invoke tools
      for (const entry of clients) {
        const init = await entry.client.sendRpc('initialize', {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: entry.name, version: '1.0' }
        });
        assert.equal(init.result.serverInfo.name, 'di-dive');
        entry.client.sendNotification('notifications/initialized', {});

        const listed = await entry.client.sendRpc('tools/list', {});
        assert.equal(listed.result.tools.length, 28);

        const st = await entry.client.sendRpc('tools/call', {
          name: 'desktop_status',
          arguments: { probeChrome: false }
        });
        assert.notEqual(st.result.isError, true);
        const stPayload = JSON.parse(st.result.content[0].text);
        assert.equal(stPayload.ok, true);
        assert.equal(stPayload.port, hub.port);

        // Non-docked read-only client MUST be blocked on writes; auto clients succeed
        const writeCall = await entry.client.sendRpc('tools/call', {
          name: 'desktop_type',
          arguments: { text: `direct-from-${entry.name}` }
        });
        if (entry.autonomy === 'read_only') {
          assert.equal(writeCall.result.isError, true);
          assert.match(writeCall.result.content[0].text, /read-only|read_only|blocked/i);
        } else {
          assert.notEqual(writeCall.result.isError, true);
          const payload = JSON.parse(writeCall.result.content[0].text);
          assert.equal(payload.ok, true);
        }
      }

      // 2) Verify direct non-docked MCP calls NEVER altered user's Docked/Voice primary host ("codex")
      const afterHealth = await (await fetch(`${hub.url}/health`)).json();
      assert.equal(afterHealth.preferredHost, 'codex');
      assert.equal(afterHealth.dockedHost, 'codex');
      assert.equal(afterHealth.activeHost, 'codex');

      // 3) Disable Dock completely (enabled: false) -> direct non-docked client STILL works!
      await hub.executeTool('desktop_safety', { action: 'dock_hide' });
      const dockHiddenStatus = await clients[0].client.sendRpc('tools/call', {
        name: 'desktop_list_windows',
        arguments: {}
      });
      assert.notEqual(dockHiddenStatus.result.isError, true);
      const winPayload = JSON.parse(dockHiddenStatus.result.content[0].text);
      assert.equal(winPayload.count, 1);

      // 4) Engage Kill Switch -> direct MCP writes are immediately blocked for ALL clients, while desktop_safety status still responds
      await hub.executeTool('desktop_safety', { action: 'kill', reason: 'path2_kill_test' });
      const blockedWrite = await clients[0].client.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'must-not-run' }
      });
      assert.equal(blockedWrite.result.isError, true);
      assert.match(blockedWrite.result.content[0].text, /kill switch|off|paused/i);

      const safeCheck = await clients[0].client.sendRpc('tools/call', {
        name: 'desktop_safety',
        arguments: { action: 'status' }
      });
      assert.notEqual(safeCheck.result.isError, true);
      assert.equal(JSON.parse(safeCheck.result.content[0].text).killSwitchLatched, true);

      // 5) Unauthorized /mcp HTTP call without Bearer token fails closed with 401
      const unauth = await fetch(`${hub.url}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list', params: {} })
      });
      assert.equal(unauth.status, 401);
    } finally {
      for (const entry of clients) await entry.client.close();
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

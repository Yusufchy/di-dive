'use strict';

/**
 * DI Dive — Multi-Client MCP Connectivity, Shared-Hub Proxy, Cross-Client FIFO Mutex,
 * Read-Only Doctor & Chrome Federation Failover Safe Simulated Test Suite.
 *
 * Strictly isolated & non-destructive:
 *   - ZERO real desktop mouse/keyboard actuation (mocked nativeBridge only)
 *   - ZERO writes to live ~/.di-drive (isolated temp stateDirs only)
 *   - ZERO edits to live host MCP configs
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');

const { readHubTokenReadOnly, hasHubToken, VERSION } = require('../src/config');
const { runDoctorReadOnly } = require('../src/mcp-server');
const { createSharedHubProxy, probeCompatibleSharedHub } = require('../src/mcp-proxy');
const { probeClientMcpConfig } = require('../src/mcp-probe');
const { DiDriveHub } = require('../src/hub');
const { adviseBrowserHandoff } = require('../src/chrome-federation');
const { listHostConnectorStatuses } = require('../scripts/install');

const MCP_SERVER_PATH = path.resolve(__dirname, '..', 'src', 'mcp-server.js');

function spawnStdioMcpClient(envOverrides = {}) {
  const child = spawn(process.execPath, [MCP_SERVER_PATH], {
    env: {
      ...process.env,
      DI_DRIVE_NO_AUTO_DAEMON: '1',
      DI_DRIVE_DOCK: '0',
      ...envOverrides
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });

  const stderrLines = [];
  const pending = new Map();
  const rl = readline.createInterface({ input: child.stdout });
  child.stderr.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) stderrLines.push(line.trim());
    }
  });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        entry.resolve(msg);
      }
    } catch (_e) {}
  });

  let nextId = 1;
  const sendRpc = (method, params = {}, timeoutMs = 8000) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout on ${method}`));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  const sendNotification = (method, params = {}) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  };

  const close = () =>
    new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        try { rl.close(); } catch (_e) {}
        resolve();
      };
      child.once('exit', finish);
      try { child.stdin.end(); } catch (_e) {}
      setTimeout(() => {
        try { if (!child.killed) child.kill(); } catch (_e) {}
        finish();
      }, 800).unref?.();
    });

  return { child, stderrLines, sendRpc, sendNotification, close };
}

describe('Multi-Client MCP Reliability, Read-Only Doctor & Skydive-Grade Control Safety', () => {
  it('readHubTokenReadOnly, hasHubToken, and runDoctorReadOnly NEVER create stateDir or a new token', async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-ro-doctor-'));
    const missingStateDir = path.join(tmpBase, 'nonexistent-state-dir');
    try {
      assert.equal(fs.existsSync(missingStateDir), false);
      assert.equal(readHubTokenReadOnly(missingStateDir), null);
      assert.equal(hasHubToken(missingStateDir), false);
      assert.equal(fs.existsSync(missingStateDir), false);

      const report = await runDoctorReadOnly({
        stateDir: missingStateDir,
        hubPort: 65431,
        fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
      });

      assert.equal(report.readOnlyCheck, true);
      assert.equal(report.tokenReady, false);
      assert.equal(report.sharedHubProxyEligible, false);
      assert.equal(fs.existsSync(missingStateDir), false, 'doctor MUST NOT create missing stateDir');
      assert.equal(fs.existsSync(path.join(missingStateDir, 'token')), false, 'doctor MUST NOT create a new token');
      assert.ok(Array.isArray(report.clientConnectors));
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('listHostConnectorStatuses reports honest broken/disabled states instead of fake Connected labels', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-honest-conn-'));
    try {
      const home = path.join(tmp, 'home');
      const appData = path.join(tmp, 'AppData', 'Roaming');
      const env = { ...process.env, APPDATA: appData };

      // 1. Disabled Claude Code config
      fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.claude.json'),
        JSON.stringify({
          mcpServers: {
            'di-drive': {
              type: 'stdio',
              command: process.execPath,
              args: [MCP_SERVER_PATH],
              disabled: true
            }
          }
        }),
        'utf8'
      );

      // 2. Codex config with enabled = false
      fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.codex', 'config.toml'),
        `[mcp_servers.di-drive]\ncommand = "${process.execPath.replace(/\\/g, '\\\\')}"\nargs = ["${MCP_SERVER_PATH.replace(/\\/g, '\\\\')}"]\nenabled = false\n`,
        'utf8'
      );

      // 3. Antigravity pointing to a deleted/stale preview path
      fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.gemini', 'config', 'mcp_config.json'),
        JSON.stringify({
          mcpServers: {
            'di-drive': {
              command: process.execPath,
              args: [path.join(tmp, 'deleted-preview', 'src', 'mcp-server.js')]
            }
          }
        }),
        'utf8'
      );

      // 4. Windsurf pointing to a nonexistent binary
      fs.mkdirSync(path.join(home, '.codeium', 'windsurf'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
        JSON.stringify({
          mcpServers: {
            'di-drive': {
              command: 'definitely-missing-node-binary-xyz',
              args: [MCP_SERVER_PATH]
            }
          }
        }),
        'utf8'
      );

      // 5. Valid VS Code config
      fs.mkdirSync(path.join(appData, 'Code', 'User'), { recursive: true });
      fs.writeFileSync(
        path.join(appData, 'Code', 'User', 'mcp.json'),
        JSON.stringify({
          servers: {
            'di-drive': {
              type: 'stdio',
              command: process.execPath,
              args: [MCP_SERVER_PATH]
            }
          }
        }),
        'utf8'
      );

      const statuses = listHostConnectorStatuses({ homeDir: home, env, platform: process.platform });
      const byId = Object.fromEntries(statuses.map((s) => [s.id, s]));

      assert.equal(byId['claude-code'].connected, false);
      assert.equal(byId['claude-code'].disabled, true);
      assert.equal(byId['claude-code'].connectionBasis, 'disabled');
      assert.ok(byId['claude-code'].issues.includes('server_disabled_in_config'));

      assert.equal(byId['codex-cli'].connected, false);
      assert.equal(byId['codex-cli'].disabled, true);
      assert.equal(byId['codex-cli'].connectionBasis, 'disabled');

      assert.equal(byId['antigravity'].connected, false);
      assert.equal(byId['antigravity'].entrypointExists, false);
      assert.equal(byId['antigravity'].connectionBasis, 'config_broken');
      assert.ok(byId['antigravity'].issues.some((i) => i.startsWith('entrypoint_not_found:')));

      assert.equal(byId['windsurf'].connected, false);
      assert.equal(byId['windsurf'].commandExists, false);
      assert.equal(byId['windsurf'].connectionBasis, 'config_broken');
      assert.ok(byId['windsurf'].issues.some((i) => i.startsWith('command_not_found:')));

      assert.equal(byId['vscode'].connected, true);
      assert.equal(byId['vscode'].connectionBasis, 'config_verified_only');
      assert.equal(byId['vscode'].pointsToCurrentRoot, true);
      assert.deepEqual(byId['vscode'].issues, []);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Shared-Hub Proxy shares ONE hub across multiple concurrent stdio MCP clients, preserves Kill Switch & stricter read_only/ask modes, and fails closed on bad auth', async () => {
    const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-shared-proxy-'));
    const nativeCalls = [];
    const mockNative = {
      isReady: true,
      pid: 42424,
      on() {},
      start: async () => {},
      stop: async () => {},
      call: async (method, params) => {
        nativeCalls.push({ method, params });
        if (method === 'ping') {
          return {
            ok: true,
            pid: 42424,
            paused: false,
            virtualScreen: { x: 0, y: 0, width: 1920, height: 1080 },
            cursor: { x: 100, y: 100 },
            activeWindow: { hwnd: 1, title: 'Notepad', processName: 'notepad.exe' }
          };
        }
        if (method === 'get_active_window') {
          return { hwnd: 1, title: 'Notepad', processName: 'notepad.exe', isForeground: true };
        }
        if (method === 'list_windows') {
          return { windows: [{ hwnd: 1, title: 'Notepad', processName: 'notepad.exe' }] };
        }
        return { ok: true, method };
      }
    };

    const hub = new DiDriveHub({
      stateDir: tmpState,
      port: 0,
      nativeBridge: mockNative,
      antigravityHostEnabled: false,
      autonomyMode: 'auto'
    });
    await hub.start({ startHttp: true, startNative: false });

    const clientClaude = spawnStdioMcpClient({
      DI_DRIVE_STATE_DIR: tmpState,
      DI_DRIVE_PORT: String(hub.port),
      DI_DRIVE_STANDALONE_STDIO: '0'
    });
    const clientCodex = spawnStdioMcpClient({
      DI_DRIVE_STATE_DIR: tmpState,
      DI_DRIVE_PORT: String(hub.port),
      DI_DRIVE_STANDALONE_STDIO: '0'
    });
    const clientReadOnly = spawnStdioMcpClient({
      DI_DRIVE_STATE_DIR: tmpState,
      DI_DRIVE_PORT: String(hub.port),
      DI_DRIVE_STANDALONE_STDIO: '0',
      DI_DRIVE_AUTONOMY_MODE: 'read_only'
    });

    try {
      const [initA, initB, initRO] = await Promise.all([
        clientClaude.sendRpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '1.0' } }),
        clientCodex.sendRpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'codex-cli', version: '1.0' } }),
        clientReadOnly.sendRpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'ro-client', version: '1.0' } })
      ]);

      assert.equal(initA.result.serverInfo.version, VERSION);
      assert.equal(initB.result.serverInfo.version, VERSION);
      assert.equal(initRO.result.serverInfo.version, VERSION);

      // Both clients must report shared hub nativePid 42424 without spawning duplicate native daemons!
      const [statusA, statusB] = await Promise.all([
        clientClaude.sendRpc('tools/call', { name: 'desktop_status', arguments: { probeChrome: false } }),
        clientCodex.sendRpc('tools/call', { name: 'desktop_status', arguments: { probeChrome: false } })
      ]);
      assert.equal(statusA.result.structuredContent.nativePid, 42424);
      assert.equal(statusB.result.structuredContent.nativePid, 42424);
      assert.ok(clientClaude.stderrLines.some((l) => /shared-hub proxy attached/i.test(l)));
      assert.ok(clientCodex.stderrLines.some((l) => /shared-hub proxy attached/i.test(l)));

      // Strict client-side read_only mode MUST block writes AND mode escalation even though shared hub is 'auto'!
      const roWrite = await clientReadOnly.sendRpc('tools/call', {
        name: 'desktop_hotkey',
        arguments: { keys: 'Ctrl+S' }
      });
      assert.equal(roWrite.result.isError, true);
      assert.match(roWrite.result.content[0].text, /read_only/i);

      const roEscalate = await clientReadOnly.sendRpc('tools/call', {
        name: 'desktop_safety',
        arguments: { action: 'set_mode', mode: 'auto' }
      });
      assert.equal(roEscalate.result.isError, true);
      assert.match(roEscalate.result.content[0].text, /cannot escalate/i);

      // Hard Kill Switch triggered by Client A MUST immediately block Client B on the shared hub!
      const killRes = await clientClaude.sendRpc('tools/call', {
        name: 'desktop_safety',
        arguments: { action: 'kill', reason: 'simulated_user_stop' }
      });
      assert.equal(killRes.result.structuredContent.killSwitchLatched, true);

      const blockedB = await clientCodex.sendRpc('tools/call', {
        name: 'desktop_list_windows',
        arguments: {}
      });
      assert.equal(blockedB.result.isError, true);
      assert.match(blockedB.result.content[0].text, /HARD KILL SWITCH OFF/i);

      // Direct proxy auth test: bad Bearer token MUST fail closed with authFailed=true (HTTP 401)
      const badTokenDir = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-bad-tok-'));
      try {
        fs.writeFileSync(path.join(badTokenDir, 'token'), 'f'.repeat(64), { mode: 0o600 });
        const badProxy = createSharedHubProxy({
          port: hub.port,
          stateDir: badTokenDir,
          expectedVersion: VERSION
        });
        const probe = await badProxy.probeAndAttach();
        assert.equal(probe.eligible, true);
        const fwd = await badProxy.forwardRequest({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: { name: 'desktop_status', arguments: { probeChrome: false } }
        });
        assert.equal(fwd.forwarded, false);
        assert.equal(fwd.authFailed, true);
        assert.equal(fwd.status, 401);
      } finally {
        fs.rmSync(badTokenDir, { recursive: true, force: true });
      }
    } finally {
      await Promise.all([clientClaude.close(), clientCodex.close(), clientReadOnly.close()]);
      await hub.stop();
      fs.rmSync(tmpState, { recursive: true, force: true });
    }
  });

  it('Cross-client DesktopMutex serializes concurrent desktop writes while Break-Glass Pause bypasses lock immediately', async () => {
    const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-mutex-'));
    const timeline = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => { releaseFirst = resolve; });

    const mockNative = {
      isReady: true,
      pid: 5555,
      on() {},
      start: async () => {},
      stop: async () => {},
      call: async (method, params) => {
        if (method === 'get_active_window') {
          return { hwnd: 1, title: 'Notepad', processName: 'notepad.exe', isForeground: true };
        }
        if (method === 'type_text') {
          timeline.push(`start:${params.text}`);
          if (params.text === 'FIRST') {
            await firstGate;
          }
          timeline.push(`end:${params.text}`);
          return { ok: true, typed: params.text };
        }
        return { ok: true };
      }
    };

    const hub = new DiDriveHub({
      stateDir: tmpState,
      port: 0,
      nativeBridge: mockNative,
      antigravityHostEnabled: false,
      autonomyMode: 'auto'
    });

    try {
      // 1. Concurrent writes MUST serialize cleanly with zero overlap
      const p1 = hub.executeTool('desktop_type', { text: 'FIRST' });
      const p2 = hub.executeTool('desktop_type', { text: 'SECOND' });
      await new Promise((r) => setTimeout(r, 25));
      assert.deepEqual(timeline, ['start:FIRST']);
      releaseFirst();
      await Promise.all([p1, p2]);
      assert.deepEqual(timeline, ['start:FIRST', 'end:FIRST', 'start:SECOND', 'end:SECOND']);

      // 2. Break-Glass Pause MUST bypass mutex immediately AND abort queued write #2 after lock handoff!
      let releaseSlow;
      const slowGate = new Promise((resolve) => { releaseSlow = resolve; });
      mockNative.call = async (method, params) => {
        if (method === 'get_active_window') {
          return { hwnd: 1, title: 'Notepad', processName: 'notepad.exe', isForeground: true };
        }
        if (method === 'type_text') {
          timeline.push(`slow:${params.text}`);
          if (params.text === 'HOLD') await slowGate;
          return { ok: true };
        }
        return { ok: true };
      };

      const slow1 = hub.executeTool('desktop_type', { text: 'HOLD' });
      const queued2 = hub.executeTool('desktop_type', { text: 'SHOULD_ABORT_ON_PAUSE' });
      await new Promise((r) => setTimeout(r, 20));

      const pauseStarted = Date.now();
      const pauseRes = await hub.executeTool('desktop_safety', { action: 'pause', reason: 'user_break_glass' });
      const pauseLatencyMs = Date.now() - pauseStarted;
      assert.equal(pauseRes.paused, true);
      assert.ok(pauseLatencyMs < 150, `Pause bypassed mutex quickly (${pauseLatencyMs}ms)`);

      releaseSlow();
      await slow1;
      await assert.rejects(queued2, /PAUSED/i);
      assert.equal(timeline.includes('slow:SHOULD_ABORT_ON_PAUSE'), false);

      // 3. AbortSignal cleanly cancels queued request without deadlocking mutex
      await hub.executeTool('desktop_safety', { action: 'resume' });
      let releaseThird;
      const thirdGate = new Promise((resolve) => { releaseThird = resolve; });
      mockNative.call = async (method, params) => {
        if (method === 'get_active_window') return { hwnd: 1, title: 'Notepad', processName: 'notepad.exe' };
        if (method === 'type_text' && params.text === 'HOLD3') await thirdGate;
        return { ok: true };
      };
      const p3 = hub.executeTool('desktop_type', { text: 'HOLD3' });
      const cancelCtrl = new AbortController();
      const pCancelled = hub.executeTool('desktop_type', { text: 'CANCELLED' }, 5000, { signal: cancelCtrl.signal });
      await new Promise((r) => setTimeout(r, 15));
      cancelCtrl.abort();
      await assert.rejects(pCancelled, /aborted/i);
      releaseThird();
      await p3;
      // Mutex must remain healthy after cancellation
      const afterCancel = await hub.executeTool('desktop_type', { text: 'AFTER_CANCEL' });
      assert.equal(afterCancel.ok, true);
    } finally {
      await hub.stop();
      fs.rmSync(tmpState, { recursive: true, force: true });
    }
  });

  it('Chrome Federation fails over from disconnected preferredBrand, redacts tokenPath, and enforces Pause/Ask/ReadOnly gates', async () => {
    const mockFetch = async (url) => {
      if (url.includes(':17380/health')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, version: '2.3.6', extensionConnected: true }) };
      }
      if (url.includes(':17400/health')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, version: '2.3.6', extensionConnected: false }) };
      }
      throw new Error('offline');
    };

    const advice = await adviseBrowserHandoff({
      intent: 'read DOM',
      preferredBrand: 'codex',
      fetchImpl: mockFetch
    });
    assert.equal(advice.selectedHub.id, 'antigravity');
    assert.equal(advice.failoverUsed, true);
    assert.equal(advice.requestedBrand, 'codex');
    assert.equal(advice.selectedHub.tokenPath, undefined, 'raw tokenPath MUST be redacted');
    assert.equal(typeof advice.selectedHub.tokenConfigured, 'boolean');
    assert.ok(advice.hubs.every((h) => h.tokenPath === undefined));

    // Verify mutating chrome_* calls obey read_only, ask (without confirmHighRisk), and paused gates
    const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'didive-chrome-gates-'));
    const hub = new DiDriveHub({
      stateDir: tmpState,
      port: 0,
      nativeBridge: { isReady: true, on() {}, start: async () => {}, stop: async () => {}, call: async () => ({ ok: true }) },
      antigravityHostEnabled: false,
      autonomyMode: 'read_only'
    });
    try {
      await assert.rejects(
        hub.executeTool('desktop_browser_handoff', { action: 'call', toolName: 'chrome_click', arguments: { selector: '#btn' } }),
        /read_only/i
      );
      await hub.executeTool('desktop_safety', { action: 'set_mode', mode: 'ask' });
      await assert.rejects(
        hub.executeTool('desktop_browser_handoff', { action: 'call', toolName: 'chrome_click', arguments: { selector: '#btn' } }),
        /confirmHighRisk|ask/i
      );
      await hub.executeTool('desktop_safety', { action: 'set_mode', mode: 'auto' });
      await hub.executeTool('desktop_safety', { action: 'pause', reason: 'user_pause' });
      await assert.rejects(
        hub.executeTool('desktop_browser_handoff', { action: 'call', toolName: 'chrome_click', arguments: { selector: '#btn' } }),
        /PAUSED/i
      );
    } finally {
      await hub.stop();
      fs.rmSync(tmpState, { recursive: true, force: true });
    }
  });

  it('probeClientMcpConfig verifies real isolated stdio MCP handshake, 27 tools, and read_only write blocking', async () => {
    const res = await probeClientMcpConfig(
      {
        id: 'sim-client',
        label: 'Simulated MCP Client',
        configPath: 'virtual://config.json',
        configured: true,
        disabled: false,
        command: process.execPath,
        args: [MCP_SERVER_PATH],
        entrypointExists: true
      },
      { checkBrowserHandoff: false, standalone: true }
    );
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.liveVerified, true);
    assert.equal(res.protocolVersion, '2025-11-25');
    assert.equal(res.toolCount, 28);
    assert.equal(res.safetyCallOk, true);
    assert.equal(res.readOnlyWriteBlocked, true);
  });
});

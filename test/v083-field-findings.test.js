'use strict';

/**
 * Field Findings Regression Tests (2 Jan 2027 — FIELD-FINDINGS-2027-01-02.md)
 *
 * Covers:
 *   - Item 1: Chromium/Electron Document descent in DiDriveNative.cs + dryRun hit-test path
 *   - Item 2: No global pause latch on payment_checkout / banking_payment + [VERSION_SKEW] refusal
 *             when a stale stdio mcp-server.js connects to a newer shared hub (zero split-brain)
 *   - Item 3: Owner name spelling ("Yusuf Chowdury", zero "Chowdhury") across all repo files
 *   - Item 5: Permission prompts ON by default across all 4 host adapters (antigravity, claude,
 *             codex, deepseek); skipping permissions is strictly an explicit, warned opt-in that
 *             is OFF by default and blocked in read_only/ask modes.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const { DiDriveHub } = require('../src/hub');
const agHost = require('../src/antigravity-host');
const claudeAdapter = require('../src/hosts/claude');
const codexAdapter = require('../src/hosts/codex');
const deepseekAdapter = require('../src/hosts/deepseek');
const { HostSessionRouter } = require('../src/host-router');

const ROOT = path.resolve(__dirname, '..');
const MCP_SERVER_PATH = path.join(ROOT, 'src', 'mcp-server.js');

function createMockNative(windows = []) {
  const emitter = new EventEmitter();
  let activeWin = windows[0] || { hwnd: 5001, title: 'Notepad', processName: 'notepad', isForeground: true };
  Object.assign(emitter, {
    isReady: true,
    isRunning: false,
    pid: 88101,
    setActiveWindow(w) { activeWin = w; },
    async start() {},
    async stop() {},
    async call(method, params = {}) {
      if (method === 'ping') return { pid: 88101, paused: false, killSwitchLatched: false };
      if (method === 'get_active_window') return activeWin;
      if (method === 'list_windows') return { windows: windows.length ? windows : [activeWin] };
      if (method === 'get_window_info') {
        const hit = windows.find((w) => Number(w.hwnd) === Number(params.hwnd));
        return hit || activeWin;
      }
      if (method === 'safety') return { paused: false, killSwitchLatched: false };
      return { ok: true };
    }
  });
  return emitter;
}

describe('Field Findings 2027-01-02 Regressions', () => {
  it('Item 1: DiDriveNative.cs contains Chromium Document descent and ancestor-document hit-test verification without weakening sibling/modal refusal', () => {
    const cs = fs.readFileSync(path.join(ROOT, 'native', 'windows', 'DiDriveNative.cs'), 'utf8');
    assert.match(cs, /DescendContainerToDeepestAtPoint/);
    assert.match(cs, /HasCoveringChromiumSiblingAtPoint/);
    assert.match(cs, /chromiumDocumentDescended/);
    assert.match(cs, /chromiumBackdropBypassed/);
    assert.match(cs, /IsSameOrDescendant\(targetEl, hitEl, hitRt\)/);
  });

  it('Item 2a: banking_payment / payment_checkout sensitive window refuses ONLY that call and NEVER latches global pause', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-ff-item2-'));
    const paymentWin = {
      hwnd: 9001,
      title: 'Stripe Checkout - Payment Billing — Google Chrome',
      processName: 'chrome',
      isForeground: true
    };
    const normalWin = {
      hwnd: 9002,
      title: 'README.md - Notepad',
      processName: 'notepad',
      isForeground: true
    };
    const native = createMockNative([paymentWin, normalWin]);
    const hub = new DiDriveHub({
      port: 0,
      stateDir: tmp,
      nativeBridge: native,
      autonomyMode: 'auto',
      antigravityHostEnabled: false
    });
    try {
      await hub.start({ startHttp: false, startNative: false });

      await assert.rejects(
        () => hub.executeTool('desktop_click', { hwnd: 9001, x: 100, y: 100 }),
        (err) => /Sensitive Window Blocked/i.test(err.message) && /payment_checkout|banking_payment/i.test(err.message)
      );

      // Must NEVER latch global pause or kill switch!
      assert.equal(hub.paused, false);
      assert.equal(hub.killSwitchLatched, false);

      // Next call on a non-sensitive window MUST succeed without any resume!
      native.setActiveWindow(normalWin);
      const status = await hub.executeTool('desktop_status', {});
      assert.equal(status.paused, false);
    } finally {
      await hub.stop().catch(() => {});
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Item 2b: Stale stdio mcp-server.js refuses local fallback and returns [VERSION_SKEW] when running shared hub has a different version', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-ff-skew-'));
    // Spin up a minimal fake shared hub advertising a newer version on an ephemeral port
    const fakeHub = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, service: 'di-drive', version: '9.9.9-simulated' }));
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });
    await new Promise((resolve) => fakeHub.listen(0, '127.0.0.1', resolve));
    const port = fakeHub.address().port;
    fs.writeFileSync(path.join(tmp, 'hub-token'), 'test-token-1234567890', 'utf8');

    const child = spawn(process.execPath, [MCP_SERVER_PATH], {
      env: {
        ...process.env,
        DI_DRIVE_STATE_DIR: tmp,
        DI_DRIVE_PORT: String(port),
        DI_DRIVE_STANDALONE_STDIO: '0'
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let buf = '';
    const responses = new Map();
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && responses.has(msg.id)) {
            responses.get(msg.id)(msg);
            responses.delete(msg.id);
          }
        } catch (_e) {}
      }
    });

    const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 8000);
      responses.set(id, (msg) => { clearTimeout(t); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    try {
      const init = await rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'skew-test', version: '1.0' } });
      assert.equal(init.result.serverInfo.name, 'di-dive');

      const callRes = await rpc(2, 'tools/call', { name: 'desktop_status', arguments: {} });
      assert.equal(callRes.result.isError, true);
      const errText = callRes.result.content[0].text;
      assert.match(errText, /\[VERSION_SKEW\]/);
      assert.match(errText, /9\.9\.9-simulated/);
      assert.match(errText, /reconnect|restart/i);
    } finally {
      try { child.stdin.end(); } catch (_e) {}
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill(); } catch (_e) {} resolve(); }, 2000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
      await new Promise((resolve) => fakeHub.close(resolve));
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Item 3: Owner name is spelled "Yusuf Chowdury" with zero "Chowdhury" across all repository files', () => {
    const files = [
      'CODE_OF_CONDUCT.md',
      'CONTRIBUTING.md',
      'LICENSE',
      'README.md',
      'SECURITY.md',
      'package.json',
      'packaging/winget/DigitalIntelligenceReview.DIDive.locale.en-US.yaml'
    ];
    for (const rel of files) {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(/Chowdhury/i.test(text), false, `${rel} still contains misspelled "Chowdhury"`);
      assert.equal(/Yusuf Chowdury/.test(text), true, `${rel} must contain "Yusuf Chowdury"`);
    }
  });

  it('Item 5: All 4 host adapters ask for permissions by default; skipping requires explicit opt-in and is blocked in read_only/ask', async () => {
    const cleanEnv = {};

    // 1. Antigravity agy stream
    for (const mode of [null, undefined, 'read_only', 'ask', 'auto']) {
      const def = agHost.buildAgyStreamArgs({ conversationId: 'c1', model: 'flash', autonomyMode: mode, env: cleanEnv });
      assert.equal(def.skipPermissionsEnabled, false, `agy must not skip permissions by default (mode=${mode})`);
      assert.equal(def.args.includes('--dangerously-skip-permissions'), false);
    }
    // Even with explicit opt-in, read_only & ask MUST block --dangerously-skip-permissions
    for (const restricted of ['read_only', 'ask']) {
      const blocked = agHost.buildAgyStreamArgs({
        autonomyMode: restricted,
        allowDangerousSkipPermissions: true,
        env: { DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS: '1' }
      });
      assert.equal(blocked.skipPermissionsEnabled, false);
      assert.equal(blocked.skipPermissionsBlockedByMode, true);
      assert.equal(blocked.args.includes('--dangerously-skip-permissions'), false);
    }
    // Explicit opt-in in auto mode enables --dangerously-skip-permissions
    const agyOptInFlag = agHost.buildAgyStreamArgs({ autonomyMode: 'auto', allowDangerousSkipPermissions: true, env: cleanEnv });
    assert.equal(agyOptInFlag.skipPermissionsEnabled, true);
    assert.equal(agyOptInFlag.args.includes('--dangerously-skip-permissions'), true);

    const agyOptInEnv = agHost.buildAgyStreamArgs({ autonomyMode: 'auto', env: { DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS: '1' } });
    assert.equal(agyOptInEnv.skipPermissionsEnabled, true);
    assert.equal(agyOptInEnv.args.includes('--dangerously-skip-permissions'), true);

    // 2. Claude Code adapter
    for (const mode of ['read_only', 'ask', 'auto']) {
      const args = claudeAdapter.buildClaudeExecArgs({ autonomyMode: mode, mcpCfgPath: 'm.json', env: cleanEnv });
      assert.equal(args.includes('--dangerously-skip-permissions'), false);
      const pm = args[args.indexOf('--permission-mode') + 1];
      assert.equal(pm, mode === 'read_only' ? 'plan' : 'manual', `Claude must ask by default in mode=${mode}`);
    }
    assert.equal(
      claudeAdapter.buildClaudeExecArgs({ autonomyMode: 'ask', allowDangerousSkipPermissions: true, mcpCfgPath: 'm.json', env: cleanEnv })[
        claudeAdapter.buildClaudeExecArgs({ autonomyMode: 'ask', allowDangerousSkipPermissions: true, mcpCfgPath: 'm.json', env: cleanEnv }).indexOf('--permission-mode') + 1
      ],
      'manual'
    );

    // 3. Codex CLI adapter
    for (const mode of ['read_only', 'ask', 'auto']) {
      const args = codexAdapter.buildCodexExecArgs({ autonomyMode: mode, outMsgFile: 'out.md', env: cleanEnv });
      assert.equal(args.includes('--dangerously-bypass-approvals-and-sandbox'), false);
      assert.equal(args.includes('approval_policy="never"'), false, `Codex must ask by default in mode=${mode}`);
      assert.equal(args.includes('approval_policy="on-request"'), true);
    }

    // 4. DeepSeek Harness adapter
    for (const mode of ['read_only', 'ask', 'auto']) {
      const args = deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: mode, env: cleanEnv });
      assert.equal(args[args.indexOf('--approval-policy') + 1], 'ask', `DeepSeek must ask by default in mode=${mode}`);
    }

    // 5. HostSessionRouter defaults allowDangerousSkipPermissions to false
    let capturedOptIn = null;
    const router = new HostSessionRouter({
      enabled: true,
      adapters: {
        antigravity: {
          id: 'antigravity',
          label: 'Antigravity',
          supportsAudioInput: true,
          detect: () => ({ id: 'antigravity', label: 'Antigravity', supportsAudioInput: true, installed: true, running: true, ready: true }),
          dispatch: async ({ allowDangerousSkipPermissions }) => {
            capturedOptIn = allowDangerousSkipPermissions;
            return { ok: true, output: 'done' };
          },
          sendEmergencyStop: () => true
        }
      }
    });
    await router.dispatch({ prompt: 'hello', hostId: 'antigravity', autonomyMode: 'auto' });
    assert.equal(capturedOptIn, false);
  });
});

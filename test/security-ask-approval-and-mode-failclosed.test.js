'use strict';

/**
 * Targeted Security Regression Tests:
 *   1. Strict ASK-mode stdio client forwarding to an AUTO shared hub MUST NOT self-assert
 *      `confirmHighRisk: true` without a genuine physical user approval from `desktop_request_confirm`.
 *   2. Distinguishes model-supplied flags / dryRun / denied / synthetic-input confirmations
 *      from genuine physical user approval (`approved: true && physicalInputVerified: true && !dryRun`),
 *      and verifies single-use non-replayable consumption + read_only / Kill-Switch / hard-block preservation.
 *   3. Fail-closed autonomyMode normalization across `codex.js`, `claude.js`, `deepseek.js`,
 *      `host-router.js`, `mcp-proxy.js`, `security.js`, and `hub.js` — malformed or missing modes
 *      MUST NEVER silently escalate to `auto`.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const { DiDriveHub } = require('../src/hub');
const { createSharedHubProxy, normalizeClientAutonomyMode } = require('../src/mcp-proxy');
const { checkActionRisk, normalizeAutonomyModeFailClosed, AUTONOMY_MODES } = require('../src/security');
const { HostSessionRouter } = require('../src/host-router');
const codexAdapter = require('../src/hosts/codex');
const claudeAdapter = require('../src/hosts/claude');
const deepseekAdapter = require('../src/hosts/deepseek');

const MCP_SERVER_PATH = path.resolve(__dirname, '..', 'src', 'mcp-server.js');

function createMockNativeWithConfirmControl() {
  const emitter = new EventEmitter();
  const calls = [];
  let nextConfirmReply = { approved: false, physicalInputVerified: false, syntheticRejectedCount: 0, reason: 'denied' };
  let paused = false;
  let killSwitchLatched = false;

  Object.assign(emitter, {
    isReady: true,
    isRunning: false,
    pid: 77440,
    calls,
    setNextConfirmReply(reply) {
      nextConfirmReply = reply;
    },
    async start() {},
    async stop() {},
    async call(method, params = {}) {
      calls.push({ method, params });
      if (method === 'ping') {
        return { pid: 77440, paused, killSwitchLatched };
      }
      if (method === 'safety') {
        if (params.action === 'kill') { paused = true; killSwitchLatched = true; }
        else if (params.action === 'pause') { paused = true; }
        else if (params.action === 'resume') { paused = false; killSwitchLatched = false; }
        return { paused, killSwitchLatched };
      }
      if (method === 'get_active_window') {
        return { hwnd: 700, title: 'Notepad', processName: 'notepad', isForeground: true };
      }
      if (method === 'request_confirm') {
        if (params.dryRun) {
          return { ok: true, approved: false, physicalInputVerified: false, syntheticRejectedCount: 0, reason: 'dry_run' };
        }
        return { ok: true, ...nextConfirmReply };
      }
      if (method === 'type_text') {
        return { ok: true, typedLength: String(params.text || '').length };
      }
      if (method === 'hotkey') {
        return { ok: true, keys: params.keys };
      }
      return { ok: true };
    }
  });
  return emitter;
}

function spawnStdioMcpClient(envOverrides = {}) {
  const child = spawn(process.execPath, [MCP_SERVER_PATH], {
    env: { ...process.env, ...envOverrides },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  let buf = '';
  let nextId = 1;
  const pending = new Map();
  let stderr = '';

  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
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

  async function close() {
    for (const w of pending.values()) clearTimeout(w.timer);
    pending.clear();
    try { child.stdin.end(); } catch (_e) {}
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { child.kill(); } catch (_e) {} resolve(); }, 2500);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
  }

  return { sendRpc, close, getStderr: () => stderr };
}

describe('Security Regression: Strict ASK-Mode Approval Integrity & Fail-Closed Autonomy Normalization', () => {
  it('1. Rejects model-supplied confirmHighRisk:true on strict ASK stdio client proxying to an AUTO shared hub, and allows ONLY genuine physical user approval (single-use)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-sec-ask-'));
    const native = createMockNativeWithConfirmControl();
    // Shared hub is intentionally running in AUTO mode (the exact privilege-escalation scenario under review!)
    const hub = new DiDriveHub({
      port: 0,
      stateDir: tmp,
      nativeBridge: native,
      autonomyMode: 'auto',
      antigravityHostEnabled: false
    });

    let askClient = null;
    let roClient = null;
    try {
      await hub.start({ startHttp: true, startNative: false });

      askClient = spawnStdioMcpClient({
        DI_DRIVE_STATE_DIR: tmp,
        DI_DRIVE_PORT: String(hub.port),
        DI_DRIVE_STANDALONE_STDIO: '0',
        DI_DRIVE_AUTONOMY_MODE: 'ask'
      });

      const init = await askClient.sendRpc('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'strict-ask-client', version: '1.0' }
      });
      assert.equal(init.result.serverInfo.name, 'di-drive');

      // A) Model self-asserts confirmHighRisk: true on write tool -> MUST BE BLOCKED (0 native type_text calls!)
      const selfAssertedWrite = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'unauthorized-self-assert', confirmHighRisk: true }
      });
      assert.equal(selfAssertedWrite.result.isError, true);
      assert.match(selfAssertedWrite.result.content[0].text, /self-asserted|desktop_request_confirm|Safety Block/i);
      assert.equal(native.calls.some((c) => c.method === 'type_text'), false);

      // B) Model self-asserts confirmHighRisk: true inside desktop_batch_actions step -> MUST BE BLOCKED!
      const selfAssertedBatch = await askClient.sendRpc('tools/call', {
        name: 'desktop_batch_actions',
        arguments: {
          confirmHighRisk: true,
          steps: [{ action: 'hotkey', keys: 'Alt+F4', confirmHighRisk: true }]
        }
      });
      assert.equal(selfAssertedBatch.result.isError, true);
      assert.match(selfAssertedBatch.result.content[0].text, /Safety Block|desktop_request_confirm/i);
      assert.equal(native.calls.some((c) => c.method === 'hotkey'), false);

      // C) Strict ASK client tries to escalate shared hub mode upward to auto -> MUST BE BLOCKED!
      const escalateMode = await askClient.sendRpc('tools/call', {
        name: 'desktop_safety',
        arguments: { action: 'set_mode', mode: 'auto' }
      });
      assert.equal(escalateMode.result.isError, true);
      assert.match(escalateMode.result.content[0].text, /cannot escalate|ask/i);

      // D) dryRun confirmation MUST NOT mint genuine approval
      await askClient.sendRpc('tools/call', {
        name: 'desktop_request_confirm',
        arguments: { title: 'Dry run', detail: 'Should not approve', riskTier: 'tier_b', dryRun: true }
      });
      const afterDryRun = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'after-dry-run', confirmHighRisk: true }
      });
      assert.equal(afterDryRun.result.isError, true);

      // E) Synthetic/spoofed confirmation (approved:true BUT physicalInputVerified:false) MUST NOT mint genuine approval
      native.setNextConfirmReply({ approved: true, physicalInputVerified: false, syntheticRejectedCount: 1, reason: 'synthetic_rejected' });
      await askClient.sendRpc('tools/call', {
        name: 'desktop_request_confirm',
        arguments: { title: 'Spoofed click', detail: 'Synthetic input must fail', riskTier: 'tier_b' }
      });
      const afterSynthetic = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'after-synthetic', confirmHighRisk: true }
      });
      assert.equal(afterSynthetic.result.isError, true);
      assert.equal(native.calls.some((c) => c.method === 'type_text'), false);

      // F) Genuine user denial (approved:false, physicalInputVerified:true) MUST NOT mint approval
      native.setNextConfirmReply({ approved: false, physicalInputVerified: true, syntheticRejectedCount: 0, reason: 'user_denied' });
      await askClient.sendRpc('tools/call', {
        name: 'desktop_request_confirm',
        arguments: { title: 'User denies', detail: 'Do not allow', riskTier: 'tier_b' }
      });
      const afterDeny = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'after-deny', confirmHighRisk: true }
      });
      assert.equal(afterDeny.result.isError, true);

      // G) Genuine physical user approval (approved:true AND physicalInputVerified:true) unlocks EXACTLY ONE approved action!
      native.setNextConfirmReply({ approved: true, physicalInputVerified: true, syntheticRejectedCount: 0, reason: 'approved_physical_click' });
      const confirmOk = await askClient.sendRpc('tools/call', {
        name: 'desktop_request_confirm',
        arguments: { title: 'Type message', detail: 'Type "genuine-ok" into Notepad', riskTier: 'tier_b' }
      });
      assert.notEqual(confirmOk.result.isError, true);
      const confirmData = JSON.parse(confirmOk.result.content[0].text);
      assert.equal(confirmData.approved, true);
      assert.equal(confirmData.physicalInputVerified, true);
      assert.match(confirmData.approvalGrantId, /^appr_[a-f0-9]{32}$/);

      // Sensitive path hard-block MUST STILL be rejected even while holding a genuine approval!
      const sensitiveBlocked = await askClient.sendRpc('tools/call', {
        name: 'desktop_select_file',
        arguments: { filePath: 'C:\\Users\\demo\\.ssh\\id_rsa', confirmHighRisk: true }
      });
      assert.equal(sensitiveBlocked.result.isError, true);
      assert.match(sensitiveBlocked.result.content[0].text, /sensitive local path|Safety Block/i);

      // First authorized write succeeds using the single-use genuine physical approval!
      const approvedWrite = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'genuine-ok', confirmHighRisk: true }
      });
      assert.notEqual(approvedWrite.result.isError, true);
      assert.equal(native.calls.filter((c) => c.method === 'type_text').length, 1);

      // Replay attempt: second write WITHOUT a fresh physical approval MUST BE BLOCKED (single-use grant consumed)!
      const replayWrite = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'replayed-second-write', confirmHighRisk: true }
      });
      assert.equal(replayWrite.result.isError, true);
      assert.equal(native.calls.filter((c) => c.method === 'type_text').length, 1);

      // H) Verify read_only client is NOT weakened even after genuine desktop_request_confirm!
      roClient = spawnStdioMcpClient({
        DI_DRIVE_STATE_DIR: tmp,
        DI_DRIVE_PORT: String(hub.port),
        DI_DRIVE_STANDALONE_STDIO: '0',
        DI_DRIVE_AUTONOMY_MODE: 'read_only'
      });
      await roClient.sendRpc('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'strict-ro-client', version: '1.0' }
      });
      await roClient.sendRpc('tools/call', {
        name: 'desktop_request_confirm',
        arguments: { title: 'RO confirm', detail: 'Should still not permit write', riskTier: 'tier_b' }
      });
      const roWrite = await roClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'ro-must-stay-blocked', confirmHighRisk: true }
      });
      assert.equal(roWrite.result.isError, true);
      assert.match(roWrite.result.content[0].text, /read_only/i);

      // I) Verify Kill Switch still blocks even when an ASK client holds a genuine physical approval!
      await askClient.sendRpc('tools/call', {
        name: 'desktop_request_confirm',
        arguments: { title: 'Before kill', detail: 'Approved before kill switch', riskTier: 'tier_b' }
      });
      await hub.executeTool('desktop_safety', { action: 'kill', reason: 'security_regression_kill' });
      const postKillWrite = await askClient.sendRpc('tools/call', {
        name: 'desktop_type',
        arguments: { text: 'blocked-by-kill', confirmHighRisk: true }
      });
      assert.equal(postKillWrite.result.isError, true);
      assert.match(postKillWrite.result.content[0].text, /KILL SWITCH|OFF|PAUSED/i);
    } finally {
      if (askClient) await askClient.close();
      if (roClient) await roClient.close();
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('2. checkActionRisk with requireVerifiedApproval distinguishes model confirmHighRisk:true from verifiedUserApproval', () => {
    const modelSpoof = checkActionRisk(
      'desktop_type',
      { text: 'spoof', confirmHighRisk: true },
      AUTONOMY_MODES.ASK,
      { requireVerifiedApproval: true, verifiedUserApproval: false }
    );
    assert.equal(modelSpoof.allowed, false);
    assert.equal(modelSpoof.selfAssertedConfirmRejected, true);

    const verifiedOk = checkActionRisk(
      'desktop_type',
      { text: 'approved', confirmHighRisk: false },
      AUTONOMY_MODES.ASK,
      { requireVerifiedApproval: true, verifiedUserApproval: true }
    );
    assert.equal(verifiedOk.allowed, true);
    assert.equal(verifiedOk.verifiedUserApproval, true);
  });

  it('3. Host adapters (Codex, Claude, DeepSeek), HostSessionRouter, mcp-proxy, security.js & hub fail CLOSED to read_only on missing or malformed autonomyMode (zero silent escalation to auto)', async () => {
    const badModes = [undefined, null, '', '   ', 'read-only', 'readonly', 'ask_only', 'strict', 'AUTO_BYPASS', 'invalid', 42, {}];

    for (const bad of badModes) {
      // Shared normalizer + all 3 host adapters
      assert.equal(normalizeAutonomyModeFailClosed(bad), 'read_only');
      assert.equal(codexAdapter.normalizeAutonomyMode(bad), 'read_only');
      assert.equal(claudeAdapter.normalizeAutonomyMode(bad), 'read_only');
      assert.equal(deepseekAdapter.normalizeAutonomyMode(bad), 'read_only');

      // Codex CLI args MUST fail closed to read-only sandbox + on-request approval + DI_DRIVE_AUTONOMY_MODE="read_only"
      const codexArgs = codexAdapter.buildCodexExecArgs({ autonomyMode: bad, outMsgFile: 'out.md', hubPort: 17420 });
      assert.equal(codexArgs.includes('approval_policy="never"'), false, `Codex escalated on mode=${String(bad)}`);
      assert.equal(codexArgs.includes('--dangerously-bypass-approvals-and-sandbox'), false);
      assert.ok(codexArgs.includes('sandbox_mode="read-only"'));
      assert.ok(codexArgs.includes('approval_policy="on-request"'));
      assert.ok(codexArgs.some((a) => a.includes('DI_DRIVE_AUTONOMY_MODE="read_only"')));

      // Claude CLI args MUST fail closed to --permission-mode plan + DI_DRIVE_AUTONOMY_MODE="read_only"
      const claudeArgs = claudeAdapter.buildClaudeExecArgs({ autonomyMode: bad, mcpCfgPath: 'mcp.json' });
      const pmIdx = claudeArgs.indexOf('--permission-mode');
      assert.equal(claudeArgs[pmIdx + 1], 'plan', `Claude escalated on mode=${String(bad)}`);
      assert.equal(claudeArgs.includes('--dangerously-skip-permissions'), false);
      const claudeMcp = claudeAdapter.buildMcpConfigObject({ autonomyMode: bad, hubPort: 17420, claudeChromeMcp: null });
      assert.equal(claudeMcp.mcpServers['di-drive'].env.DI_DRIVE_AUTONOMY_MODE, 'read_only');

      // DeepSeek CLI args MUST fail closed to --approval-policy ask (NEVER 'never')
      const dshArgs = deepseekAdapter.buildDeepSeekExecArgs({ cliJs: 'cli.js', patchFile: 'p.yml', autonomyMode: bad });
      const apIdx = dshArgs.indexOf('--approval-policy');
      assert.equal(dshArgs[apIdx + 1], 'ask', `DeepSeek escalated on mode=${String(bad)}`);
    }

    // Explicit non-empty malformed modes in mcp-proxy MUST fail closed to 'read_only' (never drop to null/hub-auto!)
    for (const malformed of ['read-only', 'readonly', 'ask-strict', 'invalid', 'admin']) {
      assert.equal(normalizeClientAutonomyMode(malformed), 'read_only');
      const proxy = createSharedHubProxy({ clientAutonomyMode: malformed });
      assert.equal(proxy.getStatus().strictClientAutonomyMode, 'read_only');
      const blocked = proxy.enforceLocalClientPolicy({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'desktop_type', arguments: { text: 'must-block', confirmHighRisk: true } }
      });
      assert.ok(blocked && blocked.result?.isError === true);
    }
    // Truly unset clientAutonomyMode still returns null (inherit shared hub)
    assert.equal(normalizeClientAutonomyMode(undefined), null);
    assert.equal(normalizeClientAutonomyMode(''), null);

    // checkActionRisk with explicit malformed mode fails closed to read_only (blocks writes even with confirmHighRisk:true)
    const malformedRisk = checkActionRisk('desktop_type', { text: 'x', confirmHighRisk: true }, 'read-only');
    assert.equal(malformedRisk.allowed, false);
    assert.equal(malformedRisk.mode, 'read_only');

    // DiDriveHub constructor with explicit malformed autonomyMode fails closed to read_only
    const tmpHub = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-hub-failclosed-'));
    try {
      const hubMalformed = new DiDriveHub({
        port: 0,
        stateDir: tmpHub,
        nativeBridge: createMockNativeWithConfirmControl(),
        autonomyMode: 'read-only',
        antigravityHostEnabled: false
      });
      assert.equal(hubMalformed.autonomyMode, 'read_only');
    } finally {
      fs.rmSync(tmpHub, { recursive: true, force: true });
    }

    // HostSessionRouter.dispatch with missing/malformed autonomyMode passes fail-closed 'read_only' to adapter
    let observedMode = null;
    const router = new HostSessionRouter({
      enabled: true,
      adapters: {
        codex: {
          id: 'codex',
          label: 'Codex',
          supportsAudioInput: false,
          detect: () => ({ id: 'codex', label: 'Codex', supportsAudioInput: false, installed: true, running: true, ready: true }),
          dispatch: async ({ autonomyMode }) => {
            observedMode = autonomyMode;
            return { ok: true, output: 'ok' };
          },
          sendEmergencyStop: () => true
        }
      }
    });
    await router.dispatch({ prompt: 'inspect', hostId: 'codex', autonomyMode: 'read-only' });
    assert.equal(observedMode, 'read_only');
    await router.dispatch({ prompt: 'inspect', hostId: 'codex' });
    assert.equal(observedMode, 'read_only');
    await router.dispatch({ prompt: 'inspect', hostId: 'codex', autonomyMode: 'auto' });
    assert.equal(observedMode, 'auto');
  });
});

'use strict';

/**
 * DI Dive — Pure Read-Only Isolated MCP Connectivity & Tool-Invocation Prober (`src/mcp-probe.js`).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Proves REAL stdio MCP handshake and tool execution (not just a UI "Connected" label) for
 * any configured AI client (Claude Code, Antigravity, DeepSeek, Codex, Gemini CLI, Claude Desktop,
 * Windsurf, VS Code) without touching live credentials, host registrations, or desktop input:
 *   - Uses a temporary isolated `DI_DIVE_STATE_DIR` (NEVER modifies `~/.di-dive`).
 *   - Sets `DI_DIVE_NO_AUTO_DAEMON=1`, `DI_DIVE_DOCK=0`, and `DI_DIVE_AUTONOMY_MODE=read_only`.
 *   - Verifies JSON-RPC 2.0 `initialize`, `notifications/initialized`, `tools/list` (27 tools),
 *     `resources/list`, `prompts/list`, read-only `desktop_safety(status)`, `desktop_browser_handoff(status)`,
 *     and confirms `read_only` mode actively blocks a mutating tool (`desktop_hotkey`).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { listHostConnectorStatuses } = require('../scripts/install');

const DEFAULT_PROBE_TIMEOUT_MS = 12000;

function probeClientMcpConfig(spec, options = {}) {
  const timeoutMs = Math.max(2000, Math.min(30000, Number(options.timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS));
  const checkBrowserHandoff = options.checkBrowserHandoff !== false;
  const standalone = options.standalone !== false;

  if (!spec || !spec.configured || spec.disabled || !spec.command || !Array.isArray(spec.args) || !spec.args.length) {
    return Promise.resolve({
      id: spec?.id || 'unknown',
      label: spec?.label || 'Unknown Client',
      configPath: spec?.configPath || null,
      ok: false,
      liveVerified: false,
      reason: spec?.disabled
        ? 'disabled_in_config'
        : !spec?.configured
          ? 'not_configured'
          : 'missing_command_or_args',
      issues: Array.isArray(spec?.issues) ? spec.issues : []
    });
  }

  if (spec.entrypointExists === false) {
    return Promise.resolve({
      id: spec.id,
      label: spec.label,
      configPath: spec.configPath,
      ok: false,
      liveVerified: false,
      reason: 'entrypoint_missing_on_disk',
      issues: Array.isArray(spec.issues) ? spec.issues : [`Entrypoint missing: ${spec.args[0]}`]
    });
  }

  const useCustomStateDir = Boolean(options.stateDir);
  const stateDir = useCustomStateDir
    ? path.resolve(options.stateDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), `didive-mcp-probe-${String(spec.id).replace(/[^a-z0-9_-]/gi, '')}-`));

  if (!useCustomStateDir) {
    // Pre-seed an isolated dummy token in temp dir only so ~/.di-dive is never touched
    fs.writeFileSync(path.join(stateDir, 'token'), 'a'.repeat(64), { mode: 0o600 });
  }

  const started = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    const env = {
      ...process.env,
      DI_DIVE_STATE_DIR: stateDir,
      DI_DIVE_NO_AUTO_DAEMON: '1',
      DI_DIVE_DOCK: '0',
      DI_DIVE_AUTONOMY_MODE: options.autonomyMode || 'read_only',
      ...(standalone ? { DI_DIVE_STANDALONE_STDIO: '1' } : { DI_DIVE_STANDALONE_STDIO: '0' }),
      ...(options.port ? { DI_DIVE_PORT: String(options.port) } : {})
    };

    const child = spawn(spec.command, spec.args, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    const stderrLines = [];
    const pending = new Map();
    const rl = readline.createInterface({ input: child.stdout });
    child.stderr.on('data', (chunk) => {
      const lines = String(chunk).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const l of lines) {
        if (stderrLines.length < 24) stderrLines.push(l);
      }
    });

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      try { rl.close(); } catch (_e) {}
      try { child.stdin.end(); } catch (_e) {}
      setTimeout(() => {
        try { if (!child.killed) child.kill(); } catch (_e) {}
        if (!useCustomStateDir) {
          try { fs.rmSync(stateDir, { recursive: true, force: true }); } catch (_e) {}
        }
        resolve({
          id: spec.id,
          label: spec.label,
          configPath: spec.configPath,
          command: spec.command,
          args: spec.args,
          durationMs: Date.now() - started,
          ...result
        });
      }, 150);
    };

    const overallTimer = setTimeout(() => {
      finish({
        ok: false,
        liveVerified: false,
        reason: 'timeout',
        error: `MCP stdio handshake timed out after ${timeoutMs}ms`,
        stderr: stderrLines.slice(-4)
      });
    }, timeoutMs);
    overallTimer.unref?.();

    rl.on('line', (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (_e) {
        return;
      }
      if (msg && msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        entry.resolve(msg);
      }
    });

    child.on('error', (err) => {
      finish({ ok: false, liveVerified: false, reason: 'spawn_error', error: err.message });
    });

    child.on('exit', (code, sig) => {
      if (!settled && pending.size > 0) {
        finish({
          ok: false,
          liveVerified: false,
          reason: 'premature_exit',
          error: `MCP process exited before completing probe (code=${code}, signal=${sig})`,
          stderr: stderrLines.slice(-4)
        });
      }
    });

    const sendRpc = (id, method, params = {}) =>
      new Promise((res) => {
        pending.set(id, { resolve: res });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    (async () => {
      const init = await sendRpc(1, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: `didive-probe-${spec.id}`, version: '1.0.0' }
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

      const tools = await sendRpc(2, 'tools/list', {});
      const resources = await sendRpc(3, 'resources/list', {});
      const prompts = await sendRpc(4, 'prompts/list', {});
      const safetyCall = await sendRpc(5, 'tools/call', {
        name: 'desktop_safety',
        arguments: { action: 'status' }
      });

      let browserData = null;
      if (checkBrowserHandoff) {
        const browserCall = await sendRpc(6, 'tools/call', {
          name: 'desktop_browser_handoff',
          arguments: { action: 'status', timeoutMs: 400 }
        });
        browserData = browserCall?.result?.structuredContent || null;
      }

      // Prove safety enforcement: read_only mode MUST reject mutating write tools
      const writeAttempt = await sendRpc(7, 'tools/call', {
        name: 'desktop_hotkey',
        arguments: { keys: 'Ctrl+S' }
      });

      const serverName = init?.result?.serverInfo?.name || null;
      const serverVersion = init?.result?.serverInfo?.version || null;
      const toolCount = tools?.result?.tools?.length || 0;
      const resourceCount = resources?.result?.resources?.length || 0;
      const promptCount = prompts?.result?.prompts?.length || 0;
      const safetyData = safetyCall?.result?.structuredContent || null;
      const safetyCallOk = Boolean(safetyData && !safetyCall?.result?.isError);
      const readOnlyWriteBlocked = Boolean(writeAttempt?.result?.isError === true);
      const browserCallOk = !checkBrowserHandoff || Boolean(browserData && typeof browserData.onlineCount === 'number');

      const allPassed =
        (serverName === 'di-dive' || serverName === 'di-drive') &&
        toolCount >= 27 &&
        resourceCount >= 6 &&
        promptCount >= 5 &&
        safetyCallOk &&
        browserCallOk &&
        (env.DI_DIVE_AUTONOMY_MODE !== 'read_only' || readOnlyWriteBlocked);

      finish({
        ok: allPassed,
        liveVerified: allPassed,
        reason: allPassed ? 'verified' : 'assertion_failed',
        protocolVersion: init?.result?.protocolVersion || null,
        serverName,
        serverVersion,
        toolCount,
        resourceCount,
        promptCount,
        safetyCallOk,
        autonomyModeObserved: safetyData?.autonomyMode || null,
        readOnlyWriteBlocked,
        browserOnlineHubs: browserData?.onlineCount ?? null,
        browserRecommendedHub: browserData?.recommendedHub?.id ?? null,
        proxiedToSharedHub: stderrLines.some((l) => /shared-hub proxy attached/i.test(l))
      });
    })().catch((err) => {
      finish({ ok: false, liveVerified: false, reason: 'probe_exception', error: err.message, stderr: stderrLines.slice(-4) });
    });
  });
}

async function probeAllConfiguredClients(options = {}) {
  const filterId = options.clientId ? String(options.clientId).trim().toLowerCase() : 'all';
  const statuses = listHostConnectorStatuses({
    homeDir: options.homeDir || os.homedir(),
    env: options.env || process.env,
    platform: options.platform || process.platform
  });

  const selected =
    filterId === 'all'
      ? statuses
      : statuses.filter((s) => s.id === filterId || s.id.startsWith(filterId));

  const results = [];
  for (const status of selected) {
    if (!status.configured) {
      results.push({
        id: status.id,
        label: status.label,
        configPath: status.configPath,
        detected: status.detected,
        configured: false,
        ok: false,
        liveVerified: false,
        reason: status.detected ? 'not_configured' : 'client_not_detected',
        issues: status.issues || []
      });
      continue;
    }
    const probeRes = await probeClientMcpConfig(
      {
        id: status.id,
        label: status.label,
        configPath: status.configPath,
        configured: status.configured,
        disabled: status.disabled,
        command: status.command,
        args: status.args || (status.entrypointPath ? [status.entrypointPath] : []),
        entrypointExists: status.entrypointExists,
        issues: status.issues
      },
      options
    );
    results.push({
      detected: status.detected,
      configured: status.configured,
      pointsToCurrentRoot: status.pointsToCurrentRoot,
      ...probeRes
    });
  }

  return {
    probedAt: new Date().toISOString(),
    totalClients: results.length,
    verifiedCount: results.filter((r) => r.liveVerified).length,
    failedCount: results.filter((r) => r.configured && !r.liveVerified).length,
    results
  };
}

module.exports = {
  probeClientMcpConfig,
  probeAllConfiguredClients
};

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { redactSecrets, normalizeAutonomyModeFailClosed } = require('../security');
const {
  resolveCanonicalStateDir,
  loadPinnedHostSessionId,
  savePinnedHostSessionId
} = require('./session-store');

const HOME = os.homedir();
const CODEX_HOME = process.env.CODEX_HOME || path.join(HOME, '.codex');
const HOST_ID = 'codex';
const HOST_LABEL = 'Codex';
const CHROME_PORT = 17400;

let _cachedExe = null;
let _cachedVersion = null;
let _activeChildren = new Set();

function findCodexExecutable() {
  if (process.env.CODEX_CLI_PATH && fs.existsSync(process.env.CODEX_CLI_PATH)) {
    return process.env.CODEX_CLI_PATH;
  }
  if (_cachedExe && fs.existsSync(_cachedExe)) return _cachedExe;

  try {
    const cfgPath = path.join(CODEX_HOME, 'config.toml');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const m = raw.match(/CODEX_CLI_PATH\s*=\s*['"]([^'"]+codex\.exe)['"]/i);
      if (m && fs.existsSync(m[1])) {
        _cachedExe = m[1];
        return _cachedExe;
      }
    }
  } catch (_e) {}

  if (process.platform === 'win32') {
    try {
      const winApps = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps');
      if (fs.existsSync(winApps)) {
        const dirs = fs.readdirSync(winApps).filter((d) => /^OpenAI\.Codex_/i.test(d)).sort().reverse();
        for (const d of dirs) {
          const candidate = path.join(winApps, d, 'app', 'resources', 'codex.exe');
          if (fs.existsSync(candidate)) {
            _cachedExe = candidate;
            return _cachedExe;
          }
        }
      }
    } catch (_e) {}
  }

  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, ['codex'], { encoding: 'utf8', windowsHide: true, timeout: 2000 })
      .trim()
      .split(/\r?\n/)[0];
    if (out && fs.existsSync(out)) {
      _cachedExe = out;
      return _cachedExe;
    }
  } catch (_e) {}

  return null;
}

function readCodexVersionCached(exe) {
  if (!exe) return null;
  if (_cachedVersion) return _cachedVersion;
  try {
    const out = execFileSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 2500 }).trim();
    _cachedVersion = out.replace(/^codex-cli\s+/i, '');
    return _cachedVersion;
  } catch (_e) {
    return null;
  }
}

function hasCodexLocalAuth() {
  try {
    return fs.existsSync(path.join(CODEX_HOME, 'auth.json')) || fs.existsSync(path.join(CODEX_HOME, 'config.toml'));
  } catch (_e) {
    return false;
  }
}

function detect({ stateDir = null, probeVersion = false } = {}) {
  const exe = findCodexExecutable();
  const authReady = hasCodexLocalAuth();
  const pinnedSessionId = stateDir ? loadPinnedHostSessionId(stateDir, HOST_ID) : null;
  return {
    id: HOST_ID,
    label: HOST_LABEL,
    supportsAudioInput: false,
    zeroApiKey: true,
    chromePort: CHROME_PORT,
    installed: Boolean(exe || authReady),
    running: Boolean(exe && authReady),
    ready: Boolean(exe && authReady),
    version: probeVersion ? readCodexVersionCached(exe) : (_cachedVersion || null),
    executable: exe,
    pinnedSessionId
  };
}

function readUserPreferredModel() {
  try {
    const cfgPath = path.join(CODEX_HOME, 'config.toml');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const m = raw.match(/^\s*model\s*=\s*["']([^"']+)["']/m);
      if (m) return m[1];
    }
  } catch (_e) {}
  return null;
}

function normalizeAutonomyMode(mode) {
  // Fail closed to read_only whenever mode is missing, empty, non-string, or unrecognized!
  return normalizeAutonomyModeFailClosed(mode, 'read_only');
}

function buildCodexExecArgs({
  pinned = null,
  autonomyMode,
  allowDangerousSkipPermissions = false,
  env = process.env,
  diDiveMcp = path.resolve(__dirname, '..', 'mcp-server.js'),
  codexChromeMcp = null,
  outMsgFile,
  model = null,
  stateDir = null,
  hubPort = null
} = {}) {
  const mode = normalizeAutonomyMode(autonomyMode);
  const explicitSkip =
    allowDangerousSkipPermissions === true ||
    String(env?.DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS || '').trim() === '1' ||
    String(env?.DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS || '').trim().toLowerCase() === 'true';
  const args = ['exec'];
  if (pinned) args.push('resume', pinned);
  args.push('--ignore-user-config');

  // Preserve OS sandboxing & approval gates (NEVER use --dangerously-bypass-approvals-and-sandbox).
  // Asking for approval ('on-request' + user reviewer) is the default; 'never' requires explicit opt-in.
  if (mode === 'read_only') {
    args.push(
      '-c', 'sandbox_mode="read-only"',
      '-c', 'approval_policy="on-request"',
      '--approvals-reviewer', 'user'
    );
  } else if (mode === 'auto' && explicitSkip) {
    args.push(
      '-c', 'sandbox_mode="workspace-write"',
      '-c', 'approval_policy="never"'
    );
  } else {
    args.push(
      '-c', 'sandbox_mode="workspace-write"',
      '-c', 'approval_policy="on-request"',
      '--approvals-reviewer', 'user'
    );
  }

  args.push(
    '-c', `mcp_servers.di_dive.command=${JSON.stringify(process.execPath)}`,
    '-c', `mcp_servers.di_dive.args=[${JSON.stringify(diDiveMcp)}]`,
    '-c', `mcp_servers.di_dive.env.DI_DIVE_AUTONOMY_MODE=${JSON.stringify(mode)}`
  );
  if (Number(hubPort) > 0) {
    args.push('-c', `mcp_servers.di_dive.env.DI_DIVE_PORT=${JSON.stringify(String(Number(hubPort)))}`);
  }
  if (stateDir) {
    args.push('-c', `mcp_servers.di_dive.env.DI_DIVE_STATE_DIR=${JSON.stringify(resolveCanonicalStateDir(stateDir))}`);
  }
  if (codexChromeMcp) {
    args.push(
      '-c', `mcp_servers.codex_chrome.command=${JSON.stringify(process.execPath)}`,
      '-c', `mcp_servers.codex_chrome.args=[${JSON.stringify(codexChromeMcp)}]`
    );
  }
  args.push('--json', '--skip-git-repo-check', '-o', outMsgFile);
  if (model) args.push('-m', String(model));
  args.push('-');
  return args;
}

function dispatch({
  prompt,
  stateDir = null,
  conversationId = null,
  autonomyMode,
  allowDangerousSkipPermissions = false,
  hubPort = null,
  model = null,
  onChunk = null,
  onDispatched = null,
  timeoutMs = 120000,
  signal = null
} = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Cancelled by user.'));
      return;
    }
    const exe = findCodexExecutable();
    if (!exe) {
      reject(new Error('OpenAI Codex runtime (codex.exe) not found.'));
      return;
    }
    const pinned = conversationId || (stateDir ? loadPinnedHostSessionId(stateDir, HOST_ID) : null);
    const tmpDir = path.join(resolveCanonicalStateDir(stateDir), 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const outMsgFile = path.join(tmpDir, `codex-msg-${process.pid}-${Date.now()}.md`);

    const diDiveMcp = path.resolve(__dirname, '..', 'mcp-server.js');
    const codexChromeCandidates = [
      process.env.CODEX_CHROME_MCP_PATH,
      path.resolve(__dirname, '..', '..', '..', 'chatgpt codex chrome extension', 'bridge', 'mcp-server.js'),
      path.resolve(__dirname, '..', '..', '..', '..', 'chatgpt codex chrome extension', 'bridge', 'mcp-server.js')
    ].filter(Boolean);
    const codexChromeMcp = codexChromeCandidates.find((p) => fs.existsSync(p)) || null;
    const resolvedModel = model && /^(?:gpt-|o[134])/i.test(String(model)) ? String(model) : readUserPreferredModel();
    const args = buildCodexExecArgs({
      pinned,
      autonomyMode,
      allowDangerousSkipPermissions,
      diDiveMcp,
      codexChromeMcp,
      outMsgFile,
      model: resolvedModel,
      stateDir,
      hubPort
    });
    if (args.includes('approval_policy="never"')) {
      process.stderr.write(
        '[di-dive][WARNING] Explicit dangerous opt-in active (DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS=1): launching Codex with approval_policy="never".\n'
      );
    }

    const env = { ...process.env, CODEX_HOME };
    delete env.OPENAI_API_KEY; // Force zero-key local Codex subscription auth (~/.codex/auth.json)

    const child = spawn(exe, args, {
      cwd: HOME,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    _activeChildren.add(child);
    try { onDispatched?.({ transport: 'codex_exec_json', pid: child.pid }); } catch (_e) {}
    onChunk?.('OpenAI Codex reasoning...');

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        try { child.kill(); } catch (_e) {}
        finish(new Error('OpenAI Codex turn timed out.'));
      }
    }, Math.max(5000, Number(timeoutMs) || 120000));
    timer.unref?.();

    const onAbort = () => {
      try { child.kill(); } catch (_e) {}
      finish(new Error('Cancelled by user.'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    let resolvedThreadId = pinned || null;
    let lastAgentText = '';
    let jsonErrorMessage = '';
    let stderrBuf = '';
    let lineCarry = '';
    let toolCallCount = 0;

    function finish(err, val) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      _activeChildren.delete(child);
      if (signal) signal.removeEventListener('abort', onAbort);
      try { if (fs.existsSync(outMsgFile)) fs.unlinkSync(outMsgFile); } catch (_e) {}
      if (err) reject(err);
      else resolve(val);
    }

    child.stdout.on('data', (d) => {
      lineCarry += d.toString('utf8');
      const lines = lineCarry.split('\n');
      lineCarry = lines.pop() || '';
      for (const raw of lines) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'thread.started' && ev.thread_id) {
            resolvedThreadId = ev.thread_id;
          } else if (ev.type === 'item.started' && ev.item?.type === 'mcp_tool_call') {
            toolCallCount += 1;
            onChunk?.(`Running ${ev.item.tool || 'tool'}...`);
          } else if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item?.text) {
            lastAgentText = ev.item.text;
          } else if (ev.type === 'error' && ev.message) {
            jsonErrorMessage = ev.message;
          } else if (ev.type === 'turn.failed' && ev.error?.message) {
            jsonErrorMessage = ev.error.message;
          }
        } catch (_e) {}
      }
    });

    child.stderr.on('data', (d) => {
      stderrBuf = (stderrBuf + d.toString('utf8')).slice(-1200);
    });
    child.on('error', (err) => finish(new Error(redactSecrets(err.message))));
    child.on('close', (code) => {
      if (signal?.aborted) {
        finish(new Error('Cancelled by user.'));
        return;
      }
      let fileMsg = '';
      try {
        if (fs.existsSync(outMsgFile)) fileMsg = fs.readFileSync(outMsgFile, 'utf8').trim();
      } catch (_e) {}
      const finalOutput = String(fileMsg || lastAgentText || '').trim();
      if (resolvedThreadId && stateDir && !pinned) {
        savePinnedHostSessionId(stateDir, HOST_ID, resolvedThreadId);
      }
      if (code !== 0 && !finalOutput) {
        finish(new Error(redactSecrets(jsonErrorMessage || stderrBuf.trim() || `Codex exited with code ${code}`)));
        return;
      }
      if (!finalOutput) {
        finish(null, {
          ok: false,
          status: 'unverified',
          outcome: 'unverified',
          host: HOST_ID,
          hostLabel: HOST_LABEL,
          supportsAudioInput: false,
          output: '',
          error: 'Codex exited without output or execution receipt.',
          conversationId: resolvedThreadId,
          executionReceipt: {
            accepted: true,
            hostAcknowledged: true,
            executionStarted: toolCallCount > 0,
            actionCount: toolCallCount,
            verifiedActionCount: 0,
            status: 'unverified'
          }
        });
        return;
      }
      finish(null, {
        ok: true,
        status: 'verified',
        outcome: 'verified',
        host: HOST_ID,
        hostLabel: HOST_LABEL,
        supportsAudioInput: false,
        output: finalOutput,
        conversationId: resolvedThreadId,
        executionReceipt: {
          accepted: true,
          hostAcknowledged: true,
          executionStarted: true,
          actionCount: toolCallCount,
          verifiedActionCount: toolCallCount,
          status: 'verified'
        }
      });
    });

    try {
      child.stdin.write(String(prompt || ''));
      child.stdin.end();
    } catch (writeErr) {
      finish(writeErr);
    }
  });
}

function sendEmergencyStop() {
  let killed = false;
  for (const child of Array.from(_activeChildren)) {
    try {
      child.kill();
      killed = true;
    } catch (_e) {}
    _activeChildren.delete(child);
  }
  return killed;
}

module.exports = {
  id: HOST_ID,
  label: HOST_LABEL,
  supportsAudioInput: false,
  chromePort: CHROME_PORT,
  normalizeAutonomyMode,
  buildCodexExecArgs,
  detect,
  dispatch,
  sendEmergencyStop
};

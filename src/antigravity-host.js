/**
 * DI Drive — Google Antigravity IDE Local Subscription Bridge (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Auto-detects the user's running Google Antigravity IDE (`language_server.exe` +
 * `~/.gemini/antigravity/daemon/hub_*.json`), dispatches open-ended voice/text
 * prompts through `agentapi` using the user's active Google Antigravity subscription
 * (ZERO separate AI Studio `GEMINI_API_KEY` billing!), and tails `transcript.jsonl`
 * incrementally by byte offset to stream real-time progress back to the DI Drive HUD.
 */

'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { redactSecrets } = require('./security');

const HOME = os.homedir();
const GEMINI_DIR = process.env.GEMINI_DIR || path.join(HOME, '.gemini');
const APP_DATA_DIR = process.env.ANTIGRAVITY_APP_DATA_DIR || path.join(GEMINI_DIR, 'antigravity');
const CONFIG_DIR = path.join(GEMINI_DIR, 'config');
const MAX_WIN_PROMPT_CHARS = 22000;
const SAFE_MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_ASSISTANT_TITLE = 'DI Dive Desktop Assistant';
const LEGACY_ASSISTANT_TITLES = new Set([
  'di dive desktop assistant',
  'di drive desktop assistant',
  'di drive voice & pc assistant',
  'di dive voice & pc assistant'
]);
const MAX_CONVERSATION_TOKENS = 60000;
const MAX_CONVERSATION_STEPS = 80;

function candidateInstallDirs() {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
    return [
      path.join(local, 'Programs', 'antigravity'),
      path.join(local, 'Programs', 'Antigravity IDE'),
      path.join(local, 'Programs', 'Antigravity'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Antigravity IDE'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Antigravity')
    ];
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Antigravity.app',
      '/Applications/Antigravity IDE.app',
      path.join(HOME, 'Applications', 'Antigravity.app')
    ];
  }
  return ['/opt/antigravity', '/usr/share/antigravity', path.join(HOME, '.local', 'share', 'antigravity')];
}

function findLanguageServerFromDirs(dirs) {
  const exe = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
  const found = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const sub of [
      path.join(dir, 'resources', 'bin', exe),
      path.join(dir, 'Contents', 'Resources', 'bin', exe),
      path.join(dir, 'bin', exe)
    ]) {
      if (fs.existsSync(sub)) {
        found.push({ path: sub, mtime: fs.statSync(sub).mtimeMs, dir });
      }
    }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  return found[0] || null;
}

/**
 * Discovers the active Antigravity Language Server daemon (`~/.gemini/antigravity/daemon/hub_*.json`)
 * with live PID verification and newest mtime preference.
 */
function findActiveDaemon() {
  try {
    const daemonDir = path.join(APP_DATA_DIR, 'daemon');
    if (!fs.existsSync(daemonDir)) return null;

    const alive = [];
    for (const f of fs.readdirSync(daemonDir)) {
      if (!/^hub_\d+\.json$/i.test(f)) continue;
      const full = path.join(daemonDir, f);
      try {
        const stat = fs.statSync(full);
        const data = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (data?.pid && data?.httpPort) {
          process.kill(Number(data.pid), 0);
          alive.push({ data, mtime: stat.mtimeMs });
        }
      } catch (_dead) {}
    }
    alive.sort((a, b) => b.mtime - a.mtime);
    return alive[0]?.data || null;
  } catch (_err) {
    return null;
  }
}

function isLanguageServerRunning() {
  if (findActiveDaemon()) return true;
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq language_server.exe', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 3000
      });
      return /language_server\.exe/i.test(out);
    }
    const out = execFileSync('pgrep', ['-f', 'language_server'], { encoding: 'utf8', timeout: 3000 });
    return out.trim().length > 0;
  } catch (_err) {
    return false;
  }
}

function readVersion(installDir, daemon) {
  if (daemon?.lsVersion) return daemon.lsVersion;
  if (installDir) {
    try {
      const updateYml = path.join(installDir, 'resources', 'app-update.yml');
      if (fs.existsSync(updateYml)) {
        const m = fs.readFileSync(updateYml, 'utf8').match(/version:\s*([\w.-]+)/);
        if (m) return m[1];
      }
    } catch (_e) {}
  }
  return process.env.ANTIGRAVITY_LS_VERSION || null;
}

function findAgyExecutable() {
  if (process.env.ANTIGRAVITY_AGY_EXE && fs.existsSync(process.env.ANTIGRAVITY_AGY_EXE)) {
    return process.env.ANTIGRAVITY_AGY_EXE;
  }
  const candidates = process.platform === 'win32'
    ? [
        path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'agy', 'bin', 'agy.exe'),
        path.join(HOME, '.local', 'bin', 'agy.exe')
      ]
    : [path.join(HOME, '.local', 'bin', 'agy'), '/usr/local/bin/agy', '/opt/homebrew/bin/agy'];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function detectAntigravity() {
  const dirs = candidateInstallDirs();
  const lsMatch = findLanguageServerFromDirs(dirs);
  const installDir = lsMatch?.dir || dirs.find((d) => fs.existsSync(d)) || null;
  const languageServer = process.env.ANTIGRAVITY_AGENTAPI_EXE || lsMatch?.path || null;
  const agyExecutable = findAgyExecutable();
  const appDataExists = fs.existsSync(APP_DATA_DIR);
  const daemon = findActiveDaemon();

  return {
    installed: Boolean(installDir || languageServer || agyExecutable || appDataExists),
    running: Boolean(daemon) || isLanguageServerRunning(),
    version: readVersion(installDir, daemon),
    daemonPort: daemon?.httpPort || null,
    installDir,
    languageServer,
    agyExecutable,
    supportsAudioInput: true,
    appDataDir: appDataExists ? APP_DATA_DIR : null,
    configDir: fs.existsSync(CONFIG_DIR) ? CONFIG_DIR : null,
    platform: process.platform
  };
}

function getTranscriptBaseline(conversationId) {
  if (!conversationId) return { byteOffset: 0, lineIndex: 0 };
  try {
    const compactPath = path.join(APP_DATA_DIR, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(compactPath)) return { byteOffset: 0, lineIndex: 0 };
    const buf = fs.readFileSync(compactPath);
    let lines = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0x0a) lines++;
    }
    return { byteOffset: buf.length, lineIndex: lines };
  } catch (_e) {
    return { byteOffset: 0, lineIndex: 0 };
  }
}

function readFullTranscriptLine(fullPath, targetLineIndex) {
  try {
    if (!fs.existsSync(fullPath)) return null;
    const raw = fs.readFileSync(fullPath, 'utf8');
    const lines = raw.split('\n').filter((l) => l.trim().length > 0);
    if (!lines[targetLineIndex]) return null;
    const parsed = JSON.parse(lines[targetLineIndex]);
    return parsed?.content || null;
  } catch (_e) {
    return null;
  }
}

function summarizeToolCalls(toolCalls) {
  const labels = [];
  let focusHint = '';
  for (const tc of toolCalls || []) {
    if (!tc) continue;
    const rawName = String(tc.name || 'tool');
    const rawArgs = tc.args || tc.arguments;
    if (rawName === 'update_focus') {
      try {
        const parsedArgs = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : (rawArgs || {});
        const f = String(parsedArgs.focus || '').replace(/^"+|"+$/g, '').trim();
        if (f) focusHint = f;
      } catch (_e) {}
      continue;
    }
    if (rawName === 'call_mcp_tool') {
      try {
        const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : (rawArgs || {});
        if (args && args.ToolName) {
          labels.push(String(args.ToolName).replace(/^"+|"+$/g, ''));
          continue;
        }
      } catch (_e) {}
    }
    labels.push(rawName);
  }
  const uniq = [];
  for (const l of labels) {
    if (!uniq.includes(l)) uniq.push(l);
  }
  if (uniq.length > 0) return `Running ${uniq.slice(0, 4).join(', ')}...`;
  return focusHint || 'Working...';
}

/**
 * Incremental byte-offset reader + fs.watch hybrid on `transcript.jsonl` (cuts disk I/O by >99% and wakes immediately on writes).
 */
async function waitForTranscriptReply(conversationId, baseline = { byteOffset: 0, lineIndex: 0 }, onChunk, timeoutMs = 120000, signal = null) {
  const logDir = path.join(APP_DATA_DIR, 'brain', conversationId, '.system_generated', 'logs');
  const compactPath = path.join(logDir, 'transcript.jsonl');
  const fullPath = path.join(logDir, 'transcript_full.jsonl');

  const start = Date.now();
  let byteOffset = baseline.byteOffset || 0;
  let lineIndex = baseline.lineIndex || 0;
  let carry = '';
  let watcher = null;
  let wakeWaiter = null;

  const startWatcher = () => {
    if (watcher || !fs.existsSync(logDir)) return;
    try {
      watcher = fs.watch(logDir, (_evt, filename) => {
        if (!filename || filename === 'transcript.jsonl') {
          const fn = wakeWaiter;
          wakeWaiter = null;
          fn?.();
        }
      });
      watcher.unref?.();
    } catch (_e) {}
  };
  startWatcher();

  try {
    while (Date.now() - start < timeoutMs) {
      if (signal?.aborted) {
        throw new Error('Cancelled by user.');
      }
      startWatcher();
      await new Promise((r) => {
        wakeWaiter = () => {
          clearTimeout(t);
          r();
        };
        const t = setTimeout(() => {
          wakeWaiter = null;
          r();
        }, 75);
        t.unref?.();
      });
      if (signal?.aborted) {
        throw new Error('Cancelled by user.');
      }
      if (!fs.existsSync(compactPath)) continue;

      let size = 0;
      try {
        size = fs.statSync(compactPath).size;
      } catch (_e) {
        continue;
      }
      if (size <= byteOffset) continue;

      let chunkStr = '';
      let fd = null;
      try {
        fd = fs.openSync(compactPath, 'r');
        const len = size - byteOffset;
        const buf = Buffer.alloc(len);
        const bytesRead = fs.readSync(fd, buf, 0, len, byteOffset);
        byteOffset += bytesRead;
        chunkStr = carry + buf.subarray(0, bytesRead).toString('utf8');
      } catch (_e) {
        continue;
      } finally {
        if (fd !== null) {
          try { fs.closeSync(fd); } catch (_c) {}
        }
      }

      const parts = chunkStr.split('\n');
      carry = parts.pop() || '';
      // CRITICAL: transcript.jsonl often writes its final JSON line WITHOUT a trailing '\n'!
      // Never trap a complete JSON line inside `carry` waiting for a newline that never arrives.
      const trimmedCarry = carry.trim();
      if (trimmedCarry.startsWith('{') && trimmedCarry.endsWith('}')) {
        try {
          JSON.parse(trimmedCarry);
          parts.push(trimmedCarry);
          carry = '';
        } catch (_incompleteJson) {}
      }

      for (const rawLine of parts) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        const currentIdx = lineIndex++;
        let step;
        try {
          step = JSON.parse(trimmed);
        } catch (_e) {
          continue;
        }

        if (step.type === 'PLANNER_RESPONSE') {
          if (Array.isArray(step.tool_calls) && step.tool_calls.length > 0) {
            const summaryMsg = summarizeToolCalls(step.tool_calls);
            if (typeof onChunk === 'function') {
              onChunk(summaryMsg);
            }
          } else if (step.status === 'DONE' && step.content) {
            let finalContent = step.content;
            if (Array.isArray(step.truncated_fields) && step.truncated_fields.includes('content')) {
              const fullContent = readFullTranscriptLine(fullPath, currentIdx);
              if (fullContent) finalContent = fullContent;
            }
            return String(finalContent).trim();
          } else if (step.status === 'ERROR') {
            throw new Error(step.content || 'Antigravity agent encountered an error.');
          }
        }
      }
    }

    return null;
  } finally {
    if (watcher) {
      try { watcher.close(); } catch (_e) {}
    }
  }
}

function resolveModelFlag(model) {
  const clean = String(model || '').trim();
  if (!clean || clean === 'auto' || clean === 'default') return 'flash';
  // Map AI Studio API names to fast Antigravity agentapi tier so voice stays responsive
  if (clean === 'gemini-4-neon' || clean === 'gemini-helium') return 'flash';
  if (!SAFE_MODEL_ID_RE.test(clean)) return 'flash';
  return clean;
}

const CALLER_SCOPED_ENV_KEYS = [
  'ANTIGRAVITY_AGENT',
  'ANTIGRAVITY_AGENT_ID',
  'ANTIGRAVITY_PROJECT_ID',
  'ANTIGRAVITY_CONVERSATION_ID',
  'ANTIGRAVITY_ROOT_CONVERSATION_ID',
  'ANTIGRAVITY_PARENT_CONVERSATION_ID',
  'ANTIGRAVITY_SOURCE_METADATA',
  'ANTIGRAVITY_TRAJECTORY_ID'
];

function buildCleanAgentApiEnv(daemon) {
  const env = { ...process.env };
  for (const k of CALLER_SCOPED_ENV_KEYS) {
    delete env[k];
  }
  if (daemon?.httpPort) {
    env.ANTIGRAVITY_LS_ADDRESS = `localhost:${daemon.httpPort}`;
  }
  if (daemon?.csrfToken) {
    env.ANTIGRAVITY_CSRF_TOKEN = daemon.csrfToken;
  }
  return env;
}
// Cached sidecar --as-user capability probe so non-sidecar runs never waste a double spawn after first check
let _sidecarAsUserAllowed = null;

function buildAgyStreamArgs({
  conversationId = null,
  model = null,
  autonomyMode = null,
  allowDangerousSkipPermissions = false,
  env = process.env
} = {}) {
  const rawMode = autonomyMode === null || autonomyMode === undefined ? '' : String(autonomyMode).trim().toLowerCase();
  const modeBlocksSkip = rawMode === 'read_only' || rawMode === 'ask';
  const requestedSkip =
    allowDangerousSkipPermissions === true ||
    String(env?.DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS || '').trim() === '1' ||
    String(env?.DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS || '').trim().toLowerCase() === 'true';
  const explicitSkip = requestedSkip && !modeBlocksSkip;

  const args = [
    '--print',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json'
  ];
  // Item 5: Asking for permission is the default. Skipping permission prompts is strictly an explicit,
  // clearly warned opt-in that is OFF by default and blocked in read_only/ask modes.
  if (explicitSkip) {
    args.push('--dangerously-skip-permissions');
  }
  if (conversationId) args.push('--conversation', conversationId);
  const resolvedModel = resolveModelFlag(model);
  if (resolvedModel) args.push('--model', resolvedModel);
  return { args, skipPermissionsEnabled: explicitSkip, skipPermissionsBlockedByMode: requestedSkip && modeBlocksSkip };
}

function dispatchViaAgyStream({ info, prompt, conversationId, model, autonomyMode = null, allowDangerousSkipPermissions = false, onChunk, onDispatched, signal }) {
  return new Promise((resolve, reject) => {
    if (!info?.agyExecutable) {
      reject(new Error('agy.exe not found.'));
      return;
    }
    const built = buildAgyStreamArgs({ conversationId, model, autonomyMode, allowDangerousSkipPermissions, env: process.env });
    if (built.skipPermissionsEnabled) {
      process.stderr.write(
        '[di-dive][WARNING] Explicit dangerous opt-in active (DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS=1): launching agy with --dangerously-skip-permissions. Permission prompts are DISABLED.\n'
      );
    }
    const args = built.args;

    const child = spawn(info.agyExecutable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    try { onDispatched?.({ transport: 'agy_stream_json', pid: child.pid }); } catch (_e) {}
    const onAbort = () => { try { child.kill(); } catch (_e) {} };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    let stdoutBuf = '';
    let stderrBuf = '';
    let finalText = '';
    let resolvedId = conversationId || null;
    let actionCount = 0;

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const raw of lines) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.conversation_id || ev.conversationId || ev.session_id) {
            resolvedId = ev.conversation_id || ev.conversationId || ev.session_id;
          }
          if (ev.type === 'tool_call' || ev.tool_name) {
            actionCount += 1;
            onChunk?.(`Running ${ev.tool_name || ev.name || 'tool'}...`);
          } else if (typeof ev.result === 'string' && ev.result.trim()) {
            finalText = ev.result.trim();
          } else if (typeof ev.content === 'string' && ev.content.trim()) {
            finalText = ev.content.trim();
          } else if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
            const txt = ev.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
            if (txt.trim()) finalText = txt.trim();
          }
        } catch (_e) {}
      }
    });
    child.stderr.on('data', (d) => { stderrBuf = (stderrBuf + d.toString()).slice(-800); });
    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        reject(new Error('Cancelled by user.'));
        return;
      }
      const trimmedFinal = String(finalText || '').trim();
      if (trimmedFinal) {
        resolve({
          ok: true,
          status: 'verified',
          outcome: 'verified',
          output: trimmedFinal,
          conversationId: resolvedId,
          executionReceipt: {
            accepted: true,
            hostAcknowledged: true,
            executionStarted: true,
            actionCount,
            verifiedActionCount: actionCount,
            status: 'verified'
          }
        });
      } else if (code === 0) {
        resolve({
          ok: false,
          status: 'unverified',
          outcome: 'unverified',
          output: '',
          error: 'Host exited without output or execution receipt.',
          conversationId: resolvedId,
          executionReceipt: {
            accepted: true,
            hostAcknowledged: true,
            executionStarted: false,
            actionCount: 0,
            verifiedActionCount: 0,
            status: 'unverified'
          }
        });
      } else {
        reject(new Error(redactSecrets(stderrBuf.trim() || `agy exited with code ${code}`)));
      }
    });

    try {
      child.stdin.write(JSON.stringify({ type: 'user', content: String(prompt || '') }) + '\n');
      child.stdin.end();
    } catch (e) {
      reject(e);
    }
  });
}

function dispatchOnce({ info, daemon, prompt, conversationId, title, model, autonomyMode = null, allowDangerousSkipPermissions = false, onChunk, onDispatched, timeoutMs, signal, onConversationId, tryAsUser = undefined }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Cancelled by user.'));
      return;
    }
    const env = buildCleanAgentApiEnv(daemon);

    if (!env.ANTIGRAVITY_LS_ADDRESS) {
      if (info?.agyExecutable) {
        dispatchViaAgyStream({ info, prompt, conversationId, model, autonomyMode, allowDangerousSkipPermissions, onChunk, onDispatched, signal })
          .then((res) => {
            if (res.conversationId) onConversationId?.(res.conversationId);
            resolve(res);
          })
          .catch(reject);
        return;
      }
      reject(new Error('Google Antigravity IDE is not currently running (no active daemon found).'));
      return;
    }

    let finalPrompt = String(prompt || '');
    if (finalPrompt.length > MAX_WIN_PROMPT_CHARS) {
      finalPrompt = `${finalPrompt.slice(0, MAX_WIN_PROMPT_CHARS)}\n\n[Prompt truncated for CLI transport]`;
    }

    const resolvedModel = resolveModelFlag(model);
    const shouldUseAsUser =
      tryAsUser !== undefined
        ? Boolean(tryAsUser)
        : (_sidecarAsUserAllowed === true ||
           (_sidecarAsUserAllowed === null && Boolean(env.ANTIGRAVITY_SIDECAR_TOKEN || env.ANTIGRAVITY_AUTOMATION_ID || env.DI_DIVE_AGENTAPI_AS_USER === '1')));

    const baseline = getTranscriptBaseline(conversationId);
    const args = ['agentapi'];
    if (conversationId) {
      args.push('send-message');
      if (shouldUseAsUser) {
        args.push('--as-user');
        if (resolvedModel) args.push(`--model=${resolvedModel}`);
      }
      args.push(conversationId, finalPrompt);
    } else {
      args.push('new-conversation', `--title=${title || DEFAULT_ASSISTANT_TITLE}`);
      if (resolvedModel) {
        args.push(`--model=${resolvedModel}`);
      }
      args.push(finalPrompt);
    }

    const child = spawn(info.languageServer, args, { env, windowsHide: true });
    try { onDispatched?.({ transport: shouldUseAsUser ? 'agentapi_as_user' : 'agentapi_send_message', pid: child.pid }); } catch (_e) {}
    const livePollCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    let liveReplyPromise = null;
    if (conversationId) {
      if (typeof onChunk === 'function') {
        onChunk('Antigravity is reasoning...');
      }
      const combinedSignal = (signal && livePollCtrl && AbortSignal.any)
        ? AbortSignal.any([signal, livePollCtrl.signal])
        : (signal || livePollCtrl?.signal || null);
      liveReplyPromise = waitForTranscriptReply(conversationId, baseline, onChunk, timeoutMs, combinedSignal).catch((err) => ({ __err: err }));
    }
    const onAbort = () => {
      try { livePollCtrl?.abort(); } catch (_e) {}
      try { child.kill(); } catch (_e) {}
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      try { livePollCtrl?.abort(); } catch (_e) {}
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(new Error(redactSecrets(err.message)));
    });
    child.on('close', async (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        try { livePollCtrl?.abort(); } catch (_e) {}
        reject(new Error('Cancelled by user.'));
        return;
      }
      const combined = redactSecrets((stdout.trim() || stderr.trim()).slice(0, 400));
      if (shouldUseAsUser && conversationId && /only be used by a sidecar|--as-user/i.test(combined)) {
        _sidecarAsUserAllowed = false;
        try { livePollCtrl?.abort(); } catch (_e) {}
        dispatchOnce({
          info, daemon, prompt, conversationId, title, model, onChunk, onDispatched: null, timeoutMs, signal, onConversationId, tryAsUser: false
        }).then(resolve).catch(reject);
        return;
      }
      if (code !== 0) {
        try { livePollCtrl?.abort(); } catch (_e) {}
        reject(new Error(combined || `agentapi exited with code ${code}`));
        return;
      }
      if (shouldUseAsUser) _sidecarAsUserAllowed = true;

      try {
        const parsed = JSON.parse(stdout.trim());
        if (parsed?.error) {
          if (shouldUseAsUser && conversationId && /sidecar|--as-user/i.test(String(parsed.error))) {
            _sidecarAsUserAllowed = false;
            try { livePollCtrl?.abort(); } catch (_e) {}
            dispatchOnce({
              info, daemon, prompt, conversationId, title, model, onChunk, onDispatched: null, timeoutMs, signal, onConversationId, tryAsUser: false
            }).then(resolve).catch(reject);
            return;
          }
          try { livePollCtrl?.abort(); } catch (_e) {}
          reject(new Error(redactSecrets(typeof parsed.error === 'string' ? parsed.error : JSON.stringify(parsed.error))));
          return;
        }
      } catch (_notJson) {}

      // send-message response IDs may be message/request IDs, never replace the pinned chat.
      const resolvedConvoId = conversationId || parseCreatedConversationId(stdout);
      if (!resolvedConvoId) {
        try { livePollCtrl?.abort(); } catch (_e) {}
        reject(new Error('SESSION_CREATION_UNCERTAIN: no verified conversation ID returned. No new session will be created automatically.'));
        return;
      }
      try { onConversationId?.(resolvedConvoId); }
      catch (err) { try { livePollCtrl?.abort(); } catch (_e) {} reject(err); return; }
      if (resolvedConvoId) {
        try {
          let replyText = null;
          if (liveReplyPromise) {
            const liveRes = await liveReplyPromise;
            if (liveRes && typeof liveRes === 'object' && liveRes.__err) throw liveRes.__err;
            replyText = liveRes;
          } else {
            if (typeof onChunk === 'function') onChunk('Antigravity is reasoning...');
            replyText = await waitForTranscriptReply(resolvedConvoId, baseline, onChunk, timeoutMs, signal);
          }
          if (replyText && String(replyText).trim()) {
            const trimmedReply = String(replyText).trim();
            resolve({
              ok: true,
              status: 'verified',
              outcome: 'verified',
              output: trimmedReply,
              conversationId: resolvedConvoId,
              executionReceipt: {
                accepted: true,
                hostAcknowledged: true,
                executionStarted: true,
                actionCount: 0,
                verifiedActionCount: 0,
                status: 'verified'
              }
            });
            return;
          }
        } catch (transcriptErr) {
          reject(new Error(redactSecrets(transcriptErr?.message || String(transcriptErr))));
          return;
        }
      }

      resolve({
        ok: false,
        pending: true,
        status: 'unverified',
        outcome: 'unverified',
        output: '',
        error: 'Antigravity accepted the command but did not return a verified final reply. Check the existing session; no duplicate task was submitted.',
        conversationId: resolvedConvoId,
        executionReceipt: {
          accepted: true,
          hostAcknowledged: true,
          executionStarted: false,
          actionCount: 0,
          verifiedActionCount: 0,
          status: 'unverified'
        }
      });
    });
  });
}

// Accept only a conversation ID, never arbitrary UUIDs from send-message output.
function parseCreatedConversationId(raw) {
  const text = String(raw || '').trim();
  if (UUID_RE.test(text)) return text;
  try {
    const json = JSON.parse(text);
    const parents = [json, json?.response, json?.result, json?.data,
      json?.newConversation, json?.response?.newConversation,
      json?.result?.newConversation, json?.data?.newConversation];
    for (const p of parents) {
      const id = p?.conversationId || p?.conversation_id || p?.conversation?.id;
      if (UUID_RE.test(String(id || ''))) return id;
    }
    return null;
  } catch {
    const m = text.match(/^(?:Created conversation|Conversation ID)\s*[:=]\s*([0-9a-f-]{36})\s*$/i);
    return m && UUID_RE.test(m[1]) ? m[1] : null;
  }
}

function getSessionFilePath(stateDir) {
  if (!stateDir) return null;
  const resolved = path.resolve(stateDir);
  // Installed HUD preview and MCP hosts must share the same local session.
  const isInstalled = ['.di-dive', '.di-drive', 'di-dive-preview', 'di-drive-preview'].includes(path.basename(resolved).toLowerCase());
  return path.join(isInstalled ? path.join(HOME, '.di-dive') : resolved, 'antigravity-session.json');
}

function readPin(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath,'utf8'));
    const id = String(raw?.conversationId || '').trim();
    return UUID_RE.test(id) ? id : null;
  } catch { return null; }
}
function loadPinnedConversationId(stateDir) {
  const filePath = getSessionFilePath(stateDir);
  if (!filePath) return null;
  const canonical = readPin(filePath);
  if (canonical) return canonical;
  // Migrate a previously active legacy or preview session only when no canonical pin exists.
  const legacy = path.join(path.resolve(stateDir), 'antigravity-session.json');
  const localLegacy = readPin(legacy);
  if (localLegacy) return localLegacy;
  const baseParent = path.basename(path.dirname(filePath)).toLowerCase();
  if (baseParent === '.di-dive' || baseParent === '.di-drive') {
    const oldDotDir = readPin(path.join(HOME, '.di-drive', 'antigravity-session.json'));
    if (oldDotDir) return oldDotDir;
    if (process.env.LOCALAPPDATA) {
      return readPin(path.join(process.env.LOCALAPPDATA, 'DI-Dive-Preview', 'antigravity-session.json'))
        || readPin(path.join(process.env.LOCALAPPDATA, 'DI-Drive-Preview', 'antigravity-session.json'));
    }
  }
  return null;
}

function savePinnedConversationId(stateDir, conversationId, title = DEFAULT_ASSISTANT_TITLE, {replaceMissing = false} = {}) {
  const filePath = getSessionFilePath(stateDir);
  const cleanId = String(conversationId || '').trim();
  if (!filePath || !UUID_RE.test(cleanId)) return false;
  const previous = readPin(filePath);
  if (previous && previous !== cleanId && !replaceMissing) return false;
  try {
    fs.mkdirSync(path.dirname(filePath), {recursive:true});
    const tmpPath = filePath + '.' + process.pid + '.' + require('node:crypto').randomUUID() + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify({conversationId:cleanId,title:String(title || DEFAULT_ASSISTANT_TITLE),updatedAt:new Date().toISOString()},null,2),'utf8');
    fs.renameSync(tmpPath,filePath);
    return true;
  } catch {return false;}
}

function claimSessionCreation(stateDir) {
  const filePath = getSessionFilePath(stateDir);
  if (!filePath) throw new Error('SESSION_STATE_REQUIRED: a persistent state directory is required.');
  const marker = filePath + '.creating';
  fs.mkdirSync(path.dirname(marker),{recursive:true});
  try { fs.writeFileSync(marker, JSON.stringify({startedAt:new Date().toISOString(),pid:process.pid}),{flag:'wx'}); }
  catch { throw new Error('SESSION_CREATION_UNCERTAIN: previous creation is not verified. Reopen the existing DI Dive session; no duplicate will be created.'); }
  return marker;
}
function clearCreationMarker(stateDir) {
  const filePath = getSessionFilePath(stateDir);
  if (filePath) {try {fs.rmSync(filePath+'.creating',{force:true});} catch {}}
}

function resolveLsEndpoint(daemon) {
  const envAddr = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || daemon?.csrfToken || '').trim();
  if (envAddr) {
    const idx = envAddr.lastIndexOf(':');
    if (idx > 0) {
      const host = envAddr.slice(0, idx).replace(/^\[|\]$/g, '');
      const port = Number(envAddr.slice(idx + 1));
      if (port > 0) return { host, port, csrf };
    }
  }
  if (daemon?.httpPort) {
    return { host: '127.0.0.1', port: Number(daemon.httpPort), csrf };
  }
  return null;
}

function callConversationService(daemon, method, body = {}, timeoutMs = 3500) {
  const ep = resolveLsEndpoint(daemon);
  if (!ep || !ep.port) {
    return Promise.resolve({ ok: false, notFound: false, error: 'no_daemon_endpoint' });
  }
  const payload = JSON.stringify(body || {});
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: ep.host,
        port: ep.port,
        path: `/product.v1.ConversationService/${method}`,
        method: 'POST',
        agent: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'Connect-Protocol-Version': '1',
          Connection: 'close',
          ...(ep.csrf ? { 'x-antigravity-csrf-token': ep.csrf } : {})
        },
        timeout: Math.max(500, Number(timeoutMs) || 3500)
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : {}; } catch (_e) {}
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ ok: true, status: res.statusCode, data: json || {} });
          } else {
            const codeStr = String(json?.code || '').toLowerCase();
            const msgStr = String(json?.message || text || '').toLowerCase();
            const notFound = res.statusCode === 404 || codeStr === 'not_found' || /not[_\s-]?found|does not exist/.test(msgStr);
            resolve({ ok: false, status: res.statusCode, notFound, error: json?.message || text || `HTTP ${res.statusCode}` });
          }
        });
      }
    );
    req.on('timeout', () => {
      try { req.destroy(); } catch (_e) {}
      resolve({ ok: false, notFound: false, error: 'timeout' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, notFound: false, error: err?.message || String(err) });
    });
    req.end(payload);
  });
}

function getConversationHealth(conversationId) {
  if (!conversationId) return null;
  try {
    const compactPath = path.join(APP_DATA_DIR, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(compactPath)) return null;
    const stat = fs.statSync(compactPath);
    const readSize = Math.min(stat.size, 16384);
    if (readSize <= 0) return { stepIndex: 0, totalTokens: 0, model: null };
    const fd = fs.openSync(compactPath, 'r');
    let tail = '';
    try {
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, stat.size - readSize);
      tail = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    const lines = tail.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(lines[i]);
        const inp = Number(parsed?.input_tokens || 0) + Number(parsed?.cache_read_tokens || 0);
        if (parsed?.step_index !== undefined || inp > 0 || parsed?.model) {
          return {
            stepIndex: Number(parsed?.step_index || 0),
            totalTokens: inp,
            model: parsed?.model ? String(parsed.model) : null
          };
        }
      } catch (_badLine) {}
    }
    return null;
  } catch (_e) {
    return null;
  }
}

function shouldRotateConversation(health, requestedModel) {
  if (!health) return false;
  if (health.totalTokens >= MAX_CONVERSATION_TOKENS) return true;
  if (health.stepIndex >= MAX_CONVERSATION_STEPS) return true;
  const req = resolveModelFlag(requestedModel);
  if (req === 'flash' && health.model && /(?:xhigh|high|neon|carbon|pro|opus|sonnet)/i.test(health.model)) {
    return true;
  }
  return false;
}

const DEFAULT_ARCHIVE_MIN_IDLE_MS = 86400000;

/**
 * Fail-closed guard preventing accidental archiving of pinned, running, canonical,
 * or recently active conversations unless `options.force === true`.
 */
function evaluateArchiveSafety(conversation, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  if (opts.force === true) {
    return { safe: true, allowed: true, blocked: false, reason: null, forced: true };
  }
  if (!conversation || typeof conversation !== 'object') {
    return { safe: false, allowed: false, blocked: true, reason: 'archive_metadata_unavailable' };
  }
  const convId = String(conversation.id || conversation.conversationId || '').trim();
  if (conversation.annotations?.pinned === true) {
    return { safe: false, allowed: false, blocked: true, reason: 'pinned_conversation_protected' };
  }
  if (conversation.state?.runState === 'RUN_STATE_RUNNING') {
    return { safe: false, allowed: false, blocked: true, reason: 'running_conversation_protected' };
  }
  if (opts.canonicalPinnedId && convId && convId === String(opts.canonicalPinnedId).trim()) {
    return { safe: false, allowed: false, blocked: true, reason: 'canonical_pinned_session_protected' };
  }
  const stateObj = conversation.state && typeof conversation.state === 'object' ? conversation.state : null;
  const rawUpdateTime =
    stateObj?.updateTime ??
    stateObj?.updatedAt ??
    stateObj?.lastModifiedTime ??
    conversation.updateTime ??
    conversation.updatedAt ??
    conversation.lastModifiedTime;

  const hasMetadataContainer = Boolean(
    stateObj ||
    conversation.updateTime !== undefined ||
    conversation.updatedAt !== undefined ||
    conversation.lastModifiedTime !== undefined
  );
  if (!hasMetadataContainer || rawUpdateTime === undefined || rawUpdateTime === null || String(rawUpdateTime).trim() === '') {
    return { safe: false, allowed: false, blocked: true, reason: 'archive_metadata_incomplete' };
  }
  const updatedMs = typeof rawUpdateTime === 'number' ? rawUpdateTime : Date.parse(String(rawUpdateTime));
  if (!Number.isFinite(updatedMs)) {
    return { safe: false, allowed: false, blocked: true, reason: 'archive_metadata_incomplete' };
  }

  const minIdleMs = opts.minIdleMs !== undefined && opts.minIdleMs !== null && Number.isFinite(Number(opts.minIdleMs)) && Number(opts.minIdleMs) >= 0
    ? Number(opts.minIdleMs)
    : DEFAULT_ARCHIVE_MIN_IDLE_MS;
  const nowMs = opts.nowMs !== undefined && Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  if ((nowMs - updatedMs) < minIdleMs) {
    return { safe: false, allowed: false, blocked: true, reason: 'recently_active_conversation_protected' };
  }
  return { safe: true, allowed: true, blocked: false, reason: null };
}

async function archiveConversation(daemon, conversationId, options = {}) {
  const cleanId = String(conversationId || '').trim();
  if (!UUID_RE.test(cleanId)) {
    return { ok: false, notFound: false, error: 'invalid_conversation_id' };
  }
  const isLegacyCallServiceFn = typeof options === 'function';
  const opts = isLegacyCallServiceFn ? {} : (options && typeof options === 'object' ? options : {});
  const callService = isLegacyCallServiceFn
    ? options
    : (typeof opts.callService === 'function' ? opts.callService : callConversationService);

  if (opts.force !== true) {
    const meta = await callService(daemon, 'GetConversation', { conversationId: cleanId }, 3500);
    if (!meta || !meta.ok) {
      return {
        ok: false,
        blocked: true,
        notFound: Boolean(meta?.notFound),
        reason: `archive_metadata_unavailable${meta?.error ? `: ${meta.error}` : ''}`
      };
    }
    const rawConv = meta.data?.conversation
      || (meta.data && (meta.data.id || meta.data.conversationId || meta.data.annotations || meta.data.state)
        ? meta.data
        : null);
    const conversation = rawConv
      ? { ...rawConv, id: rawConv.id || rawConv.conversationId || cleanId }
      : null;
    const safety = evaluateArchiveSafety(conversation, opts);
    if (safety.blocked) {
      return {
        ok: false,
        blocked: true,
        reason: safety.reason
      };
    }
  }

  return callService(
    daemon,
    'UpdateConversation',
    { conversationId: cleanId, annotations: { archived: true } },
    4000
  );
}

// Never rotate, archive, or create another session merely because it is long or slow.
async function resolveDedicatedConversationId({
  daemon, stateDir = null, preferredId = null, title = DEFAULT_ASSISTANT_TITLE,
  callService = callConversationService
} = {}) {
  const saved = loadPinnedConversationId(stateDir);
  const candidate = saved || (UUID_RE.test(String(preferredId || '')) ? preferredId : null);
  let missing = false;
  if (candidate) {
    const check = await callService(daemon,'GetConversation',{conversationId:candidate},2500);
    if (check.ok && !check.data?.conversation?.annotations?.archived && !check.data?.annotations?.archived) {
      if (stateDir && !savePinnedConversationId(stateDir,candidate,title)) throw new Error('SESSION_PIN_FAILED: cannot persist the current session.');
      clearCreationMarker(stateDir);
      return candidate;
    }
    if (!check.ok && !check.notFound) return candidate; // No new chat on timeout/network failure.
    missing = true;
  }
  const targetTitle = String(title || DEFAULT_ASSISTANT_TITLE).trim().toLowerCase();
  let pageToken = '', matches = [], seen = new Set();
  do {
    const listed = await callService(daemon,'ListConversations',{pageSize:100,includeArchived:false,...(pageToken?{pageToken}:{})},3000);
    if (!listed.ok || !Array.isArray(listed.data?.conversations)) {
      throw new Error('SESSION_DISCOVERY_UNAVAILABLE: existing conversations could not be verified; no new chat created.');
    }
    for (const c of listed.data.conversations) {
      const t = String(c?.annotations?.title || c?.title || '').trim().toLowerCase();
      if ((t===targetTitle || LEGACY_ASSISTANT_TITLES.has(t)) && !c?.annotations?.archived &&
          UUID_RE.test(String(c?.id || c?.conversationId || ''))) matches.push({...c,id:c.id || c.conversationId});
    }
    pageToken = String(listed.data.nextPageToken || '');
    if (pageToken && seen.has(pageToken)) throw new Error('SESSION_DISCOVERY_UNAVAILABLE: repeated page cursor.');
    seen.add(pageToken);
  } while (pageToken);
  if (matches.length) {
    matches.sort((a,b)=>(Number(Boolean(b?.annotations?.pinned))-Number(Boolean(a?.annotations?.pinned))) ||
      String(b?.state?.updateTime || '').localeCompare(String(a?.state?.updateTime || '')));
    const id = matches[0].id;
    if (stateDir && !savePinnedConversationId(stateDir,id,title,{replaceMissing:missing})) throw new Error('SESSION_PIN_FAILED: cannot persist existing session.');
    clearCreationMarker(stateDir);
    return id;
  }
  if (candidate) throw new Error('SESSION_MISSING: the pinned session is unavailable. No replacement was created.');
  return null; // Only confirmed absence permits the one-time creation claim.
}

/**
 * Best-effort high-priority STOP signal delivered into the active Antigravity conversation
 * when the user presses Kill Switch / OFF or Stop. Never creates a new conversation.
 */
function sendEmergencyStopToAntigravity({ conversationId = null, stateDir = null, reason = 'user_kill_switch' } = {}) {
  try {
    const targetId =
      (conversationId && UUID_RE.test(String(conversationId).trim()) ? String(conversationId).trim() : null) ||
      loadPinnedConversationId(stateDir);
    if (!targetId) return false;
    const info = detectAntigravity();
    const daemon = findActiveDaemon();
    if (!info?.languageServer || (!daemon && !process.env.ANTIGRAVITY_LS_ADDRESS)) return false;

    const env = buildCleanAgentApiEnv(daemon);

    const stopMsg =
      `[DI DRIVE HARD KILL SWITCH OFF — ${String(reason || 'user_kill_switch')}] ` +
      'STOP IMMEDIATELY. The user turned DI Drive OFF. Abort any in-progress task right now. ' +
      'Do NOT call any further desktop_* or chrome_* tools. Reply only: Stopped.';

    const child = spawn(info.languageServer, ['agentapi', 'send-message', targetId, stopMsg], {
      env,
      windowsHide: true,
      stdio: 'ignore'
    });
    const killTimer = setTimeout(() => {
      try { child.kill(); } catch (_e) {}
    }, 4500);
    killTimer.unref?.();
    child.unref?.();
    return true;
  } catch (_e) {
    return false;
  }
}

/**
 * Dispatches a prompt to the running Google Antigravity IDE (`agentapi`) using the user's
 * active Antigravity subscription, strictly pinned to ONE single dedicated conversation.
 * NEVER spawns duplicate chats on transient errors, busy runs, or user cancellations.
 */
async function sendToAntigravity({
  prompt,
  conversationId = null,
  stateDir = null,
  title = DEFAULT_ASSISTANT_TITLE,
  model = null,
  autonomyMode = null,
  allowDangerousSkipPermissions = false,
  onChunk = null,
  onDispatched = null,
  timeoutMs = 120000,
  signal = null,
  callService = callConversationService
} = {}) {
  const info = detectAntigravity();
  if (!info.languageServer && !info.agyExecutable) {
    throw new Error('Antigravity language_server / agy binary not found. Please launch Google Antigravity.');
  }
  const daemon = findActiveDaemon();
  if (!daemon && !process.env.ANTIGRAVITY_LS_ADDRESS && !info.agyExecutable) {
    throw new Error('Google Antigravity IDE is not currently running (no active daemon found).');
  }

  let resolvedId = (daemon || process.env.ANTIGRAVITY_LS_ADDRESS)
    ? await resolveDedicatedConversationId({ daemon, stateDir, preferredId: conversationId, title, callService })
    : (conversationId || loadPinnedConversationId(stateDir));
  signal?.throwIfAborted();
  if (!resolvedId && (daemon || process.env.ANTIGRAVITY_LS_ADDRESS)) {
    claimSessionCreation(stateDir);
    if (daemon || process.env.ANTIGRAVITY_LS_ADDRESS) {
      try {
        const created = await callService(
          daemon,
          'CreateConversation',
          {
            title: title || DEFAULT_ASSISTANT_TITLE,
            model: resolveModelFlag(model) || 'flash',
            tags: ['di-dive-assistant']
          },
          4000
        );
        const createdId = String(created?.data?.conversation?.id || created?.data?.id || '').trim();
        if (created?.ok && UUID_RE.test(createdId)) {
          if (stateDir && !savePinnedConversationId(stateDir, createdId, title)) {
            throw new Error('SESSION_PIN_FAILED: cannot persist conversation ID.');
          }
          clearCreationMarker(stateDir);
          resolvedId = createdId;
        }
      } catch (createErr) {
        if (/^SESSION_PIN_FAILED:/i.test(String(createErr?.message || ''))) {
          throw createErr;
        }
      }
    }
  }
  const res = await dispatchOnce({
    info, daemon, prompt, conversationId: resolvedId, title, model, autonomyMode, allowDangerousSkipPermissions, onChunk, onDispatched, timeoutMs, signal,
    onConversationId: (id) => {
      if (stateDir && !savePinnedConversationId(stateDir, id, title)) throw new Error('SESSION_PIN_FAILED: cannot persist conversation ID.');
      clearCreationMarker(stateDir);
    }
  });
  return res;
}

module.exports = {
  detectAntigravity,
  findActiveDaemon,
  resolveModelFlag,
  CALLER_SCOPED_ENV_KEYS,
  buildCleanAgentApiEnv,
  loadPinnedConversationId,
  savePinnedConversationId,
  parseCreatedConversationId,
  claimSessionCreation,
  clearCreationMarker,
  callConversationService,
  evaluateArchiveSafety,
  archiveConversation,
  resolveDedicatedConversationId,
  getConversationHealth,
  shouldRotateConversation,
  MAX_CONVERSATION_TOKENS,
  MAX_CONVERSATION_STEPS,
  sendEmergencyStopToAntigravity,
  sendToAntigravity,
  dispatchViaAgyStream,
  buildAgyStreamArgs,
  DEFAULT_ASSISTANT_TITLE,
  GEMINI_DIR,
  APP_DATA_DIR,
  CONFIG_DIR
};

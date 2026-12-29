'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { redactSecrets } = require('../security');
const {
  resolveCanonicalStateDir,
  loadPinnedHostSessionId,
  savePinnedHostSessionId
} = require('./session-store');

const HOME = os.homedir();
const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const HOST_ID = 'claude';
const HOST_LABEL = 'Claude Code';
const CHROME_PORT = 17410;

let _cachedExe = null;
let _cachedVersion = null;
let _activeChildren = new Set();

function findClaudeExecutable() {
  if (process.env.CLAUDE_CLI_PATH && fs.existsSync(process.env.CLAUDE_CLI_PATH)) {
    return process.env.CLAUDE_CLI_PATH;
  }
  if (_cachedExe && fs.existsSync(_cachedExe)) return _cachedExe;
  const candidates = process.platform === 'win32'
    ? [
        path.join(HOME, '.local', 'bin', 'claude.exe'),
        path.join(process.env.APPDATA || '', 'npm', 'claude.cmd'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'claude-code', 'claude.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'AnthropicClaude', 'claude.exe')
      ]
    : [path.join(HOME, '.local', 'bin', 'claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude'];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      _cachedExe = c;
      return c;
    }
  }
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, ['claude'], { encoding: 'utf8', windowsHide: true, timeout: 2000 })
      .trim()
      .split(/\r?\n/)[0];
    if (out && fs.existsSync(out)) {
      _cachedExe = out;
      return out;
    }
  } catch (_e) {}
  return null;
}

function readClaudeVersionCached(exe) {
  if (!exe) return null;
  if (_cachedVersion) return _cachedVersion;
  try {
    _cachedVersion = execFileSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 2500 }).trim();
    return _cachedVersion;
  } catch (_e) {
    return null;
  }
}

function hasClaudeLocalAuth() {
  try {
    if (!fs.existsSync(CLAUDE_HOME)) return false;
    for (const f of ['.credentials.json', 'credentials.json', 'settings.json', 'config.json', 'projects']) {
      if (fs.existsSync(path.join(CLAUDE_HOME, f))) return true;
    }
    return fs.readdirSync(CLAUDE_HOME).length > 0;
  } catch (_e) {
    return false;
  }
}

function detect({ stateDir = null, probeVersion = false } = {}) {
  const exe = findClaudeExecutable();
  const authReady = hasClaudeLocalAuth();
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
    version: probeVersion ? readClaudeVersionCached(exe) : (_cachedVersion || null),
    executable: exe,
    pinnedSessionId
  };
}

function buildMcpConfigFile(stateDir) {
  const baseDir = path.join(resolveCanonicalStateDir(stateDir), 'tmp');
  fs.mkdirSync(baseDir, { recursive: true });
  const diDiveMcp = path.resolve(__dirname, '..', 'mcp-server.js');
  const claudeChromeCandidates = [
    process.env.CLAUDE_CHROME_MCP_PATH,
    path.resolve(__dirname, '..', '..', '..', 'claude code chrome extension', 'bridge', 'mcp-server.js'),
    path.resolve(__dirname, '..', '..', '..', '..', 'claude code chrome extension', 'bridge', 'mcp-server.js')
  ].filter(Boolean);
  const claudeChromeMcp = claudeChromeCandidates.find((p) => fs.existsSync(p)) || null;
  const mcpServers = {
    'di-drive': {
      command: process.execPath,
      args: [diDiveMcp]
    }
  };
  if (claudeChromeMcp) {
    mcpServers['claude-chrome'] = {
      command: process.execPath,
      args: [claudeChromeMcp]
    };
  }
  const cfgPath = path.join(baseDir, `claude-mcp-${process.pid}.json`);
  fs.writeFileSync(cfgPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');
  return cfgPath;
}

function dispatch({
  prompt,
  stateDir = null,
  conversationId = null,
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
    const exe = findClaudeExecutable();
    if (!exe) {
      reject(new Error('Claude Code CLI (~/.local/bin/claude.exe) not found.'));
      return;
    }
    const pinned = conversationId || (stateDir ? loadPinnedHostSessionId(stateDir, HOST_ID) : null);
    const mcpCfgPath = buildMcpConfigFile(stateDir);

    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--dangerously-skip-permissions',
      '--mcp-config', mcpCfgPath
    ];
    if (pinned) args.push('--resume', pinned);
    if (model && /^claude-/i.test(String(model))) args.push('--model', String(model));

    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // Force zero-key local Claude subscription OAuth (~/.claude)

    const child = spawn(exe, args, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: exe.toLowerCase().endsWith('.cmd')
    });
    _activeChildren.add(child);
    try { onDispatched?.({ transport: 'claude_stream_json', pid: child.pid }); } catch (_e) {}
    onChunk?.('Claude Code reasoning...');

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        try { child.kill(); } catch (_e) {}
        finish(new Error('Claude Code turn timed out.'));
      }
    }, Math.max(5000, Number(timeoutMs) || 120000));
    timer.unref?.();

    const onAbort = () => {
      try { child.kill(); } catch (_e) {}
      finish(new Error('Cancelled by user.'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    let stdoutBuf = '';
    let stderrBuf = '';
    let finalText = '';
    let sessionId = pinned || null;

    function finish(err, val) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      _activeChildren.delete(child);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(val);
    }

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.session_id) sessionId = ev.session_id;
          if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
            for (const c of ev.message.content) {
              if (c.type === 'tool_use' && c.name) {
                onChunk?.(`Running ${c.name}...`);
              } else if (c.type === 'text' && c.text) {
                finalText = c.text;
              }
            }
          } else if (ev.type === 'result' && typeof ev.result === 'string' && ev.result.trim()) {
            finalText = ev.result.trim();
          }
        } catch (_e) {}
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-1200);
    });
    child.on('error', (err) => finish(new Error(redactSecrets(err.message))));
    child.on('close', (code) => {
      if (signal?.aborted) {
        finish(new Error('Cancelled by user.'));
        return;
      }
      if (sessionId && stateDir && !pinned) {
        savePinnedHostSessionId(stateDir, HOST_ID, sessionId);
      }
      if (code !== 0 && !finalText) {
        finish(new Error(redactSecrets(stderrBuf.trim() || `Claude Code exited with code ${code}`)));
        return;
      }
      finish(null, {
        ok: true,
        host: HOST_ID,
        hostLabel: HOST_LABEL,
        supportsAudioInput: false,
        output: String(finalText || 'Completed.').trim(),
        conversationId: sessionId
      });
    });

    try {
      const msg = JSON.stringify({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: String(prompt || '') }] }
      });
      child.stdin.write(msg + '\n');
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
  detect,
  dispatch,
  sendEmergencyStop
};

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { redactSecrets, normalizeAutonomyModeFailClosed } = require('../security');
const {
  resolveCanonicalStateDir,
  loadPinnedHostSessionId,
  savePinnedHostSessionId
} = require('./session-store');

const HOME = os.homedir();
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh');
const HOST_ID = 'deepseek';
const HOST_LABEL = 'DeepSeek';
const CHROME_PORT = 17390;

let _activeChildren = new Set();

function candidateInstallDirs() {
  const dirs = [];
  if (process.env.DEEPSEEK_HARNESS_DIR) {
    dirs.push(path.resolve(process.env.DEEPSEEK_HARNESS_DIR));
  }
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
    const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const scanRoots = [path.join(local, 'Programs'), local, progFiles];
    dirs.push(
      path.join(local, 'Programs', 'DeepSeek Harness'),
      path.join(local, 'Programs', 'deepseek-harness'),
      path.join(progFiles, 'DeepSeek Harness')
    );
    // Dynamically match any DeepSeek versioned install folder (e.g. "DeepSeek Harness v2", "DeepSeek Desktop", etc.)
    for (const root of scanRoots) {
      try {
        if (!fs.existsSync(root)) continue;
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory() && /deepseek/i.test(entry.name)) {
            dirs.push(path.join(root, entry.name));
          }
        }
      } catch (_e) {}
    }
    return [...new Set(dirs)];
  }
  if (process.platform === 'darwin') {
    return [...dirs, '/Applications/DeepSeek Harness.app', path.join(HOME, 'Applications', 'DeepSeek Harness.app')];
  }
  return [...dirs, '/opt/deepseek-harness', '/usr/share/deepseek-harness', path.join(HOME, '.local', 'share', 'deepseek-harness')];
}

function findDeepSeekRuntime() {
  for (const installDir of candidateInstallDirs()) {
    if (!fs.existsSync(installDir)) continue;
    let exe = null;
    let asar = null;
    if (process.platform === 'win32') {
      exe = path.join(installDir, 'DeepSeek Harness.exe');
      if (!fs.existsSync(exe)) {
        try {
          const matchExe = fs.readdirSync(installDir).find((f) => /deepseek.*\.exe$/i.test(f));
          if (matchExe) exe = path.join(installDir, matchExe);
        } catch (_e) {}
      }
      asar = path.join(installDir, 'resources', 'app.asar');
    } else if (process.platform === 'darwin') {
      exe = path.join(installDir, 'Contents', 'MacOS', 'DeepSeek Harness');
      asar = path.join(installDir, 'Contents', 'Resources', 'app.asar');
    } else {
      exe = path.join(installDir, 'deepseek-harness');
      asar = path.join(installDir, 'resources', 'app.asar');
    }
    if (!exe || !fs.existsSync(exe)) continue;
    const cliJs = asar
      ? path.join(asar, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
      : null;
    let version = null;
    try {
      const verFile = path.join(installDir, 'version');
      if (fs.existsSync(verFile)) version = fs.readFileSync(verFile, 'utf8').trim();
    } catch (_e) {}
    return {
      installDir,
      exe,
      cliJs: asar && fs.existsSync(asar) ? cliJs : null,
      version
    };
  }
  return { installDir: null, exe: null, cliJs: null, version: null };
}

function listRecentSessionsSorted() {
  try {
    const sessDir = path.join(DSH_HOME, 'storages', 'session_projcache', 'sessions');
    if (!fs.existsSync(sessDir)) return [];
    return fs
      .readdirSync(sessDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ id: f.replace(/\.json$/, ''), mtime: fs.statSync(path.join(sessDir, f)).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime)
      .map((x) => x.id);
  } catch (_e) {
    return [];
  }
}

function detect({ stateDir = null } = {}) {
  const rt = findDeepSeekRuntime();
  const dshHomeExists = fs.existsSync(DSH_HOME);
  const ready = Boolean(rt.exe && rt.cliJs && dshHomeExists);
  const pinnedSessionId = stateDir ? loadPinnedHostSessionId(stateDir, HOST_ID) : null;
  return {
    id: HOST_ID,
    label: HOST_LABEL,
    supportsAudioInput: false,
    zeroApiKey: true,
    chromePort: CHROME_PORT,
    installed: Boolean(rt.installDir || dshHomeExists),
    running: ready,
    ready,
    version: rt.version,
    executable: rt.exe,
    cliJs: rt.cliJs,
    pinnedSessionId
  };
}

function normalizeAutonomyMode(mode) {
  // Fail closed to read_only whenever mode is missing, empty, non-string, or unrecognized!
  return normalizeAutonomyModeFailClosed(mode, 'read_only');
}

function buildDeepSeekExecArgs({
  cliJs,
  patchFile,
  pinned = null,
  autonomyMode,
  allowDangerousSkipPermissions = false,
  env = process.env
} = {}) {
  const mode = normalizeAutonomyMode(autonomyMode);
  const explicitSkip =
    allowDangerousSkipPermissions === true ||
    String(env?.DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS || '').trim() === '1' ||
    String(env?.DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS || '').trim().toLowerCase() === 'true';
  // Asking for approval ('ask') is the default across all modes; 'never' requires explicit opt-in.
  const approval = mode === 'auto' && explicitSkip ? 'never' : 'ask';
  const args = [
    '--expose-internals',
    cliJs,
    '--profile', 'headless',
    '--patch', patchFile,
    '--approval-policy', approval
  ];
  if (pinned) args.push('--session-id', pinned);
  args.push('-');
  return args;
}

function buildHeadlessOverlayPatch(stateDir, { autonomyMode, hubPort = null } = {}) {
  const mode = normalizeAutonomyMode(autonomyMode);
  const lines = [];
  const desktopPatchPath = path.join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml');
  let hasDiDriveMcp = false;
  let hasChromeMcp = false;

  if (fs.existsSync(desktopPatchPath)) {
    const raw = fs.readFileSync(desktopPatchPath, 'utf8');
    for (const block of raw.split(/\n(?=- )/)) {
      if (/id:\s*ui-/.test(block)) continue;
      if (/mcp-di-dive|mcp-di-drive|serverName:\s*di-d(?:iv|riv)e/.test(block)) hasDiDriveMcp = true;
      if (/mcp-deepseek-chrome/.test(block)) hasChromeMcp = true;
      if (block.trim() && !block.trim().startsWith('#')) lines.push(block.trimEnd());
    }
  }

  const platformStr = ['darwin', 'win32'].includes(process.platform) ? process.platform : 'null';
  lines.push(
    '- id: credentials',
    '  disabled: false',
    '- id: deepseek-account',
    '  disabled: false',
    '  config:',
    `    desktopPlatform: ${platformStr}`,
    '- id: authorization',
    '  disabled: false'
  );

  const diDiveMcp = path.resolve(__dirname, '..', 'mcp-server.js');
  if (!hasDiDriveMcp) {
    lines.push(
      '- insert:',
      '    - id: mcp-di-dive',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: di-dive',
      '        transport: stdio',
      `        command: ${JSON.stringify(process.execPath)}`,
      '        args:',
      `          - ${JSON.stringify(diDiveMcp)}`,
      '        env:',
      `          DI_DIVE_AUTONOMY_MODE: ${JSON.stringify(mode)}`
    );
    if (Number(hubPort) > 0) {
      lines.push(`          DI_DIVE_PORT: ${JSON.stringify(String(Number(hubPort)))}`);
    }
    if (stateDir) {
      lines.push(`          DI_DIVE_STATE_DIR: ${JSON.stringify(resolveCanonicalStateDir(stateDir))}`);
    }
  }

  const dshChromeCandidates = [
    process.env.DEEPSEEK_CHROME_MCP_PATH,
    path.resolve(__dirname, '..', '..', '..', 'deepseek harness chrome extension', 'bridge', 'mcp-server.js'),
    path.resolve(__dirname, '..', '..', '..', '..', 'deepseek harness chrome extension', 'bridge', 'mcp-server.js')
  ].filter(Boolean);
  const dshChromeMcp = dshChromeCandidates.find((p) => fs.existsSync(p)) || null;
  if (!hasChromeMcp && dshChromeMcp) {
    lines.push(
      '- insert:',
      '    - id: mcp-deepseek-chrome',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: chrome',
      '        transport: stdio',
      `        command: ${JSON.stringify(process.execPath)}`,
      '        args:',
      `          - ${JSON.stringify(dshChromeMcp)}`
    );
  }

  const tmpDir = path.join(resolveCanonicalStateDir(stateDir), 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const patchFile = path.join(tmpDir, `dsh-overlay-${process.pid}-${Date.now()}.yml`);
  fs.writeFileSync(patchFile, `${lines.join('\n')}\n`, 'utf8');
  return patchFile;
}

function dispatch({
  prompt,
  stateDir = null,
  conversationId = null,
  autonomyMode,
  allowDangerousSkipPermissions = false,
  hubPort = null,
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
    const rt = findDeepSeekRuntime();
    if (!rt.exe || !rt.cliJs) {
      reject(new Error('DeepSeek Harness Desktop executable not found.'));
      return;
    }
    const mode = normalizeAutonomyMode(autonomyMode);
    const pinned = conversationId || (stateDir ? loadPinnedHostSessionId(stateDir, HOST_ID) : null);
    const beforeSessions = new Set(listRecentSessionsSorted());
    const patchFile = buildHeadlessOverlayPatch(stateDir, { autonomyMode: mode, hubPort });
    const args = buildDeepSeekExecArgs({ cliJs: rt.cliJs, patchFile, pinned, autonomyMode: mode, allowDangerousSkipPermissions });
    if (args[args.indexOf('--approval-policy') + 1] === 'never') {
      process.stderr.write(
        '[di-dive][WARNING] Explicit dangerous opt-in active (DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS=1): launching DeepSeek Harness with --approval-policy never.\n'
      );
    }

    const childEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DI_DIVE_AUTONOMY_MODE: mode
    };
    if (Number(hubPort) > 0) childEnv.DI_DIVE_PORT = String(Number(hubPort));
    if (stateDir) childEnv.DI_DIVE_STATE_DIR = resolveCanonicalStateDir(stateDir);

    const child = spawn(rt.exe, args, {
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    _activeChildren.add(child);
    try { onDispatched?.({ transport: 'deepseek_headless', pid: child.pid }); } catch (_e) {}
    onChunk?.('DeepSeek Harness reasoning...');

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        try { child.kill(); } catch (_e) {}
        finish(new Error('DeepSeek Harness turn timed out.'));
      }
    }, Math.max(5000, Number(timeoutMs) || 120000));
    timer.unref?.();

    const onAbort = () => {
      try { child.kill(); } catch (_e) {}
      finish(new Error('Cancelled by user.'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    let stdout = '';
    let stderr = '';

    function finish(err, val) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      _activeChildren.delete(child);
      if (signal) signal.removeEventListener('abort', onAbort);
      try { fs.unlinkSync(patchFile); } catch (_e) {}
      if (err) reject(err);
      else resolve(val);
    }

    child.stdout.on('data', (d) => {
      const chunk = d.toString('utf8');
      stdout += chunk;
      const tail = chunk.trim().slice(-90);
      if (tail) onChunk?.(tail);
    });
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString('utf8')).slice(-1200);
    });
    child.on('error', (err) => finish(new Error(redactSecrets(err.message))));
    child.on('close', (code) => {
      if (signal?.aborted) {
        finish(new Error('Cancelled by user.'));
        return;
      }
      if (code === 0) {
        let resolvedSessionId = pinned || null;
        if (!resolvedSessionId) {
          const newlyCreated = listRecentSessionsSorted().filter((id) => !beforeSessions.has(id));
          if (newlyCreated.length > 0) resolvedSessionId = newlyCreated[newlyCreated.length - 1];
        }
        if (resolvedSessionId && stateDir && !pinned) {
          savePinnedHostSessionId(stateDir, HOST_ID, resolvedSessionId);
        }
        const trimmedOut = stdout.trim();
        if (!trimmedOut) {
          finish(null, {
            ok: false,
            status: 'unverified',
            outcome: 'unverified',
            host: HOST_ID,
            hostLabel: HOST_LABEL,
            supportsAudioInput: false,
            output: '',
            error: 'DeepSeek Harness exited without output or execution receipt.',
            conversationId: resolvedSessionId,
            executionReceipt: {
              accepted: true,
              hostAcknowledged: true,
              executionStarted: false,
              actionCount: 0,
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
          output: trimmedOut,
          conversationId: resolvedSessionId,
          executionReceipt: {
            accepted: true,
            hostAcknowledged: true,
            executionStarted: true,
            actionCount: 0,
            verifiedActionCount: 0,
            status: 'verified'
          }
        });
      } else {
        finish(new Error(redactSecrets(stderr.trim() || stdout.trim() || `DeepSeek Harness exited with code ${code}`)));
      }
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
  buildDeepSeekExecArgs,
  detect,
  dispatch,
  sendEmergencyStop
};

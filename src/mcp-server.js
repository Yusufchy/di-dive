#!/usr/bin/env node
/**
 * DI Dive MCP 2025-11-25 Server & CLI Entrypoint (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Subcommands:
 *   di-dive install [--dry-run] [--skip-build]
 *   di-dive uninstall [--dry-run]
 *   di-dive doctor
 *   di-dive build-native [--force]
 *   di-dive hud [--port=17420]
 *   di-dive voice
 *   di-dive [--toolsets=all|core,uia,...]   (default: MCP 2025-11-25 stdio JSON-RPC server)
 *
 * IMPORTANT: In default MCP stdio mode, stdout is strictly reserved for JSON-RPC 2.0 messages.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

const subcmd = process.argv[2];

// Legacy bin alias deprecation notice (kept for two releases)
try {
  const invokedBin = path.basename(String(process.argv[1] || '')).toLowerCase();
  if (invokedBin === 'di-drive' || invokedBin === 'di-drive.cmd' || invokedBin === 'di-drive.ps1') {
    process.stderr.write('[di-dive] DEPRECATION: The "di-drive" CLI alias is deprecated (kept for two releases); use "di-dive" instead.\n');
  }
} catch (_e) {}

async function checkRunningHubCompatibility(targetPort, {
  host = null,
  expectedVersion = null,
  timeoutMs = 700,
  fetchImpl = globalThis.fetch
} = {}) {
  const { HUB_HOST, HUB_PORT, SERVICE_NAME, isKnownServiceName, readPackageVersion } = require('./config');
  const resolvedHost = host || HUB_HOST;
  const resolvedPort = Number(targetPort) || HUB_PORT;
  const localVersion = String(expectedVersion || readPackageVersion()).trim();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(150, Number(timeoutMs) || 700));
  timer.unref?.();
  try {
    const r = await fetchImpl(`http://${resolvedHost}:${resolvedPort}/health`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', Connection: 'close' }
    });
    if (!r || !r.ok) {
      try {
        await r?.body?.cancel?.();
      } catch (_e) {}
      return {
        running: false,
        compatible: false,
        runningVersion: null,
        expectedVersion: localVersion,
        restartRequired: false,
        health: null
      };
    }
    const data = await r.json();
    if (!data || !data.ok || !isKnownServiceName(data.service)) {
      return {
        running: false,
        compatible: false,
        runningVersion: null,
        expectedVersion: localVersion,
        restartRequired: false,
        health: null
      };
    }
    const runningService = String(data.service || '').trim();
    const mixedServiceName = runningService !== SERVICE_NAME;
    const runningVersion = typeof data.version === 'string' && data.version.trim() ? data.version.trim() : null;
    const compatible = Boolean(
      !mixedServiceName &&
      runningVersion &&
      runningVersion === localVersion &&
      data.runtimeCompatible !== false &&
      data.restartRequired !== true
    );
    return {
      running: true,
      compatible,
      mixedServiceName,
      runningService,
      expectedService: SERVICE_NAME,
      runningVersion,
      expectedVersion: localVersion,
      restartRequired: !compatible,
      health: data
    };
  } catch (_e) {
    return {
      running: false,
      compatible: false,
      runningVersion: null,
      expectedVersion: localVersion,
      restartRequired: false,
      health: null
    };
  } finally {
    clearTimeout(timer);
  }
}

async function isHealthyHubRunning(targetPort, opts = {}) {
  const status = await checkRunningHubCompatibility(targetPort, opts);
  if (!status.running) return null;
  if (!status.compatible) {
    process.stderr.write(
      `[di-dive] WARNING: Running hub on port ${targetPort} is ${status.runningService || 'unknown'} v${status.runningVersion || 'unknown'}, ` +
      `expected ${status.expectedService || 'di-dive'} v${status.expectedVersion} (restartRequired=true). Restart the running hub before continuing.\n`
    );
    return null;
  }
  return status.health;
}

function listNativeDaemonsReadOnly({ hubNativePid = null } = {}) {
  const result = {
    platform: process.platform,
    count: 0,
    hubNativePid: hubNativePid ? Number(hubNativePid) : null,
    staleCount: 0,
    daemons: []
  };
  try {
    if (process.platform === 'win32') {
      const psCmd =
        "Get-CimInstance Win32_Process -Filter \"Name='di-dive-native.exe' OR Name='di-drive-native.exe'\" | " +
        "Select-Object ProcessId,ParentProcessId,Name,@{N='StartedAt';E={$_.CreationDate.ToString('o')}} | ConvertTo-Json -Compress";
      const raw = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psCmd],
        { encoding: 'utf8', windowsHide: true, timeout: 4000 }
      ).trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const r of rows) {
          if (!r || !Number.isFinite(Number(r.ProcessId))) continue;
          const pid = Number(r.ProcessId);
          const procName = String(r.Name || 'di-dive-native.exe');
          result.daemons.push({
            pid,
            parentPid: Number(r.ParentProcessId) || null,
            name: procName,
            isLegacyBinary: procName.toLowerCase() === 'di-drive-native.exe',
            startedAt: r.StartedAt || null,
            isSharedHubNative: Boolean(result.hubNativePid && pid === result.hubNativePid)
          });
        }
      }
    } else if (process.platform === 'darwin') {
      const raw = execFileSync('pgrep', ['-fl', 'di-d(iv|riv)e-macos'], { encoding: 'utf8', timeout: 2500 }).trim();
      for (const line of raw.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+/);
        if (!m) continue;
        const pid = Number(m[1]);
        result.daemons.push({
          pid,
          parentPid: null,
          isLegacyBinary: /di-drive-macos/i.test(line),
          startedAt: null,
          isSharedHubNative: Boolean(result.hubNativePid && pid === result.hubNativePid)
        });
      }
    }
  } catch (_e) {}
  result.count = result.daemons.length;
  result.staleCount = result.hubNativePid
    ? result.daemons.filter((d) => !d.isSharedHubNative).length
    : Math.max(0, result.count - 1);
  return result;
}

function pruneStaleNativeDaemons({ keepPids = [], dryRun = false, snapshot = null } = {}) {
  const keepSet = new Set(
    (Array.isArray(keepPids) ? keepPids : [keepPids])
      .map((p) => Number(p))
      .filter((p) => Number.isFinite(p) && p > 0)
  );
  const snap = snapshot && Array.isArray(snapshot.daemons)
    ? snapshot
    : listNativeDaemonsReadOnly({ hubNativePid: [...keepSet][0] || null });
  const targets = snap.daemons.filter((d) => !keepSet.has(d.pid));
  const killed = [];
  const failed = [];
  for (const t of targets) {
    if (dryRun) {
      killed.push({ pid: t.pid, parentPid: t.parentPid, dryRun: true });
      continue;
    }
    try {
      process.kill(t.pid);
      killed.push({ pid: t.pid, parentPid: t.parentPid, dryRun: false });
    } catch (err) {
      failed.push({ pid: t.pid, error: err?.message || String(err) });
    }
  }
  return {
    ok: failed.length === 0,
    dryRun: Boolean(dryRun),
    beforeCount: Number.isFinite(Number(snap.count)) ? Number(snap.count) : snap.daemons.length,
    keepPids: [...keepSet],
    prunedCount: killed.length,
    killed,
    failed
  };
}

async function runDoctorReadOnly({
  stateDir = null,
  hubHost = null,
  hubPort = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const { SERVICE_NAME, VERSION, STATE_DIR, HUB_HOST, HUB_PORT, hasHubToken } = require('./config');
  const { TOOLS } = require('./tools');
  const { OUT_EXE } = require('../native/windows/build');
  const { probeChromeHubs, sanitizeChromeFederationReport } = require('./chrome-federation');
  const { listHostConnectorStatuses } = require('../scripts/install');

  const resolvedStateDir = stateDir ? path.resolve(stateDir) : STATE_DIR;
  const resolvedHost = hubHost || HUB_HOST;
  const resolvedPort = Number(hubPort) || HUB_PORT;

  const hubCompatibility = await checkRunningHubCompatibility(resolvedPort, {
    host: resolvedHost,
    timeoutMs: 800,
    fetchImpl
  });
  const liveHubHealth = hubCompatibility.running && hubCompatibility.health ? hubCompatibility.health : 'offline';

  const chromeFederation = sanitizeChromeFederationReport(await probeChromeHubs({ timeoutMs: 600, fetchImpl }));
  // STRICTLY READ-ONLY: NEVER calls getHubToken() and NEVER creates directories or new tokens!
  const tokenReady = hasHubToken(resolvedStateDir);

  let visionAvailable = false;
  let voiceAvailable = false;
  try {
    require('./vision-fallback');
    visionAvailable = true;
  } catch (_e) {}
  try {
    require('./voice-live');
    voiceAvailable = true;
  } catch (_e) {}

  const clientConnectors = listHostConnectorStatuses();
  const hubNativePid = liveHubHealth && typeof liveHubHealth === 'object' ? (liveHubHealth.nativePid || null) : null;
  const nativeDaemons = listNativeDaemonsReadOnly({ hubNativePid });

  return {
    service: SERVICE_NAME,
    version: VERSION,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    stateDir: resolvedStateDir,
    readOnlyCheck: true,
    tokenReady,
    hubPort: resolvedPort,
    hudUrl: `http://${resolvedHost}:${resolvedPort}/hud`,
    toolCount: TOOLS.length,
    sharedHubProxyEligible: Boolean(hubCompatibility.running && hubCompatibility.compatible && tokenReady),
    nativeDaemons,
    nativeBinary: {
      path: OUT_EXE,
      built: fs.existsSync(OUT_EXE)
    },
    modules: {
      visionFallback: visionAvailable,
      voiceLive: voiceAvailable,
      geminiApiKeyConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)
    },
    liveHubHealth,
    hubCompatibility: {
      running: hubCompatibility.running,
      compatible: hubCompatibility.compatible,
      runningVersion: hubCompatibility.runningVersion,
      expectedVersion: hubCompatibility.expectedVersion,
      restartRequired: hubCompatibility.restartRequired
    },
    clientConnectors,
    chromeFederation: {
      onlineCount: chromeFederation.onlineCount,
      recommendedHub: chromeFederation.recommendedHub
        ? {
            id: chromeFederation.recommendedHub.id,
            port: chromeFederation.recommendedHub.port,
            extensionConnected: chromeFederation.recommendedHub.extensionConnected
          }
        : null,
      hubs: chromeFederation.hubs.map((h) => ({
        id: h.id,
        port: h.port,
        online: h.online,
        extensionConnected: h.extensionConnected,
        tokenConfigured: Boolean(h.tokenConfigured)
      }))
    }
  };
}

module.exports = {
  checkRunningHubCompatibility,
  isHealthyHubRunning,
  runDoctorReadOnly,
  listNativeDaemonsReadOnly,
  pruneStaleNativeDaemons
};

function parseArgValue(flagName, defaultValue = null) {
  const eqPrefix = `--${flagName}=`;
  const direct = process.argv.find((a) => a.startsWith(eqPrefix));
  if (direct) return direct.slice(eqPrefix.length);
  const idx = process.argv.indexOf(`--${flagName}`);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return defaultValue;
}

if (require.main !== module) {
  return;
}

if (subcmd === 'install' || subcmd === 'uninstall') {
  const scriptPath = path.resolve(__dirname, '..', 'scripts', `${subcmd}.js`);
  execFileSync(process.execPath, [scriptPath, ...process.argv.slice(3)], { stdio: 'inherit' });
  process.exit(0);
}

if (subcmd === 'build-native') {
  const { ensureNativeBuilt } = require('../native/windows/build');
  const force = process.argv.includes('--force');
  ensureNativeBuilt({ force, quiet: false });
  process.exit(0);
}

if (subcmd === 'doctor') {
  const { STATE_DIR, HUB_HOST, HUB_PORT } = require('./config');
  const stateDirArg = parseArgValue('state-dir', STATE_DIR);
  const portArg = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;

  runDoctorReadOnly({ stateDir: stateDirArg, hubHost: HUB_HOST, hubPort: portArg })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = 0;
    })
    .catch((err) => {
      console.error(`[di-dive doctor] Error: ${err?.message || err}`);
      process.exitCode = 1;
    });
  return;
}

if (subcmd === 'probe-mcp') {
  const { probeAllConfiguredClients } = require('./mcp-probe');
  const clientId = parseArgValue('client', 'all');
  const checkBrowser = !process.argv.includes('--no-browser');

  probeAllConfiguredClients({ clientId, checkBrowserHandoff: checkBrowser })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.failedCount > 0 ? 1 : 0;
    })
    .catch((err) => {
      console.error(`[di-dive probe-mcp] Error: ${err?.message || err}`);
      process.exitCode = 1;
    });
  return;
}

if (subcmd === 'hud') {
  const { DiDriveHub } = require('./hub');
  const { HUB_HOST, HUB_PORT, VERSION } = require('./config');
  const port = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;

  (async () => {
    function openPreview() {
      if (!process.argv.includes('--open-preview') || process.platform !== 'win32') return;
      require('node:child_process').execFile('explorer.exe', ['http://127.0.0.1:' + port + '/hud'], {windowsHide:true}, () => {});
    }
    const compat = await checkRunningHubCompatibility(port);
    if (compat.running) {
      if (compat.compatible) {
        openPreview();
        console.log(`DI Dive Command HUD v${compat.runningVersion || VERSION} already running at http://${HUB_HOST}:${port}/hud`);
        process.exit(0);
      }
      console.error(
        `[di-dive hud] WARNING: Incompatible hub (${compat.runningService || 'unknown'} v${compat.runningVersion || 'unknown'}) is already running on port ${port} ` +
        `(expected ${compat.expectedService || 'di-dive'} v${compat.expectedVersion}, restartRequired=true). Please stop the old hub before restarting.`
      );
      process.exit(1);
    }

    const hub = new DiDriveHub({ port });
    let info;
    try {
      info = await hub.start({ startHttp: true, startNative: true });
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        const afterRace = await checkRunningHubCompatibility(port);
        if (afterRace.running && afterRace.compatible) {
          console.log(`DI Dive Command HUD v${afterRace.runningVersion || VERSION} already running at http://${HUB_HOST}:${port}/hud`);
          process.exit(0);
        }
        if (afterRace.running && !afterRace.compatible) {
          console.error(
            `[di-dive hud] WARNING: Incompatible hub (${afterRace.runningService || 'unknown'} v${afterRace.runningVersion || 'unknown'}) occupies port ${port} ` +
            `(expected ${afterRace.expectedService || 'di-dive'} v${afterRace.expectedVersion}, restartRequired=true).`
          );
          process.exit(1);
        }
      }
      throw err;
    }

    openPreview();
    console.log(`DI Dive Command HUD v${VERSION} running at ${info.hudUrl}`);
    console.log(`Health endpoint : ${info.url}/health`);
    console.log(`MCP endpoint    : ${info.url}/mcp (Bearer auth required)`);
    console.log('Kill Switch     : Ctrl+Alt+Shift+P or Double-Escape');

    const shutdown = async () => {
      await hub.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  })().catch((err) => {
    console.error(`[di-dive hud] Failed to start: ${err.message}`);
    process.exit(1);
  });
  return;
}

if (subcmd === 'prune-stale-native') {
  const { HUB_HOST, HUB_PORT } = require('./config');
  const port = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;
  const dryRun = process.argv.includes('--dry-run');
  (async () => {
    const compat = await checkRunningHubCompatibility(port, { host: HUB_HOST, timeoutMs: 1200 });
    const keepPids = [];
    if (compat.running && compat.health?.nativePid) {
      keepPids.push(Number(compat.health.nativePid));
    }
    if (compat.running && keepPids.length === 0) {
      console.log(JSON.stringify({
        ok: false,
        hubRunning: true,
        hubVersion: compat.runningVersion,
        reason: 'hub_native_pid_unknown_refusing_blind_prune',
        dryRun
      }, null, 2));
      process.exitCode = 1;
      return;
    }
    const report = pruneStaleNativeDaemons({ keepPids, dryRun });
    console.log(JSON.stringify({ hubRunning: compat.running, hubVersion: compat.runningVersion, ...report }, null, 2));
  })().catch((err) => {
    console.error(`[di-dive prune-stale-native] Error: ${err.message}`);
    process.exit(1);
  });
  return;
}

if (subcmd === 'voice') {
  const { HUB_HOST, HUB_PORT, STATE_DIR, getHubToken } = require('./config');
  const { DiDriveHub } = require('./hub');
  const port = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;
  const hubUrl = `http://${HUB_HOST}:${port}`;
  const token = getHubToken(STATE_DIR);

  (async () => {
    let voiceMod;
    try {
      voiceMod = require('./voice-live');
    } catch (err) {
      console.error(`[di-dive voice] Voice Live module unavailable: ${err.message}`);
      process.exit(1);
    }

    let localHub = null;
    let hubAlive = false;
    const probeCtrl = new AbortController();
    const probeTimer = setTimeout(() => probeCtrl.abort(), 500);
    probeTimer.unref?.();
    try {
      const r = await fetch(`${hubUrl}/health`, {
        signal: probeCtrl.signal,
        headers: { Accept: 'application/json', Connection: 'close' }
      });
      hubAlive = r.ok;
      try {
        await r.body?.cancel?.();
      } catch (_e) {}
    } catch (_e) {
    } finally {
      clearTimeout(probeTimer);
    }

    if (!hubAlive) {
      localHub = new DiDriveHub({ port });
      await localHub.start({ startHttp: true, startNative: true });
    }

    try {
      await voiceMod.runVoiceCli(hubUrl, token);
    } finally {
      if (localHub) {
        await localHub.stop();
      }
    }
    process.exitCode = 0;
  })().catch((err) => {
    console.error(`[di-dive voice] Error: ${err.message}`);
    process.exitCode = 1;
  });
  return;
}

// Default: MCP 2025-11-25 stdio JSON-RPC 2.0 server
const { SERVICE_NAME, DISPLAY_NAME, VERSION, HUB_HOST, HUB_PORT, STATE_DIR, getDiDiveEnv } = require('./config');
const { DiDriveHub } = require('./hub');
const { createSharedHubProxy } = require('./mcp-proxy');

const toolsetProfile = parseArgValue('toolsets', getDiDiveEnv('TOOLSETS', { fallback: 'all' }));
const enableHttp = process.argv.includes('--http') || getDiDiveEnv('ENABLE_HTTP', { fallback: '' }) === '1';
const standaloneStdio = process.argv.includes('--standalone') || getDiDiveEnv('STANDALONE_STDIO', { fallback: '' }) === '1';
const httpPort = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;

const log = (...args) => process.stderr.write(`[di-dive-mcp] ${args.join(' ')}\n`);

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const sharedProxy = createSharedHubProxy({
  host: HUB_HOST,
  port: httpPort,
  stateDir: STATE_DIR,
  expectedVersion: VERSION,
  clientAutonomyMode: getDiDiveEnv('AUTONOMY_MODE', { fallback: null })
});

const inFlightProxyRequests = new Map();
let localNativeStarted = false;

const hub = new DiDriveHub({
  port: enableHttp ? httpPort : 0,
  toolsetProfile
});

// Wire progress notifications back onto stdout JSON-RPC
hub.dispatcher = require('./mcp-protocol').createMcpDispatcher({
  serverInfo: { name: SERVICE_NAME, displayName: DISPLAY_NAME, version: VERSION },
  instructions: require('./hub').DEFAULT_INSTRUCTIONS,
  toolsetProfile,
  executeTool: (name, params, timeoutMs, opts) => hub.executeTool(name, params, timeoutMs, opts),
  onProgressNotification: (notif) => send(notif)
});

function ensureLocalNativeStarted() {
  if (localNativeStarted) return;
  localNativeStarted = true;
  hub.native.start().catch((err) => log('native daemon warm-up failed:', err.message));
}

async function stopLocalNativeIfAttached() {
  if (!localNativeStarted) return;
  localNativeStarted = false;
  try {
    await hub.native.stop();
    log('stopped redundant local native daemon after attaching to shared hub (single-hub invariant).');
  } catch (_e) {}
}

if (enableHttp) {
  hub.start({ startHttp: true, startNative: false }).catch((err) => {
    log(`HTTP endpoint skipped (${err.message}); continuing over stdio.`);
  });
}

let closing = false;
async function cleanExit(code = 0) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  for (const ctrl of inFlightProxyRequests.values()) {
    try { ctrl.abort(new Error('MCP stdio server closing')); } catch (_e) {}
  }
  inFlightProxyRequests.clear();
  try {
    rl.close();
  } catch (_e) {}
  try {
    await hub.stop();
  } catch (_e) {}
  try {
    process.stdin.pause();
  } catch (_e) {}
}

let autoDaemonChecked = false;
function ensureBackgroundSidebarDaemon(port) {
  if (autoDaemonChecked || process.platform !== 'win32') return Promise.resolve(false);
  if (process.env.NODE_ENV === 'test' || getDiDiveEnv('NO_AUTO_DAEMON', { fallback: '' }) === '1' || getDiDiveEnv('DOCK', { fallback: '' }) === '0') return Promise.resolve(false);
  // Skip inside unit/e2e test runners (`node --test`)
  if (process.execArgv && process.execArgv.some((a) => a === '--test' || a.startsWith('--test-'))) return Promise.resolve(false);
  autoDaemonChecked = true;

  return checkRunningHubCompatibility(port, { timeoutMs: 550 })
    .then((compat) => {
      if (compat.running) {
        if (!compat.compatible) {
          log(
            `WARNING: Running background hub on port ${port} is v${compat.runningVersion || 'unknown'}, ` +
            `expected v${compat.expectedVersion} (restartRequired=true).`
          );
        }
        return false;
      }
      try {
        const { spawn } = require('node:child_process');
        const daemonEnv = {
          ...process.env,
          DI_DIVE_NO_PHYSICAL_MOUSE: process.env.DI_DIVE_NO_PHYSICAL_MOUSE ?? '1',
          DI_DIVE_BACKGROUND_INPUT_ONLY: process.env.DI_DIVE_BACKGROUND_INPUT_ONLY || 'virtual_pointer',
          DI_DIVE_REQUIRE_VIRTUAL_POINTER: process.env.DI_DIVE_REQUIRE_VIRTUAL_POINTER || '1'
        };
        const child = spawn(process.execPath, [__filename, 'hud', `--port=${port}`], {
          cwd: path.resolve(__dirname, '..'),
          env: daemonEnv,
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });
        child.unref();
        return true;
      } catch (_e) {
        return false;
      }
    })
    .catch(() => false);
}

let initProxyPromise = null;

async function handleStdioRequest(msg) {
  if (msg.method === 'initialize') {
    sharedProxy.setClientInfo(msg.params?.clientInfo);
    if (!enableHttp && !standaloneStdio) {
      initProxyPromise = sharedProxy
        .probeAndAttach({ timeoutMs: 3500 })
        .then(async (probe) => {
          if (probe.eligible) {
            log(`shared-hub proxy attached -> ${probe.url} (v${probe.runningVersion}, avoiding duplicate native daemon)`);
            await stopLocalNativeIfAttached();
            return probe;
          }
          // Single-hub enforcement: never eagerly spawn a duplicate local di-dive-native.exe during initialize!
          // Launch the shared background daemon once (only on the canonical hub port) and poll briefly so concurrent clients converge on one hub.
          const spawned = httpPort === HUB_PORT ? await ensureBackgroundSidebarDaemon(httpPort) : false;
          if (spawned) {
            for (let attempt = 0; attempt < 8; attempt++) {
              await new Promise((r) => setTimeout(r, 250));
              const retry = await sharedProxy.probeAndAttach({ timeoutMs: 700 }).catch(() => null);
              if (retry && retry.eligible) {
                log(`shared-hub proxy attached after daemon boot -> ${retry.url} (v${retry.runningVersion}, 0 duplicate daemons)`);
                await stopLocalNativeIfAttached();
                return retry;
              }
            }
          }
          return probe;
        })
        .catch(() => ({ eligible: false }));
      // Await quickly so initialize finishes with proxy state resolved (ECONNREFUSED returns in <15ms)
      await initProxyPromise;
    } else {
      ensureLocalNativeStarted();
      if (!enableHttp) {
        ensureBackgroundSidebarDaemon(httpPort);
      }
    }
    return hub.dispatcher.handleRequest(msg);
  }

  // Forward mutating/live tool calls and resource reads through the shared :17420 hub when attached
  const proxyableMethod = msg.method === 'tools/call' || msg.method === 'resources/read';
  if (!enableHttp && !standaloneStdio && proxyableMethod) {
    if (initProxyPromise) {
      try { await initProxyPromise; } catch (_e) {}
    }
    if (!sharedProxy.isAttached()) {
      const retryProbe = await sharedProxy.probeAndAttach({ timeoutMs: 1500 }).catch(() => null);
      if (retryProbe && retryProbe.eligible) {
        log(`shared-hub proxy attached -> ${retryProbe.url} (v${retryProbe.runningVersion}, avoiding duplicate native daemon)`);
        await stopLocalNativeIfAttached();
      } else if (retryProbe && retryProbe.running && retryProbe.reason === 'version_mismatch') {
        const runningVer = retryProbe.runningVersion || 'unknown';
        const localVer = retryProbe.expectedVersion || VERSION;
        log(`VERSION_SKEW: stdio v${localVer} cannot attach to live shared hub v${runningVer} on 127.0.0.1:${httpPort}; refusing stale local daemon fallback.`);
        return {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: `[VERSION_SKEW] This MCP stdio server is running DI Dive v${localVer}, while the active shared hub on 127.0.0.1:${httpPort} is running v${runningVer}. Refusing to fall back to a stale local daemon with outdated state/rules. Reconnect or restart this MCP client (e.g. /mcp reconnect in Claude Code or reload your IDE) to attach to v${runningVer}.`
              }
            ]
          }
        };
      }
    }
    if (sharedProxy.isAttached()) {
      const ctrl = new AbortController();
      inFlightProxyRequests.set(msg.id, ctrl);
      try {
        const fwd = await sharedProxy.forwardRequest(msg, { signal: ctrl.signal });
        if (fwd.forwarded || fwd.authFailed) {
          return fwd.response;
        }
        log(`shared-hub unreachable (${fwd.reason}); falling back cleanly to local stdio hub.`);
      } finally {
        inFlightProxyRequests.delete(msg.id);
      }
    }
    // Fallback to local native engine ONLY when shared hub is genuinely offline/incompatible
    ensureLocalNativeStarted();
  }

  return hub.dispatcher.handleRequest(msg);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch (_e) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }

  if (msg.id === undefined || msg.id === null) {
    if (msg.method === 'notifications/cancelled') {
      const reqId = msg.params?.requestId;
      const ctrl = inFlightProxyRequests.get(reqId);
      if (ctrl) {
        ctrl.abort(new Error(msg.params?.reason || 'Cancelled by MCP client'));
        inFlightProxyRequests.delete(reqId);
      }
    }
    hub.dispatcher.handleNotification(msg);
    return;
  }

  handleStdioRequest(msg)
    .then((response) => {
      if (response) send(response);
    })
    .catch((err) => {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: err?.message || String(err) }
      });
    });
});

rl.on('close', () => {
  cleanExit(0);
});
process.on('SIGINT', () => cleanExit(0));
process.on('SIGTERM', () => cleanExit(0));
process.on('uncaughtException', (err) => log('uncaught:', err.stack || err.message));
process.on('unhandledRejection', (err) => log('unhandled rejection:', err?.stack || err));

log(`ready (v${VERSION}, ${hub.dispatcher.activeTools.length} tools active, profile=${toolsetProfile})`);

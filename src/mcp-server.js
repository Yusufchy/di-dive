#!/usr/bin/env node
/**
 * DI Dive MCP 2025-11-25 Server & CLI Entrypoint (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Subcommands:
 *   di-drive install [--dry-run] [--skip-build]
 *   di-drive uninstall [--dry-run]
 *   di-drive doctor
 *   di-drive build-native [--force]
 *   di-drive hud [--port=17420]
 *   di-drive voice
 *   di-drive [--toolsets=all|core,uia,...]   (default: MCP 2025-11-25 stdio JSON-RPC server)
 *
 * IMPORTANT: In default MCP stdio mode, stdout is strictly reserved for JSON-RPC 2.0 messages.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

const subcmd = process.argv[2];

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
  const { SERVICE_NAME, VERSION, STATE_DIR, HUB_HOST, HUB_PORT, getHubToken } = require('./config');
  const { TOOLS } = require('./tools');
  const { OUT_EXE } = require('../native/windows/build');
  const { probeChromeHubs } = require('./chrome-federation');

  (async () => {
    let liveHubHealth = 'offline';
    const healthCtrl = new AbortController();
    const healthTimer = setTimeout(() => healthCtrl.abort(), 800);
    healthTimer.unref?.();
    try {
      const r = await fetch(`http://${HUB_HOST}:${HUB_PORT}/health`, {
        signal: healthCtrl.signal,
        headers: { Accept: 'application/json', Connection: 'close' }
      });
      if (r.ok) {
        liveHubHealth = await r.json();
      } else {
        try {
          await r.body?.cancel?.();
        } catch (_e) {}
      }
    } catch (_e) {
    } finally {
      clearTimeout(healthTimer);
    }

    const chromeFederation = await probeChromeHubs({ timeoutMs: 600 });
    const tokenReady = Boolean(getHubToken(STATE_DIR));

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

    const report = {
      service: SERVICE_NAME,
      version: VERSION,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      stateDir: STATE_DIR,
      tokenReady,
      hubPort: HUB_PORT,
      hudUrl: `http://${HUB_HOST}:${HUB_PORT}/hud`,
      toolCount: TOOLS.length,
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
          extensionConnected: h.extensionConnected
        }))
      }
    };

    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 0;
  })().catch((err) => {
    console.error(`[di-drive doctor] Error: ${err?.message || err}`);
    process.exitCode = 1;
  });
  return;
}

if (subcmd === 'hud') {
  const { DiDriveHub } = require('./hub');
  const { HUB_HOST, HUB_PORT, VERSION, SERVICE_NAME } = require('./config');
  const port = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;

  async function isHealthyHubRunning(targetPort) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 700);
    timer.unref?.();
    try {
      const r = await fetch(`http://${HUB_HOST}:${targetPort}/health`, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json', Connection: 'close' }
      });
      if (!r.ok) {
        try {
          await r.body?.cancel?.();
        } catch (_e) {}
        return null;
      }
      const data = await r.json();
      if (data && data.ok && data.service === SERVICE_NAME) {
        return data;
      }
      return null;
    } catch (_e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  (async () => {
    function openPreview() {
      if (!process.argv.includes('--open-preview') || process.platform !== 'win32') return;
      require('node:child_process').execFile('explorer.exe', ['http://127.0.0.1:' + port + '/hud'], {windowsHide:true}, () => {});
    }
    const existing = await isHealthyHubRunning(port);
    if (existing) {
      if (existing.version === VERSION) openPreview();
      console.log(`DI Dive Command HUD v${existing.version || VERSION} already running at http://${HUB_HOST}:${port}/hud`);
      process.exit(0);
    }

    const hub = new DiDriveHub({ port });
    let info;
    try {
      info = await hub.start({ startHttp: true, startNative: true });
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        const afterRace = await isHealthyHubRunning(port);
        if (afterRace) {
          console.log(`DI Dive Command HUD v${afterRace.version || VERSION} already running at http://${HUB_HOST}:${port}/hud`);
          process.exit(0);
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
    console.error(`[di-drive hud] Failed to start: ${err.message}`);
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
      console.error(`[di-drive voice] Voice Live module unavailable: ${err.message}`);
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
    console.error(`[di-drive voice] Error: ${err.message}`);
    process.exitCode = 1;
  });
  return;
}

// Default: MCP 2025-11-25 stdio JSON-RPC 2.0 server
const { VERSION, HUB_PORT } = require('./config');
const { DiDriveHub } = require('./hub');

const toolsetProfile = parseArgValue('toolsets', process.env.DI_DRIVE_TOOLSETS || 'all');
const enableHttp = process.argv.includes('--http') || process.env.DI_DRIVE_ENABLE_HTTP === '1';
const httpPort = Number(parseArgValue('port', HUB_PORT)) || HUB_PORT;

const log = (...args) => process.stderr.write(`[di-drive-mcp] ${args.join(' ')}\n`);

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const hub = new DiDriveHub({
  port: enableHttp ? httpPort : 0,
  toolsetProfile
});

// Wire progress notifications back onto stdout JSON-RPC
hub.dispatcher = require('./mcp-protocol').createMcpDispatcher({
  serverInfo: { name: 'di-drive', version: VERSION },
  instructions: require('./hub').DEFAULT_INSTRUCTIONS,
  toolsetProfile,
  executeTool: (name, params, timeoutMs, opts) => hub.executeTool(name, params, timeoutMs, opts),
  onProgressNotification: (notif) => send(notif)
});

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
  if (autoDaemonChecked || process.platform !== 'win32') return;
  if (process.env.NODE_ENV === 'test' || process.env.DI_DRIVE_NO_AUTO_DAEMON === '1' || process.env.DI_DRIVE_DOCK === '0') return;
  // Skip inside unit/e2e test runners (`node --test`)
  if (process.execArgv && process.execArgv.some((a) => a === '--test' || a.startsWith('--test-'))) return;
  autoDaemonChecked = true;

  const probeCtrl = new AbortController();
  const timer = setTimeout(() => probeCtrl.abort(), 550);
  timer.unref?.();
  fetch(`http://127.0.0.1:${port}/health`, {
    signal: probeCtrl.signal,
    headers: { Accept: 'application/json', Connection: 'close' }
  })
    .then((r) => {
      clearTimeout(timer);
      if (r && r.ok) return;
      throw new Error('offline');
    })
    .catch(() => {
      clearTimeout(timer);
      try {
        const { spawn } = require('node:child_process');
        const child = spawn(process.execPath, [__filename, 'hud', `--port=${port}`], {
          cwd: path.resolve(__dirname, '..'),
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });
        child.unref();
      } catch (_e) {}
    });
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
    hub.dispatcher.handleNotification(msg);
    return;
  }

  if (msg.method === 'initialize') {
    hub.native.start().catch((err) => log('native daemon warm-up failed:', err.message));
    if (!enableHttp) {
      ensureBackgroundSidebarDaemon(httpPort);
    }
  }

  hub.dispatcher
    .handleRequest(msg)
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

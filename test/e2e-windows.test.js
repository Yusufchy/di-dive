'use strict';

/**
 * DI Drive — REAL Live Windows Desktop E2E Integration Test Suite
 *
 * ZERO synthetic mocks! Spawns the real Win64 native daemon (`di-drive-native.exe`),
 * real `DiDriveHub` HTTP/MCP server on an ephemeral port (`port: 0`), and a real
 * MCP 2025-11-25 stdio server child process (`node src/mcp-server.js`).
 *
 * Non-destructive guarantee: NEVER clicks arbitrary desktop controls, never types
 * into user apps, and never mutates the user's Windows clipboard.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const { ensureNativeBuilt, OUT_EXE } = require('../native/windows/build');
const { DiDriveHub } = require('../src/hub');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Live Windows Desktop E2E Integration (Real Native Win64 Daemon + MCP 2025-11-25)', {
  skip: process.platform !== 'win32' ? 'Windows-only live desktop E2E suite' : false
}, () => {
  let tmpStateDir;
  let hub;
  let safeTargetHwnd = null;
  let firstUiElement = null;

  before(async () => {
    const builtPath = ensureNativeBuilt({ quiet: true });
    assert.equal(path.resolve(builtPath), path.resolve(OUT_EXE));
    assert.ok(fs.existsSync(OUT_EXE), 'di-drive-native.exe must exist');
    assert.ok(fs.statSync(OUT_EXE).size > 20 * 1024, 'di-drive-native.exe should be > 20 KB');

    tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-drive-e2e-'));
    hub = new DiDriveHub({
      port: 0,
      stateDir: tmpStateDir
    });
    await hub.start({ startHttp: true, startNative: true });
  });

  after(async () => {
    if (hub) {
      // Ensure overlay is cleared and pause state is resumed before shutdown
      await hub.executeTool('desktop_annotate', { clear: true }).catch(() => {});
      await hub.executeTool('desktop_safety', { action: 'resume' }).catch(() => {});
      await hub.stop();
    }
    if (tmpStateDir && fs.existsSync(tmpStateDir)) {
      fs.rmSync(tmpStateDir, { recursive: true, force: true });
    }
  });

  it('executes live desktop_status and verifies native Win64 daemon health & virtual screen', async () => {
    const status = await hub.executeTool('desktop_status', {});
    assert.equal(status.ok, true);
    assert.equal(status.nativeReady, true);
    assert.ok(typeof status.nativePid === 'number' && status.nativePid > 0);
    assert.equal(status.toolCount, 22);
    assert.ok(status.virtualScreen && status.virtualScreen.width > 0 && status.virtualScreen.height > 0);
    assert.equal(status.paused, false);
    assert.equal(status.killSwitchHotkey, 'Ctrl+Alt+Shift+P');

    // Verify /health over real ephemeral HTTP port
    const healthRes = await fetch(`${hub.url}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.nativeReady, true);
  });

  it('executes live desktop_list_windows and finds >= 1 real visible Windows window', async () => {
    const list = await hub.executeTool('desktop_list_windows', {});
    assert.ok(list.count >= 1, 'Expected at least 1 real visible Windows window');
    assert.ok(Array.isArray(list.windows) && list.windows.length === list.count);

    const sample = list.windows[0];
    assert.ok(typeof sample.hwnd === 'number' && sample.hwnd !== 0);
    assert.ok(typeof sample.title === 'string' && sample.title.length > 0);
    assert.ok(sample.bounds && sample.bounds.width >= 40 && sample.bounds.height >= 24);

    // Keep all non-sensitive visible windows so UIA test can skip Electron windows with lazy a11y disabled
    const safeWindows = list.windows.filter((w) => w.safety?.safe && !w.isMinimized);
    assert.ok(safeWindows.length >= 1, 'Expected at least one non-sensitive visible Windows window for live UIA test');
    safeTargetHwnd = safeWindows.map((w) => w.hwnd);
  });

  it('executes live desktop_ui_tree via HTTP /mcp with real UIA nodes and Spotlighting wrapper', async () => {
    // Electron windows (e.g. IDE) may expose 0 UIA nodes when renderer accessibility is off;
    // try safe visible windows until we inspect a live native Windows UIA tree (e.g., Chrome/Explorer/desktop).
    let chosenRpc = null;
    let chosenHwnd = null;

    for (const hwnd of safeTargetHwnd.slice(0, 8)) {
      const mcpRes = await fetch(`${hub.url}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hub.token}`
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `e2e-uia-${hwnd}`,
          method: 'tools/call',
          params: {
            name: 'desktop_ui_tree',
            arguments: { hwnd, maxDepth: 8, maxElements: 80 }
          }
        })
      });
      assert.equal(mcpRes.status, 200);
      const rpc = await mcpRes.json();
      assert.equal(rpc.result.isError, undefined, `desktop_ui_tree returned error: ${JSON.stringify(rpc)}`);
      if ((rpc.result.structuredContent?.elementCount || 0) >= 1) {
        chosenRpc = rpc;
        chosenHwnd = hwnd;
        break;
      }
    }

    assert.ok(chosenRpc, 'Expected >= 1 visible non-sensitive Windows window to expose real UIA elements');
    safeTargetHwnd = chosenHwnd;

    const textBlock = chosenRpc.result.content[0].text;
    assert.ok(textBlock.includes('<<<UNTRUSTED_UIA_TREE'), 'MCP UIA output must be wrapped in Spotlighting');
    assert.ok(textBlock.includes('<<<END_UNTRUSTED_UIA_TREE'));

    const sc = chosenRpc.result.structuredContent;
    assert.ok(sc.window && sc.window.hwnd === chosenHwnd);
    assert.equal(sc.provenance.untrusted, true);
    assert.ok(Array.isArray(sc.elements));
    assert.ok(sc.elementCount >= 1, `Expected >= 1 real UIA element on hwnd=${chosenHwnd}`);
    firstUiElement = sc.elements.find((e) => e.name || e.role) || sc.elements[0];
  });

  it('executes live desktop_find_elements against the cached live UIA tree', async () => {
    const queryParams = firstUiElement?.role
      ? { hwnd: safeTargetHwnd, role: firstUiElement.role, refresh: false }
      : { hwnd: safeTargetHwnd, refresh: false };
    const found = await hub.executeTool('desktop_find_elements', queryParams);
    assert.ok(typeof found.count === 'number' && found.count >= 1, 'Expected >= 1 matching live UIA element');
    assert.ok(Array.isArray(found.matches) && found.matches.length === found.count);
    assert.ok(found.matches[0].ref.startsWith('u_'));
  });

  it('executes TWO consecutive live desktop_screenshot calls with real image bytes and 8x8 tile delta metadata', async () => {
    const shot1 = await hub.executeTool('desktop_screenshot', {
      maxWidth: 800,
      format: 'jpeg',
      quality: 75
    });
    const bytes1 = Buffer.from(shot1.base64, 'base64');
    assert.equal(shot1.mimeType, 'image/jpeg');
    assert.ok(bytes1.length > 1000, 'First screenshot must contain real JPEG image bytes');
    assert.equal(bytes1[0], 0xff, 'JPEG magic byte 0');
    assert.equal(bytes1[1], 0xd8, 'JPEG magic byte 1');
    assert.equal(bytes1[2], 0xff, 'JPEG magic byte 2');
    assert.ok(shot1.width > 0 && shot1.width <= 800);
    assert.ok(shot1.height > 0);
    assert.equal(shot1.delta.totalTiles, 64);

    // Second consecutive capture over MCP Streamable HTTP verifying image block + hadPreviousFrame: true
    const mcpShot = await fetch(`${hub.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hub.token}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'e2e-shot-2',
        method: 'tools/call',
        params: {
          name: 'desktop_screenshot',
          arguments: { maxWidth: 800, format: 'jpeg', quality: 75 }
        }
      })
    });
    assert.equal(mcpShot.status, 200);
    const rpc2 = await mcpShot.json();
    assert.equal(rpc2.result.content[0].type, 'image');
    assert.equal(rpc2.result.content[0].mimeType, 'image/jpeg');
    const bytes2 = Buffer.from(rpc2.result.content[0].data, 'base64');
    assert.ok(bytes2.length > 1000);
    assert.equal(bytes2[0], 0xff);
    assert.equal(bytes2[1], 0xd8);

    const delta2 = rpc2.result.structuredContent.delta;
    assert.equal(delta2.hadPreviousFrame, true, '2nd consecutive screenshot MUST report hadPreviousFrame: true');
    assert.equal(delta2.totalTiles, 64);
    assert.ok(delta2.changedTiles >= 0 && delta2.changedTiles <= 64);
    assert.ok(typeof delta2.changeRatio === 'number' && delta2.changeRatio >= 0 && delta2.changeRatio <= 1);
  });

  it('executes live desktop_annotate (brief non-activating banner 350ms -> clear: true)', async () => {
    const drawn = await hub.executeTool('desktop_annotate', {
      banner: 'DI Drive E2E Verification — Click-Through Overlay',
      durationMs: 350
    });
    assert.equal(drawn.annotated, true);
    assert.ok(drawn.shapeCount >= 1);

    await sleep(120);

    const cleared = await hub.executeTool('desktop_annotate', { clear: true });
    assert.equal(cleared.cleared, true);
  });

  it('executes live desktop_safety pause -> blocks write actions -> resumes cleanly', async () => {
    const paused = await hub.executeTool('desktop_safety', {
      action: 'pause',
      reason: 'e2e_pause_verification'
    });
    assert.equal(paused.paused, true);
    assert.equal(paused.pauseReason, 'e2e_pause_verification');

    // Write actions must fail closed while paused (without touching keyboard/mouse)
    await assert.rejects(
      () => hub.executeTool('desktop_type', { text: 'must_never_be_typed' }),
      /PAUSED/i
    );
    await assert.rejects(
      () => hub.executeTool('desktop_click', { x: 10, y: 10 }),
      /PAUSED/i
    );

    const resumed = await hub.executeTool('desktop_safety', { action: 'resume' });
    assert.equal(resumed.paused, false);
  });

  it('reads Windows clipboard non-destructively (read-only) with Spotlighting check', async () => {
    const clip = await hub.executeTool('desktop_clipboard', { action: 'get' });
    assert.equal(clip.action, 'get');
    assert.equal(typeof clip.text, 'string');
    assert.equal(typeof clip.length, 'number');
    assert.ok(clip.injectionCheck && typeof clip.injectionCheck.suspicious === 'boolean');
  });

  it('executes live desktop_browser_handoff / Chrome federation probe (:17380-:17410)', async () => {
    const fed = await hub.executeTool('desktop_browser_handoff', {
      action: 'advise',
      intent: 'read active webpage DOM',
      timeoutMs: 450
    });
    assert.equal(fed.totalKnown, 4);
    assert.deepEqual(
      fed.hubs.map((h) => h.port),
      [17380, 17390, 17400, 17410]
    );
    assert.ok(typeof fed.onlineCount === 'number' && fed.onlineCount >= 0 && fed.onlineCount <= 4);
    assert.ok(typeof fed.advice === 'string' && fed.advice.length > 20);
  });

  it('spawns real MCP 2025-11-25 stdio server (node src/mcp-server.js): initialize -> tools/list (22) -> tools/call (desktop_status) -> clean exit', async () => {
    const stdioStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-drive-stdio-'));
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp-server.js')], {
      cwd: ROOT,
      env: { ...process.env, DI_DRIVE_STATE_DIR: stdioStateDir },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    const responses = new Map();
    const waiters = new Map();
    let stderrText = '';

    child.stderr.on('data', (chunk) => {
      stderrText += chunk.toString('utf8');
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && msg.id !== null) {
        const key = String(msg.id);
        responses.set(key, msg);
        const w = waiters.get(key);
        if (w) {
          waiters.delete(key);
          w.resolve(msg);
        }
      }
    });

    const rpcRequest = (id, method, params = {}) => {
      const key = String(id);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(key);
          reject(new Error(`Timed out waiting for stdio MCP response id=${key} (${method}). stderr=${stderrText}`));
        }, 15000);
        waiters.set(key, {
          resolve: (msg) => {
            clearTimeout(timer);
            resolve(msg);
          }
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    };

    try {
      const init = await rpcRequest(1, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'di-drive-e2e-test', version: '0.1.0' }
      });
      assert.equal(init.result.protocolVersion, '2025-11-25');
      assert.equal(init.result.serverInfo.name, 'di-drive');

      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

      const toolsList = await rpcRequest(2, 'tools/list');
      assert.equal(toolsList.result.tools.length, 22, 'stdio tools/list must return all 22 desktop_* tools');

      const resList = await rpcRequest(3, 'resources/list');
      assert.equal(resList.result.resources.length, 7);
      assert.ok(resList.result.resources.some((r) => r.uri === 'didrive://audit'));
      assert.ok(resList.result.resources.some((r) => r.uri === 'ui://di-dive/companion.html'));

      const promptsList = await rpcRequest(4, 'prompts/list');
      assert.equal(promptsList.result.prompts.length, 5);

      const statusCall = await rpcRequest(5, 'tools/call', {
        name: 'desktop_status',
        arguments: { probeChrome: false }
      });
      assert.equal(statusCall.result.isError, undefined, `stdio desktop_status failed: ${JSON.stringify(statusCall)}`);
      assert.equal(statusCall.result.structuredContent.ok, true);
      assert.equal(statusCall.result.structuredContent.nativeReady, true);
      assert.equal(statusCall.result.structuredContent.toolCount, 22);

      // Clean EOF shutdown
      const exitPromise = new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('stdio mcp-server.js did not exit cleanly within 8s')), 8000);
        child.once('exit', (code, signal) => {
          clearTimeout(t);
          resolve({ code, signal });
        });
      });
      child.stdin.end();
      const { code } = await exitPromise;
      assert.equal(code, 0, `Expected clean exit code 0 from mcp-server.js, got ${code}. stderr=${stderrText}`);
    } finally {
      rl.close();
      if (child.exitCode === null) {
        try {
          child.kill();
        } catch (_e) {}
      }
      fs.rmSync(stdioStateDir, { recursive: true, force: true });
    }
  });

  it('runs real CLI `node src/mcp-server.js doctor` with clean exit code 0 and valid JSON report', () => {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'src', 'mcp-server.js'), 'doctor'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 15000
    });
    const report = JSON.parse(out);
    assert.equal(report.service, 'di-drive');
    assert.equal(report.toolCount, 22);
    assert.equal(report.nativeBinary.built, true);
    assert.equal(report.modules.visionFallback, true);
    assert.equal(report.modules.voiceLive, true);
    assert.equal(report.chromeFederation.hubs.length, 4);
  });
});

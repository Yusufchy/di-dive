'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { TOOLS } = require('../src/tools');
const { createMcpDispatcher, RESOURCES } = require('../src/mcp-protocol');
const { DiDriveHub } = require('../src/hub');
const {
  listHostConnectorStatuses,
  connectHostTarget,
  discoverDeepSeekProfiles
} = require('../scripts/install');
const {
  createCommandDeadline,
  isCommandExpired,
  compileOrchestratorPrompt
} = require('../src/autonomous-orchestrator');

describe('Antigravity MCP App Side-Pane, Skydive Host Dock & Universal Connectors', () => {
  it('exposes ui://di-dive/companion.html MCP App resource and aux_pane entrypoints on desktop_status', async () => {
    const statusTool = TOOLS.find((t) => t.name === 'desktop_status');
    assert.ok(statusTool);
    assert.equal(statusTool._meta?.ui?.resourceUri, 'ui://di-dive/companion.html');
    const eps = statusTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.ok(eps.some((e) => e.type === 'aux_pane' && e.title === 'DI Dive'));
    assert.ok(eps.some((e) => e.type === 'global' && e.title === 'DI Dive'));

    const resDef = RESOURCES.find((r) => r.uri === 'ui://di-dive/companion.html');
    assert.ok(resDef);
    assert.equal(resDef.mimeType, 'text/html;profile=mcp-app');

    const dispatcher = createMcpDispatcher({
      serverInfo: { name: 'di-drive', version: 'test' },
      instructions: 'test',
      executeTool: async () => ({ ok: true })
    });
    const read = await dispatcher.handleRequest({
      jsonrpc: '2.0',
      id: 11,
      method: 'resources/read',
      params: { uri: 'ui://di-dive/companion.html' }
    });
    const html = read.result.contents[0].text;
    assert.equal(read.result.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(html.includes('ui/initialize'));
    assert.ok(html.includes('ui/notifications/initialized'));
    assert.ok(html.includes('dock_show'));
    // Validate companion inline script parses cleanly
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch);
    assert.doesNotThrow(() => new vm.Script(scriptMatch[1]));
  });

  it('connects individual hosts and discovers multiple DeepSeek Harness profiles cleanly', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-connect-test-'));
    try {
      const home = path.join(tmp, 'home');
      const appData = path.join(home, 'AppData', 'Roaming');
      const env = { ...process.env, APPDATA: appData };
      fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
      fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
      fs.mkdirSync(path.join(appData, 'Claude'), { recursive: true });
      fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
      fs.mkdirSync(path.join(home, '.dsh', 'profiles', 'desktop'), { recursive: true });
      fs.mkdirSync(path.join(home, '.dsh', 'profiles', 'v2-beta'), { recursive: true });
      const dsh1 = path.join(home, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
      const dsh2 = path.join(home, '.dsh', 'profiles', 'v2-beta', 'cordis.patch.yml');
      fs.writeFileSync(dsh1, '- id: ui-theme\n', 'utf8');
      fs.writeFileSync(dsh2, '- id: ui-theme\n', 'utf8');

      const profiles = discoverDeepSeekProfiles(path.join(home, '.dsh'));
      assert.equal(profiles.length, 2);

      const before = listHostConnectorStatuses({ homeDir: home, env, platform: 'win32' });
      assert.ok(before.some((h) => h.id === 'claude-desktop' && h.detected && !h.connected));
      assert.ok(before.some((h) => h.id === 'deepseek-harness' && h.detected && !h.connected));

      const resDsh = connectHostTarget('deepseek', { homeDir: home, env, platform: 'win32' });
      assert.equal(resDsh.errors.length, 0);
      assert.equal(resDsh.connected.length, 2);
      assert.ok(fs.readFileSync(dsh1, 'utf8').includes('mcp-di-drive'));
      assert.ok(fs.readFileSync(dsh2, 'utf8').includes('mcp-di-drive'));

      const resClaude = connectHostTarget('claude', { homeDir: home, env, platform: 'win32' });
      assert.equal(resClaude.errors.length, 0);
      assert.equal(resClaude.connected.length, 2);

      const after = listHostConnectorStatuses({ homeDir: home, env, platform: 'win32', pairedHost: 'deepseek' });
      const dshEntry = after.find((h) => h.id === 'deepseek-harness');
      assert.equal(dshEntry.connected, true);
      assert.equal(dshEntry.paired, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('controls Skydive companion dock and handles companion_action events via hub', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-dock-hub-'));
    const calls = [];
    const listeners = {};
    const mockNative = {
      isReady: true,
      pid: 1234,
      on(ev, fn) { listeners[ev] = fn; },
      async call(method, params) {
        calls.push({ method, params });
        if (method === 'dock_companion') {
          return {
            visible: params.action !== 'hide',
            host: params.host || 'auto',
            side: params.side || 'right',
            collapsed: Boolean(params.collapsed),
            customPosition: Boolean(params.customPosition) && !params.resetPosition
          };
        }
        if (method === 'find_elements') {
          return { count: 1, matches: [{ ref: 'u_blank', name: params.query || 'Blank document' }] };
        }
        if (method === 'get_active_window') {
          return { hwnd: 99, title: 'Document1 - Word', processName: 'WINWORD', isForeground: true };
        }
        if (method === 'safety') return { paused: params.action === 'kill', killSwitchLatched: params.action === 'kill' };
        if (method === 'ping') return { pid: 1234, paused: false };
        return { ok: true };
      },
      async start() {},
      async stop() {}
    };
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: mockNative, antigravityHostEnabled: false });
    try {
      const dockRes = await hub.executeTool('desktop_safety', { action: 'dock_show', host: 'antigravity', side: 'left' });
      assert.equal(dockRes.companionDock.visible, true);
      assert.equal(dockRes.companionDock.side, 'left');
      assert.ok(calls.some((c) => c.method === 'dock_companion' && c.params.action === 'show' && c.params.side === 'left'));

      const hideRes = await hub.executeTool('desktop_safety', { action: 'dock_hide' });
      assert.equal(hideRes.companionDock.visible, false);

      // Collapse & expand dock + drag custom position persistence
      const colRes = await hub.executeTool('desktop_safety', { action: 'dock_collapse' });
      assert.equal(colRes.companionDock.collapsed, true);
      assert.ok(calls.some((c) => c.method === 'dock_companion' && c.params.action === 'collapse' && c.params.collapsed === true));

      const expRes = await hub.executeTool('desktop_safety', { action: 'dock_expand' });
      assert.equal(expRes.companionDock.collapsed, false);

      listeners.companion_action?.({ action: 'dock_move', x: 640, y: 220, side: 'left', customPosition: true });
      listeners.companion_action?.({ action: 'dock_collapse', collapsed: true });
      await new Promise((r) => setTimeout(r, 25));
      const savedPref = JSON.parse(fs.readFileSync(path.join(tmp, 'companion-dock.json'), 'utf8'));
      assert.equal(savedPref.customPosition, true);
      assert.equal(savedPref.x, 640);
      assert.equal(savedPref.y, 220);
      assert.equal(savedPref.collapsed, true);

      const resetRes = await hub.executeTool('desktop_safety', { action: 'dock_reset' });
      assert.equal(resetRes.companionDock.customPosition, false);

      // Single-turn batch action with usePreviousRef + auto live banner
      const batchRes = await hub.executeTool('desktop_batch_actions', {
        steps: [
          { action: 'find_elements', query: 'Blank document' },
          { action: 'click', usePreviousRef: true, smooth: true },
          { action: 'hotkey', keys: 'Ctrl+V' }
        ]
      });
      assert.equal(batchRes.allOk, true);
      assert.ok(calls.some((c) => c.method === 'click' && c.params.ref === 'u_blank'));
      assert.ok(calls.some((c) => c.method === 'annotate' && String(c.params.banner || '').includes('DI Dive')));

      // Simulate user clicking OFF on the floating Skydive dock
      listeners.companion_action?.({ action: 'toggle_power', enable: false });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(hub.killSwitchLatched, true);
    } finally {
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('enforces command freshness TTL so stale queued commands expire cleanly', () => {
    const d = createCommandDeadline(15000, 100000);
    assert.equal(d.expiresAtMs, 115000);
    assert.equal(isCommandExpired(d, 110000), false);
    assert.equal(isCommandExpired(d, 115001), true);

    const prompt = compileOrchestratorPrompt({
      mode: 'text',
      normalizedState: { rawTranscript: 'open notepad', normalizedTranscript: 'open notepad' },
      deadline: d
    });
    assert.ok(prompt.includes('FRESHNESS GATE'));
    assert.ok(prompt.includes('15s TTL'));
  });
});

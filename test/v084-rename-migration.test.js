'use strict';

/**
 * Comprehensive Rename & Migration Suite (`di-drive` -> `di-dive`, RENAME-PROMPT-2027-01-02.md).
 * Runs 100% in isolated temporary directories — NEVER touches this PC's real client configs.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SERVICE_NAME,
  DISPLAY_NAME,
  getDiDiveEnv,
  resetDeprecationWarningsForTest,
  migrateLegacyStateDirOnce
} = require('../src/config');
const { checkRunningHubCompatibility } = require('../src/mcp-server');
const { probeCompatibleSharedHub } = require('../src/mcp-proxy');
const {
  SERVER_KEY,
  LEGACY_SERVER_KEY,
  runInstall,
  upsertJsonMcpConfig,
  migratePermissionAndRuleFiles,
  listHostConnectorStatuses
} = require('../scripts/install');
const { runUninstall } = require('../scripts/uninstall');

const ROOT = path.resolve(__dirname, '..');

function createFakeAll8ClientsHome(baseDir, { seedLegacyV07 = false, seedBothKeys = false } = {}) {
  const homeDir = path.join(baseDir, 'home');
  const appData = path.join(baseDir, 'AppData', 'Roaming');
  const env = {
    APPDATA: appData,
    LOCALAPPDATA: path.join(baseDir, 'AppData', 'Local')
  };

  // Create all 8 client directories
  const geminiConfigDir = path.join(homeDir, '.gemini', 'config');
  const geminiRulesDir = path.join(geminiConfigDir, 'rules');
  const claudeDir = path.join(homeDir, '.claude');
  const claudeDesktopDir = path.join(appData, 'Claude');
  const codexDir = path.join(homeDir, '.codex');
  const dshDesktopDir = path.join(homeDir, '.dsh', 'profiles', 'desktop');
  const windsurfDir = path.join(homeDir, '.codeium', 'windsurf');
  const vscodeDir = path.join(appData, 'Code', 'User');

  for (const d of [geminiConfigDir, geminiRulesDir, claudeDir, claudeDesktopDir, codexDir, dshDesktopDir, windsurfDir, vscodeDir]) {
    fs.mkdirSync(d, { recursive: true });
  }

  const oldMcpPath = 'C:\\old-v07\\di-dive\\src\\mcp-server.js';
  const legacyJsonEntry = {
    command: 'node',
    args: [oldMcpPath, '--toolsets=core,uia'],
    env: { DI_DRIVE_AUTONOMY_MODE: 'ask', CUSTOM_FLAG: 'keep_me' }
  };
  const newJsonEntry = {
    command: 'node',
    args: [oldMcpPath],
    env: { DI_DIVE_AUTONOMY_MODE: 'auto', NEW_VAR: '1' }
  };

  if (seedLegacyV07 || seedBothKeys) {
    const mkBucket = (extra = {}) => ({
      otherServer: { command: 'npx', args: ['-y', 'other-mcp'] },
      ...(seedLegacyV07 || seedBothKeys ? { 'di-drive': legacyJsonEntry } : {}),
      ...(seedBothKeys ? { 'di-dive': newJsonEntry } : {}),
      ...extra
    });

    // 1. Antigravity
    fs.writeFileSync(path.join(geminiConfigDir, 'mcp_config.json'), JSON.stringify({ mcpServers: mkBucket() }, null, 2));
    // 2. Gemini CLI
    fs.writeFileSync(
      path.join(homeDir, '.gemini', 'settings.json'),
      JSON.stringify({
        mcpServers: mkBucket(),
        permissions: { allow: ['mcp__di-drive__desktop_status'], deny: ['mcp__di-drive__desktop_hotkey'] }
      }, null, 2)
    );
    // 3. Claude Code
    fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ mcpServers: mkBucket() }, null, 2));
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify({
        permissions: {
          allow: ['mcp__di-drive__desktop_ui_tree', 'mcp__di-drive__desktop_status'],
          deny: ['mcp__di-drive__desktop_launch_app', 'mcp__di-drive__desktop_select_file']
        },
        hooks: {
          PreToolUse: [{ matcher: 'mcp__di-drive__desktop_click', command: 'node guard.js' }]
        }
      }, null, 2)
    );
    // 4. Claude Desktop
    fs.writeFileSync(path.join(claudeDesktopDir, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: mkBucket() }, null, 2));
    // 5. Codex CLI
    fs.writeFileSync(
      path.join(codexDir, 'config.toml'),
      [
        'model = "gpt-5.4"',
        '',
        '[mcp_servers.other]',
        'command = "other"',
        '',
        '# >>> di-drive mcp start >>>',
        '[mcp_servers.di-drive]',
        'command = "node"',
        `args = ["${oldMcpPath.replace(/\\/g, '\\\\')}", "--toolsets=core,uia"]`,
        'startup_timeout_sec = 30',
        '',
        '[mcp_servers.di-drive.env]',
        'DI_DRIVE_AUTONOMY_MODE = "ask"',
        'CUSTOM_FLAG = "keep_me"',
        '# <<< di-drive mcp end <<<',
        ...(seedBothKeys ? [
          '',
          '[mcp_servers.di-dive]',
          'command = "node"',
          `args = ["${oldMcpPath.replace(/\\/g, '\\\\')}"]`
        ] : [])
      ].join('\n')
    );
    // 6. DeepSeek Harness
    fs.writeFileSync(
      path.join(dshDesktopDir, 'cordis.patch.yml'),
      [
        '- id: keep-other',
        '  disabled: false',
        '# >>> di-drive mcp start >>>',
        '- insert:',
        '    - id: mcp-di-drive',
        '      name: "@deepseek-ai/dsh-mcp-client"',
        '      config:',
        '        serverName: di-drive',
        '        transport: stdio',
        '        command: "node"',
        '        args:',
        `          - ${JSON.stringify(oldMcpPath)}`,
        '        env:',
        '          DI_DRIVE_AUTONOMY_MODE: "ask"',
        '          CUSTOM_FLAG: "keep_me"',
        '# <<< di-drive mcp end <<<',
        ...(seedBothKeys ? [
          '- insert:',
          '    - id: mcp-di-dive',
          '      name: "@deepseek-ai/dsh-mcp-client"',
          '      config:',
          '        serverName: di-dive',
          '        transport: stdio',
          '        command: "node"',
          '        args:',
          `          - ${JSON.stringify(oldMcpPath)}`
        ] : [])
      ].join('\n')
    );
    // 7. Windsurf
    fs.writeFileSync(path.join(windsurfDir, 'mcp_config.json'), JSON.stringify({ mcpServers: mkBucket() }, null, 2));
    // 8. VS Code
    fs.writeFileSync(path.join(vscodeDir, 'mcp.json'), JSON.stringify({ servers: mkBucket() }, null, 2));

    // Legacy rule & skill
    fs.writeFileSync(
      path.join(geminiRulesDir, 'safety.md'),
      'Always deny mcp__di-drive__desktop_launch_app unless approved.\nAllow mcp__di-drive__desktop_status.\n'
    );
    const oldSkillDir = path.join(homeDir, '.gemini', 'config', 'skills', 'di-drive-control');
    fs.mkdirSync(oldSkillDir, { recursive: true });
    fs.writeFileSync(path.join(oldSkillDir, 'SKILL.md'), '# legacy skill\n');

    // Legacy ~/.di-drive state dir with latched safety state!
    const legacyStateDir = path.join(homeDir, '.di-drive');
    fs.mkdirSync(legacyStateDir, { recursive: true });
    fs.writeFileSync(path.join(legacyStateDir, 'token'), 'f'.repeat(64), 'utf8');
    fs.writeFileSync(
      path.join(legacyStateDir, 'safety-state.json'),
      JSON.stringify({
        autonomyMode: 'ask',
        paused: true,
        killSwitchLatched: true,
        pauseReason: 'user_kill_switch'
      }, null, 2)
    );
    fs.writeFileSync(
      path.join(legacyStateDir, 'antigravity-session.json'),
      JSON.stringify({ conversationId: '11111111-2222-3333-4444-555555555555' })
    );
  } else {
    // Fresh install needs cordis.patch.yml to exist for DeepSeek Harness detection
    fs.writeFileSync(path.join(dshDesktopDir, 'cordis.patch.yml'), '- id: keep-other\n  disabled: false\n');
  }

  return { homeDir, env, appData, geminiConfigDir, geminiRulesDir, claudeDir, claudeDesktopDir, codexDir, dshDesktopDir, windsurfDir, vscodeDir };
}

describe('Rename Migration Suite: di-drive -> di-dive (RENAME-PROMPT-2027-01-02)', () => {
  it('1. Fresh install across all 8 clients writes only "di-dive", zero legacy keys, and installs di-dive-control skill', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-fresh-'));
    try {
      const fx = createFakeAll8ClientsHome(tmp, { seedLegacyV07: false });
      const report = runInstall({
        skipBuild: true,
        skipShortcut: true,
        quiet: true,
        homeDir: fx.homeDir,
        env: fx.env,
        platform: 'win32'
      });
      assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
      assert.equal(report.serverKey, 'di-dive');
      assert.equal(report.mcpRegistered.length, 8);

      const statuses = listHostConnectorStatuses({ homeDir: fx.homeDir, env: fx.env, platform: 'win32' });
      assert.equal(statuses.length, 8);
      for (const s of statuses) {
        assert.equal(s.configured, true, `${s.id} not configured`);
        assert.equal(s.configuredKey, 'di-dive', `${s.id} wrong key ${s.configuredKey}`);
        assert.equal(s.legacyKeyPresent, false, `${s.id} has legacy key`);
        assert.equal(s.duplicateKeysPresent, false, `${s.id} has duplicate keys`);
      }
      assert.ok(fs.existsSync(path.join(fx.homeDir, '.gemini', 'config', 'skills', 'di-dive-control', 'SKILL.md')));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('2. Upgrade from v0.7.0 migrates all 8 clients, preserves args/env & deny rules, removes legacy key, and preserves ~/.di-drive safety state', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-upgrade-'));
    try {
      const fx = createFakeAll8ClientsHome(tmp, { seedLegacyV07: true });
      const report = runInstall({
        skipBuild: true,
        skipShortcut: true,
        quiet: true,
        homeDir: fx.homeDir,
        env: fx.env,
        platform: 'win32'
      });
      assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
      assert.ok(report.restartNotice && /restart/i.test(report.restartNotice));

      // Verify every JSON client migrated di-drive -> di-dive, kept custom args/env & otherServer, and created backup
      const jsonChecks = [
        [path.join(fx.geminiConfigDir, 'mcp_config.json'), 'mcpServers'],
        [path.join(fx.homeDir, '.gemini', 'settings.json'), 'mcpServers'],
        [path.join(fx.homeDir, '.claude.json'), 'mcpServers'],
        [path.join(fx.claudeDesktopDir, 'claude_desktop_config.json'), 'mcpServers'],
        [path.join(fx.windsurfDir, 'mcp_config.json'), 'mcpServers'],
        [path.join(fx.vscodeDir, 'mcp.json'), 'servers']
      ];
      for (const [cfgPath, rootKey] of jsonChecks) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const bucket = parsed[rootKey];
        assert.ok(bucket['di-dive'], `${cfgPath} missing di-dive`);
        assert.equal(Object.prototype.hasOwnProperty.call(bucket, 'di-drive'), false, `${cfgPath} still has di-drive`);
        assert.ok(bucket.otherServer, `${cfgPath} lost otherServer`);
        assert.ok(bucket['di-dive'].args.includes('--toolsets=core,uia'), `${cfgPath} lost custom args`);
        assert.equal(bucket['di-dive'].env.CUSTOM_FLAG, 'keep_me', `${cfgPath} lost custom env`);
        assert.ok(fs.existsSync(`${cfgPath}.bak-di-dive-migrate`), `${cfgPath} missing backup`);
      }

      // Codex TOML: migrated + env & extra args preserved + zero di-drive sections
      const toml = fs.readFileSync(path.join(fx.codexDir, 'config.toml'), 'utf8');
      assert.ok(toml.includes('[mcp_servers.di-dive]'));
      assert.ok(toml.includes('[mcp_servers.di-dive.env]'));
      assert.ok(toml.includes('CUSTOM_FLAG = "keep_me"'));
      assert.ok(toml.includes('--toolsets=core,uia'));
      assert.ok(toml.includes('[mcp_servers.other]'));
      assert.equal(/\[mcp_servers\.(?:"di-drive"|di-drive)/i.test(toml), false);

      // DeepSeek YAML: migrated + env preserved + zero mcp-di-drive
      const yml = fs.readFileSync(path.join(fx.dshDesktopDir, 'cordis.patch.yml'), 'utf8');
      assert.ok(yml.includes('id: mcp-di-dive'));
      assert.ok(yml.includes('serverName: di-dive'));
      assert.ok(yml.includes('CUSTOM_FLAG: "keep_me"'));
      assert.ok(yml.includes('- id: keep-other'));
      assert.equal(/mcp-di-drive|serverName:\s*di-drive\b/i.test(yml), false);

      // Permission allow/deny lists, hooks, and rules migrated without losing deny rules or widening allow!
      const claudeSettings = JSON.parse(fs.readFileSync(path.join(fx.claudeDir, 'settings.json'), 'utf8'));
      assert.deepEqual(claudeSettings.permissions.allow, ['mcp__di-dive__desktop_ui_tree', 'mcp__di-dive__desktop_status']);
      assert.deepEqual(claudeSettings.permissions.deny, ['mcp__di-dive__desktop_launch_app', 'mcp__di-dive__desktop_select_file']);
      assert.equal(claudeSettings.hooks.PreToolUse[0].matcher, 'mcp__di-dive__desktop_click');
      const ruleText = fs.readFileSync(path.join(fx.geminiRulesDir, 'safety.md'), 'utf8');
      assert.equal(ruleText.includes('mcp__di-drive__'), false);
      assert.ok(ruleText.includes('mcp__di-dive__desktop_launch_app'));

      // Legacy skill replaced by di-dive-control
      assert.equal(fs.existsSync(path.join(fx.homeDir, '.gemini', 'config', 'skills', 'di-drive-control')), false);
      assert.ok(fs.existsSync(path.join(fx.homeDir, '.gemini', 'config', 'skills', 'di-dive-control', 'SKILL.md')));

      // State folder migration preserved safety state (killSwitchLatched=true, paused=true, autonomyMode='ask') & token!
      const newStateDir = path.join(fx.homeDir, '.di-dive');
      const safety = JSON.parse(fs.readFileSync(path.join(newStateDir, 'safety-state.json'), 'utf8'));
      assert.equal(safety.autonomyMode, 'ask');
      assert.equal(safety.paused, true);
      assert.equal(safety.killSwitchLatched, true);
      assert.equal(fs.readFileSync(path.join(newStateDir, 'token'), 'utf8').trim(), 'f'.repeat(64));
      assert.ok(fs.existsSync(path.join(newStateDir, '.migrated-from-di-drive')));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('3. Both keys present simultaneously deduplicates to a single "di-dive" entry and keeps stricter autonomy mode', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-both-'));
    try {
      const fx = createFakeAll8ClientsHome(tmp, { seedBothKeys: true });
      const report = runInstall({
        skipBuild: true,
        skipShortcut: true,
        quiet: true,
        homeDir: fx.homeDir,
        env: fx.env,
        platform: 'win32'
      });
      assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
      const ag = JSON.parse(fs.readFileSync(path.join(fx.geminiConfigDir, 'mcp_config.json'), 'utf8'));
      assert.equal(Object.prototype.hasOwnProperty.call(ag.mcpServers, 'di-drive'), false);
      assert.ok(ag.mcpServers['di-dive']);
      // Legacy had 'ask', new had 'auto' -> MUST preserve stricter 'ask' (never widen permissions!)
      assert.equal(ag.mcpServers['di-dive'].env.DI_DIVE_AUTONOMY_MODE, 'ask');

      const toml = fs.readFileSync(path.join(fx.codexDir, 'config.toml'), 'utf8');
      assert.equal((toml.match(/\[mcp_servers\.di-dive\]/g) || []).length, 1);
      assert.equal(/\[mcp_servers\.di-drive\]/i.test(toml), false);

      const yml = fs.readFileSync(path.join(fx.dshDesktopDir, 'cordis.patch.yml'), 'utf8');
      assert.equal((yml.match(/id:\s*mcp-di-dive/g) || []).length, 1);
      assert.equal(/mcp-di-drive/i.test(yml), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('4. Interrupted migration rolls back modified config cleanly from backup AND interrupted state migration never relaxes safety', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-rollback-'));
    try {
      const cfgPath = path.join(tmp, 'mcp_config.json');
      const original = JSON.stringify({
        mcpServers: {
          keepMe: { command: 'npx', args: ['keep'] },
          'di-drive': { command: 'node', args: ['old.js'], env: { DI_DRIVE_AUTONOMY_MODE: 'read_only' } }
        }
      }, null, 2);
      fs.writeFileSync(cfgPath, original, 'utf8');

      assert.throws(() => {
        upsertJsonMcpConfig(
          cfgPath,
          { command: 'node', args: ['new.js'] },
          {
            _faultHook: (phase) => {
              if (phase === 'before_verify') throw new Error('Simulated crash mid-migration');
            }
          }
        );
      }, /Simulated crash mid-migration/);

      // Original file MUST be restored byte-for-byte after rollback!
      assert.equal(fs.readFileSync(cfgPath, 'utf8'), original);

      // Interrupted state migration: target ~/.di-dive already created with permissive auto/unpaused,
      // while legacy ~/.di-drive had killSwitchLatched=true & autonomyMode='read_only'
      const home2 = path.join(tmp, 'home2');
      fs.mkdirSync(path.join(home2, '.di-drive'), { recursive: true });
      fs.mkdirSync(path.join(home2, '.di-dive'), { recursive: true });
      fs.writeFileSync(
        path.join(home2, '.di-drive', 'safety-state.json'),
        JSON.stringify({ autonomyMode: 'read_only', paused: true, killSwitchLatched: true, pauseReason: 'kill_switch' })
      );
      fs.writeFileSync(
        path.join(home2, '.di-dive', 'safety-state.json'),
        JSON.stringify({ autonomyMode: 'auto', paused: false, killSwitchLatched: false })
      );
      const stRes = migrateLegacyStateDirOnce({ homeDir: home2, env: {} });
      assert.equal(stRes.migrated, true);
      const merged = JSON.parse(fs.readFileSync(path.join(home2, '.di-dive', 'safety-state.json'), 'utf8'));
      assert.equal(merged.autonomyMode, 'read_only');
      assert.equal(merged.paused, true);
      assert.equal(merged.killSwitchLatched, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('5. Dual-env fallback (DI_DIVE_* primary, DI_DRIVE_* fallback with 1-line deprecation notice) and mixed-version hub detection', async () => {
    resetDeprecationWarningsForTest();
    const warnings = [];
    const writer = (m) => warnings.push(m);

    // Primary wins silently
    assert.equal(
      getDiDiveEnv('PORT', { env: { DI_DIVE_PORT: '17425', DI_DRIVE_PORT: '17421' }, warnWriter: writer }),
      '17425'
    );
    assert.equal(warnings.length, 0);

    // Legacy fallback works and emits one-line deprecation notice once
    assert.equal(
      getDiDiveEnv('PORT', { env: { DI_DRIVE_PORT: '17421' }, warnWriter: writer }),
      '17421'
    );
    assert.equal(
      getDiDiveEnv('PORT', { env: { DI_DRIVE_PORT: '17421' }, warnWriter: writer }),
      '17421'
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /DEPRECATION.*DI_DRIVE_PORT.*DI_DIVE_PORT/);

    // Mixed old service name ('di-drive') vs new ('di-dive') MUST be detected as incompatible & restartRequired
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({ ok: true, service: 'di-drive', version: '0.8.0' })
    });
    const compat = await checkRunningHubCompatibility(17420, { fetchImpl: mockFetch, expectedVersion: '0.8.0' });
    assert.equal(compat.running, true);
    assert.equal(compat.compatible, false);
    assert.equal(compat.mixedServiceName, true);
    assert.equal(compat.restartRequired, true);

    const proxyProbe = await probeCompatibleSharedHub({
      port: 17420,
      expectedVersion: '0.8.0',
      fetchImpl: mockFetch
    });
    assert.equal(proxyProbe.running, true);
    assert.equal(proxyProbe.compatible, false);
    assert.equal(proxyProbe.reason, 'version_mismatch');
    assert.equal(proxyProbe.mixedServiceName, true);
  });

  it('6. Uninstaller cleanly removes BOTH "di-dive" and legacy "di-drive" entries & skills while preserving other servers', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-uninstall-'));
    try {
      const fx = createFakeAll8ClientsHome(tmp, { seedBothKeys: true });
      const uRes = runUninstall({
        skipShortcut: true,
        quiet: true,
        homeDir: fx.homeDir,
        env: fx.env,
        platform: 'win32'
      });
      assert.equal(uRes.errors.length, 0, JSON.stringify(uRes.errors));
      assert.ok(uRes.mcpRemoved.length >= 8);

      const ag = JSON.parse(fs.readFileSync(path.join(fx.geminiConfigDir, 'mcp_config.json'), 'utf8'));
      assert.equal(Object.prototype.hasOwnProperty.call(ag.mcpServers, 'di-dive'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(ag.mcpServers, 'di-drive'), false);
      assert.ok(ag.mcpServers.otherServer);

      const toml = fs.readFileSync(path.join(fx.codexDir, 'config.toml'), 'utf8');
      assert.equal(/di-d(?:iv|riv)e/i.test(toml), false);
      assert.ok(toml.includes('[mcp_servers.other]'));

      const yml = fs.readFileSync(path.join(fx.dshDesktopDir, 'cordis.patch.yml'), 'utf8');
      assert.equal(/di-d(?:iv|riv)e/i.test(yml), false);
      assert.ok(yml.includes('- id: keep-other'));

      assert.equal(fs.existsSync(path.join(fx.homeDir, '.gemini', 'config', 'skills', 'di-drive-control')), false);
      assert.equal(fs.existsSync(path.join(fx.homeDir, '.gemini', 'config', 'skills', 'di-dive-control')), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('7. Package metadata & branding align to di-dive with intentional legacy di-drive bin alias', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(SERVICE_NAME, 'di-dive');
    assert.equal(DISPLAY_NAME, 'DI Dive');
    assert.equal(SERVER_KEY, 'di-dive');
    assert.equal(LEGACY_SERVER_KEY, 'di-drive');
    assert.equal(pkg.name, 'di-dive');
    assert.equal(pkg.mcpName, 'io.github.Yusufchy/di-dive');
    assert.equal(pkg.bin['di-dive'], './src/mcp-server.js');
    assert.equal(pkg.bin['di-drive'], './src/mcp-server.js');
  });
});

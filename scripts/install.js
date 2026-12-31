#!/usr/bin/env node
/**
 * Universal All-Panel Installer for DI Dive (Digital Intelligence Review / VionixAI).
 *
 *  1. Compiles `native/windows/bin/di-drive-native.exe` via built-in .NET 4.x `csc.exe`
 *     (unless `--skip-build` or `--dry-run` is passed).
 *  2. Safely registers MCP server `"di-drive"` into detected AI host configs ONLY when
 *     their parent config directories (or required target files) exist, creating
 *     `.bak-di-drive` backups and preserving ALL existing MCP servers:
 *       - Google Antigravity IDE (`~/.gemini/config/mcp_config.json`; legacy `~/.gemini/antigravity/mcp_config.json` ONLY if it already exists)
 *       - Gemini CLI (`~/.gemini/settings.json`)
 *       - Claude Code (`~/.claude.json`, `type: "stdio"`)
 *       - OpenAI Codex CLI (`~/.codex/config.toml` marker block, plus JSON only if present)
 *       - DeepSeek Harness Desktop (`~/.dsh/profiles/desktop/cordis.patch.yml` marker-bounded YAML block, ONLY if file exists)
 *       - Windsurf (`~/.codeium/windsurf/mcp_config.json`)
 *       - VS Code (`%APPDATA%\Code\User\mcp.json` / `~/.config/Code/User/mcp.json`, `"servers"` schema)
 *  3. Installs `skills/di-drive-control/SKILL.md` into detected host skill directories.
 *  4. Displays a transparent Security & Privacy Notice for every user.
 *
 * Zero external npm dependencies (Node.js >= 18).
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MCP_SERVER_PATH = path.resolve(ROOT, 'src', 'mcp-server.js');
const SKILL_SOURCE = path.resolve(ROOT, 'skills', 'di-drive-control', 'SKILL.md');
const NATIVE_BUILD_MODULE = path.resolve(ROOT, 'native', 'windows', 'build.js');
const NATIVE_OUT_EXE = path.resolve(ROOT, 'native', 'windows', 'bin', 'di-drive-native.exe');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const TOML_START_MARKER = '# >>> di-drive mcp start >>>';
const TOML_END_MARKER = '# <<< di-drive mcp end <<<';
const YAML_START_MARKER = '# >>> di-drive mcp start >>>';
const YAML_END_MARKER = '# <<< di-drive mcp end <<<';

function resolveBundledNodePath(rootDir = ROOT, platform = process.platform) {
  const exeName = platform === 'win32' ? 'node.exe' : 'node';
  const candidates = [
    path.join(rootDir, 'runtime', exeName),
    path.join(rootDir, exeName)
  ];
  if (platform === 'darwin') {
    candidates.push(path.resolve(rootDir, '..', 'bin', 'node'));
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveNodeCommand({ rootDir = ROOT, platform = process.platform, nodeCommand } = {}) {
  if (nodeCommand && typeof nodeCommand === 'string') {
    return nodeCommand;
  }
  return resolveBundledNodePath(rootDir, platform) || 'node';
}

function resolveVsCodeUserDir(homeDir, env, platform) {
  if (env.VSCODE_USER_DIR) {
    return path.resolve(env.VSCODE_USER_DIR);
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    return path.join(appData, 'Code', 'User');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'Code', 'User');
  }
  return path.join(homeDir, '.config', 'Code', 'User');
}

function resolveClaudeDesktopConfigPath(homeDir, env, platform) {
  if (env.CLAUDE_DESKTOP_CONFIG) {
    return path.resolve(env.CLAUDE_DESKTOP_CONFIG);
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    return path.join(appData, 'Claude', 'claude_desktop_config.json');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  return path.join(homeDir, '.config', 'Claude', 'claude_desktop_config.json');
}

function discoverDeepSeekProfiles(dshDir) {
  const profilesDir = path.join(dshDir, 'profiles');
  const found = [];
  const defaultDesktop = path.join(profilesDir, 'desktop', 'cordis.patch.yml');
  if (fs.existsSync(profilesDir)) {
    try {
      for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(profilesDir, entry.name, 'cordis.patch.yml');
        if (fs.existsSync(candidate)) {
          found.push({ profile: entry.name, path: candidate });
        }
      }
    } catch (_e) {}
  }
  if (found.length === 0) {
    found.push({ profile: 'desktop', path: defaultDesktop });
  }
  return found;
}

function getHostTargets(homeDir = os.homedir(), env = process.env, platform = process.platform, options = {}) {
  const nodeCommand = resolveNodeCommand({
    rootDir: options.rootDir || ROOT,
    platform,
    nodeCommand: options.nodeCommand
  });
  const geminiDir = env.GEMINI_DIR || path.join(homeDir, '.gemini');
  const antigravityConfigDir = path.join(geminiDir, 'config');
  const antigravityPrimaryPath = path.join(antigravityConfigDir, 'mcp_config.json');
  const antigravityLegacyPath = path.join(geminiDir, 'antigravity', 'mcp_config.json');

  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(homeDir, '.claude');
  const claudeJson = env.CLAUDE_CONFIG_DIR
    ? path.join(claudeDir, '.claude.json')
    : path.join(homeDir, '.claude.json');
  const claudeDesktopConfig = resolveClaudeDesktopConfigPath(homeDir, env, platform);

  const codexDir = env.CODEX_HOME || path.join(homeDir, '.codex');
  const dshDir = env.DSH_HOME || path.join(homeDir, '.dsh');
  const dshProfiles = discoverDeepSeekProfiles(dshDir);
  const dshCordisPath = dshProfiles[0].path;

  const windsurfDir = env.WINDSURF_CONFIG_DIR || path.join(homeDir, '.codeium', 'windsurf');
  const vscodeUserDir = resolveVsCodeUserDir(homeDir, env, platform);

  return {
    mcpConfigs: [
      {
        id: 'antigravity',
        label: 'Google Antigravity IDE',
        format: 'json',
        rootKey: 'mcpServers',
        parentDir: antigravityConfigDir,
        configPath: antigravityPrimaryPath,
        detect: () => fs.existsSync(antigravityConfigDir) || fs.existsSync(antigravityPrimaryPath),
        entry: {
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'antigravity-legacy',
        label: 'Google Antigravity IDE (Legacy)',
        format: 'json',
        rootKey: 'mcpServers',
        parentDir: path.dirname(antigravityLegacyPath),
        configPath: antigravityLegacyPath,
        detect: () => fs.existsSync(antigravityLegacyPath),
        skipReason: 'legacy mcp_config.json not present (not creating unused duplicate)',
        entry: {
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'gemini-cli',
        label: 'Gemini CLI',
        format: 'json',
        rootKey: 'mcpServers',
        parentDir: geminiDir,
        configPath: path.join(geminiDir, 'settings.json'),
        detect: () => fs.existsSync(geminiDir),
        entry: {
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'claude-code',
        label: 'Claude Code',
        format: 'json',
        rootKey: 'mcpServers',
        parentDir: path.dirname(claudeJson),
        configPath: claudeJson,
        detect: () => fs.existsSync(claudeDir) || fs.existsSync(claudeJson),
        entry: {
          type: 'stdio',
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'claude-desktop',
        label: 'Claude Desktop',
        format: 'json',
        rootKey: 'mcpServers',
        parentDir: path.dirname(claudeDesktopConfig),
        configPath: claudeDesktopConfig,
        detect: () => fs.existsSync(path.dirname(claudeDesktopConfig)),
        skipReason: 'Claude Desktop config directory not found',
        entry: {
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'codex-cli',
        label: 'OpenAI Codex CLI',
        format: 'codex',
        parentDir: codexDir,
        tomlPath: path.join(codexDir, 'config.toml'),
        jsonPath: path.join(codexDir, 'mcp_config.json'),
        detect: () => fs.existsSync(codexDir),
        entry: {
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'deepseek-harness',
        label: 'DeepSeek Harness Desktop',
        format: 'deepseek-yaml',
        parentDir: path.dirname(dshCordisPath),
        configPath: dshCordisPath,
        allConfigPaths: dshProfiles.map((p) => p.path),
        detect: () => dshProfiles.some((p) => fs.existsSync(p.path)),
        skipReason: 'cordis.patch.yml not found'
      },
      {
        id: 'windsurf',
        label: 'Windsurf',
        format: 'json',
        rootKey: 'mcpServers',
        parentDir: windsurfDir,
        configPath: path.join(windsurfDir, 'mcp_config.json'),
        detect: () => fs.existsSync(windsurfDir),
        entry: {
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      },
      {
        id: 'vscode',
        label: 'VS Code',
        format: 'json',
        rootKey: 'servers',
        parentDir: vscodeUserDir,
        configPath: path.join(vscodeUserDir, 'mcp.json'),
        detect: () => fs.existsSync(vscodeUserDir),
        entry: {
          type: 'stdio',
          command: nodeCommand,
          args: [MCP_SERVER_PATH]
        }
      }
    ],
    skillDirs: [
      {
        id: 'antigravity-skill',
        label: 'Antigravity / Gemini',
        detect: () => fs.existsSync(geminiDir),
        destDir: path.join(geminiDir, 'config', 'skills', 'di-drive-control')
      },
      {
        id: 'claude-skill',
        label: 'Claude Code',
        detect: () => fs.existsSync(claudeDir),
        destDir: path.join(claudeDir, 'skills', 'di-drive-control')
      },
      {
        id: 'codex-skill',
        label: 'OpenAI Codex CLI',
        detect: () => fs.existsSync(codexDir),
        destDir: path.join(codexDir, 'skills', 'di-drive-control')
      },
      {
        id: 'deepseek-skill',
        label: 'DeepSeek Harness',
        detect: () => fs.existsSync(dshDir),
        destDir: path.join(dshDir, 'skills', 'di-drive-control')
      }
    ]
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeTomlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildCodexTomlBlock(mcpServerPath, nodeCommand = 'node') {
  return [
    TOML_START_MARKER,
    '[mcp_servers.di-drive]',
    `command = "${escapeTomlString(nodeCommand)}"`,
    `args = ["${escapeTomlString(mcpServerPath)}"]`,
    'startup_timeout_sec = 30',
    TOML_END_MARKER
  ].join('\n');
}

function upsertCodexToml(existingContent, mcpServerPath, nodeCommand = 'node') {
  const block = buildCodexTomlBlock(mcpServerPath, nodeCommand);
  const markerRe = new RegExp(
    `${escapeRegExp(TOML_START_MARKER)}[\\s\\S]*?${escapeRegExp(TOML_END_MARKER)}`,
    'm'
  );
  if (markerRe.test(existingContent)) {
    return `${existingContent.replace(markerRe, block).trimEnd()}\n`;
  }
  const sectionRe = /^\[mcp_servers\.(?:"di-drive"|di-drive)\][\s\S]*?(?=^\[|(?![\s\S]))/m;
  if (sectionRe.test(existingContent)) {
    return `${existingContent.replace(sectionRe, `${block}\n`).trimEnd()}\n`;
  }
  const trimmed = existingContent.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

function buildDeepSeekYamlBlock(nodePath = process.execPath, mcpServerPath = MCP_SERVER_PATH) {
  return [
    YAML_START_MARKER,
    '- insert:',
    '    - id: mcp-di-drive',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: di-drive',
    '        transport: stdio',
    `        command: ${JSON.stringify(nodePath)}`,
    '        args:',
    `          - ${JSON.stringify(mcpServerPath)}`,
    YAML_END_MARKER
  ].join('\n');
}

function upsertDeepSeekCordisYaml(existingContent, nodePath = process.execPath, mcpServerPath = MCP_SERVER_PATH) {
  const block = buildDeepSeekYamlBlock(nodePath, mcpServerPath);
  const markerRe = new RegExp(
    `${escapeRegExp(YAML_START_MARKER)}[\\s\\S]*?${escapeRegExp(YAML_END_MARKER)}`,
    'm'
  );
  if (markerRe.test(existingContent)) {
    return {
      action: 'update',
      content: `${existingContent.replace(markerRe, block).trimEnd()}\n`
    };
  }
  const unguardedBlockRe = /^- insert:\r?\n\s+- id:\s*mcp-di-drive\b[\s\S]*?(?=^- |\r?\n#|$)/m;
  if (unguardedBlockRe.test(existingContent)) {
    return {
      action: 'update',
      content: `${existingContent.replace(unguardedBlockRe, `${block}\n`).trimEnd()}\n`
    };
  }
  const trimmed = existingContent.trimEnd();
  return {
    action: trimmed ? 'append' : 'create',
    content: trimmed ? `${trimmed}\n${block}\n` : `${block}\n`
  };
}

function upsertJsonMcpConfig(configPath, entry, { dryRun = false, rootKey = 'mcpServers' } = {}) {
  let data = {};
  let existed = false;
  if (fs.existsSync(configPath)) {
    existed = true;
    const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (raw) {
      data = JSON.parse(raw);
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Expected JSON object in ${configPath}`);
  }
  const currentBucket =
    data[rootKey] && typeof data[rootKey] === 'object' && !Array.isArray(data[rootKey])
      ? data[rootKey]
      : {};
  const existingServers = Object.keys(currentBucket);
  const hadDiDrive = existingServers.includes('di-drive');
  const nextData = {
    ...data,
    [rootKey]: {
      ...currentBucket,
      'di-drive': entry
    }
  };

  if (!dryRun) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    if (existed) {
      fs.copyFileSync(configPath, `${configPath}.bak-di-drive`);
    }
    fs.writeFileSync(configPath, `${JSON.stringify(nextData, null, 2)}\n`, 'utf8');
  }

  return {
    action: hadDiDrive ? 'update' : (existed ? 'merge' : 'create'),
    preservedServers: existingServers.filter((name) => name !== 'di-drive')
  };
}

function runInstall(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const skipBuild = Boolean(options.skipBuild);
  const forceBuild = Boolean(options.forceBuild);
  const skipShortcut = Boolean(options.skipShortcut);
  const quiet = Boolean(options.quiet);
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const rootDir = options.rootDir || ROOT;
  const bundledNode = resolveBundledNodePath(rootDir, platform);
  const nodeCommand = resolveNodeCommand({ rootDir, platform, nodeCommand: options.nodeCommand });
  const nodePath = options.nodePath || bundledNode || process.execPath;

  const log = quiet ? () => {} : (msg) => console.log(msg);
  const step = (msg) => log(`\n▶ ${msg}`);
  const ok = (msg) => log(`  ✔ ${msg}`);
  const warn = (msg) => log(`  ⚠ ${msg}`);
  const prefix = dryRun ? '[dry-run] ' : '';

  const report = {
    version: PKG.version,
    dryRun,
    nativeBuilt: false,
    mcpRegistered: [],
    mcpSkipped: [],
    skillsInstalled: [],
    skillsSkipped: [],
    shortcutResult: null,
    errors: []
  };

  log(`DI Dive v${PKG.version} — Universal All-Panel Installer${dryRun ? ' (DRY RUN — no files will be modified)' : ''}`);

  // 1. Build Native Win64 Daemon ---------------------------------------------
  step('Checking Win64 Native UIA/Capture/Overlay Engine');
  if (skipBuild) {
    ok(`${prefix}Skipped native build (--skip-build).`);
  } else if (platform !== 'win32') {
    warn(`${prefix}Non-Windows platform (${platform}); skipped Win64 csc.exe compile.`);
  } else if (dryRun) {
    if (fs.existsSync(NATIVE_OUT_EXE)) {
      ok(`${prefix}Native engine present at ${NATIVE_OUT_EXE} (would verify SHA-256 via native/windows/build.js).`);
    } else {
      ok(`${prefix}Would compile ${NATIVE_OUT_EXE} via native/windows/build.js.`);
    }
  } else {
    try {
      const { ensureNativeBuilt } = require(NATIVE_BUILD_MODULE);
      const outExe = ensureNativeBuilt({ force: forceBuild, quiet });
      report.nativeBuilt = true;
      ok(`Native engine ready: ${outExe}`);
    } catch (err) {
      report.errors.push(`native-build: ${err.message}`);
      warn(`Native engine build failed: ${err.message}`);
    }
  }

  // 2. Register MCP Server `"di-drive"` across detected AI hosts -------------
  step('Registering MCP server "di-drive" across detected AI panels');
  const targets = getHostTargets(homeDir, env, platform, { rootDir, nodeCommand });

  for (const host of targets.mcpConfigs) {
    if (!host.detect()) {
      const reason = host.skipReason || 'parent config directory not found';
      report.mcpSkipped.push({ id: host.id, label: host.label, reason });
      warn(`${host.label}: skipped (${reason}: ${host.configPath || host.parentDir})`);
      continue;
    }

    try {
      if (host.format === 'json') {
        const res = upsertJsonMcpConfig(host.configPath, host.entry, {
          dryRun,
          rootKey: host.rootKey || 'mcpServers'
        });
        report.mcpRegistered.push({
          id: host.id,
          label: host.label,
          path: host.configPath,
          action: res.action,
          preservedServers: res.preservedServers
        });
        const kept = res.preservedServers.length ? ` (preserved: ${res.preservedServers.join(', ')})` : '';
        ok(`${prefix}${host.label}: ${res.action} "di-drive" in ${host.configPath}${kept}`);
      } else if (host.format === 'codex') {
        const hasToml = fs.existsSync(host.tomlPath);
        const hasJson = fs.existsSync(host.jsonPath);
        if (hasToml || !hasJson) {
          const current = hasToml ? fs.readFileSync(host.tomlPath, 'utf8') : '';
          const updated = upsertCodexToml(current, MCP_SERVER_PATH, nodeCommand);
          if (!dryRun) {
            if (hasToml) fs.copyFileSync(host.tomlPath, `${host.tomlPath}.bak-di-drive`);
            fs.writeFileSync(host.tomlPath, updated, 'utf8');
          }
          const action = current.includes('[mcp_servers.di-drive]') ? 'update' : (hasToml ? 'append' : 'create');
          report.mcpRegistered.push({ id: host.id, label: host.label, path: host.tomlPath, action });
          ok(`${prefix}${host.label}: ${action} [mcp_servers.di-drive] in ${host.tomlPath}`);
        }
        if (hasJson) {
          const res = upsertJsonMcpConfig(host.jsonPath, host.entry, { dryRun, rootKey: 'mcpServers' });
          report.mcpRegistered.push({
            id: `${host.id}-json`,
            label: `${host.label} (JSON)`,
            path: host.jsonPath,
            action: res.action,
            preservedServers: res.preservedServers
          });
          ok(`${prefix}${host.label} (JSON): ${res.action} "di-drive" in ${host.jsonPath}`);
        }
      } else if (host.format === 'deepseek-yaml') {
        const targetPaths = (Array.isArray(host.allConfigPaths) && host.allConfigPaths.length > 0
          ? host.allConfigPaths
          : [host.configPath]
        ).filter((p) => fs.existsSync(p));
        for (const cfgPath of targetPaths) {
          const current = fs.readFileSync(cfgPath, 'utf8');
          const res = upsertDeepSeekCordisYaml(current, nodePath, MCP_SERVER_PATH);
          if (!dryRun) {
            fs.copyFileSync(cfgPath, `${cfgPath}.bak-di-drive`);
            fs.writeFileSync(cfgPath, res.content, 'utf8');
          }
          report.mcpRegistered.push({
            id: host.id,
            label: host.label,
            path: cfgPath,
            action: res.action
          });
          ok(`${prefix}${host.label}: ${res.action} mcp-di-drive YAML block in ${cfgPath}`);
        }
      }
    } catch (err) {
      report.errors.push(`${host.id}: ${err.message}`);
      warn(`${host.label}: failed (${err.message})`);
    }
  }

  // 3. Install Agent Skill (`skills/di-drive-control/SKILL.md`) --------------
  step('Installing di-drive-control agent skill into detected host skill directories');
  if (!fs.existsSync(SKILL_SOURCE)) {
    const msg = `Skill source not found at ${SKILL_SOURCE}`;
    report.errors.push(msg);
    warn(msg);
  } else {
    for (const target of targets.skillDirs) {
      if (!target.detect()) {
        report.skillsSkipped.push({ id: target.id, label: target.label });
        warn(`${target.label}: skipped (host config directory not detected)`);
        continue;
      }
      const destFile = path.join(target.destDir, 'SKILL.md');
      try {
        if (!dryRun) {
          fs.mkdirSync(target.destDir, { recursive: true });
          fs.copyFileSync(SKILL_SOURCE, destFile);
        }
        report.skillsInstalled.push({ id: target.id, label: target.label, path: destFile });
        ok(`${prefix}${target.label}: ${dryRun ? 'would install' : 'installed'} ${destFile}`);
      } catch (err) {
        report.errors.push(`${target.id}: ${err.message}`);
        warn(`${target.label}: failed (${err.message})`);
      }
    }
  }

  // 4. Optional Windows Desktop & Start Menu App Shortcut --------------------
  const desktopDir = path.join(homeDir, 'Desktop');
  if (platform === 'win32' && !skipShortcut && fs.existsSync(desktopDir)) {
    step('Creating DI Dive Desktop & Start Menu app shortcut');
    try {
      const { createDesktopShortcut } = require('./create-desktop-shortcut');
      const scRes = createDesktopShortcut({
        dryRun,
        quiet: true,
        homeDir,
        env,
        platform,
        desktopDir
      });
      report.shortcutResult = scRes;
      ok(`${prefix}Desktop shortcut: ${scRes.desktopShortcut}`);
    } catch (err) {
      report.errors.push(`desktop-shortcut: ${err.message}`);
      warn(`Desktop shortcut skipped: ${err.message}`);
    }
  }

  const stateDir = env.DI_DRIVE_STATE_DIR
    ? path.resolve(env.DI_DRIVE_STATE_DIR)
    : path.join(homeDir, '.di-drive');
  const auditLogPath = path.join(stateDir, 'audit.jsonl');

  log(`
══════════════════════════════════════════════════════════════════════
 DI Dive v${PKG.version} ${dryRun ? 'Dry-Run Summary' : (report.errors.length ? 'Installation Failed' : 'Installation Complete')}
  • MCP Server:     ${nodeCommand} ${MCP_SERVER_PATH}
  • Command HUD:    http://127.0.0.1:17420/hud  (run: npm run hud)
  • Panels Wired:   ${report.mcpRegistered.length}
  • Skills Synced:  ${report.skillsInstalled.length}
══════════════════════════════════════════════════════════════════════
 ┌──────────────────────────────────────────────────────────────────┐
 │ Security & Privacy Transparency Notice                           │
 ├──────────────────────────────────────────────────────────────────┤
 │ • Local-Only    : 127.0.0.1 loopback + 256-bit Bearer + Origin   │
 │                   0 bytes leave localhost for UIA/local tools;   │
 │                   cloud Vision/Voice is opt-in (GEMINI_API_KEY). │
 │ • Kill Switches : Ctrl+Alt+Shift+P | Double-Esc | Mouse >80px    │
 │ • Auto-Pause    : Automatically blocks password managers, UAC,   │
 │                   Lock Screen, and banking/payment windows.      │
 │ • Audit Log     : ${auditLogPath}
 │                   (records allowed & blocked calls; zero secrets)│
 │ • Safer Modes   : Set DI_DRIVE_AUTONOMY_MODE=ask or read_only    │
 │ • Uninstall     : npx -y di-drive uninstall                      │
 └──────────────────────────────────────────────────────────────────┘`);

  return report;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const report = runInstall({
    dryRun: argv.includes('--dry-run'),
    skipBuild: argv.includes('--skip-build'),
    forceBuild: argv.includes('--force-build'),
    skipShortcut: argv.includes('--skip-shortcut') || !argv.includes('--with-shortcut') || argv.includes('--no-shortcut'),
    quiet: argv.includes('--quiet')
  });
  if (report.errors.length > 0) {
    process.exitCode = 1;
  }
}

function commandExistsOnSystem(cmd, env = process.env, platform = process.platform) {
  const clean = String(cmd || '').trim().replace(/^"(.*)"$/, '$1');
  if (!clean) return false;
  if (path.isAbsolute(clean) || /[\\/]/.test(clean)) {
    return fs.existsSync(clean);
  }
  const pathVar = String(env.PATH || env.Path || process.env.PATH || process.env.Path || '');
  const dirs = pathVar.split(path.delimiter).filter(Boolean);
  const exts =
    platform === 'win32'
      ? ['', ...String(env.PATHEXT || process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)]
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, clean.toLowerCase().endsWith(ext.toLowerCase()) ? clean : `${clean}${ext}`);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return true;
        }
      } catch (_e) {}
    }
  }
  return false;
}

function normalizePathForCompare(p) {
  if (!p) return '';
  const resolved = path.resolve(String(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function inspectHostTargetStatus(host, { env = process.env, platform = process.platform, rootDir = ROOT } = {}) {
  const expectedServerPath = normalizePathForCompare(path.resolve(rootDir, 'src', 'mcp-server.js'));
  const base = {
    configured: false,
    disabled: false,
    command: null,
    commandExists: false,
    args: [],
    entrypointPath: null,
    entrypointExists: false,
    pointsToCurrentRoot: false,
    issues: [],
    connectionBasis: 'not_configured'
  };

  try {
    if (host.format === 'json') {
      if (!fs.existsSync(host.configPath)) return base;
      const raw = fs.readFileSync(host.configPath, 'utf8').replace(/^\uFEFF/, '').trim();
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      const bucket = parsed && parsed[host.rootKey || 'mcpServers'];
      const entry = bucket && typeof bucket === 'object' ? bucket['di-drive'] : null;
      if (!entry || typeof entry !== 'object') return base;
      base.configured = true;
      base.disabled = Boolean(entry.disabled === true || entry.enabled === false);
      base.command = typeof entry.command === 'string' ? entry.command.trim() : null;
      base.args = Array.isArray(entry.args) ? entry.args.map((a) => String(a)) : [];
      base.entrypointPath = base.args[0] || null;
      base.commandExists = commandExistsOnSystem(base.command, env, platform);
      base.entrypointExists = Boolean(base.entrypointPath && fs.existsSync(base.entrypointPath));
      base.pointsToCurrentRoot = Boolean(
        base.entrypointPath && normalizePathForCompare(base.entrypointPath) === expectedServerPath
      );
    } else if (host.format === 'codex') {
      let foundBlock = null;
      if (fs.existsSync(host.tomlPath)) {
        const tomlText = fs.readFileSync(host.tomlPath, 'utf8');
        const m = tomlText.match(/\[mcp_servers\.(?:"di-drive"|di-drive)\][\s\S]*?(?=\r?\n\[|$)/i);
        if (m) foundBlock = m[0];
      }
      if (foundBlock) {
        base.configured = true;
        base.disabled = /^\s*enabled\s*=\s*false\b/im.test(foundBlock);
        const cmdM = foundBlock.match(/^\s*command\s*=\s*"([^"]+)"/im);
        const argsM = foundBlock.match(/^\s*args\s*=\s*\[([^\]]*)\]/im);
        base.command = cmdM ? cmdM[1].replace(/\\\\/g, '\\').replace(/\\"/g, '"') : null;
        if (argsM) {
          const parsedArgs = [];
          for (const am of argsM[1].matchAll(/"([^"]+)"/g)) {
            parsedArgs.push(am[1].replace(/\\\\/g, '\\').replace(/\\"/g, '"'));
          }
          base.args = parsedArgs;
        }
        base.entrypointPath = base.args[0] || null;
        base.commandExists = commandExistsOnSystem(base.command, env, platform);
        base.entrypointExists = Boolean(base.entrypointPath && fs.existsSync(base.entrypointPath));
        base.pointsToCurrentRoot = Boolean(
          base.entrypointPath && normalizePathForCompare(base.entrypointPath) === expectedServerPath
        );
      } else if (fs.existsSync(host.jsonPath)) {
        const parsed = JSON.parse(fs.readFileSync(host.jsonPath, 'utf8').replace(/^\uFEFF/, '').trim() || '{}');
        const entry = parsed?.mcpServers?.['di-drive'];
        if (entry && typeof entry === 'object') {
          base.configured = true;
          base.disabled = Boolean(entry.disabled === true || entry.enabled === false);
          base.command = typeof entry.command === 'string' ? entry.command.trim() : null;
          base.args = Array.isArray(entry.args) ? entry.args.map((a) => String(a)) : [];
          base.entrypointPath = base.args[0] || null;
          base.commandExists = commandExistsOnSystem(base.command, env, platform);
          base.entrypointExists = Boolean(base.entrypointPath && fs.existsSync(base.entrypointPath));
          base.pointsToCurrentRoot = Boolean(
            base.entrypointPath && normalizePathForCompare(base.entrypointPath) === expectedServerPath
          );
        }
      }
    } else if (host.format === 'deepseek-yaml') {
      const paths = Array.isArray(host.allConfigPaths) ? host.allConfigPaths : [host.configPath];
      for (const p of paths) {
        if (!fs.existsSync(p)) continue;
        const txt = fs.readFileSync(p, 'utf8');
        const m =
          txt.match(/# >>> di-drive mcp start >>>[\s\S]*?# <<< di-drive mcp end <<</) ||
          txt.match(/- id:\s*mcp-di-drive\b[\s\S]{0,500}/);
        if (!m) continue;
        const block = m[0];
        base.configured = true;
        base.disabled = /^\s*enabled:\s*false\b/im.test(block);
        const cmdM = block.match(/^\s*command:\s*"?([^"\r\n]+)"?/im);
        const argM = block.match(/^\s*-\s*"?([^"\r\n]*mcp-server\.js[^"\r\n]*)"?/im);
        base.command = cmdM ? cmdM[1].replace(/\\\\/g, '\\').replace(/\\"/g, '"').trim() : null;
        base.args = argM ? [argM[1].replace(/\\\\/g, '\\').replace(/\\"/g, '"').trim()] : [];
        base.entrypointPath = base.args[0] || null;
        base.commandExists = commandExistsOnSystem(base.command, env, platform);
        base.entrypointExists = Boolean(base.entrypointPath && fs.existsSync(base.entrypointPath));
        base.pointsToCurrentRoot = Boolean(
          base.entrypointPath && normalizePathForCompare(base.entrypointPath) === expectedServerPath
        );
        break;
      }
    }
  } catch (err) {
    base.issues.push(`config_parse_error: ${err.message}`);
  }

  if (base.configured) {
    if (base.disabled) base.issues.push('server_disabled_in_config');
    if (!base.command) base.issues.push('missing_command');
    else if (!base.commandExists) base.issues.push(`command_not_found:${base.command}`);
    if (!base.entrypointPath) base.issues.push('missing_mcp_server_arg');
    else if (!base.entrypointExists) base.issues.push(`entrypoint_not_found:${base.entrypointPath}`);
    base.connectionBasis = base.disabled
      ? 'disabled'
      : base.issues.length === 0
        ? 'config_verified_only'
        : 'config_broken';
  }
  return base;
}

function isHostTargetConnected(host, opts = {}) {
  const info = inspectHostTargetStatus(host, opts);
  return Boolean(info.configured && !info.disabled && info.commandExists && info.entrypointExists);
}

function listHostConnectorStatuses({ homeDir = os.homedir(), env = process.env, platform = process.platform, pairedHost = 'auto', rootDir = ROOT } = {}) {
  const targets = getHostTargets(homeDir, env, platform, { rootDir });
  const normalizedPaired = String(pairedHost || 'auto').toLowerCase();
  return targets.mcpConfigs
    .filter((h) => h.id !== 'antigravity-legacy')
    .map((h) => {
      const detected = Boolean(h.detect());
      const info = detected
        ? inspectHostTargetStatus(h, { env, platform, rootDir })
        : {
            configured: false,
            disabled: false,
            command: null,
            commandExists: false,
            args: [],
            entrypointPath: null,
            entrypointExists: false,
            pointsToCurrentRoot: false,
            issues: [],
            connectionBasis: 'not_configured'
          };
      const connected = Boolean(
        detected && info.configured && !info.disabled && info.commandExists && info.entrypointExists
      );
      const paired =
        normalizedPaired === h.id ||
        (normalizedPaired === 'claude' && (h.id === 'claude-code' || h.id === 'claude-desktop')) ||
        (normalizedPaired === 'codex' && h.id === 'codex-cli') ||
        (normalizedPaired === 'deepseek' && h.id === 'deepseek-harness');
      return {
        id: h.id,
        label: h.label,
        detected,
        configured: info.configured,
        disabled: info.disabled,
        command: info.command,
        commandExists: info.commandExists,
        args: info.args,
        entrypointPath: info.entrypointPath,
        entrypointExists: info.entrypointExists,
        pointsToCurrentRoot: info.pointsToCurrentRoot,
        issues: info.issues,
        connectionBasis: info.connectionBasis,
        connected,
        paired,
        configPath: h.configPath || h.tomlPath || h.parentDir
      };
    });
}

function connectHostTarget(hostId = 'all', { dryRun = false, homeDir = os.homedir(), env = process.env, platform = process.platform, rootDir = ROOT, nodeCommand, nodePath } = {}) {
  const bundledNode = resolveBundledNodePath(rootDir, platform);
  const effectiveNodeCommand = resolveNodeCommand({ rootDir, platform, nodeCommand });
  const effectiveNodePath = nodePath || bundledNode || process.execPath;
  const clean = String(hostId || 'all').trim().toLowerCase();
  if (clean === 'all') {
    return runInstall({ dryRun, skipBuild: true, skipShortcut: true, quiet: true, homeDir, env, platform, rootDir, nodeCommand: effectiveNodeCommand, nodePath: effectiveNodePath });
  }
  const aliasMap = {
    agy: ['antigravity'],
    claude: ['claude-code', 'claude-desktop'],
    codex: ['codex-cli'],
    chatgpt: ['codex-cli'],
    deepseek: ['deepseek-harness'],
    gemini: ['gemini-cli'],
    code: ['vscode']
  };
  const wanted = new Set(aliasMap[clean] || [clean]);
  const targets = getHostTargets(homeDir, env, platform, { rootDir, nodeCommand: effectiveNodeCommand });
  const matched = targets.mcpConfigs.filter((h) => wanted.has(h.id));
  if (matched.length === 0) {
    throw new Error(`Unknown host target "${hostId}".`);
  }
  const report = { host: clean, dryRun, connected: [], skipped: [], errors: [] };
  for (const host of matched) {
    try {
      if (host.format === 'json') {
        const res = upsertJsonMcpConfig(host.configPath, host.entry, { dryRun, rootKey: host.rootKey || 'mcpServers' });
        report.connected.push({ id: host.id, label: host.label, path: host.configPath, action: res.action });
      } else if (host.format === 'codex') {
        if (!dryRun) fs.mkdirSync(host.parentDir, { recursive: true });
        const hasToml = fs.existsSync(host.tomlPath);
        const current = hasToml ? fs.readFileSync(host.tomlPath, 'utf8') : '';
        const updated = upsertCodexToml(current, MCP_SERVER_PATH, effectiveNodeCommand);
        if (!dryRun) {
          if (hasToml) fs.copyFileSync(host.tomlPath, `${host.tomlPath}.bak-di-drive`);
          fs.writeFileSync(host.tomlPath, updated, 'utf8');
        }
        report.connected.push({ id: host.id, label: host.label, path: host.tomlPath, action: hasToml ? 'update' : 'create' });
      } else if (host.format === 'deepseek-yaml') {
        const targetPaths = (Array.isArray(host.allConfigPaths) ? host.allConfigPaths : [host.configPath]).filter((p) => fs.existsSync(p));
        if (targetPaths.length === 0) {
          report.skipped.push({ id: host.id, label: host.label, reason: 'DeepSeek Harness profile cordis.patch.yml not found' });
          continue;
        }
        for (const cfgPath of targetPaths) {
          const current = fs.readFileSync(cfgPath, 'utf8');
          const res = upsertDeepSeekCordisYaml(current, effectiveNodePath, MCP_SERVER_PATH);
          if (!dryRun) {
            fs.copyFileSync(cfgPath, `${cfgPath}.bak-di-drive`);
            fs.writeFileSync(cfgPath, res.content, 'utf8');
          }
          report.connected.push({ id: host.id, label: host.label, path: cfgPath, action: res.action });
        }
      }
    } catch (err) {
      report.errors.push(`${host.id}: ${err.message}`);
    }
  }
  return report;
}

module.exports = {
  runInstall,
  resolveBundledNodePath,
  resolveNodeCommand,
  getHostTargets,
  inspectHostTargetStatus,
  listHostConnectorStatuses,
  connectHostTarget,
  discoverDeepSeekProfiles,
  upsertCodexToml,
  buildDeepSeekYamlBlock,
  upsertDeepSeekCordisYaml,
  upsertJsonMcpConfig,
  TOML_START_MARKER,
  TOML_END_MARKER,
  YAML_START_MARKER,
  YAML_END_MARKER
};

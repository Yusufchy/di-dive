#!/usr/bin/env node
/**
 * Universal All-Panel Installer & Transactional `di-drive` -> `di-dive` Migrator for DI Dive.
 *
 *  1. Compiles `native/windows/bin/di-dive-native.exe` via built-in .NET 4.x `csc.exe`
 *     (unless `--skip-build` or `--dry-run` is passed).
 *  2. Migrates `~/.di-drive` state data once into `~/.di-dive` while strictly preserving
 *     `safety-state.json` (autonomyMode, paused, killSwitchLatched), token ACL, and sessions.
 *  3. Transactionally registers/migrates MCP server `"di-dive"` across all 8 supported AI clients
 *     (Antigravity, Gemini CLI, Claude Code, Claude Desktop, Codex CLI, DeepSeek Harness, Windsurf,
 *     VS Code — plus legacy Antigravity if present):
 *       - Backs up each config before editing (`.bak-di-dive-migrate`)
 *       - Moves legacy `di-drive` entries to `di-dive` preserving custom `args` & `env`
 *       - NEVER leaves both `di-drive` and `di-dive` keys (eliminates duplicate processes/tools)
 *       - Verifies written output and automatically restores from backup on any failure
 *  4. Migrates `mcp__di-drive__` -> `mcp__di-dive__` in permission allow/deny lists, hooks, and rules
 *     while strictly preserving every deny/safety rule and never widening permissions.
 *  5. Installs `skills/di-dive-control/SKILL.md` and removes legacy `di-drive-control` copies.
 *  6. Detects running/mixed old-and-new processes and advises host restart when needed.
 *
 * Zero external npm dependencies (Node.js >= 18).
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  getDiDiveEnv,
  migrateLegacyStateDirOnce
} = require('../src/config');

const ROOT = path.resolve(__dirname, '..');
const MCP_SERVER_PATH = path.resolve(ROOT, 'src', 'mcp-server.js');
const SKILL_SOURCE = path.resolve(ROOT, 'skills', 'di-dive-control', 'SKILL.md');
const NATIVE_BUILD_MODULE = path.resolve(ROOT, 'native', 'windows', 'build.js');
const NATIVE_OUT_EXE = path.resolve(ROOT, 'native', 'windows', 'bin', 'di-dive-native.exe');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const SERVER_KEY = 'di-dive';
const LEGACY_SERVER_KEY = 'di-drive';

const TOML_START_MARKER = '# >>> di-dive mcp start >>>';
const TOML_END_MARKER = '# <<< di-dive mcp end <<<';
const LEGACY_TOML_START_MARKER = '# >>> di-drive mcp start >>>';
const LEGACY_TOML_END_MARKER = '# <<< di-drive mcp end <<<';

const YAML_START_MARKER = '# >>> di-dive mcp start >>>';
const YAML_END_MARKER = '# <<< di-dive mcp end <<<';
const LEGACY_YAML_START_MARKER = '# >>> di-drive mcp start >>>';
const LEGACY_YAML_END_MARKER = '# <<< di-drive mcp end <<<';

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
  const mcpServerPath = path.resolve(options.rootDir || ROOT, 'src', 'mcp-server.js');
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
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
          args: [mcpServerPath]
        }
      }
    ],
    skillDirs: [
      {
        id: 'antigravity-skill',
        label: 'Antigravity / Gemini',
        detect: () => fs.existsSync(geminiDir),
        destDir: path.join(geminiDir, 'config', 'skills', 'di-dive-control'),
        legacyDir: path.join(geminiDir, 'config', 'skills', 'di-drive-control')
      },
      {
        id: 'claude-skill',
        label: 'Claude Code',
        detect: () => fs.existsSync(claudeDir),
        destDir: path.join(claudeDir, 'skills', 'di-dive-control'),
        legacyDir: path.join(claudeDir, 'skills', 'di-drive-control')
      },
      {
        id: 'codex-skill',
        label: 'OpenAI Codex CLI',
        detect: () => fs.existsSync(codexDir),
        destDir: path.join(codexDir, 'skills', 'di-dive-control'),
        legacyDir: path.join(codexDir, 'skills', 'di-drive-control')
      },
      {
        id: 'deepseek-skill',
        label: 'DeepSeek Harness',
        detect: () => fs.existsSync(dshDir),
        destDir: path.join(dshDir, 'skills', 'di-dive-control'),
        legacyDir: path.join(dshDir, 'skills', 'di-drive-control')
      }
    ],
    permissionFiles: [
      path.join(claudeDir, 'settings.json'),
      path.join(claudeDir, 'settings.local.json'),
      path.join(geminiDir, 'settings.json')
    ],
    ruleDirs: [
      path.join(geminiDir, 'config', 'rules'),
      path.join(claudeDir, 'rules'),
      path.join(codexDir, 'rules')
    ]
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeTomlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Atomic transactional file write with backup, custom verification, and automatic rollback on failure.
 */
function transactionalWriteFile(filePath, newContent, {
  backupSuffix = '.bak-di-dive-migrate',
  verify = null,
  dryRun = false,
  _faultHook = null
} = {}) {
  const existed = fs.existsSync(filePath);
  const backupPath = `${filePath}${backupSuffix}`;
  if (dryRun) {
    if (typeof verify === 'function') verify(newContent);
    return { written: false, dryRun: true, backupPath: existed ? backupPath : null, rolledBack: false };
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (existed) {
    fs.copyFileSync(filePath, backupPath);
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    if (typeof _faultHook === 'function') _faultHook('before_write', filePath);
    fs.writeFileSync(tmpPath, newContent, 'utf8');
    if (typeof _faultHook === 'function') _faultHook('after_tmp_write', filePath);
    fs.renameSync(tmpPath, filePath);
    if (typeof _faultHook === 'function') _faultHook('before_verify', filePath);
    const writtenContent = fs.readFileSync(filePath, 'utf8');
    if (typeof verify === 'function') verify(writtenContent);
    return { written: true, backupPath: existed ? backupPath : null, rolledBack: false };
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_c) {}
    if (existed && fs.existsSync(backupPath)) {
      try { fs.copyFileSync(backupPath, filePath); } catch (_r) {}
    } else if (!existed && fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (_u) {}
    }
    err.rolledBack = true;
    throw err;
  }
}

function mergePreservedMcpEntry(defaultEntry, legacyEntry, existingNewEntry) {
  const base = { ...defaultEntry };
  const sourceEntries = [legacyEntry, existingNewEntry].filter((e) => e && typeof e === 'object');
  if (sourceEntries.length === 0) return base;

  // Preserve custom extra CLI flags (args beyond args[0] mcp-server.js)
  const preferred = existingNewEntry || legacyEntry;
  if (Array.isArray(preferred.args) && preferred.args.length > 0) {
    const extraArgs = preferred.args.slice(1);
    const firstArg = String(preferred.args[0] || '');
    const resolvedFirst = /mcp-server\.js$/i.test(firstArg) ? defaultEntry.args[0] : firstArg;
    base.args = [resolvedFirst, ...extraArgs];
  }

  // Merge env conservatively: keep all user env vars; if both legacy and new exist, keep stricter autonomy mode
  const mergedEnv = {};
  for (const src of sourceEntries) {
    if (src.env && typeof src.env === 'object' && !Array.isArray(src.env)) {
      for (const [k, v] of Object.entries(src.env)) {
        mergedEnv[k] = v;
      }
    }
  }
  const modeRank = (m) => {
    const s = String(m || '').trim().toLowerCase();
    return s === 'read_only' ? 3 : (s === 'ask' ? 2 : (s === 'auto' ? 1 : 0));
  };
  const legacyMode = legacyEntry?.env?.DI_DIVE_AUTONOMY_MODE || legacyEntry?.env?.DI_DRIVE_AUTONOMY_MODE;
  const newMode = existingNewEntry?.env?.DI_DIVE_AUTONOMY_MODE || existingNewEntry?.env?.DI_DRIVE_AUTONOMY_MODE;
  if (legacyMode && newMode && modeRank(legacyMode) > modeRank(newMode)) {
    mergedEnv.DI_DIVE_AUTONOMY_MODE = legacyMode;
  }
  if (Object.keys(mergedEnv).length > 0) {
    base.env = mergedEnv;
  }
  if (preferred.disabled === true) base.disabled = true;
  if (preferred.enabled === false) base.enabled = false;
  return base;
}

function extractCodexEnvLines(content) {
  const envMap = {};
  const envSectionRe = /^\[mcp_servers\.(?:"di[-_]d(?:iv|riv)e"|di[-_]d(?:iv|riv)e)\.env\][\r\n]+([\s\S]*?)(?=^\[|(?![\s\S]))/gim;
  for (const m of content.matchAll(envSectionRe)) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/);
      if (kv) envMap[kv[1]] = kv[2].replace(/\\\\/g, '\\').replace(/\\"/g, '"');
    }
  }
  return envMap;
}

function extractCodexExtraArgs(content) {
  const blockRe = /^\[mcp_servers\.(?:"di[-_]d(?:iv|riv)e"|di[-_]d(?:iv|riv)e)\][\s\S]*?(?=^\[|(?![\s\S]))/im;
  const m = content.match(blockRe);
  if (!m) return [];
  const argsM = m[0].match(/^\s*args\s*=\s*\[([^\]]*)\]/im);
  if (!argsM) return [];
  const parsed = [];
  for (const am of argsM[1].matchAll(/"([^"]*)"/g)) {
    parsed.push(am[1].replace(/\\\\/g, '\\').replace(/\\"/g, '"'));
  }
  return parsed.slice(1);
}

function buildCodexTomlBlock(mcpServerPath, nodeCommand = 'node', { extraArgs = [], envMap = {} } = {}) {
  const allArgs = [mcpServerPath, ...extraArgs].map((a) => `"${escapeTomlString(a)}"`).join(', ');
  const lines = [
    TOML_START_MARKER,
    '[mcp_servers.di-dive]',
    `command = "${escapeTomlString(nodeCommand)}"`,
    `args = [${allArgs}]`,
    'startup_timeout_sec = 30'
  ];
  const envKeys = Object.keys(envMap || {});
  if (envKeys.length > 0) {
    lines.push('');
    lines.push('[mcp_servers.di-dive.env]');
    for (const k of envKeys) {
      lines.push(`${k} = "${escapeTomlString(envMap[k])}"`);
    }
  }
  lines.push(TOML_END_MARKER);
  return lines.join('\n');
}

function stripAllCodexDiDiveBlocks(content) {
  let out = String(content || '');
  const markerPatterns = [
    new RegExp(`\\r?\\n?${escapeRegExp(TOML_START_MARKER)}[\\s\\S]*?${escapeRegExp(TOML_END_MARKER)}\\r?\\n?`, 'gm'),
    new RegExp(`\\r?\\n?${escapeRegExp(LEGACY_TOML_START_MARKER)}[\\s\\S]*?${escapeRegExp(LEGACY_TOML_END_MARKER)}\\r?\\n?`, 'gm')
  ];
  for (const re of markerPatterns) out = out.replace(re, '\n');
  // Strip any unguarded [mcp_servers.di-drive], [mcp_servers.di-dive], and their .env subtables
  out = out.replace(
    /\r?\n?^\[mcp_servers\.(?:"di[-_]d(?:iv|riv)e"|di[-_]d(?:iv|riv)e)(?:\.env)?\][\s\S]*?(?=^\[|(?![\s\S]))/gim,
    '\n'
  );
  return out.replace(/\n{3,}/g, '\n\n').trimEnd();
}

function upsertCodexToml(existingContent, mcpServerPath, nodeCommand = 'node') {
  const existing = String(existingContent || '');
  const envMap = extractCodexEnvLines(existing);
  const extraArgs = extractCodexExtraArgs(existing);
  const block = buildCodexTomlBlock(mcpServerPath, nodeCommand, { extraArgs, envMap });
  const cleaned = stripAllCodexDiDiveBlocks(existing);
  return cleaned ? `${cleaned}\n\n${block}\n` : `${block}\n`;
}

function extractDeepSeekEnvLines(content) {
  const envMap = {};
  const blockM =
    content.match(/# >>> di-d(?:iv|riv)e mcp start >>>[\s\S]*?# <<< di-d(?:iv|riv)e mcp end <<</) ||
    content.match(/- id:\s*mcp-di-d(?:iv|riv)e\b[\s\S]*?(?=^- |\r?\n#|$)/m);
  if (!blockM) return envMap;
  const envBlock = blockM[0].match(/^\s+env:\s*\r?\n((?:\s+[A-Za-z0-9_]+:.*\r?\n?)*)/m);
  if (envBlock) {
    for (const line of envBlock[1].split(/\r?\n/)) {
      const kv = line.match(/^\s+([A-Za-z0-9_]+):\s*(.+?)\s*$/);
      if (kv) {
        let val = kv[2];
        try { val = JSON.parse(val); } catch (_e) { val = val.replace(/^['"]|['"]$/g, ''); }
        envMap[kv[1]] = String(val);
      }
    }
  }
  return envMap;
}

function buildDeepSeekYamlBlock(nodePath = process.execPath, mcpServerPath = MCP_SERVER_PATH, { envMap = {} } = {}) {
  const lines = [
    YAML_START_MARKER,
    '- insert:',
    '    - id: mcp-di-dive',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: di-dive',
    '        transport: stdio',
    `        command: ${JSON.stringify(nodePath)}`,
    '        args:',
    `          - ${JSON.stringify(mcpServerPath)}`
  ];
  const envKeys = Object.keys(envMap || {});
  if (envKeys.length > 0) {
    lines.push('        env:');
    for (const k of envKeys) {
      lines.push(`          ${k}: ${JSON.stringify(envMap[k])}`);
    }
  }
  lines.push(YAML_END_MARKER);
  return lines.join('\n');
}

function stripAllDeepSeekDiDiveBlocks(content) {
  let out = String(content || '');
  const markerPatterns = [
    new RegExp(`\\r?\\n?${escapeRegExp(YAML_START_MARKER)}[\\s\\S]*?${escapeRegExp(YAML_END_MARKER)}\\r?\\n?`, 'gm'),
    new RegExp(`\\r?\\n?${escapeRegExp(LEGACY_YAML_START_MARKER)}[\\s\\S]*?${escapeRegExp(LEGACY_YAML_END_MARKER)}\\r?\\n?`, 'gm')
  ];
  for (const re of markerPatterns) out = out.replace(re, '\n');
  out = out.replace(/\r?\n?^- insert:\r?\n\s+- id:\s*mcp-di-d(?:iv|riv)e\b[\s\S]*?(?=\r?\n(?:- |#)|(?![\s\S]))/gm, '\n');
  return out.replace(/\n{3,}/g, '\n\n').trimEnd();
}

function upsertDeepSeekCordisYaml(existingContent, nodePath = process.execPath, mcpServerPath = MCP_SERVER_PATH) {
  const existing = String(existingContent || '');
  const hadLegacy = /mcp-di-drive|serverName:\s*di-drive/i.test(existing);
  const hadNew = /mcp-di-dive|serverName:\s*di-dive/i.test(existing);
  const envMap = extractDeepSeekEnvLines(existing);
  const block = buildDeepSeekYamlBlock(nodePath, mcpServerPath, { envMap });
  const cleaned = stripAllDeepSeekDiDiveBlocks(existing);
  return {
    action: hadLegacy ? 'migrate' : (hadNew ? 'update' : (cleaned ? 'append' : 'create')),
    migratedFromLegacy: hadLegacy,
    content: cleaned ? `${cleaned}\n${block}\n` : `${block}\n`
  };
}

function upsertJsonMcpConfig(configPath, entry, { dryRun = false, rootKey = 'mcpServers', _faultHook = null } = {}) {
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
  const legacyEntry = Object.prototype.hasOwnProperty.call(currentBucket, LEGACY_SERVER_KEY)
    ? currentBucket[LEGACY_SERVER_KEY]
    : null;
  const existingNewEntry = Object.prototype.hasOwnProperty.call(currentBucket, SERVER_KEY)
    ? currentBucket[SERVER_KEY]
    : null;
  const hadLegacy = Boolean(legacyEntry);
  const hadNew = Boolean(existingNewEntry);

  const mergedEntry = mergePreservedMcpEntry(entry, legacyEntry, existingNewEntry);
  const nextBucket = {};
  for (const [k, v] of Object.entries(currentBucket)) {
    if (k === LEGACY_SERVER_KEY || k === SERVER_KEY) continue;
    nextBucket[k] = v;
  }
  nextBucket[SERVER_KEY] = mergedEntry;

  const nextData = {
    ...data,
    [rootKey]: nextBucket
  };
  const serialized = `${JSON.stringify(nextData, null, 2)}\n`;

  transactionalWriteFile(configPath, serialized, {
    dryRun,
    _faultHook,
    verify: (written) => {
      const check = JSON.parse(written);
      const b = check && check[rootKey];
      if (!b || !b[SERVER_KEY]) {
        throw new Error(`Verification failed: "${SERVER_KEY}" missing after write in ${configPath}`);
      }
      if (Object.prototype.hasOwnProperty.call(b, LEGACY_SERVER_KEY)) {
        throw new Error(`Verification failed: duplicate legacy "${LEGACY_SERVER_KEY}" still present in ${configPath}`);
      }
    }
  });

  return {
    action: hadLegacy ? (hadNew ? 'deduplicate_migrate' : 'migrate') : (hadNew ? 'update' : (existed ? 'merge' : 'create')),
    migratedFromLegacy: hadLegacy,
    deduplicated: hadLegacy && hadNew,
    preservedServers: existingServers.filter((name) => name !== SERVER_KEY && name !== LEGACY_SERVER_KEY)
  };
}

function replaceToolPrefixDeep(node, stats) {
  if (typeof node === 'string') {
    if (node.includes('mcp__di-drive__')) {
      stats.replacements += 1;
      return node.replace(/mcp__di-drive__/g, 'mcp__di-dive__');
    }
    return node;
  }
  if (Array.isArray(node)) {
    const mapped = node.map((item) => replaceToolPrefixDeep(item, stats));
    // Deduplicate exact identical strings after migration without dropping any distinct entry
    const out = [];
    const seen = new Set();
    for (const item of mapped) {
      if (typeof item === 'string') {
        if (seen.has(item)) continue;
        seen.add(item);
      }
      out.push(item);
    }
    return out;
  }
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      const newKey = k.includes('mcp__di-drive__') ? k.replace(/mcp__di-drive__/g, 'mcp__di-dive__') : k;
      if (newKey !== k) stats.replacements += 1;
      out[newKey] = replaceToolPrefixDeep(v, stats);
    }
    return out;
  }
  return node;
}

function countPrefixRules(list, prefix) {
  if (!Array.isArray(list)) return 0;
  return list.filter((x) => typeof x === 'string' && x.includes(prefix)).length;
}

/**
 * Migrates `mcp__di-drive__` -> `mcp__di-dive__` in permission allow/deny lists, hooks, and rules.
 * Strictly guarantees: deny/disallowed rules ALWAYS carry over; permissions are NEVER widened.
 */
function migratePermissionAndRuleFiles({
  homeDir = os.homedir(),
  env = process.env,
  platform = process.platform,
  dryRun = false,
  _faultHook = null
} = {}) {
  const targets = getHostTargets(homeDir, env, platform);
  const migrated = [];
  const errors = [];

  for (const jsonPath of targets.permissionFiles) {
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const raw = fs.readFileSync(jsonPath, 'utf8').replace(/^\uFEFF/, '');
      if (!raw.includes('mcp__di-drive__')) continue;
      const before = JSON.parse(raw);
      const beforeDenyCount =
        countPrefixRules(before?.permissions?.deny, 'mcp__di-drive__') +
        countPrefixRules(before?.permissions?.deny, 'mcp__di-dive__') +
        countPrefixRules(before?.disallowedTools, 'mcp__di-drive__') +
        countPrefixRules(before?.disallowedTools, 'mcp__di-dive__');
      const beforeAllowCount =
        countPrefixRules(before?.permissions?.allow, 'mcp__di-drive__') +
        countPrefixRules(before?.permissions?.allow, 'mcp__di-dive__') +
        countPrefixRules(before?.allowedTools, 'mcp__di-drive__') +
        countPrefixRules(before?.allowedTools, 'mcp__di-dive__');

      const stats = { replacements: 0 };
      const after = replaceToolPrefixDeep(before, stats);
      if (stats.replacements === 0) continue;

      const afterDenyCount =
        countPrefixRules(after?.permissions?.deny, 'mcp__di-dive__') +
        countPrefixRules(after?.disallowedTools, 'mcp__di-dive__');
      const afterAllowCount =
        countPrefixRules(after?.permissions?.allow, 'mcp__di-dive__') +
        countPrefixRules(after?.allowedTools, 'mcp__di-dive__');

      // Hard safety checks: deny must never shrink (except exact dedup of identical already-migrated rules); allow must never grow
      const expectedMinDeny = new Set([
        ...(Array.isArray(before?.permissions?.deny) ? before.permissions.deny : []),
        ...(Array.isArray(before?.disallowedTools) ? before.disallowedTools : [])
      ].filter((x) => typeof x === 'string' && /mcp__di-d(?:iv|riv)e__/.test(x))
        .map((x) => x.replace(/mcp__di-drive__/g, 'mcp__di-dive__'))).size;

      if (afterDenyCount < expectedMinDeny) {
        throw new Error(`Safety invariant failed: deny rule count dropped (${afterDenyCount} < ${expectedMinDeny})`);
      }
      if (afterAllowCount > beforeAllowCount) {
        throw new Error(`Safety invariant failed: allow list widened (${afterAllowCount} > ${beforeAllowCount})`);
      }

      const serialized = `${JSON.stringify(after, null, 2)}\n`;
      transactionalWriteFile(jsonPath, serialized, {
        dryRun,
        _faultHook,
        verify: (written) => {
          const parsed = JSON.parse(written);
          if (written.includes('mcp__di-drive__')) {
            throw new Error(`Legacy mcp__di-drive__ still present in ${jsonPath}`);
          }
          const checkDeny =
            countPrefixRules(parsed?.permissions?.deny, 'mcp__di-dive__') +
            countPrefixRules(parsed?.disallowedTools, 'mcp__di-dive__');
          if (checkDeny < expectedMinDeny) {
            throw new Error(`Post-write verification failed: deny rules missing in ${jsonPath}`);
          }
        }
      });
      migrated.push({
        type: 'json_permissions',
        path: jsonPath,
        replacements: stats.replacements,
        denyPreserved: afterDenyCount,
        beforeDenyCount
      });
    } catch (err) {
      errors.push(`permissions(${jsonPath}): ${err.message}`);
    }
  }

  for (const dir of targets.ruleDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const filePath = path.join(dir, entry.name);
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw.includes('mcp__di-drive__')) continue;
        const count = (raw.match(/mcp__di-drive__/g) || []).length;
        const updated = raw.replace(/mcp__di-drive__/g, 'mcp__di-dive__');
        transactionalWriteFile(filePath, updated, {
          dryRun,
          _faultHook,
          verify: (written) => {
            if (written.includes('mcp__di-drive__')) {
              throw new Error(`Legacy mcp__di-drive__ still present in ${filePath}`);
            }
          }
        });
        migrated.push({ type: 'rule_file', path: filePath, replacements: count });
      }
    } catch (err) {
      errors.push(`rules(${dir}): ${err.message}`);
    }
  }

  return { migrated, errors };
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
  const _faultHook = typeof options._faultHook === 'function' ? options._faultHook : null;
  const mcpServerPath = path.resolve(rootDir, 'src', 'mcp-server.js');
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
    serverKey: SERVER_KEY,
    dryRun,
    nativeBuilt: false,
    stateMigration: null,
    mcpRegistered: [],
    mcpSkipped: [],
    permissionsMigrated: [],
    skillsInstalled: [],
    skillsSkipped: [],
    shortcutResult: null,
    restartNotice: null,
    errors: []
  };

  log(`DI Dive v${PKG.version} — Universal All-Panel Installer & Migrator${dryRun ? ' (DRY RUN — no files will be modified)' : ''}`);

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

  // 1b. One-Time Safe Data Folder Migration (~/.di-drive -> ~/.di-dive) ------
  step('Migrating state folder (~/.di-drive -> ~/.di-dive, preserving safety state)');
  try {
    const migRes = migrateLegacyStateDirOnce({ homeDir, env, dryRun });
    report.stateMigration = migRes;
    if (migRes.migrated) {
      ok(`Migrated ${migRes.copiedFiles.length} file(s) from ${migRes.legacyDir} -> ${migRes.targetDir} (safetyPreserved=${migRes.safetyMerged})`);
    } else if (migRes.wouldMigrate) {
      ok(`${prefix}Would migrate ${migRes.legacyDir} -> ${migRes.targetDir} preserving safety-state.json & token`);
    } else {
      ok(`State directory ready (${migRes.reason})`);
    }
  } catch (err) {
    report.errors.push(`state-migration: ${err.message}`);
    warn(`State migration failed: ${err.message}`);
  }

  // 2. Register & Migrate MCP Server `"di-dive"` across detected AI hosts ----
  step('Registering & migrating MCP server "di-dive" across detected AI panels');
  const targets = getHostTargets(homeDir, env, platform, { rootDir, nodeCommand });
  let anyMigrated = false;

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
          rootKey: host.rootKey || 'mcpServers',
          _faultHook
        });
        if (res.migratedFromLegacy) anyMigrated = true;
        report.mcpRegistered.push({
          id: host.id,
          label: host.label,
          path: host.configPath,
          action: res.action,
          migratedFromLegacy: res.migratedFromLegacy,
          deduplicated: res.deduplicated,
          preservedServers: res.preservedServers
        });
        const kept = res.preservedServers.length ? ` (preserved: ${res.preservedServers.join(', ')})` : '';
        ok(`${prefix}${host.label}: ${res.action} "${SERVER_KEY}" in ${host.configPath}${kept}`);
      } else if (host.format === 'codex') {
        const hasToml = fs.existsSync(host.tomlPath);
        const hasJson = fs.existsSync(host.jsonPath);
        if (hasToml || !hasJson) {
          const current = hasToml ? fs.readFileSync(host.tomlPath, 'utf8') : '';
          const hadLegacy = /mcp_servers\.(?:"di[-_]drive"|di[-_]drive)|# >>> di-drive mcp start >>>/i.test(current);
          const updated = upsertCodexToml(current, mcpServerPath, nodeCommand);
          transactionalWriteFile(host.tomlPath, updated, {
            dryRun,
            _faultHook,
            verify: (written) => {
              if (!written.includes('[mcp_servers.di-dive]')) {
                throw new Error(`Verification failed: [mcp_servers.di-dive] missing in ${host.tomlPath}`);
              }
              if (/\[mcp_servers\.(?:"di[-_]drive"|di[-_]drive)\]/i.test(written)) {
                throw new Error(`Verification failed: legacy [mcp_servers.di-drive] still present in ${host.tomlPath}`);
              }
            }
          });
          if (hadLegacy) anyMigrated = true;
          const action = hadLegacy ? 'migrate' : (current.includes('[mcp_servers.di-dive]') ? 'update' : (hasToml ? 'append' : 'create'));
          report.mcpRegistered.push({ id: host.id, label: host.label, path: host.tomlPath, action, migratedFromLegacy: hadLegacy });
          ok(`${prefix}${host.label}: ${action} [mcp_servers.di-dive] in ${host.tomlPath}`);
        }
        if (hasJson) {
          const res = upsertJsonMcpConfig(host.jsonPath, host.entry, { dryRun, rootKey: 'mcpServers', _faultHook });
          if (res.migratedFromLegacy) anyMigrated = true;
          report.mcpRegistered.push({
            id: `${host.id}-json`,
            label: `${host.label} (JSON)`,
            path: host.jsonPath,
            action: res.action,
            migratedFromLegacy: res.migratedFromLegacy,
            preservedServers: res.preservedServers
          });
          ok(`${prefix}${host.label} (JSON): ${res.action} "${SERVER_KEY}" in ${host.jsonPath}`);
        }
      } else if (host.format === 'deepseek-yaml') {
        const targetPaths = (Array.isArray(host.allConfigPaths) && host.allConfigPaths.length > 0
          ? host.allConfigPaths
          : [host.configPath]
        ).filter((p) => fs.existsSync(p));
        for (const cfgPath of targetPaths) {
          const current = fs.readFileSync(cfgPath, 'utf8');
          const res = upsertDeepSeekCordisYaml(current, nodePath, mcpServerPath);
          transactionalWriteFile(cfgPath, res.content, {
            dryRun,
            _faultHook,
            verify: (written) => {
              if (!written.includes('id: mcp-di-dive') || !written.includes('serverName: di-dive')) {
                throw new Error(`Verification failed: mcp-di-dive missing in ${cfgPath}`);
              }
              if (/mcp-di-drive|serverName:\s*di-drive\b/i.test(written)) {
                throw new Error(`Verification failed: legacy mcp-di-drive still present in ${cfgPath}`);
              }
            }
          });
          if (res.migratedFromLegacy) anyMigrated = true;
          report.mcpRegistered.push({
            id: host.id,
            label: host.label,
            path: cfgPath,
            action: res.action,
            migratedFromLegacy: res.migratedFromLegacy
          });
          ok(`${prefix}${host.label}: ${res.action} mcp-di-dive YAML block in ${cfgPath}`);
        }
      }
    } catch (err) {
      report.errors.push(`${host.id}: ${err.message}`);
      warn(`${host.label}: failed (${err.message})${err.rolledBack ? ' [rolled back cleanly]' : ''}`);
    }
  }

  // 2b. Migrate permission allow/deny lists, hooks, and rules ----------------
  step('Migrating permission allow/deny rules & hooks (mcp__di-drive__ -> mcp__di-dive__)');
  const permRes = migratePermissionAndRuleFiles({ homeDir, env, platform, dryRun, _faultHook });
  report.permissionsMigrated = permRes.migrated;
  for (const m of permRes.migrated) {
    ok(`${prefix}Migrated ${m.replacements} prefix reference(s) in ${m.path}`);
  }
  for (const e of permRes.errors) {
    report.errors.push(e);
    warn(e);
  }
  if (permRes.migrated.length === 0 && permRes.errors.length === 0) {
    ok('No legacy mcp__di-drive__ permission/rule references needed migration.');
  }

  // 3. Install Agent Skill (`skills/di-dive-control/SKILL.md`) ---------------
  step('Installing di-dive-control agent skill into detected host skill directories');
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
          if (target.legacyDir && target.legacyDir !== target.destDir && fs.existsSync(target.legacyDir)) {
            fs.rmSync(target.legacyDir, { recursive: true, force: true });
          }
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

  if (anyMigrated || report.stateMigration?.migrated) {
    report.restartNotice =
      'Migration from di-drive -> di-dive completed. Please restart open AI hosts (Antigravity, Claude Code, Codex, DeepSeek, VS Code, Windsurf) and any running DI Dive hub so no mixed old/new processes remain.';
    warn(report.restartNotice);
  }

  const stateDir = getDiDiveEnv('STATE_DIR', { env, fallback: '', warn: false })
    ? path.resolve(getDiDiveEnv('STATE_DIR', { env, fallback: '', warn: false }))
    : path.join(homeDir, '.di-dive');
  const auditLogPath = path.join(stateDir, 'audit.jsonl');

  log(`
══════════════════════════════════════════════════════════════════════
 DI Dive v${PKG.version} ${dryRun ? 'Dry-Run Summary' : (report.errors.length ? 'Installation Failed' : 'Installation Complete')}
  • MCP Server:     ${nodeCommand} ${mcpServerPath} (key: "${SERVER_KEY}")
  • Command HUD:    http://127.0.0.1:17420/hud  (run: npm run hud)
  • Panels Wired:   ${report.mcpRegistered.length}
  • Rules Migrated: ${report.permissionsMigrated.length}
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
 │ • Safer Modes   : Set DI_DIVE_AUTONOMY_MODE=ask or read_only     │
 │ • Uninstall     : npx -y di-dive uninstall                       │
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
    configuredKey: null,
    legacyKeyPresent: false,
    duplicateKeysPresent: false,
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
      const hasNew = Boolean(bucket && typeof bucket === 'object' && bucket[SERVER_KEY] && typeof bucket[SERVER_KEY] === 'object');
      const hasLegacy = Boolean(bucket && typeof bucket === 'object' && bucket[LEGACY_SERVER_KEY] && typeof bucket[LEGACY_SERVER_KEY] === 'object');
      const entry = hasNew ? bucket[SERVER_KEY] : (hasLegacy ? bucket[LEGACY_SERVER_KEY] : null);
      if (!entry) return base;
      base.configured = true;
      base.configuredKey = hasNew ? SERVER_KEY : LEGACY_SERVER_KEY;
      base.legacyKeyPresent = hasLegacy;
      base.duplicateKeysPresent = hasNew && hasLegacy;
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
        const newM = tomlText.match(/\[mcp_servers\.(?:"di-dive"|di-dive)\][\s\S]*?(?=\r?\n\[|$)/i);
        const legM = tomlText.match(/\[mcp_servers\.(?:"di-drive"|di-drive)\][\s\S]*?(?=\r?\n\[|$)/i);
        base.legacyKeyPresent = Boolean(legM);
        base.duplicateKeysPresent = Boolean(newM && legM);
        if (newM) { foundBlock = newM[0]; base.configuredKey = SERVER_KEY; }
        else if (legM) { foundBlock = legM[0]; base.configuredKey = LEGACY_SERVER_KEY; }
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
        const hasNew = Boolean(parsed?.mcpServers?.[SERVER_KEY]);
        const hasLegacy = Boolean(parsed?.mcpServers?.[LEGACY_SERVER_KEY]);
        const entry = hasNew ? parsed.mcpServers[SERVER_KEY] : (hasLegacy ? parsed.mcpServers[LEGACY_SERVER_KEY] : null);
        if (entry && typeof entry === 'object') {
          base.configured = true;
          base.configuredKey = hasNew ? SERVER_KEY : LEGACY_SERVER_KEY;
          base.legacyKeyPresent = hasLegacy;
          base.duplicateKeysPresent = hasNew && hasLegacy;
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
        const newM =
          txt.match(/# >>> di-dive mcp start >>>[\s\S]*?# <<< di-dive mcp end <<</) ||
          txt.match(/- id:\s*mcp-di-dive\b[\s\S]{0,500}/);
        const legM =
          txt.match(/# >>> di-drive mcp start >>>[\s\S]*?# <<< di-drive mcp end <<</) ||
          txt.match(/- id:\s*mcp-di-drive\b[\s\S]{0,500}/);
        if (!newM && !legM) continue;
        const block = newM ? newM[0] : legM[0];
        base.configured = true;
        base.configuredKey = newM ? SERVER_KEY : LEGACY_SERVER_KEY;
        base.legacyKeyPresent = Boolean(legM);
        base.duplicateKeysPresent = Boolean(newM && legM);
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
    if (base.duplicateKeysPresent) base.issues.push('duplicate_di_drive_and_di_dive_keys');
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
            configuredKey: null,
            legacyKeyPresent: false,
            duplicateKeysPresent: false,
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
        configuredKey: info.configuredKey,
        legacyKeyPresent: info.legacyKeyPresent,
        duplicateKeysPresent: info.duplicateKeysPresent,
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
  const mcpServerPath = path.resolve(rootDir, 'src', 'mcp-server.js');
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
        const updated = upsertCodexToml(current, mcpServerPath, effectiveNodeCommand);
        transactionalWriteFile(host.tomlPath, updated, { dryRun });
        report.connected.push({ id: host.id, label: host.label, path: host.tomlPath, action: hasToml ? 'update' : 'create' });
      } else if (host.format === 'deepseek-yaml') {
        const targetPaths = (Array.isArray(host.allConfigPaths) ? host.allConfigPaths : [host.configPath]).filter((p) => fs.existsSync(p));
        if (targetPaths.length === 0) {
          report.skipped.push({ id: host.id, label: host.label, reason: 'DeepSeek Harness profile cordis.patch.yml not found' });
          continue;
        }
        for (const cfgPath of targetPaths) {
          const current = fs.readFileSync(cfgPath, 'utf8');
          const res = upsertDeepSeekCordisYaml(current, effectiveNodePath, mcpServerPath);
          transactionalWriteFile(cfgPath, res.content, { dryRun });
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
  SERVER_KEY,
  LEGACY_SERVER_KEY,
  getHostTargets,
  discoverDeepSeekProfiles,
  resolveBundledNodePath,
  resolveNodeCommand,
  upsertJsonMcpConfig,
  upsertCodexToml,
  buildCodexTomlBlock,
  upsertDeepSeekCordisYaml,
  buildDeepSeekYamlBlock,
  migratePermissionAndRuleFiles,
  transactionalWriteFile,
  inspectHostTargetStatus,
  isHostTargetConnected,
  listHostConnectorStatuses,
  connectHostTarget,
  runInstall,
  TOML_START_MARKER,
  TOML_END_MARKER,
  LEGACY_TOML_START_MARKER,
  LEGACY_TOML_END_MARKER,
  YAML_START_MARKER,
  YAML_END_MARKER,
  LEGACY_YAML_START_MARKER,
  LEGACY_YAML_END_MARKER
};

#!/usr/bin/env node
/**
 * Universal All-Panel Uninstaller for DI Dive (Digital Intelligence Review / VionixAI).
 *
 * Safely removes BOTH `"di-dive"` AND legacy `"di-drive"` MCP server entries (JSON `mcpServers`,
 * VS Code `servers`, Codex `config.toml` marker/section blocks + `.env` subtables, DeepSeek
 * `cordis.patch.yml` marker-bounded YAML blocks) and BOTH `di-dive-control` and legacy
 * `di-drive-control` skill copies from detected hosts while creating `.bak-di-dive-uninstall`
 * backups and preserving every other MCP server and config.
 * Supports `--dry-run`. Zero external npm dependencies (Node.js >= 18).
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SERVER_KEY,
  LEGACY_SERVER_KEY,
  getHostTargets,
  TOML_START_MARKER,
  TOML_END_MARKER,
  LEGACY_TOML_START_MARKER,
  LEGACY_TOML_END_MARKER,
  YAML_START_MARKER,
  YAML_END_MARKER,
  LEGACY_YAML_START_MARKER,
  LEGACY_YAML_END_MARKER
} = require('./install');
const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function removeCodexTomlBlock(content) {
  let next = String(content || '');
  let removed = false;
  const markerPairs = [
    [TOML_START_MARKER, TOML_END_MARKER],
    [LEGACY_TOML_START_MARKER, LEGACY_TOML_END_MARKER]
  ];
  for (const [startM, endM] of markerPairs) {
    const markerRe = new RegExp(
      `\\r?\\n?${escapeRegExp(startM)}[\\s\\S]*?${escapeRegExp(endM)}\\r?\\n?`,
      'gm'
    );
    if (markerRe.test(next)) {
      next = next.replace(markerRe, '\n');
      removed = true;
    }
  }
  const sectionRe = /\r?\n?^\[mcp_servers\.(?:"di[-_]d(?:iv|riv)e"|di[-_]d(?:iv|riv)e)(?:\.env)?\][\s\S]*?(?=^\[|(?![\s\S]))/gim;
  if (sectionRe.test(next)) {
    next = next.replace(sectionRe, '\n');
    removed = true;
  }
  if (!removed) {
    return { changed: false, removed: false, content };
  }
  const cleaned = next.replace(/\n{3,}/g, '\n\n').trimEnd();
  return { changed: true, removed: true, content: cleaned ? `${cleaned}\n` : '' };
}

function removeDeepSeekCordisYamlBlock(content) {
  let next = String(content || '');
  let removed = false;
  const markerPairs = [
    [YAML_START_MARKER, YAML_END_MARKER],
    [LEGACY_YAML_START_MARKER, LEGACY_YAML_END_MARKER]
  ];
  for (const [startM, endM] of markerPairs) {
    const markerRe = new RegExp(
      `\\r?\\n?${escapeRegExp(startM)}[\\s\\S]*?${escapeRegExp(endM)}\\r?\\n?`,
      'gm'
    );
    if (markerRe.test(next)) {
      next = next.replace(markerRe, '\n');
      removed = true;
    }
  }
  const unguardedBlockRe = /\r?\n?^- insert:\r?\n\s+- id:\s*mcp-di-d(?:iv|riv)e\b[\s\S]*?(?=\r?\n(?:- |#)|(?![\s\S]))/gm;
  if (unguardedBlockRe.test(next)) {
    next = next.replace(unguardedBlockRe, '\n');
    removed = true;
  }
  if (!removed) {
    return { changed: false, removed: false, content };
  }
  const cleaned = next.replace(/\n{3,}/g, '\n\n').trimEnd();
  return { changed: true, removed: true, content: cleaned ? `${cleaned}\n` : '' };
}

function removeJsonMcpEntry(configPath, { dryRun = false, rootKey = 'mcpServers' } = {}) {
  if (!fs.existsSync(configPath)) {
    return { changed: false, removed: false, action: 'missing', reason: 'file not found' };
  }
  const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '').trim();
  if (!raw) {
    return { changed: false, removed: false, action: 'noop', reason: 'empty file' };
  }
  const data = JSON.parse(raw);
  const bucket = data && typeof data === 'object' ? data[rootKey] : null;
  const hasNew = Boolean(bucket && typeof bucket === 'object' && Object.prototype.hasOwnProperty.call(bucket, SERVER_KEY));
  const hasLegacy = Boolean(bucket && typeof bucket === 'object' && Object.prototype.hasOwnProperty.call(bucket, LEGACY_SERVER_KEY));
  if (!hasNew && !hasLegacy) {
    return { changed: false, removed: false, action: 'noop', reason: 'di-dive/di-drive not registered' };
  }

  const nextServers = { ...bucket };
  delete nextServers[SERVER_KEY];
  delete nextServers[LEGACY_SERVER_KEY];
  const nextData = { ...data, [rootKey]: nextServers };

  if (!dryRun) {
    fs.copyFileSync(configPath, `${configPath}.bak-di-dive-uninstall`);
    fs.writeFileSync(configPath, `${JSON.stringify(nextData, null, 2)}\n`, 'utf8');
  }
  return {
    changed: true,
    removed: true,
    removedKeys: [...(hasNew ? [SERVER_KEY] : []), ...(hasLegacy ? [LEGACY_SERVER_KEY] : [])],
    action: 'remove',
    remainingServers: Object.keys(nextServers)
  };
}

function runUninstall(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const skipShortcut = Boolean(options.skipShortcut);
  const quiet = Boolean(options.quiet);
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const log = quiet ? () => {} : (msg) => console.log(msg);
  const step = (msg) => log(`\n▶ ${msg}`);
  const ok = (msg) => log(`  ✔ ${msg}`);
  const warn = (msg) => log(`  ⚠ ${msg}`);
  const prefix = dryRun ? '[dry-run] ' : '';

  const report = {
    version: PKG.version,
    dryRun,
    mcpRemoved: [],
    skillsRemoved: [],
    shortcutsRemoved: [],
    errors: []
  };

  log(`DI Dive v${PKG.version} — Universal All-Panel Uninstaller${dryRun ? ' (DRY RUN — no files will be modified)' : ''}`);

  const targets = getHostTargets(homeDir, env, platform);

  step('Removing MCP server "di-dive" (and legacy "di-drive") from detected panel configs');
  for (const host of targets.mcpConfigs) {
    try {
      if (host.format === 'json') {
        const res = removeJsonMcpEntry(host.configPath, {
          dryRun,
          rootKey: host.rootKey || 'mcpServers'
        });
        if (res.changed) {
          report.mcpRemoved.push({ id: host.id, path: host.configPath, removedKeys: res.removedKeys });
          ok(`${prefix}${host.label}: removed ${res.removedKeys.join(', ')} from ${host.configPath} (preserved ${res.remainingServers.length} other server(s))`);
        } else {
          ok(`${host.label}: nothing to remove (${res.reason})`);
        }
      } else if (host.format === 'codex') {
        if (fs.existsSync(host.tomlPath)) {
          const current = fs.readFileSync(host.tomlPath, 'utf8');
          const res = removeCodexTomlBlock(current);
          if (res.changed) {
            if (!dryRun) {
              fs.copyFileSync(host.tomlPath, `${host.tomlPath}.bak-di-dive-uninstall`);
              fs.writeFileSync(host.tomlPath, res.content, 'utf8');
            }
            report.mcpRemoved.push({ id: host.id, path: host.tomlPath });
            ok(`${prefix}${host.label}: removed [mcp_servers.di-dive/di-drive] from ${host.tomlPath}`);
          } else {
            ok(`${host.label}: [mcp_servers.di-dive/di-drive] not present in ${host.tomlPath}`);
          }
        }
        if (fs.existsSync(host.jsonPath)) {
          const res = removeJsonMcpEntry(host.jsonPath, { dryRun, rootKey: 'mcpServers' });
          if (res.changed) {
            report.mcpRemoved.push({ id: `${host.id}-json`, path: host.jsonPath, removedKeys: res.removedKeys });
            ok(`${prefix}${host.label} (JSON): removed ${res.removedKeys.join(', ')} from ${host.jsonPath}`);
          }
        }
      } else if (host.format === 'deepseek-yaml') {
        const targetPaths = (Array.isArray(host.allConfigPaths) && host.allConfigPaths.length > 0
          ? host.allConfigPaths
          : [host.configPath]
        ).filter((p) => fs.existsSync(p));
        if (targetPaths.length === 0) {
          ok(`${host.label}: cordis.patch.yml not found`);
        }
        for (const cfgPath of targetPaths) {
          const current = fs.readFileSync(cfgPath, 'utf8');
          const res = removeDeepSeekCordisYamlBlock(current);
          if (res.changed) {
            if (!dryRun) {
              fs.copyFileSync(cfgPath, `${cfgPath}.bak-di-dive-uninstall`);
              fs.writeFileSync(cfgPath, res.content, 'utf8');
            }
            report.mcpRemoved.push({ id: host.id, path: cfgPath });
            ok(`${prefix}${host.label}: removed mcp-di-dive/mcp-di-drive YAML block from ${cfgPath}`);
          } else {
            ok(`${host.label}: mcp-di-dive/mcp-di-drive not present in ${cfgPath}`);
          }
        }
      }
    } catch (err) {
      report.errors.push(`${host.id}: ${err.message}`);
      warn(`${host.label}: failed (${err.message})`);
    }
  }

  step('Removing installed di-dive-control (and legacy di-drive-control) skill copies');
  for (const target of targets.skillDirs) {
    const dirsToRemove = [target.destDir, ...(target.legacyDir ? [target.legacyDir] : [])].filter((d, i, a) => d && a.indexOf(d) === i);
    let anyRemoved = false;
    for (const dir of dirsToRemove) {
      if (!fs.existsSync(dir)) continue;
      try {
        if (!dryRun) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
        report.skillsRemoved.push({ id: target.id, path: dir });
        ok(`${prefix}${target.label}: ${dryRun ? 'would remove' : 'removed'} ${dir}`);
        anyRemoved = true;
      } catch (err) {
        report.errors.push(`${target.id}: ${err.message}`);
        warn(`${target.label}: failed (${err.message})`);
      }
    }
    if (!anyRemoved) {
      ok(`${target.label}: skill directory not present`);
    }
  }

  if (platform === 'win32' && !skipShortcut) {
    step('Removing DI Dive Desktop & Start Menu shortcuts (if present)');
    try {
      const { removeDesktopShortcut } = require('./create-desktop-shortcut');
      const scRes = removeDesktopShortcut({
        dryRun,
        quiet: true,
        homeDir,
        env
      });
      report.shortcutsRemoved = scRes.removed || [];
      if (report.shortcutsRemoved.length > 0) {
        for (const p of report.shortcutsRemoved) {
          ok(`${prefix}${dryRun ? 'would remove' : 'removed'} shortcut: ${p}`);
        }
      } else {
        ok('No DI Dive Desktop/Start Menu shortcuts found');
      }
    } catch (err) {
      warn(`Shortcut cleanup skipped: ${err.message}`);
    }
  }

  log(`
══════════════════════════════════════════════════════════════
 DI Dive v${PKG.version} ${dryRun ? 'Dry-Run Uninstall Summary' : 'Uninstall Complete'}
  • MCP Entries Removed: ${report.mcpRemoved.length}
  • Skills Removed:      ${report.skillsRemoved.length}
══════════════════════════════════════════════════════════════`);

  return report;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const report = runUninstall({
    dryRun: argv.includes('--dry-run'),
    skipShortcut: argv.includes('--skip-shortcut') || argv.includes('--no-shortcut'),
    quiet: argv.includes('--quiet')
  });
  if (report.errors.length > 0) {
    process.exitCode = 1;
  }
}

module.exports = {
  runUninstall,
  removeJsonMcpEntry,
  removeCodexTomlBlock,
  removeDeepSeekCordisYamlBlock
};

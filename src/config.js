/**
 * DI Dive Shared Configuration, Dual-Env Fallback & Bearer Token Store.
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Environment compatibility (kept for two releases after the di-drive -> di-dive rename):
 *   Every `DI_DIVE_*` variable falls back to legacy `DI_DRIVE_*` when `DI_DIVE_*` is unset,
 *   emitting a single one-line stderr deprecation notice per key.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { hardenTokenFileAcl } = require('./security');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PROTOCOL_VERSION = '2025-11-25';
const SERVICE_NAME = 'di-dive';
const DISPLAY_NAME = 'DI Dive';
const LEGACY_SERVICE_NAME = 'di-drive';

const _warnedDeprecatedEnv = new Set();

function resetDeprecationWarningsForTest() {
  _warnedDeprecatedEnv.clear();
}

/**
 * Reads `DI_DIVE_<suffix>` first; if unset/empty, falls back to legacy `DI_DRIVE_<suffix>`
 * (kept for two releases) and emits a one-line stderr deprecation notice once per variable.
 */
function getDiDiveEnv(suffix, { env = process.env, fallback = undefined, warn = true, warnWriter = null } = {}) {
  const cleanSuffix = String(suffix || '').trim().toUpperCase().replace(/^DI_(?:DIVE|DRIVE)_/, '');
  if (!cleanSuffix) return fallback;
  const primaryKey = `DI_DIVE_${cleanSuffix}`;
  const legacyKey = `DI_DRIVE_${cleanSuffix}`;
  const primaryVal = env && Object.prototype.hasOwnProperty.call(env, primaryKey) ? env[primaryKey] : undefined;
  if (primaryVal !== undefined && primaryVal !== null && String(primaryVal).trim() !== '') {
    return String(primaryVal);
  }
  const legacyVal = env && Object.prototype.hasOwnProperty.call(env, legacyKey) ? env[legacyKey] : undefined;
  if (legacyVal !== undefined && legacyVal !== null && String(legacyVal).trim() !== '') {
    if (warn && !_warnedDeprecatedEnv.has(legacyKey)) {
      _warnedDeprecatedEnv.add(legacyKey);
      const msg = `[di-dive] DEPRECATION: ${legacyKey} is deprecated (kept for two releases); use ${primaryKey} instead.\n`;
      try {
        if (typeof warnWriter === 'function') warnWriter(msg);
        else process.stderr.write(msg);
      } catch (_e) {}
    }
    return String(legacyVal);
  }
  return fallback;
}

function isKnownServiceName(serviceName) {
  const s = String(serviceName || '').trim().toLowerCase();
  return s === SERVICE_NAME || s === LEGACY_SERVICE_NAME;
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch (_e) {}
  return '0.1.0';
}

function readBuildCommit(env = process.env) {
  try {
    const envCommit = String(getDiDiveEnv('BUILD_COMMIT', { env, fallback: '' }) || '').trim();
    if (envCommit) return envCommit;
  } catch (_e) {}
  try {
    const manifestPath = path.join(PROJECT_ROOT, 'release-manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const c = manifest?.buildCommit || manifest?.commit || manifest?.gitCommit || null;
      if (typeof c === 'string' && c.trim()) return c.trim();
    }
  } catch (_e) {}
  try {
    const gitDir = path.join(PROJECT_ROOT, '.git');
    const headPath = path.join(gitDir, 'HEAD');
    if (fs.existsSync(headPath)) {
      const head = fs.readFileSync(headPath, 'utf8').trim();
      if (head.startsWith('ref:')) {
        const refName = head.slice(4).trim();
        const refPath = path.join(gitDir, ...refName.split('/'));
        if (fs.existsSync(refPath)) {
          const sha = fs.readFileSync(refPath, 'utf8').trim();
          if (/^[0-9a-f]{7,40}$/i.test(sha)) return sha;
        }
        const packedPath = path.join(gitDir, 'packed-refs');
        if (fs.existsSync(packedPath)) {
          const lines = fs.readFileSync(packedPath, 'utf8').split(/\r?\n/);
          for (const line of lines) {
            if (!line || line.startsWith('#') || line.startsWith('^')) continue;
            const parts = line.trim().split(/\s+/);
            if (parts.length >= 2 && parts[1] === refName && /^[0-9a-f]{7,40}$/i.test(parts[0])) {
              return parts[0];
            }
          }
        }
      } else if (/^[0-9a-f]{7,40}$/i.test(head)) {
        return head;
      }
    }
  } catch (_e) {}
  return null;
}

function resolveDefaultStateDir({ homeDir = os.homedir(), env = process.env, warn = true } = {}) {
  const override = getDiDiveEnv('STATE_DIR', { env, fallback: '', warn });
  if (override) return path.resolve(override);
  return path.join(homeDir, '.di-dive');
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function atomicCopyFile(srcPath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.mig.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.copyFileSync(srcPath, tmpPath);
  fs.renameSync(tmpPath, destPath);
}

function modeStrictnessRank(mode) {
  const m = String(mode || '').trim().toLowerCase();
  if (m === 'read_only') return 3;
  if (m === 'ask') return 2;
  if (m === 'auto') return 1;
  return 0;
}

function mergeSafetyStatesConservative(legacyState, currentState) {
  const leg = legacyState && typeof legacyState === 'object' ? legacyState : {};
  const cur = currentState && typeof currentState === 'object' ? currentState : {};
  const legRank = modeStrictnessRank(leg.autonomyMode);
  const curRank = modeStrictnessRank(cur.autonomyMode);
  const autonomyMode = legRank > curRank ? leg.autonomyMode : (cur.autonomyMode || leg.autonomyMode || 'auto');
  const killSwitchLatched = Boolean(leg.killSwitchLatched || cur.killSwitchLatched);
  const paused = Boolean(killSwitchLatched || leg.paused || cur.paused);
  const pauseReason = cur.pauseReason || leg.pauseReason || (killSwitchLatched ? 'kill_switch' : '');
  const pauseDetails = cur.pauseDetails || leg.pauseDetails || null;
  return {
    ...leg,
    ...cur,
    autonomyMode,
    paused,
    killSwitchLatched,
    pauseReason,
    pauseDetails,
    migratedFromLegacy: true,
    migratedAt: new Date().toISOString()
  };
}

function copyTreeMissingFiles(srcDir, destDir, copiedList) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTreeMissingFiles(srcPath, destPath, copiedList);
    } else if (entry.isFile()) {
      if (!fs.existsSync(destPath)) {
        atomicCopyFile(srcPath, destPath);
        copiedList.push(entry.name);
      }
    }
  }
}

/**
 * One-time safe migration of legacy `~/.di-drive` state data into `~/.di-dive`.
 * Preserves settings, autonomyMode, pause state, kill-switch latch, token ACL, sessions, and audit logs.
 * NEVER resets safety state (if both exist from an interrupted migration, merges the stricter safety state).
 */
function migrateLegacyStateDirOnce({
  homeDir = os.homedir(),
  legacyDir = null,
  targetDir = null,
  dryRun = false,
  env = process.env
} = {}) {
  const explicitOverride = getDiDiveEnv('STATE_DIR', { env, fallback: '', warn: false });
  if (explicitOverride && !targetDir && !legacyDir) {
    return { migrated: false, skipped: true, reason: 'explicit_state_dir_override', targetDir: path.resolve(explicitOverride) };
  }
  const srcDir = path.resolve(legacyDir || path.join(homeDir, '.di-drive'));
  const dstDir = path.resolve(targetDir || path.join(homeDir, '.di-dive'));
  if (srcDir.toLowerCase() === dstDir.toLowerCase()) {
    return { migrated: false, skipped: true, reason: 'same_directory', targetDir: dstDir };
  }
  const markerPath = path.join(dstDir, '.migrated-from-di-drive');
  if (fs.existsSync(markerPath)) {
    return { migrated: false, skipped: true, reason: 'already_migrated', targetDir: dstDir, markerPath };
  }
  if (!fs.existsSync(srcDir)) {
    return { migrated: false, skipped: true, reason: 'legacy_dir_absent', targetDir: dstDir };
  }

  const copiedFiles = [];
  let safetyMerged = false;

  if (dryRun) {
    return {
      migrated: false,
      wouldMigrate: true,
      dryRun: true,
      legacyDir: srcDir,
      targetDir: dstDir
    };
  }

  fs.mkdirSync(dstDir, { recursive: true });
  copyTreeMissingFiles(srcDir, dstDir, copiedFiles);

  // Critical safety verification: NEVER reset pause, killSwitchLatched, or stricter autonomyMode!
  const legacySafetyPath = path.join(srcDir, 'safety-state.json');
  const targetSafetyPath = path.join(dstDir, 'safety-state.json');
  if (fs.existsSync(legacySafetyPath)) {
    try {
      const legRaw = JSON.parse(fs.readFileSync(legacySafetyPath, 'utf8'));
      const curRaw = fs.existsSync(targetSafetyPath)
        ? JSON.parse(fs.readFileSync(targetSafetyPath, 'utf8'))
        : null;
      const merged = mergeSafetyStatesConservative(legRaw, curRaw);
      const tmpSafety = `${targetSafetyPath}.mig.${process.pid}.tmp`;
      fs.writeFileSync(tmpSafety, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
      fs.renameSync(tmpSafety, targetSafetyPath);
      safetyMerged = true;
    } catch (_e) {
      // Fallback: raw byte copy if JSON parsing failed
      if (!fs.existsSync(targetSafetyPath)) {
        atomicCopyFile(legacySafetyPath, targetSafetyPath);
      }
    }
  }

  // Re-harden token ACL on migrated token file
  const targetTokenPath = path.join(dstDir, 'token');
  if (fs.existsSync(targetTokenPath)) {
    try { hardenTokenFileAcl(targetTokenPath); } catch (_e) {}
  }

  const receipt = {
    schema: 'di-dive-state-migration-v1',
    migratedAt: new Date().toISOString(),
    sourceDir: srcDir,
    targetDir: dstDir,
    copiedCount: copiedFiles.length,
    safetyPreserved: fs.existsSync(targetSafetyPath) ? sha256File(targetSafetyPath) : null,
    safetyMerged
  };
  const tmpMarker = `${markerPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpMarker, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpMarker, markerPath);

  return {
    migrated: true,
    legacyDir: srcDir,
    targetDir: dstDir,
    copiedFiles,
    safetyMerged,
    markerPath
  };
}

const VERSION = readPackageVersion();
const BUILD_COMMIT = readBuildCommit();
const STATE_DIR = resolveDefaultStateDir({ warn: true });
const LEGACY_STATE_DIR = path.join(os.homedir(), '.di-drive');
const TOKEN_FILE = path.join(STATE_DIR, 'token');
const HUB_HOST = '127.0.0.1';
const HUB_PORT = Number(getDiDiveEnv('PORT', { fallback: '17420' })) || 17420;

const CHROME_FEDERATION_PORTS = Object.freeze({
  antigravity: 17380,
  deepseek: 17390,
  codex: 17400,
  claude: 17410
});

const CHROME_FEDERATION_HUBS = Object.freeze([
  Object.freeze({
    id: 'antigravity',
    name: 'Gemini Antigravity in Chrome',
    port: CHROME_FEDERATION_PORTS.antigravity,
    mcpServer: 'antigravity-chrome',
    tokenPath: path.join(os.homedir(), '.gemini', 'antigravity-chrome-bridge', 'token')
  }),
  Object.freeze({
    id: 'deepseek',
    name: 'DeepSeek Harness in Chrome',
    port: CHROME_FEDERATION_PORTS.deepseek,
    mcpServer: 'deepseek-chrome',
    tokenPath: path.join(os.homedir(), '.dsh', 'deepseek-chrome-bridge', 'token')
  }),
  Object.freeze({
    id: 'codex',
    name: 'ChatGPT Codex in Chrome',
    port: CHROME_FEDERATION_PORTS.codex,
    mcpServer: 'codex-chrome',
    tokenPath: path.join(os.homedir(), '.codex', 'codex-chrome-bridge', 'token')
  }),
  Object.freeze({
    id: 'claude',
    name: 'Claude Code in Chrome',
    port: CHROME_FEDERATION_PORTS.claude,
    mcpServer: 'claude-chrome',
    tokenPath: path.join(os.homedir(), '.claude', 'claude-chrome-bridge', 'token')
  })
]);

/**
 * Pure read-only lookup of an existing persistent Bearer token in `<stateDir>/token`.
 * If using the default `~/.di-dive` before first migration, falls back read-only to `~/.di-drive/token`.
 * NEVER creates directories, NEVER generates a new token, and NEVER mutates ACLs.
 */
function readHubTokenReadOnly(stateDir = STATE_DIR) {
  const dir = path.resolve(stateDir);
  const candidates = [path.join(dir, 'token')];
  if (dir.toLowerCase() === path.join(os.homedir(), '.di-dive').toLowerCase()) {
    candidates.push(path.join(os.homedir(), '.di-drive', 'token'));
  }
  for (const tokenFile of candidates) {
    try {
      if (!fs.existsSync(tokenFile)) continue;
      const existing = fs.readFileSync(tokenFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    } catch (_e) {}
  }
  return null;
}

/**
 * Pure read-only check for whether a valid persistent Bearer token already exists.
 */
function hasHubToken(stateDir = STATE_DIR) {
  return Boolean(readHubTokenReadOnly(stateDir));
}

/**
 * Loads or generates a persistent 256-bit (64 hex chars) Bearer token in `<stateDir>/token`
 * and hardens its Windows NTFS ACL via `icacls`.
 */
function getHubToken(stateDir = STATE_DIR) {
  const dir = path.resolve(stateDir);
  const tokenFile = path.join(dir, 'token');
  try {
    if (fs.existsSync(tokenFile)) {
      const direct = fs.readFileSync(tokenFile, 'utf8').trim();
      if (direct.length >= 32) return direct;
    }
  } catch (_e) {}

  // If using default ~/.di-dive and legacy ~/.di-drive exists, migrate state once before generating a new token
  if (dir.toLowerCase() === path.join(os.homedir(), '.di-dive').toLowerCase()) {
    try { migrateLegacyStateDirOnce({ targetDir: dir }); } catch (_e) {}
    try {
      if (fs.existsSync(tokenFile)) {
        const migrated = fs.readFileSync(tokenFile, 'utf8').trim();
        if (migrated.length >= 32) return migrated;
      }
    } catch (_e) {}
  }

  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tokenFile, token, { mode: 0o600 });
  hardenTokenFileAcl(tokenFile);
  return token;
}

module.exports = {
  SERVICE_NAME,
  DISPLAY_NAME,
  LEGACY_SERVICE_NAME,
  isKnownServiceName,
  getDiDiveEnv,
  resetDeprecationWarningsForTest,
  resolveDefaultStateDir,
  migrateLegacyStateDirOnce,
  mergeSafetyStatesConservative,
  VERSION,
  BUILD_COMMIT,
  PROTOCOL_VERSION,
  readPackageVersion,
  readBuildCommit,
  PROJECT_ROOT,
  STATE_DIR,
  LEGACY_STATE_DIR,
  TOKEN_FILE,
  HUB_HOST,
  HUB_PORT,
  CHROME_FEDERATION_PORTS,
  CHROME_FEDERATION_HUBS,
  readHubTokenReadOnly,
  hasHubToken,
  getHubToken,
  getBridgeToken: getHubToken
};

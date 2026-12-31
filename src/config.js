/**
 * DI Drive Shared Configuration & Bearer Token Store (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { hardenTokenFileAcl } = require('./security');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PROTOCOL_VERSION = '2025-11-25';

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch (_e) {}
  return '0.1.0';
}

function readBuildCommit() {
  try {
    const envCommit = String(process.env.DI_DRIVE_BUILD_COMMIT || '').trim();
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

const VERSION = readPackageVersion();
const BUILD_COMMIT = readBuildCommit();
const SERVICE_NAME = 'di-drive';
const STATE_DIR = process.env.DI_DRIVE_STATE_DIR
  ? path.resolve(process.env.DI_DRIVE_STATE_DIR)
  : path.join(os.homedir(), '.di-drive');
const TOKEN_FILE = path.join(STATE_DIR, 'token');
const HUB_HOST = '127.0.0.1';
const HUB_PORT = Number(process.env.DI_DRIVE_PORT) || 17420;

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
 * NEVER creates directories, NEVER generates a new token, and NEVER mutates ACLs.
 */
function readHubTokenReadOnly(stateDir = STATE_DIR) {
  const dir = path.resolve(stateDir);
  const tokenFile = path.join(dir, 'token');
  try {
    if (!fs.existsSync(tokenFile)) return null;
    const existing = fs.readFileSync(tokenFile, 'utf8').trim();
    return existing.length >= 32 ? existing : null;
  } catch (_e) {
    return null;
  }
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
  const existing = readHubTokenReadOnly(stateDir);
  if (existing) {
    return existing;
  }
  const dir = path.resolve(stateDir);
  const tokenFile = path.join(dir, 'token');
  fs.mkdirSync(dir, { recursive: true });

  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tokenFile, token, { mode: 0o600 });
  hardenTokenFileAcl(tokenFile);
  return token;
}

module.exports = {
  SERVICE_NAME,
  VERSION,
  BUILD_COMMIT,
  PROTOCOL_VERSION,
  readPackageVersion,
  readBuildCommit,
  PROJECT_ROOT,
  STATE_DIR,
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

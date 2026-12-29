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

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch (_e) {}
  return '0.1.0';
}

const VERSION = readPackageVersion();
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
 * Loads or generates a persistent 256-bit (64 hex chars) Bearer token in `<stateDir>/token`
 * and hardens its Windows NTFS ACL via `icacls`.
 */
function getHubToken(stateDir = STATE_DIR) {
  const dir = path.resolve(stateDir);
  const tokenFile = path.join(dir, 'token');
  fs.mkdirSync(dir, { recursive: true });
  try {
    const existing = fs.readFileSync(tokenFile, 'utf8').trim();
    if (existing.length >= 32) {
      return existing;
    }
  } catch (_e) {}

  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tokenFile, token, { mode: 0o600 });
  hardenTokenFileAcl(tokenFile);
  return token;
}

module.exports = {
  SERVICE_NAME,
  VERSION,
  PROJECT_ROOT,
  STATE_DIR,
  TOKEN_FILE,
  HUB_HOST,
  HUB_PORT,
  CHROME_FEDERATION_PORTS,
  CHROME_FEDERATION_HUBS,
  getHubToken,
  getBridgeToken: getHubToken
};

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const HOME = os.homedir();
const VALID_HOST_CHOICES = Object.freeze(['auto', 'antigravity', 'claude', 'codex', 'deepseek']);

const HOST_CHOICE_ALIASES = Object.freeze({
  auto: 'auto',
  antigravity: 'antigravity',
  agy: 'antigravity',
  'google-antigravity': 'antigravity',
  claude: 'claude',
  'claude-code': 'claude',
  'claude-desktop': 'claude',
  'anthropic-claude': 'claude',
  codex: 'codex',
  'codex-cli': 'codex',
  'openai-codex': 'codex',
  chatgpt: 'codex',
  'chatgpt-codex': 'codex',
  deepseek: 'deepseek',
  'deepseek-harness': 'deepseek',
  dsh: 'deepseek'
});

const CANONICAL_TO_DOCK_HOST = Object.freeze({
  auto: 'auto',
  antigravity: 'antigravity',
  claude: 'claude-code',
  codex: 'codex-cli',
  deepseek: 'deepseek-harness'
});

function normalizeHostChoice(raw) {
  if (raw === null || raw === undefined) return null;
  const clean = String(raw).trim().toLowerCase();
  if (!clean) return null;
  return Object.prototype.hasOwnProperty.call(HOST_CHOICE_ALIASES, clean)
    ? HOST_CHOICE_ALIASES[clean]
    : null;
}

function canonicalHostToDockHost(canonicalHost) {
  const norm = normalizeHostChoice(canonicalHost);
  if (!norm) return null;
  return CANONICAL_TO_DOCK_HOST[norm] || norm;
}

function resolveCanonicalStateDir(stateDir) {
  if (!stateDir) return path.join(HOME, '.di-dive');
  const resolved = path.resolve(stateDir);
  const base = path.basename(resolved).toLowerCase();
  if (base === '.di-dive' || base === '.di-drive' || base === 'di-dive-preview' || base === 'di-drive-preview') {
    return path.join(HOME, '.di-dive');
  }
  return resolved;
}

function getCompanionDockFilePath(stateDir) {
  if (!stateDir) return null;
  return path.join(resolveCanonicalStateDir(stateDir), 'companion-dock.json');
}

function loadDockedHostPreference(stateDir) {
  const filePath = getCompanionDockFilePath(stateDir);
  if (!filePath) return { enabled: false, rawHost: 'auto', canonicalHost: null };
  try {
    if (!fs.existsSync(filePath)) return { enabled: false, rawHost: 'auto', canonicalHost: null };
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const enabled = raw?.enabled !== false;
    const rawHost = typeof raw?.host === 'string' && raw.host.trim() ? raw.host.trim().toLowerCase() : 'auto';
    const norm = normalizeHostChoice(rawHost);
    const canonicalHost = enabled && norm && norm !== 'auto' ? norm : null;
    return { enabled, rawHost, canonicalHost };
  } catch (_e) {
    return { enabled: false, rawHost: 'auto', canonicalHost: null };
  }
}

function getHostSessionFilePath(stateDir, hostId) {
  if (!stateDir) return null;
  const dir = resolveCanonicalStateDir(stateDir);
  const cleanHost = String(hostId || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!cleanHost) return null;
  return path.join(dir, `${cleanHost}-session.json`);
}

function loadPinnedHostSessionId(stateDir, hostId) {
  const filePath = getHostSessionFilePath(stateDir, hostId);
  if (!filePath) return null;
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const id = String(raw?.sessionId || raw?.conversationId || raw?.threadId || '').trim();
    return id.length >= 4 ? id : null;
  } catch (_e) {
    return null;
  }
}

function savePinnedHostSessionId(stateDir, hostId, sessionId, meta = {}) {
  const filePath = getHostSessionFilePath(stateDir, hostId);
  const cleanId = String(sessionId || '').trim();
  if (!filePath || cleanId.length < 4) return false;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const payload = {
      host: hostId,
      sessionId: cleanId,
      conversationId: cleanId,
      title: String(meta.title || 'DI Dive Desktop Assistant'),
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (_e) {
    return false;
  }
}

function getHostPreferenceFilePath(stateDir) {
  if (!stateDir) return null;
  return path.join(resolveCanonicalStateDir(stateDir), 'host-preference.json');
}

function loadHostPreference(stateDir) {
  const envPref = normalizeHostChoice(process.env.DI_DIVE_HOST);
  if (envPref) return envPref;
  const filePath = getHostPreferenceFilePath(stateDir);
  if (!filePath) return 'auto';
  try {
    if (!fs.existsSync(filePath)) return 'auto';
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const pref = normalizeHostChoice(raw?.preferredHost);
    return pref || 'auto';
  } catch (_e) {
    return 'auto';
  }
}

function saveHostPreference(stateDir, preferredHost) {
  const normalized = normalizeHostChoice(preferredHost) || 'auto';
  const filePath = getHostPreferenceFilePath(stateDir);
  if (!filePath) return normalized;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({ preferredHost: normalized, updatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
    fs.renameSync(tmpPath, filePath);
  } catch (_e) {}
  return normalized;
}

module.exports = {
  VALID_HOST_CHOICES,
  HOST_CHOICE_ALIASES,
  CANONICAL_TO_DOCK_HOST,
  normalizeHostChoice,
  canonicalHostToDockHost,
  resolveCanonicalStateDir,
  getCompanionDockFilePath,
  loadDockedHostPreference,
  getHostSessionFilePath,
  loadPinnedHostSessionId,
  savePinnedHostSessionId,
  loadHostPreference,
  saveHostPreference
};

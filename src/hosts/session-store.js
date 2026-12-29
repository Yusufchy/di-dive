'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const HOME = os.homedir();
const VALID_HOST_CHOICES = Object.freeze(['auto', 'antigravity', 'claude', 'codex', 'deepseek']);

function resolveCanonicalStateDir(stateDir) {
  if (!stateDir) return path.join(HOME, '.di-drive');
  const resolved = path.resolve(stateDir);
  const base = path.basename(resolved).toLowerCase();
  if (base === '.di-drive' || base === 'di-drive-preview') {
    return path.join(HOME, '.di-drive');
  }
  return resolved;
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
  const envPref = String(process.env.DI_DIVE_HOST || '').trim().toLowerCase();
  if (VALID_HOST_CHOICES.includes(envPref)) return envPref;
  const filePath = getHostPreferenceFilePath(stateDir);
  if (!filePath) return 'auto';
  try {
    if (!fs.existsSync(filePath)) return 'auto';
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const pref = String(raw?.preferredHost || 'auto').trim().toLowerCase();
    return VALID_HOST_CHOICES.includes(pref) ? pref : 'auto';
  } catch (_e) {
    return 'auto';
  }
}

function saveHostPreference(stateDir, preferredHost) {
  const clean = String(preferredHost || 'auto').trim().toLowerCase();
  const normalized = VALID_HOST_CHOICES.includes(clean) ? clean : 'auto';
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
  resolveCanonicalStateDir,
  getHostSessionFilePath,
  loadPinnedHostSessionId,
  savePinnedHostSessionId,
  loadHostPreference,
  saveHostPreference
};

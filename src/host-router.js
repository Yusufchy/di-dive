'use strict';

const antigravityAdapter = require('./hosts/antigravity');
const claudeAdapter = require('./hosts/claude');
const codexAdapter = require('./hosts/codex');
const deepseekAdapter = require('./hosts/deepseek');
const {
  VALID_HOST_CHOICES,
  loadHostPreference,
  saveHostPreference
} = require('./hosts/session-store');
const voiceEngine = require('./voice-engine');
const { VOICE_STATES } = voiceEngine;

const ADAPTERS = Object.freeze({
  antigravity: antigravityAdapter,
  claude: claudeAdapter,
  codex: codexAdapter,
  deepseek: deepseekAdapter
});

const AUTO_PRIORITY = Object.freeze(['antigravity', 'claude', 'codex', 'deepseek']);

class HostSessionRouter {
  constructor({ stateDir = null, enabled = true, adapters = null } = {}) {
    this.stateDir = stateDir;
    this.enabled = Boolean(enabled);
    this.adapters = adapters ? { ...ADAPTERS, ...adapters } : { ...ADAPTERS };
    this._preferredHost = loadHostPreference(this.stateDir);
    this._cache = { ts: 0, hosts: null };
    this._activeHostId = null;
  }

  getPreferredHost() {
    return this._preferredHost || 'auto';
  }

  setPreferredHost(hostId) {
    const clean = String(hostId || 'auto').trim().toLowerCase();
    if (!VALID_HOST_CHOICES.includes(clean)) {
      throw new Error(`Unsupported host "${hostId}". Expected one of: ${VALID_HOST_CHOICES.join(', ')}.`);
    }
    this._preferredHost = saveHostPreference(this.stateDir, clean);
    this._cache.ts = 0;
    return this.getStatus({ forceRefresh: true });
  }

  _detectAll({ forceRefresh = false, probeVersion = false, antigravityOverride = null } = {}) {
    const now = Date.now();
    if (!forceRefresh && !antigravityOverride && this._cache.hosts && now - this._cache.ts < 3000) {
      return this._cache.hosts;
    }
    const hosts = {};
    for (const id of AUTO_PRIORITY) {
      const adapter = this.adapters[id];
      if (!adapter) continue;
      if (id === 'antigravity' && antigravityOverride && typeof antigravityOverride.detectAntigravity === 'function') {
        const info = antigravityOverride.detectAntigravity() || {};
        hosts[id] = {
          id: 'antigravity',
          label: 'Antigravity',
          supportsAudioInput: true,
          zeroApiKey: true,
          chromePort: 17380,
          installed: Boolean(info.installed ?? info.running),
          running: Boolean(info.running),
          ready: Boolean(info.running && (info.languageServer || info.agyExecutable || typeof antigravityOverride.sendToAntigravity === 'function')),
          version: info.version || null,
          daemonPort: info.daemonPort || null,
          executable: typeof info.languageServer === 'string' ? info.languageServer : null,
          pinnedSessionId: null
        };
      } else {
        try {
          hosts[id] = adapter.detect({ stateDir: this.stateDir, probeVersion });
        } catch (err) {
          hosts[id] = {
            id,
            label: adapter.label || id,
            supportsAudioInput: Boolean(adapter.supportsAudioInput),
            zeroApiKey: true,
            installed: false,
            running: false,
            ready: false,
            error: err?.message || String(err)
          };
        }
      }
    }
    if (!antigravityOverride) {
      this._cache = { ts: now, hosts };
    }
    return hosts;
  }

  resolveActiveHost({ requestedHost = null, antigravityOverride = null, forceRefresh = false } = {}) {
    if (!this.enabled && !antigravityOverride && !requestedHost) {
      return null;
    }
    const hosts = this._detectAll({ forceRefresh, antigravityOverride });
    const choice = String(requestedHost || this._preferredHost || 'auto').trim().toLowerCase();

    if (choice !== 'auto' && hosts[choice]) {
      return hosts[choice].ready ? hosts[choice] : null;
    }

    // Auto priority:
    // 1. Live running Antigravity daemon (supports direct single-pass multimodal audio!)
    if (hosts.antigravity?.running && hosts.antigravity?.ready) {
      return hosts.antigravity;
    }
    // 2. Any other ready zero-key local AI host (Claude Code -> Codex -> DeepSeek -> headless Antigravity agy)
    for (const id of ['claude', 'codex', 'deepseek', 'antigravity']) {
      if (hosts[id]?.ready) return hosts[id];
    }
    return null;
  }

  getStatus({ forceRefresh = false, probeVersion = false, antigravityOverride = null } = {}) {
    const hosts = this._detectAll({ forceRefresh, probeVersion, antigravityOverride });
    const active = this.resolveActiveHost({ antigravityOverride, forceRefresh: false });
    const voiceStatus = typeof voiceEngine.getVoiceEngineStatus === 'function'
      ? voiceEngine.getVoiceEngineStatus()
      : {
          captureState: VOICE_STATES.DISCONNECTED,
          firstFrameReceived: false,
          nativeVoiceAvailable: false,
          localModelReady: false,
          captureWorkerWarm: false,
          workerWarm: false,
          lastWorkerError: null
        };
    return {
      ok: true,
      enabled: this.enabled,
      preferredHost: this.getPreferredHost(),
      activeHost: active ? active.id : null,
      activeHostLabel: active ? active.label : null,
      supportsAudioInput: active ? Boolean(active.supportsAudioInput) : false,
      zeroApiKeyReady: Boolean(active),
      captureState: voiceStatus.captureState || VOICE_STATES.DISCONNECTED,
      firstFrameReceived: Boolean(voiceStatus.firstFrameReceived),
      nativeVoiceAvailable: Boolean(voiceStatus.nativeVoiceAvailable),
      voiceDiagnostics: {
        captureState: voiceStatus.captureState || VOICE_STATES.DISCONNECTED,
        firstFrameReceived: Boolean(voiceStatus.firstFrameReceived),
        nativeVoiceAvailable: Boolean(voiceStatus.nativeVoiceAvailable),
        localModelReady: Boolean(voiceStatus.localModelReady),
        captureWorkerWarm: Boolean(voiceStatus.captureWorkerWarm),
        workerWarm: Boolean(voiceStatus.workerWarm),
        lastWorkerError: voiceStatus.lastWorkerError || null,
        lastCaptureError: voiceStatus.lastCaptureError || null
      },
      hosts
    };
  }

  async dispatch({
    prompt,
    hostId = null,
    conversationId = null,
    autonomyMode = 'auto',
    model = null,
    onChunk = null,
    onDispatched = null,
    timeoutMs = 120000,
    signal = null,
    antigravityOverride = null
  } = {}) {
    const target = this.resolveActiveHost({ requestedHost: hostId, antigravityOverride });
    if (!target) {
      throw new Error('No connected local AI Host Agent is currently ready.');
    }
    const adapter = this.adapters[target.id];
    if (!adapter || typeof adapter.dispatch !== 'function') {
      throw new Error(`Host adapter "${target.id}" is unavailable.`);
    }
    this._activeHostId = target.id;
    try {
      return await adapter.dispatch({
        prompt,
        stateDir: this.stateDir,
        conversationId,
        autonomyMode,
        model,
        onChunk,
        onDispatched,
        timeoutMs,
        signal,
        bridgeOverride: target.id === 'antigravity' ? antigravityOverride : null
      });
    } finally {
      if (this._activeHostId === target.id) {
        this._activeHostId = null;
      }
    }
  }

  sendEmergencyStop({ hostId = null, conversationId = null, reason = 'user_kill_switch', antigravityOverride = null } = {}) {
    const targets = new Set();
    if (hostId && this.adapters[hostId]) targets.add(hostId);
    if (this._activeHostId && this.adapters[this._activeHostId]) targets.add(this._activeHostId);
    if (targets.size === 0) {
      const resolved = this.resolveActiveHost({ antigravityOverride });
      if (resolved?.id) targets.add(resolved.id);
    }
    let stoppedAny = false;
    for (const id of targets) {
      const adapter = this.adapters[id];
      if (adapter && typeof adapter.sendEmergencyStop === 'function') {
        try {
          const ok = adapter.sendEmergencyStop({
            stateDir: this.stateDir,
            conversationId: id === 'antigravity' ? conversationId : null,
            reason,
            bridgeOverride: id === 'antigravity' ? antigravityOverride : null
          });
          if (ok) stoppedAny = true;
        } catch (_e) {}
      }
    }
    return stoppedAny;
  }
}

module.exports = {
  HostSessionRouter,
  VALID_HOST_CHOICES,
  AUTO_PRIORITY,
  VOICE_STATES
};

'use strict';

const antigravityAdapter = require('./hosts/antigravity');
const claudeAdapter = require('./hosts/claude');
const codexAdapter = require('./hosts/codex');
const deepseekAdapter = require('./hosts/deepseek');
const {
  VALID_HOST_CHOICES,
  normalizeHostChoice,
  canonicalHostToDockHost,
  loadDockedHostPreference,
  loadHostPreference,
  saveHostPreference
} = require('./hosts/session-store');
const voiceEngine = require('./voice-engine');
const { VOICE_STATES } = voiceEngine;
const { normalizeAutonomyModeFailClosed } = require('./security');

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

  getDockedHost() {
    return loadDockedHostPreference(this.stateDir);
  }

  setPreferredHost(hostId) {
    const raw = hostId === null || hostId === undefined || String(hostId).trim() === '' ? 'auto' : hostId;
    const clean = normalizeHostChoice(raw);
    if (!clean) {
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

  resolveActiveHostDetail({ requestedHost = null, antigravityOverride = null, forceRefresh = false } = {}) {
    const preferredHost = this.getPreferredHost();
    const dock = this.getDockedHost();
    const dockedHost = dock.enabled ? dock.canonicalHost : null;
    const dockedHostRaw = dock.enabled ? dock.rawHost : null;

    const rawReq = requestedHost === null || requestedHost === undefined ? '' : String(requestedHost).trim();
    const hasExplicitReq = rawReq.length > 0 && rawReq.toLowerCase() !== 'auto';

    if (!this.enabled && !antigravityOverride && !hasExplicitReq) {
      return {
        host: null,
        routingSource: 'disabled',
        targetHost: null,
        preferredHost,
        dockedHost,
        dockedHostRaw,
        unavailableReason: null
      };
    }

    const hosts = this._detectAll({ forceRefresh, antigravityOverride });

    // 1. Explicit per-request host override (e.g. "codex", "codex-cli", "claude-code", "deepseek-harness", "antigravity").
    //    NOTE: passing requestedHost="auto" or "" defers to preferredHost / dockedHost instead of clobbering user selection!
    if (hasExplicitReq) {
      const reqNorm = normalizeHostChoice(rawReq);
      if (!reqNorm || reqNorm === 'auto' || !hosts[reqNorm]) {
        return {
          host: null,
          routingSource: 'explicit_request_unsupported',
          targetHost: rawReq.toLowerCase(),
          preferredHost,
          dockedHost,
          dockedHostRaw,
          unavailableReason: `Requested AI host "${rawReq}" is not a supported primary voice host.`
        };
      }
      if (hosts[reqNorm].ready) {
        return {
          host: hosts[reqNorm],
          routingSource: 'explicit_request',
          targetHost: reqNorm,
          preferredHost,
          dockedHost,
          dockedHostRaw,
          unavailableReason: null
        };
      }
      return {
        host: null,
        routingSource: 'explicit_request_unavailable',
        targetHost: reqNorm,
        preferredHost,
        dockedHost,
        dockedHostRaw,
        unavailableReason: `Requested primary AI host "${hosts[reqNorm].label || reqNorm}" is not ready or signed in. Switch primary host or start/sign in to ${hosts[reqNorm].label || reqNorm}.`
      };
    }

    // 2. Explicitly selected primary host (Settings / HUD selector / Companion Dock sync -> host-preference.json)
    if (preferredHost && preferredHost !== 'auto' && hosts[preferredHost]) {
      if (hosts[preferredHost].ready) {
        return {
          host: hosts[preferredHost],
          routingSource: 'selected_primary',
          targetHost: preferredHost,
          preferredHost,
          dockedHost,
          dockedHostRaw,
          unavailableReason: null
        };
      }
      return {
        host: null,
        routingSource: 'selected_primary_unavailable',
        targetHost: preferredHost,
        preferredHost,
        dockedHost,
        dockedHostRaw,
        unavailableReason: `Selected primary AI host "${hosts[preferredHost].label || preferredHost}" is currently offline or not ready. Switch to another connected AI tool or start ${hosts[preferredHost].label || preferredHost}.`
      };
    }

    // 3. Docked host fallback when preferredHost === "auto" (e.g. companion-dock.json has enabled: true, host: "codex-cli")
    if (dockedHost && hosts[dockedHost]) {
      if (hosts[dockedHost].ready) {
        return {
          host: hosts[dockedHost],
          routingSource: 'docked_host',
          targetHost: dockedHost,
          preferredHost,
          dockedHost,
          dockedHostRaw,
          unavailableReason: null
        };
      }
      return {
        host: null,
        routingSource: 'docked_host_unavailable',
        targetHost: dockedHost,
        preferredHost,
        dockedHost,
        dockedHostRaw,
        unavailableReason: `Docked AI host "${hosts[dockedHost].label || dockedHost}" (${dockedHostRaw}) is not ready or signed in. Switch primary host in Settings/Companion or start ${hosts[dockedHost].label || dockedHost}.`
      };
    }

    // 4. Auto priority (only when BOTH preferredHost === "auto" AND no specific primary AI host is docked):
    //    Live running Antigravity daemon -> Claude Code -> Codex -> DeepSeek -> headless Antigravity agy
    if (hosts.antigravity?.running && hosts.antigravity?.ready) {
      return {
        host: hosts.antigravity,
        routingSource: 'auto_priority',
        targetHost: 'antigravity',
        preferredHost,
        dockedHost,
        dockedHostRaw,
        unavailableReason: null
      };
    }
    for (const id of ['claude', 'codex', 'deepseek', 'antigravity']) {
      if (hosts[id]?.ready) {
        return {
          host: hosts[id],
          routingSource: 'auto_priority',
          targetHost: id,
          preferredHost,
          dockedHost,
          dockedHostRaw,
          unavailableReason: null
        };
      }
    }
    return {
      host: null,
      routingSource: 'none',
      targetHost: null,
      preferredHost,
      dockedHost,
      dockedHostRaw,
      unavailableReason: null
    };
  }

  resolveActiveHost({ requestedHost = null, antigravityOverride = null, forceRefresh = false } = {}) {
    return this.resolveActiveHostDetail({ requestedHost, antigravityOverride, forceRefresh }).host;
  }

  getStatus({ forceRefresh = false, probeVersion = false, antigravityOverride = null } = {}) {
    const hosts = (this.enabled || forceRefresh || antigravityOverride)
      ? this._detectAll({ forceRefresh, probeVersion, antigravityOverride })
      : (this._cache.hosts || {});
    const detail = this.resolveActiveHostDetail({ antigravityOverride, forceRefresh: false });
    const active = detail.host;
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
      preferredHost: detail.preferredHost,
      dockedHost: detail.dockedHost,
      dockedHostRaw: detail.dockedHostRaw,
      routingSource: detail.routingSource,
      unavailableTargetHost: !active && detail.targetHost ? detail.targetHost : null,
      unavailableReason: !active ? (detail.unavailableReason || null) : null,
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
    autonomyMode,
    allowDangerousSkipPermissions = false,
    hubPort = null,
    model = null,
    onChunk = null,
    onDispatched = null,
    timeoutMs = 120000,
    signal = null,
    antigravityOverride = null
  } = {}) {
    const safeMode = normalizeAutonomyModeFailClosed(autonomyMode, 'read_only');
    const detail = this.resolveActiveHostDetail({ requestedHost: hostId, antigravityOverride });
    const target = detail.host;
    if (!target) {
      throw new Error(detail.unavailableReason || 'No connected local AI Host Agent is currently ready.');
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
        autonomyMode: safeMode,
        allowDangerousSkipPermissions: allowDangerousSkipPermissions === true,
        hubPort,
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
  VOICE_STATES,
  normalizeHostChoice,
  canonicalHostToDockHost
};

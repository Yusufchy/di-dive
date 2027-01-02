/**
 * DI Drive Core Orchestration Hub & Secure Local HTTP/MCP Server (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Orchestrates:
 *   - Native Win64 C# daemon (`NativeBridge`)
 *   - Defense-in-depth safety (`security.js`)
 *   - Privacy-first local telemetry (`telemetry.js`)
 *   - Tier-0 Chrome Extension federation (`chrome-federation.js`)
 *   - Tier-2 Selective Vision (`vision-fallback.js` — lazy-loaded)
 *   - Real-Time Voice (`voice-live.js` — lazy-loaded)
 *   - Streamable HTTP MCP 2025-11-25 (`POST /mcp`) + Command HUD (`GET /hud`)
 */

'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  SERVICE_NAME,
  DISPLAY_NAME,
  VERSION,
  BUILD_COMMIT,
  PROTOCOL_VERSION,
  PROJECT_ROOT,
  STATE_DIR,
  HUB_HOST,
  HUB_PORT,
  getDiDiveEnv,
  migrateLegacyStateDirOnce,
  getHubToken
} = require('./config');
const security = require('./security');
const {
  AUTONOMY_MODES,
  VALID_AUTONOMY_MODES,
  normalizeAutonomyModeFailClosed,
  isGlobalPauseCategory,
  checkWindowSafety,
  checkActionRisk,
  isWriteTool,
  detectPromptInjectionSignals,
  validatePathSafety,
  redactSecrets,
  redactSecretString
} = security;
const { discoverCdpPortForProcess } = require('./cdp-direct');
const { LocalTelemetry } = require('./telemetry');
const { TOOLS, normalizeParams } = require('./tools');
const { NativeBridge, detectDeploymentMode } = require('./native-bridge');
const {
  probeChromeHubs,
  adviseBrowserHandoff,
  isBrowserWindow,
  normalizeChromeToolArgs,
  callChromeTool,
  fetchChromeTelemetry,
  sanitizeChromeFederationReport,
  tryAutoChromeCdpClick,
  tryAutoChromeCdpScroll,
  tryAutoChromeCdpDrag,
  tryAutoChromeCdpType,
  tryAutoChromeCdpHotkey,
  tryAutoChromeCdpInspectEditable
} = require('./chrome-federation');
const {
  getChildSessionStatus,
  launchChildSessionPip,
  stopChildSessionPip
} = require('./child-session');
const { createMcpDispatcher } = require('./mcp-protocol');
const voiceEngine = require('./voice-engine');
const {createLiveTranscriber,transcribeOpenAI} = require('./stream-transcription');
const {isGeminiApiAvailable,isProviderAvailable,markGeminiApiQuotaBlocked,getAllProviderHealth,recordProviderSuccess,recordProviderError}=require('./provider-health');
const {createOpenAIRealtimeTranscriber} = require('./openai-live-transcription');
const { answerQuestion, runNaturalCommand, runGuidedDemo, runVoiceAudioCommand, transcribeAudioAutoLang } = require('./agent-runner');
const { normalizeAndGroundUtterance, deconstructExecutionPlan, inspectToolOutputForSafetyStop } = require('./autonomous-orchestrator');
const { CognitiveMemoryEngine } = require('./memory-engine');
const { compileExecutionContract } = require('./prompt-compiler');
const {
  classifyProblemReport,
  analyzeDiagnosticEvidence,
  collectLocalSystemEvidenceReadOnly,
  planAuthorizedWorkflow,
  evaluateWorkflowAuthorization,
  HostContextStore
} = require('./diagnosis-workflow');
const {
  resolveProjectAndToolNavigation,
  auditCompletedTask,
  ContinuityCheckpointStore
} = require('./workflow-continuity');
const { TaskQueuePlanner } = require('./task-planner');
const { runSwarmOrchestration, MAX_SWARM_CONCURRENCY, DesktopMutex } = require('./swarm-engine');
const {
  resolveUserFolder,
  listFolder,
  findFiles,
  readFileSnippet,
  createFolder,
  getWorkspaceOverview
} = require('./workspace-ops');
const {
  detectAntigravity,
  loadPinnedConversationId,
  savePinnedConversationId,
  sendEmergencyStopToAntigravity
} = require('./antigravity-host');
const {
  HostSessionRouter,
  normalizeHostChoice,
  canonicalHostToDockHost
} = require('./host-router');
const {
  WRITE_TOOLS_FOR_HEALING,
  VALID_HEALING_MODES,
  shouldHealTool,
  buildElementFingerprint,
  matchFingerprintCandidates,
  evaluatePostcondition,
  runWriteWithSelfHealing
} = require('./self-healing');
const { ToolSearchIndex, getCoreToolNames } = require('./harness-tool-search');
const { LifecycleHookEngine, HOOK_EVENTS } = require('./harness-hooks');
const {
  DurableSessionStore,
  compactToolOutput,
  compactSessionHistory,
  generateSessionId
} = require('./harness-session');
const {
  PROFILE_IDS,
  detectClientProfile,
  detectClientProfileId,
  listModelProfiles,
  shapeToolResponseForModel,
  HarnessExecutionScheduler,
  StepContractRunner,
  buildAgentCapabilityCard,
  getCollabHarnessSummary
} = require('./harness-collab');
const { listHostConnectorStatuses, connectHostTarget } = require('../scripts/install');

const MAX_BODY_BYTES = 16 * 1024 * 1024;
const AUDIT_RING_MAX = 100;
const ACTIVITY_RING_MAX = 80;
const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const CAPTURE_SENSITIVE_TOOLS = new Set([
  'desktop_screenshot',
  'desktop_vision_locate',
  'desktop_ocr_region',
  'desktop_capture_system_audio'
]);

const TOOLS_REQUIRING_WINDOW_CHECK = new Set([
  'desktop_focus_window',
  'desktop_ui_tree',
  'desktop_find_elements',
  'desktop_invoke',
  'desktop_set_value',
  'desktop_click',
  'desktop_move',
  'desktop_drag',
  'desktop_type',
  'desktop_hotkey',
  'desktop_scroll',
  'desktop_screenshot',
  'desktop_vision_locate',
  'desktop_ocr_region',
  'desktop_capture_system_audio',
  'desktop_clipboard',
  'desktop_smart_paste',
  'desktop_select_file',
  'desktop_batch_actions'
]);

const DEFAULT_INSTRUCTIONS =
  `Controls the local Windows desktop via DI Drive v${VERSION} (${TOOLS.length} native tools, MCP 2025-11-25). ` +
  'Follow the 4-Tier execution ladder: ' +
  '(Tier 0) Delegate Chrome/browser tasks via desktop_browser_handoff when VionixAI Chrome hubs (:17380-:17410) are online; ' +
  '(Tier 1) Inspect apps via desktop_ui_tree + desktop_find_elements and prefer background-safe desktop_invoke / desktop_set_value / desktop_smart_paste / desktop_select_file; ' +
  '(Tier 2) Use desktop_screenshot(deltaOnly=true) + desktop_vision_locate (Gemini 4 Neon / Helium) only for non-UIA canvases; ' +
  '(Tier 3) Show Skydive guidance with desktop_annotate and honor Break-Glass safety (Ctrl+Alt+Shift+P, Double-Esc, Sensitive Window Auto-Pause).';

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, Math.max(0, Number(ms) || 0));
    t.unref?.();
  });
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request payload exceeds maximum allowed size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_e) {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

class DiDriveHub {
  constructor({
    port = HUB_PORT,
    host = HUB_HOST,
    stateDir = STATE_DIR,
    token = null,
    nativeBridge = null,
    telemetry = null,
    autonomyMode = getDiDiveEnv('AUTONOMY_MODE', { fallback: AUTONOMY_MODES.AUTO }),
    toolsetProfile = 'all',
    antigravityHostEnabled = undefined,
    autoChromeCdpClick = undefined,
    chromeCdpClicker = null
  } = {}) {
    this.host = host;
    this._requestedPort = port === 0 ? 0 : Number(port) || HUB_PORT;
    this.port = this._requestedPort;
    this.stateDir = path.resolve(stateDir);
    if (this.stateDir.toLowerCase() === path.join(require('node:os').homedir(), '.di-dive').toLowerCase()) {
      try { migrateLegacyStateDirOnce({ targetDir: this.stateDir }); } catch (_e) {}
    }
    this.token = token || getHubToken(this.stateDir);
    const hasExplicitMode =
      autonomyMode !== undefined &&
      autonomyMode !== null &&
      String(autonomyMode).trim() !== '';
    this.autonomyMode = hasExplicitMode
      ? normalizeAutonomyModeFailClosed(autonomyMode, AUTONOMY_MODES.READ_ONLY)
      : AUTONOMY_MODES.AUTO;
    this.toolsetProfile = toolsetProfile;
    this.antigravityHostEnabled =
      antigravityHostEnabled !== undefined ? Boolean(antigravityHostEnabled) : !nativeBridge;
    this.hostRouter = new HostSessionRouter({
      stateDir: this.stateDir,
      enabled: this.antigravityHostEnabled
    });
    this._chromeProbeCache = { ts: 0, hubs: [] };
    this._antigravityConversationId = loadPinnedConversationId(this.stateDir);
    this._activeAntigravityConvoId = null;
    this._antigravityTurnNeedsStop = false;
    this._antigravityProbeCache = { ts: 0, info: null };

    this.paused = false;
    this.pauseReason = '';
    this.pauseDetails = null;
    this.killSwitchLatched = false;
    this.showPointerInRecordings = false;
    const envHealMode = String(getDiDiveEnv('HEALING_MODE', { fallback: 'auto' }) || 'auto').trim().toLowerCase();
    this.healingMode = VALID_HEALING_MODES.includes(envHealMode) ? envHealMode : 'auto';
    this._activePhysicalMouseCall = false;
    this.safetyStatePath = path.join(this.stateDir, 'safety-state.json');
    this._safetyStateMtimeMs = 0;
    this._loadSafetyStateFromDisk({ force: true, preserveInitialMode: true });

    this.blockedWindows = [];
    this.auditLogPath = path.join(this.stateDir, 'audit.jsonl');
    this._auditLog = this._loadAuditTailFromDisk(AUDIT_RING_MAX);
    this._activityEvents = [];
    this._activitySeq = 0;
    this._pipelineEvents = [];
    this._pipelineSeq = 0;
    this._recentCommandIds = new Map();
    this._lastAudioDiagnostics = null;
    this._eventClients = new Set();
    this._activeRunAbort = null;
    this._commandEpoch = 0;
    this._activeCommandDeadlineMs = 0;
    this._taskPlanner = new TaskQueuePlanner({
      executor: async (taskPayload) => this._executeSingleAgentRun(taskPayload),
      onEvent: (type, detail) => {
        this.emitActivity({
          type: 'planner_' + String(type || '').toLowerCase(),
          ...detail
        });
      }
    });
    this._companionDockPath = path.join(this.stateDir, 'companion-dock.json');
    this._companionDockState = this._loadCompanionDockPref();
    this._activeWindowCache = { ts: 0, win: null };
    this._provenanceLedger = [];
    this._provenanceLedgerMax = 200;
    this._provenanceSeq = 0;
    this._activeTaskId = null;
    this._lastTaintState = null;
    this._hostContextStore = new HostContextStore();
    this.continuityStore = new ContinuityCheckpointStore(this.stateDir);
    this.observableNavigation = String(process.env.DI_DIVE_OBSERVABLE_NAV || '1') !== '0';
    const rawBgEnv = String(process.env.DI_DIVE_BACKGROUND_INPUT_ONLY ?? '').trim().toLowerCase();
    const rawNoPhysEnv = String(process.env.DI_DIVE_NO_PHYSICAL_MOUSE ?? '1').trim().toLowerCase();
    this.noPhysicalMouseDefault = rawNoPhysEnv !== '0' && rawNoPhysEnv !== 'false';
    this.backgroundInputOnly = rawBgEnv
      ? /^(?:1|true|background_only|virtual_pointer|no_physical_mouse)$/i.test(rawBgEnv)
      : false;
    this.requireVirtualPointer = /^(?:1|true)$/i.test(String(process.env.DI_DIVE_REQUIRE_VIRTUAL_POINTER || '').trim());
    this.virtualPointerTapDefault = String(process.env.DI_DIVE_VIRTUAL_POINTER_TAP || '1') !== '0';
    this.virtualPointerId = 'di-dive-vptr-1';
    this.autoChromeCdpClick = autoChromeCdpClick !== undefined
      ? Boolean(autoChromeCdpClick)
      : (!nativeBridge && String(process.env.DI_DIVE_AUTO_CHROME_CDP || '1') !== '0');
    this._chromeCdpClicker = typeof chromeCdpClicker === 'function' ? chromeCdpClicker : tryAutoChromeCdpClick;
    this._approvalGrants = new Map();
    this._desktopActionMutex = new DesktopMutex();
    this.startedAt = Date.now();

    this.telemetry =
      telemetry ||
      new LocalTelemetry({
        stateDir: this.stateDir,
        serviceName: SERVICE_NAME,
        version: VERSION
      });

    this.memoryEngine = new CognitiveMemoryEngine({ stateDir: this.stateDir });
    // Unified single memory system: healingMemory aliases CognitiveMemoryEngine directly (zero duplicate memory store!)
    this.healingMemory = this.memoryEngine;
    this._refFingerprints = new Map();
    this._nameFingerprints = new Map();
    this._windowMetaCache = new Map();

    // v0.10.0 Multi-Model Collaboration Harness planes (lazy-initialized so stdio proxy startup stays instant)
    this._toolSearchIndex = null;
    this._hookEngine = null;
    this._sessionStore = null;
    this._harnessScheduler = null;
    this._stepContractRunner = null;
    this._knownSessionIds = new Set();
    this._activeClientInfo = null;
    this._activeClientProfile = null;
    this._activeSessionId = null;
    this._lastHarnessCompaction = null;

    this.native = nativeBridge || new NativeBridge({ stateDir: this.stateDir });
    this._wireNativeEvents();

    this.dispatcher = createMcpDispatcher({
      serverInfo: { name: SERVICE_NAME, version: VERSION },
      instructions: DEFAULT_INSTRUCTIONS,
      toolsetProfile: this.toolsetProfile,
      onClientInitialize: ({ clientInfo, hostProfile }) => {
        this._activeClientInfo = clientInfo || null;
        this._activeClientProfile = hostProfile || null;
        try {
          this.hookEngine.evaluate(HOOK_EVENTS.SESSION_START, {
            host: hostProfile || clientInfo?.name || 'mcp',
            autonomyMode: this.autonomyMode,
            paused: this.paused,
            killSwitchLatched: this.killSwitchLatched,
            safetyCleared: true
          }).catch(() => {});
        } catch (_e) {}
      },
      executeTool: (name, params, timeoutMs, opts) =>
        this.executeTool(name, params, timeoutMs, { ...(opts || {}), callerSource: 'mcp_agent' })
    });

    this._server = null;
  }

  get toolSearchIndex() {
    if (!this._toolSearchIndex) {
      this._toolSearchIndex = new ToolSearchIndex(TOOLS);
    }
    return this._toolSearchIndex;
  }

  get hookEngine() {
    if (!this._hookEngine) {
      this._hookEngine = new LifecycleHookEngine({ stateDir: this.stateDir, autoLoad: true });
    }
    return this._hookEngine;
  }

  get sessionStore() {
    if (!this._sessionStore) {
      this._sessionStore = new DurableSessionStore({ stateDir: this.stateDir });
    }
    return this._sessionStore;
  }

  get harnessScheduler() {
    if (!this._harnessScheduler) {
      this._harnessScheduler = new HarnessExecutionScheduler({ maxReadConcurrency: 4 });
    }
    return this._harnessScheduler;
  }

  get stepContractRunner() {
    if (!this._stepContractRunner) {
      this._stepContractRunner = new StepContractRunner();
    }
    return this._stepContractRunner;
  }

  _resolveHarnessProfile(opts = {}) {
    if (opts && typeof opts.hostProfile === 'string' && opts.hostProfile.trim()) {
      return detectClientProfile(opts.hostProfile.trim());
    }
    if (opts && opts.clientInfo) {
      return detectClientProfile({ clientInfo: opts.clientInfo });
    }
    if (this._activeClientProfile) {
      return detectClientProfile(this._activeClientProfile);
    }
    const routerHost = this.hostRouter ? this.hostRouter.getStatus()?.activeHost : null;
    if (routerHost) {
      return detectClientProfile(routerHost);
    }
    return detectClientProfile('generic-mcp');
  }

  _ensureHarnessSession(opts = {}) {
    if (!this.sessionStore) return null;
    try {
      const requestedId = typeof opts.sessionId === 'string' && opts.sessionId.trim() ? opts.sessionId.trim() : null;
      const sid = requestedId || this._activeSessionId || generateSessionId('didive');
      if (!this._knownSessionIds.has(sid)) {
        const existed = fs.existsSync(this.sessionStore.getSessionPath(sid));
        if (!existed) {
          const profile = this._resolveHarnessProfile(opts);
          this.sessionStore.startSession(sid, {
            host: profile.id,
            autonomyMode: this.autonomyMode,
            paused: this.paused,
            killSwitchLatched: this.killSwitchLatched,
            ...(opts.goal ? { goal: String(opts.goal).slice(0, 240) } : {}),
            ...(opts.activeProject ? { activeProject: String(opts.activeProject).slice(0, 260) } : {})
          });
        }
        this._knownSessionIds.add(sid);
      }
      if (!requestedId || !this._activeSessionId) {
        this._activeSessionId = sid;
      }
      return sid;
    } catch (_e) {
      return null;
    }
  }

  getHarnessStatus({ clientInfo = null } = {}) {
    const activeProfile = clientInfo
      ? detectClientProfile(clientInfo)
      : this._resolveHarnessProfile({});
    const ts = this.toolSearchIndex.getStats();
    const hookStatus = this.hookEngine.getStatus();
    const sessionStats = this.sessionStore.getStats();
    const sessions = this.sessionStore.listSessions({ limit: 25, includeEnded: true });
    const resumableCount = sessions.filter((s) => s.resumable).length;
    const scheduler = this.harnessScheduler.getStats();
    return {
      ok: true,
      activeHostProfile: activeProfile.id,
      activeHostProfileLabel: activeProfile.label,
      activeClientInfo: this._activeClientInfo,
      toolSearch: {
        ...ts,
        coreToolNames: getCoreToolNames()
      },
      hooks: hookStatus,
      sessions: {
        ...sessionStats,
        activeSessionId: this._activeSessionId,
        resumableCount,
        sessions
      },
      scheduler,
      collab: getCollabHarnessSummary({
        scheduler: this.harnessScheduler,
        activeClient: activeProfile.id
      }),
      modelProfiles: listModelProfiles(),
      lastCompaction: this._lastHarnessCompaction
    };
  }

  getAgentCapabilityCard() {
    const activeProfile = this._resolveHarnessProfile({});
    return buildAgentCapabilityCard({
      port: this.port > 0 ? this.port : HUB_PORT,
      version: VERSION,
      tools: TOOLS,
      runtimeState: {
        autonomyMode: this.autonomyMode,
        paused: this.paused,
        killSwitchLatched: this.killSwitchLatched,
        healingMode: this.healingMode,
        activeHost: activeProfile.id
      }
    });
  }

  get url() {
    return `http://${this.host}:${this.port}`;
  }

  get hudUrl() {
    return `${this.url}/hud`;
  }

  _loadSafetyStateFromDisk({ force = false, preserveInitialMode = false } = {}) {
    try {
      if (!fs.existsSync(this.safetyStatePath)) return false;
      const stat = fs.statSync(this.safetyStatePath);
      if (!force && stat.mtimeMs === this._safetyStateMtimeMs) return false;
      const raw = JSON.parse(fs.readFileSync(this.safetyStatePath, 'utf8'));
      if (!raw || typeof raw !== 'object') return false;
      this._safetyStateMtimeMs = stat.mtimeMs;
      if (typeof raw.paused === 'boolean') this.paused = raw.paused;
      if (typeof raw.killSwitchLatched === 'boolean') this.killSwitchLatched = raw.killSwitchLatched;
      if (typeof raw.pauseReason === 'string') this.pauseReason = raw.pauseReason;
      if (raw.pauseDetails && typeof raw.pauseDetails === 'object') this.pauseDetails = raw.pauseDetails;
      else if (!this.paused) this.pauseDetails = null;
      if (typeof raw.showPointerInRecordings === 'boolean') this.showPointerInRecordings = raw.showPointerInRecordings;
      if (typeof raw.healingMode === 'string' && VALID_HEALING_MODES.includes(raw.healingMode.trim().toLowerCase())) {
        this.healingMode = raw.healingMode.trim().toLowerCase();
      }
      if (!preserveInitialMode && typeof raw.autonomyMode === 'string' && raw.autonomyMode.trim() !== '') {
        this.autonomyMode = normalizeAutonomyModeFailClosed(raw.autonomyMode, AUTONOMY_MODES.READ_ONLY);
      }
      return true;
    } catch (_e) {
      return false;
    }
  }

  _persistSafetyState() {
    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      const payload = JSON.stringify(
        {
          paused: Boolean(this.paused),
          killSwitchLatched: Boolean(this.killSwitchLatched),
          pauseReason: String(this.pauseReason || ''),
          pauseDetails: this.paused ? (this.pauseDetails || null) : null,
          showPointerInRecordings: Boolean(this.showPointerInRecordings),
          healingMode: String(this.healingMode || 'auto'),
          autonomyMode: String(this.autonomyMode || AUTONOMY_MODES.AUTO),
          updatedAt: new Date().toISOString(),
          updatedByPid: process.pid
        },
        null,
        2
      );
      const tmpPath = `${this.safetyStatePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.safetyStatePath);
      try {
        this._safetyStateMtimeMs = fs.statSync(this.safetyStatePath).mtimeMs;
      } catch (_s) {}
      return true;
    } catch (_e) {
      return false;
    }
  }

  setPinnedAntigravityConversationId(conversationId) {
    if (conversationId) {
      const requested = String(conversationId).trim();
      if (savePinnedConversationId(this.stateDir, requested)) this._antigravityConversationId = requested;
      else this._antigravityConversationId = loadPinnedConversationId(this.stateDir);
    }
  }

  _abortActiveRun(reason = 'Cancelled by user.', { notifyAntigravity = true } = {}) {
    this._commandEpoch += 1;
    this._activeCommandDeadlineMs = 0;
    if (this._taskPlanner) {
      this._taskPlanner.clearAll(reason);
    }
    this._question?.abort();
    const hadActive = Boolean(this._activeRunAbort || this._activeAntigravityConvoId || this._antigravityTurnNeedsStop);
    if (this._activeRunAbort) {
      try { this._activeRunAbort.abort(); } catch (_e) {}
      this._activeRunAbort = null;
    }
    const convoToStop = this._activeAntigravityConvoId || (this._antigravityTurnNeedsStop ? this._antigravityConversationId : null);
    this._activeAntigravityConvoId = null;
    this._antigravityTurnNeedsStop = false;
    if (notifyAntigravity && this.antigravityHostEnabled) {
      if (this.hostRouter) {
        this.hostRouter.sendEmergencyStop({
          conversationId: convoToStop || this._antigravityConversationId,
          reason
        });
      } else if (convoToStop) {
        sendEmergencyStopToAntigravity({
          conversationId: convoToStop,
          stateDir: this.stateDir,
          reason
        });
      }
    }
    if (this.native && this.native.isReady && typeof this.native.call === 'function') {
      this.native.call('annotate', { clear: true }, 1500).catch(() => {});
    }
    this.emitActivity({
      type: 'run_done',
      ok: false,
      narration: reason
    });
    return hadActive;
  }

  _loadCompanionDockPref() {
    const def = {
      enabled: getDiDiveEnv('DOCK', { fallback: '1' }) !== '0',
      host: this.hostRouter ? this.hostRouter.getPreferredHost() : 'auto',
      side: 'right',
      alwaysVisible: false,
      collapsed: false,
      customPosition: false,
      x: null,
      y: null
    };
    try {
      if (fs.existsSync(this._companionDockPath)) {
        const raw = JSON.parse(fs.readFileSync(this._companionDockPath, 'utf8'));
        if (raw && typeof raw === 'object') {
          if (typeof raw.enabled === 'boolean') def.enabled = raw.enabled;
          if (typeof raw.host === 'string' && raw.host.trim()) def.host = raw.host.trim().toLowerCase();
          if (raw.side === 'left' || raw.side === 'right') def.side = raw.side;
          if (typeof raw.alwaysVisible === 'boolean') def.alwaysVisible = raw.alwaysVisible;
          if (typeof raw.collapsed === 'boolean') def.collapsed = raw.collapsed;
          if (typeof raw.customPosition === 'boolean') def.customPosition = raw.customPosition;
          if (Number.isFinite(raw.x)) def.x = Math.round(raw.x);
          if (Number.isFinite(raw.y)) def.y = Math.round(raw.y);
        }
      }
    } catch (_e) {}
    return def;
  }

  _persistCompanionDockPref() {
    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      const tmp = `${this._companionDockPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ ...this._companionDockState, updatedAt: new Date().toISOString() }, null, 2),
        'utf8'
      );
      fs.renameSync(tmp, this._companionDockPath);
    } catch (_e) {}
  }

  async _syncCompanionDock(action = 'update', overrides = {}) {
    if (overrides.host) this._companionDockState.host = String(overrides.host).toLowerCase();
    if (overrides.side === 'left' || overrides.side === 'right') this._companionDockState.side = overrides.side;
    if (typeof overrides.alwaysVisible === 'boolean') this._companionDockState.alwaysVisible = overrides.alwaysVisible;
    if (typeof overrides.collapsed === 'boolean') this._companionDockState.collapsed = overrides.collapsed;
    if (typeof overrides.customPosition === 'boolean') this._companionDockState.customPosition = overrides.customPosition;
    if (Number.isFinite(overrides.x)) this._companionDockState.x = Math.round(overrides.x);
    if (Number.isFinite(overrides.y)) this._companionDockState.y = Math.round(overrides.y);
    if (action === 'show') this._companionDockState.enabled = true;
    else if (action === 'hide') this._companionDockState.enabled = false;
    else if (action === 'collapse') this._companionDockState.collapsed = true;
    else if (action === 'expand') this._companionDockState.collapsed = false;
    else if (action === 'reset_position') {
      this._companionDockState.customPosition = false;
      this._companionDockState.x = null;
      this._companionDockState.y = null;
    }
    if (
      action === 'show' ||
      action === 'hide' ||
      action === 'collapse' ||
      action === 'expand' ||
      action === 'reset_position' ||
      overrides.host ||
      overrides.side ||
      typeof overrides.collapsed === 'boolean' ||
      typeof overrides.customPosition === 'boolean'
    ) {
      this._persistCompanionDockPref();
    }
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') {
      return { ...this._companionDockState, visible: false, nativeReady: false };
    }
    try {
      const payload = {
        action,
        visible: this._companionDockState.enabled,
        host: this._companionDockState.host,
        side: this._companionDockState.side,
        mode: this.autonomyMode,
        alwaysVisible: Boolean(this._companionDockState.alwaysVisible),
        collapsed: Boolean(this._companionDockState.collapsed),
        customPosition: Boolean(this._companionDockState.customPosition)
      };
      if (this._companionDockState.customPosition && Number.isFinite(this._companionDockState.x) && Number.isFinite(this._companionDockState.y)) {
        payload.x = this._companionDockState.x;
        payload.y = this._companionDockState.y;
      }
      if (action === 'reset_position' || overrides.resetPosition) {
        payload.resetPosition = true;
      }
      const res = await this.native.call('dock_companion', payload, 2500);
      if (res && typeof res === 'object') {
        return { ...this._companionDockState, ...res };
      }
    } catch (_e) {}
    return { ...this._companionDockState, visible: false };
  }

  async _runSmoothCursorDemo() {
    if (this.killSwitchLatched || this.paused) {
      throw new Error('DI Drive is paused or OFF. Turn ON before running cursor demo.');
    }
    if (!this.native || !this.native.isReady) {
      throw new Error('Native engine is not running.');
    }
    await this.native.call('annotate', { banner: 'DI Dive: Skydive Animated Cursor Active', durationMs: 2200 }, 2000).catch(() => {});
    await this.native.call('move', { x: 460, y: 340, smooth: true, durationMs: 260, takeoverGuard: true }, 4000);
    await this.native.call('move', { x: 1120, y: 420, smooth: true, durationMs: 280, takeoverGuard: true }, 4000);
    await this.native.call('move', { x: 780, y: 280, smooth: true, durationMs: 240, takeoverGuard: true }, 4000);
    return { ok: true, cursorDemo: true };
  }

  _wireNativeEvents() {
    if (!this.native || typeof this.native.on !== 'function') return;
    this.native.on('kill_switch', (data) => {
      this.paused = true;
      this.killSwitchLatched = true;
      this.pauseReason = data?.reason || 'hardware_kill_switch';
      this._persistSafetyState();
      this._abortActiveRun(`Hard Kill Switch (${this.pauseReason})`, { notifyAntigravity: true });
      this.telemetry.recordKillSwitch(this.pauseReason);
    });
    this.native.on('safety_paused', (data) => {
      const reason = String(data?.reason || 'human_mouse_takeover');
      // Item 1: Moving the physical mouse must NEVER pause anything in no_physical_mouse mode!
      if (reason === 'human_mouse_takeover' && this.noPhysicalMouseDefault && !this._activePhysicalMouseCall) {
        return;
      }
      this.paused = true;
      if (data?.killSwitchLatched === true) {
        this.killSwitchLatched = true;
      }
      this.pauseReason = reason;
      this._persistSafetyState();
      this._abortActiveRun(`Safety Paused (${this.pauseReason})`, { notifyAntigravity: true });
      this._syncCompanionDock('update', { mode: this.autonomyMode }).catch(() => {});
    });
    this.native.on('companion_action', (data) => {
      const act = String(data?.action || '').toLowerCase();
      if (act === 'toggle_power') {
        const enable = Boolean(data?.enable);
        this._handleSafety(
          { action: enable ? 'resume' : 'kill', reason: enable ? 'companion_dock_on' : 'companion_dock_off' },
          { callerSource: 'human_ui', humanInitiated: true }
        ).catch(() => {});
      } else if (act === 'set_mode' && data?.mode) {
        this._handleSafety({ action: 'set_mode', mode: data.mode }).catch(() => {});
      } else if (act === 'dock_side' && (data?.side === 'left' || data?.side === 'right')) {
        this._companionDockState.side = data.side;
        if (data?.customPosition === false) {
          this._companionDockState.customPosition = false;
          this._companionDockState.x = null;
          this._companionDockState.y = null;
        }
        this._persistCompanionDockPref();
      } else if (act === 'dock_collapse') {
        this._companionDockState.collapsed = Boolean(data?.collapsed);
        this._persistCompanionDockPref();
      } else if (act === 'dock_move') {
        const isCustom = Boolean(data?.customPosition);
        this._companionDockState.customPosition = isCustom;
        if (isCustom && Number.isFinite(data?.x) && Number.isFinite(data?.y)) {
          this._companionDockState.x = Math.round(data.x);
          this._companionDockState.y = Math.round(data.y);
        } else {
          this._companionDockState.x = null;
          this._companionDockState.y = null;
        }
        if (data?.side === 'left' || data?.side === 'right') {
          this._companionDockState.side = data.side;
        }
        this._persistCompanionDockPref();
      } else if (act === 'voice_toggle') {
        this._runCompanionDockVoiceToggle(data?.host || null).catch(() => {});
      } else if (act === 'cursor_demo') {
        this._runSmoothCursorDemo().catch(() => {});
      } else if (act === 'open_setup') {
        const targetPort = this.port > 0 ? this.port : HUB_PORT;
        const setupUrl = `http://${this.host}:${targetPort}/companion`;
        if (process.platform === 'win32') {
          try {
            require('node:child_process').execFile('explorer.exe', [setupUrl], { windowsHide: true }, () => {});
          } catch (_e) {}
        }
      }
    });
  }

  _setDockVoiceUi(voiceState, voiceHint = '') {
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') return;
    this.native
      .call('dock_companion', { action: 'voice', voiceState, voiceHint }, 1500)
      .catch(() => {});
  }

  _flashDockBanner(banner, durationMs = 2400) {
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') return;
    this.native.call('annotate', { banner, durationMs }, 1500).catch(() => {});
  }

  _syncPrimaryHostFromDock(rawHost, { allowAuto = false } = {}) {
    if (!this.hostRouter || !rawHost) return null;
    const norm = normalizeHostChoice(rawHost);
    if (!norm) return null;
    if (norm === 'auto' && !allowAuto) return null;
    try {
      const status = this.hostRouter.setPreferredHost(norm);
      if (status.activeHost && !status.supportsAudioInput) {
        try { voiceEngine.warmupLocalWorker(); } catch (_e) {}
      }
      return status;
    } catch (_e) {
      return null;
    }
  }

  _syncDockHostFromPrimary(canonicalHost) {
    const dockHost = canonicalHostToDockHost(canonicalHost);
    if (!dockHost) return;
    this._companionDockState.host = dockHost;
    this._persistCompanionDockPref();
  }

  async _runCompanionDockVoiceToggle(hostHint = null) {
    // 1. Click while recording -> immediately finish & send speech!
    if (this._nativeVoiceCapture) {
      this._setDockVoiceUi('working', 'Finishing & dispatching voice command...');
      this._nativeVoiceCapture.finish();
      return;
    }
    // 2. Click while executing -> stop active task immediately!
    if (this._activeRunAbort) {
      this._abortActiveRun('Stopped from Sidebar Voice button.', { notifyAntigravity: true });
      this._setDockVoiceUi('idle', '');
      this._flashDockBanner('DI Dive: Voice task stopped', 1800);
      return;
    }
    // 3. Respect OFF / Paused safety state with clear visual guidance
    this._loadSafetyStateFromDisk();
    if (this.killSwitchLatched || this.paused) {
      this._flashDockBanner('DI Dive is OFF — Click the red OFF button on the sidebar to turn ON first', 3200);
      return;
    }

    const correlationId = 'vc_dock_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
    const tStart = Date.now();
    const trace = (event, data = {}) =>
      this._recordPipelineEvent(correlationId, event, { durationMs: Date.now() - tStart, ...data });
    trace('MIC_ACTIVATION_REQUESTED', { component: 'companion_dock', result: 'ok', provider: 'auto' });

    // Respect user's explicit primary selection first; fall back to docked/attached host only when preferredHost === 'auto'.
    const preferred = this.hostRouter.getPreferredHost();
    const normalizedHint = normalizeHostChoice(hostHint);
    const effectiveRequestedHost =
      preferred && preferred !== 'auto'
        ? null
        : (this._companionDockState?.enabled && normalizeHostChoice(this._companionDockState?.host) && normalizeHostChoice(this._companionDockState?.host) !== 'auto'
            ? null
            : (normalizedHint && normalizedHint !== 'auto' ? normalizedHint : null));

    const hostDetail = this.hostRouter.resolveActiveHostDetail({ requestedHost: effectiveRequestedHost });
    const activeLocalHost = hostDetail.host;
    const hasLocalHost = Boolean(activeLocalHost && activeLocalHost.ready);
    if (!hasLocalHost && hostDetail.targetHost && /unavailable|unsupported/i.test(String(hostDetail.routingSource || ''))) {
      this._flashDockBanner(`DI Dive: ${hostDetail.unavailableReason || `${hostDetail.targetHost} is not ready`}`, 3600);
      return;
    }
    if (!hasLocalHost && !voiceEngine.localModelReady()) {
      this._flashDockBanner('DI Dive: No connected local AI Host (Antigravity / Claude / Codex / DeepSeek) is open', 3200);
      return;
    }

    const runCtrl = new AbortController();
    this._activeRunAbort = runCtrl;
    if (!voiceEngine.getVoiceEngineStatus()?.workerWarm) {
      try { voiceEngine.warmupLocalWorker(); } catch (_e) {}
    }
    this._setDockVoiceUi('listening', 'Speak in বাংলা or English · Click REC to finish');
    this._flashDockBanner(
      `DI Dive Listening (${hasLocalHost ? activeLocalHost.label : 'Local'}) — Speak in বাংলা or English...`,
      4200
    );

    try {
      const capture = voiceEngine.voiceProcess('capture', {
        device: 'auto',
        streamRate: 16000,
        signal: runCtrl.signal,
        onEvent: (e) => {
          if (e.type === 'listening') {
            const startElapsed = Date.now() - tStart;
            trace('MIC_DEVICE_SELECTED', { component: 'audio', provider: e.device, result: 'ok', durationMs: startElapsed });
            trace('AUDIO_CAPTURE_STARTED', { component: 'audio', provider: e.api, result: 'ok', durationMs: startElapsed });
            this._lastAudioDiagnostics = {
              device: e.device,
              selectedDevice: e.selectedDevice || e.device,
              actualDevice: e.actualDevice || e.device,
              deviceId: e.deviceId,
              api: e.api,
              sampleRate: e.sampleRate,
              captureStartLatencyMs: startElapsed,
              fallbackUsed: Boolean(e.fallbackUsed),
              source: 'companion_dock',
              updatedAt: new Date().toISOString()
            };
          } else if (e.type === 'speech') {
            trace('SPEECH_DETECTED', { component: 'vad', result: 'ok' });
          } else if (e.type === 'level') {
            this._lastAudioDiagnostics = {
              ...(this._lastAudioDiagnostics || {}),
              rms: e.rms,
              db: e.db,
              peak: e.peak,
              noiseFloor: e.noiseFloor,
              clippingPct: e.clippingPct,
              speechProb: e.speechProb,
              frames: e.frames,
              dropped: e.dropped,
              gain: e.gain,
              source: 'companion_dock',
              updatedAt: new Date().toISOString()
            };
          }
        }
      });
      this._nativeVoiceCapture = capture;
      const clip = await capture.promise;
      this._nativeVoiceCapture = null;
      const tCaptureCompleted = Date.now();
      runCtrl.signal.throwIfAborted();

      if (clip.type === 'no_speech' || clip.type === 'incomplete_audio') {
        voiceEngine.setCaptureState?.(
          clip.type === 'incomplete_audio' ? voiceEngine.VOICE_STATES.FAILED : voiceEngine.VOICE_STATES.COMPLETED,
          { firstFrameReceived: false, error: clip.type === 'incomplete_audio' ? (clip.message || 'Incomplete audio') : null }
        );
        trace(clip.type === 'incomplete_audio' ? 'TASK_FAILED' : 'TASK_CANCELLED', {
          component: 'vad',
          result: clip.type,
          provider: clip.device,
          error: clip.message || undefined
        });
        this._setDockVoiceUi('idle', '');
        this._flashDockBanner('DI Dive: No speech heard — try speaking closer to the microphone', 2400);
        return;
      }

      trace('AUDIO_CAPTURE_COMPLETED', { component: 'audio', provider: clip.device || 'wasapi', result: 'ok', durationMs: tCaptureCompleted - tStart });
      const targetLabel = hasLocalHost ? activeLocalHost.label : 'Local Whisper';
      this._setDockVoiceUi('working', `Executing via ${targetLabel}... (Click RUN to Stop)`);
      this._flashDockBanner(`DI Dive: Executing voice command via ${targetLabel}...`, 3200);

      let result;
      if (hasLocalHost) {
        voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.EXECUTING, { firstFrameReceived: true });
        result = await runVoiceAudioCommand(this, {
          audioBase64: clip.audioBase64,
          mimeType: 'audio/wav',
          voiceInput: { explicit: true, source: 'companion_dock_mic' },
          host: activeLocalHost.id,
          lang: 'auto',
          signal: runCtrl.signal,
          correlationId,
          captureCompletedAt: tCaptureCompleted
        });
      } else {
        voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.TRANSCRIBING, { firstFrameReceived: true });
        const local = await voiceEngine.voiceProcess('transcribe', {
          audioBase64: clip.audioBase64,
          signal: runCtrl.signal,
          languageHint: 'auto'
        }).promise;
        const transcript = String(local?.transcript || '').trim();
        if (!transcript) {
          voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.FAILED, {
            firstFrameReceived: true,
            error: local?.reason || 'unrecognized_speech'
          });
          trace('TASK_FAILED', {
            component: 'local_whisper',
            provider: 'local_whisper',
            result: local?.reason || 'empty_transcript',
            error: local?.lowQuality ? `Local Whisper rejected speech (${local.reason || 'low_quality'})` : 'No intelligible speech'
          });
          this._flashDockBanner('DI Dive: Could not recognize speech clearly', 2800);
          return;
        }
        result = await runNaturalCommand(this, {
          prompt: transcript,
          voiceInput: { explicit: true, source: 'companion_dock_mic' },
          lang: local?.bcp47 || 'auto',
          signal: runCtrl.signal,
          correlationId
        });
      }

      voiceEngine.setCaptureState?.(
        result?.ok ? voiceEngine.VOICE_STATES.COMPLETED : voiceEngine.VOICE_STATES.FAILED,
        { firstFrameReceived: true, error: result?.ok ? null : (result?.error || result?.reason || result?.summary || null) }
      );
      const doneMsg = String(result?.summary || (result?.ok ? 'Done.' : 'Voice command finished.')).slice(0, 140);
      this._flashDockBanner(`DI Dive: ${doneMsg}`, 3600);
    } catch (err) {
      const errMsg = String(err?.message || 'Voice command stopped');
      voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.FAILED, { error: errMsg });
      trace(runCtrl.signal.aborted ? 'TASK_CANCELLED' : 'TASK_FAILED', {
        component: 'companion_dock',
        provider: hasLocalHost ? activeLocalHost.id : 'local_whisper',
        result: runCtrl.signal.aborted ? 'aborted' : 'error',
        error: errMsg
      });
      if (!runCtrl.signal.aborted) {
        this._flashDockBanner(`DI Dive: ${errMsg.slice(0, 120)}`, 3200);
      }
    } finally {
      this._nativeVoiceCapture = null;
      if (this._activeRunAbort === runCtrl) {
        this._activeRunAbort = null;
      }
      const st = voiceEngine.getVoiceEngineStatus?.()?.captureState;
      if (st === voiceEngine.VOICE_STATES.SPEECH_DETECTED || st === voiceEngine.VOICE_STATES.LISTENING || st === voiceEngine.VOICE_STATES.CAPTURE_STARTING) {
        voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.COMPLETED, { firstFrameReceived: false });
      }
      this._setDockVoiceUi('idle', '');
    }
  }

  _recordBlockedWindow(safetyResult, toolName, { globalPause = true } = {}) {
    const winTitle = String(safetyResult?.window?.title || '');
    const procName = String(safetyResult?.window?.processName || '');
    const ts = new Date().toISOString();
    const details = {
      ts,
      tool: toolName,
      category: safetyResult.category || 'sensitive_window',
      ruleId: safetyResult.matchedPattern || 'unknown',
      enforcement: globalPause ? 'global_pause' : 'call_refusal',
      reason: safetyResult.reason || '',
      windowTitle: winTitle,
      processName: procName
    };
    this.blockedWindows.push({
      ts,
      tool: toolName,
      category: safetyResult.category,
      matchedPattern: safetyResult.matchedPattern,
      enforcement: details.enforcement,
      window: safetyResult.window
    });
    if (this.blockedWindows.length > 25) {
      this.blockedWindows.shift();
    }
    if (globalPause) {
      this.pauseDetails = details;
      this._persistSafetyState();
      this._notifySafetyPause(this.pauseDetails);
    }
  }

  _triggerGlobalSensitivePause(safetyResult, toolName) {
    this.paused = true;
    this.pauseReason = `sensitive_window:${safetyResult.matchedPattern}`;
    this._recordBlockedWindow(safetyResult, toolName, { globalPause: true });
    this._syncNativeSafety('pause', this.pauseReason).catch(() => {});
    throw Object.assign(
      new Error(`[Sensitive Window Auto-Pause] ${safetyResult.reason}`),
      { errorCode: 'SENSITIVE_WINDOW_AUTO_PAUSE', safetyCategory: safetyResult.category, matchedPattern: safetyResult.matchedPattern }
    );
  }

  _refuseSensitiveCall(safetyResult, toolName, customReason = '') {
    this._recordBlockedWindow(safetyResult, toolName, { globalPause: false });
    const msg = customReason || safetyResult.reason || `Sensitive window (${safetyResult.category}: ${safetyResult.matchedPattern}) — call refused without global pause.`;
    throw Object.assign(
      new Error(`[Sensitive Window Blocked] ${msg}`),
      { errorCode: 'SENSITIVE_WINDOW_BLOCKED', safetyCategory: safetyResult.category, matchedPattern: safetyResult.matchedPattern, globalPause: false }
    );
  }

  _handleSensitiveMatch(safetyResult, toolName, customReason = '') {
    if (isGlobalPauseCategory(safetyResult?.category)) {
      this._triggerGlobalSensitivePause(safetyResult, toolName);
    }
    this._refuseSensitiveCall(safetyResult, toolName, customReason);
  }

  _notifySafetyPause(details = {}) {
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') return;
    if (getDiDiveEnv('NO_NOTIFY', { fallback: '' }) === '1' || process.env.NODE_ENV === 'test') return;
    const rule = `${details.category || 'safety'}:${details.ruleId || this.pauseReason || 'paused'}`;
    const winPart = details.windowTitle ? `"${String(details.windowTitle).slice(0, 70)}"` : 'active window';
    const procPart = details.processName ? ` [${details.processName}]` : '';
    this.native.call(
      'notify',
      {
        title: `DI Dive Paused (${rule})`,
        message: `Triggered by ${winPart}${procPart}. Click to open HUD — human resume required.`,
        isError: false
      },
      1500
    ).catch(() => {});
  }

  async _measureCursorPos() {
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') return null;
    try {
      const p = await this.native.call('get_cursor_pos', {}, 800);
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        return {
          x: Number(p.x),
          y: Number(p.y),
          lastInputTimeMs: Number(p.lastInputTimeMs || 0),
          humanMouseEventSeq: Number(p.humanMouseEventSeq || 0)
        };
      }
    } catch (_e) {}
    return null;
  }

  _buildMeasuredCursorMeta(before, after) {
    if (!before || !after) {
      return {
        cursorMeasured: false,
        physicalMouseTouched: false,
        pointerMoved: false,
        cursorDeltaPx: 0
      };
    }
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const deltaPx = Math.round(Math.hypot(dx, dy) * 100) / 100;
    const userMoved = after.humanMouseEventSeq > before.humanMouseEventSeq;
    const touched = deltaPx > 0 && !userMoved;
    return {
      cursorMeasured: true,
      cursorBefore: { x: before.x, y: before.y },
      cursorAfter: { x: after.x, y: after.y },
      cursorDeltaPx: deltaPx,
      userInputDetected: userMoved,
      physicalMouseTouched: touched,
      pointerMoved: touched
    };
  }

  _recordProvenance({
    source,
    sourceTool = '',
    origin = 'desktop',
    tainted = false,
    ipi = null,
    signals = [],
    matchedRule = null,
    ts = Date.now()
  } = {}) {
    this._provenanceSeq += 1;
    const entry = Object.freeze({
      seq: this._provenanceSeq,
      taskId: this._activeTaskId || 'default',
      source: String(source || security.PROVENANCE?.UNTRUSTED_UIA || 'UNTRUSTED_UIA'),
      sourceTool: String(sourceTool || ''),
      origin: redactSecretString(String(origin || 'desktop')).slice(0, 160),
      tainted: Boolean(tainted),
      ipi: ipi ? Object.freeze({ ...ipi, signals: Object.freeze([...(ipi.signals || signals || [])]) }) : null,
      signals: Object.freeze([...(signals || ipi?.signals || [])]),
      matchedRule: matchedRule || (ipi?.signals?.[0] || null),
      ts: Number.isFinite(Number(ts)) ? Number(ts) : Date.now()
    });
    this._provenanceLedger.push(entry);
    if (this._provenanceLedger.length > this._provenanceLedgerMax) {
      this._provenanceLedger.splice(0, this._provenanceLedger.length - this._provenanceLedgerMax);
    }
    // Monotonic taint invariant: benign reads NEVER clear an active untrusted taint within the task window
    if (entry.tainted) {
      this._lastTaintState = {
        ...entry,
        tainted: true,
        timestampMs: entry.ts
      };
    }
    return entry;
  }

  _getActiveTaintState() {
    if (this._lastTaintState?.tainted) {
      return this._lastTaintState;
    }
    const currentTaskId = this._activeTaskId || 'default';
    for (let i = this._provenanceLedger.length - 1; i >= 0; i--) {
      const rec = this._provenanceLedger[i];
      if (rec && rec.tainted && rec.taskId === currentTaskId) {
        return rec;
      }
    }
    return this._lastTaintState;
  }

  async _enforceSensitiveWindowGuard(toolName, params = {}, windowCtx = null) {
    // 1. Check explicit window target hints on ANY tool (screenshot, vision, ui_tree, find_elements, focus_window, etc.)
    const hintedTitle = String(params.titleContains || params.title || '').trim();
    const hintedProc = String(params.processName || '').trim();
    if (hintedTitle || hintedProc) {
      const targetCheck = checkWindowSafety({
        title: hintedTitle,
        processName: hintedProc
      });
      if (targetCheck.blocked) {
        if (windowCtx) {
          windowCtx.targetWindow = hintedTitle;
          windowCtx.processName = hintedProc;
        }
        this._handleSensitiveMatch(targetCheck, toolName);
      }
    }

    // 2. Fetch active foreground window
    let activeWin = null;
    try {
      activeWin = await this.native.call('get_active_window', {}, 4000);
    } catch (_e) {
      activeWin = null;
    }

    let cachedListedWindows = null;
    const getListedWindows = async () => {
      if (cachedListedWindows !== null) return cachedListedWindows;
      try {
        const listed = await this.native.call('list_windows', {}, 4000);
        cachedListedWindows = Array.isArray(listed?.windows) ? listed.windows : [];
      } catch (_e) {
        cachedListedWindows = [];
      }
      return cachedListedWindows;
    };

    // 3. Resolve any explicit window target (hwnd or titleContains/processName) and check its safety FIRST
    let explicitTargetWin = null;
    let explicitSafeTarget = null;
    const hasExplicitHwnd = params.hwnd !== undefined && params.hwnd !== null && params.hwnd !== '' && Number(params.hwnd) !== 0;

    if (hasExplicitHwnd) {
      if (activeWin && Number(activeWin.hwnd) === Number(params.hwnd)) {
        explicitTargetWin = activeWin;
      } else {
        const wins = await getListedWindows();
        explicitTargetWin = wins.find((w) => Number(w.hwnd) === Number(params.hwnd)) || null;
      }
      if (explicitTargetWin) {
        if (windowCtx) {
          windowCtx.targetWindow = String(explicitTargetWin.title || windowCtx.targetWindow || '');
          windowCtx.processName = String(explicitTargetWin.processName || windowCtx.processName || '');
        }
        const hwndSafety = checkWindowSafety(explicitTargetWin);
        if (hwndSafety.blocked) {
          this._handleSensitiveMatch(hwndSafety, toolName);
        }
        explicitSafeTarget = explicitTargetWin;
      }
    } else if (hintedTitle || hintedProc) {
      const matchesHint = (w) => {
        if (!w || typeof w !== 'object') return false;
        const okT = !hintedTitle || String(w.title || '').toLowerCase().includes(hintedTitle.toLowerCase());
        const okP = !hintedProc || String(w.processName || '').toLowerCase().includes(hintedProc.toLowerCase());
        return okT && okP;
      };
      if (matchesHint(activeWin)) {
        explicitTargetWin = activeWin;
      } else {
        const wins = await getListedWindows();
        explicitTargetWin = wins.find(matchesHint) || null;
      }
      if (explicitTargetWin) {
        if (windowCtx) {
          windowCtx.targetWindow = String(explicitTargetWin.title || windowCtx.targetWindow || '');
          windowCtx.processName = String(explicitTargetWin.processName || windowCtx.processName || '');
        }
        const hintWinSafety = checkWindowSafety(explicitTargetWin);
        if (hintWinSafety.blocked) {
          this._handleSensitiveMatch(hintWinSafety, toolName);
        }
        explicitSafeTarget = explicitTargetWin;
      }
    }

    if (activeWin && windowCtx) {
      if (!windowCtx.targetWindow && activeWin.title) windowCtx.targetWindow = String(activeWin.title);
      if (!windowCtx.processName && activeWin.processName) windowCtx.processName = String(activeWin.processName);
    }

    // 4. Inspect active foreground window
    const activeSafety = checkWindowSafety(activeWin);
    if (activeSafety.blocked) {
      if (windowCtx && activeWin && !explicitSafeTarget) {
        windowCtx.targetWindow = String(activeWin.title || windowCtx.targetWindow || '');
        windowCtx.processName = String(activeWin.processName || windowCtx.processName || '');
      }
      // Password managers, Windows Security / UAC, and lock screen ALWAYS keep global stop!
      if (isGlobalPauseCategory(activeSafety.category)) {
        this._triggerGlobalSensitivePause(activeSafety, toolName);
      }

      // Banking / payment title in foreground: call-scoped refusal ONLY — NO global pause!
      if (CAPTURE_SENSITIVE_TOOLS.has(toolName)) {
        // No full-screen capture, foreground capture, or system audio while a payment window is visible;
        // window-only PrintWindow capture of an explicitly targeted SAFE hwnd IS allowed!
        if (toolName === 'desktop_capture_system_audio' || params.activeWindowOnly === true || !explicitSafeTarget) {
          this._refuseSensitiveCall(
            activeSafety,
            toolName,
            `Refused full-screen/foreground capture while sensitive payment window "${activeWin?.title || ''}" (${activeSafety.matchedPattern}) is visible. Pass an explicit safe target hwnd for window-only capture.`
          );
        }
        // Safe explicit hwnd capture allowed strictly via PrintWindow (never desktop BitBlt!)
        params.backgroundCapture = true;
        params._forceWindowOnlyCapture = true;
        if (explicitSafeTarget.hwnd) params.hwnd = explicitSafeTarget.hwnd;
        return;
      }

      // Non-capture actions with an explicit safe hwnd on a non-sensitive window keep working!
      if (explicitSafeTarget) {
        return;
      }

      // Otherwise refuse ONLY this call targeting/affecting the foreground payment window (NO global pause)
      this._refuseSensitiveCall(activeSafety, toolName);
    }

    // 5. For captures, check ALL visible (non-minimized) sensitive windows:
    //    - Full-screen / un-targeted captures are REFUSED while any sensitive window is visible.
    //    - Explicit safe-hwnd captures are forced to strict PrintWindow-only so an overlapping TopMost sensitive window is NEVER BitBlt-captured!
    if (toolName === 'desktop_screenshot' || toolName === 'desktop_vision_locate' || toolName === 'desktop_ocr_region') {
      const wins = await getListedWindows();
      for (const w of wins) {
        if (!w || w.isMinimized) continue;
        const visSafety = checkWindowSafety(w);
        if (visSafety.blocked) {
          if (!explicitSafeTarget && params.activeWindowOnly !== true) {
            if (windowCtx) {
              windowCtx.targetWindow = String(w.title || windowCtx.targetWindow || '');
              windowCtx.processName = String(w.processName || windowCtx.processName || '');
            }
            this._refuseSensitiveCall(
              visSafety,
              toolName,
              `Refused full-screen capture while sensitive window "${w.title || ''}" (${visSafety.category}: ${visSafety.matchedPattern}) is visible on screen. Pass an explicit safe target hwnd for window-only capture.`
            );
          } else if (explicitSafeTarget) {
            params.backgroundCapture = true;
            params._forceWindowOnlyCapture = true;
            if (explicitSafeTarget.hwnd) params.hwnd = explicitSafeTarget.hwnd;
          }
          break;
        }
      }
    }
  }

  async _syncNativeSafety(action, reason = '') {
    if (!this.native || typeof this.native.call !== 'function') return null;
    try {
      return await this.native.call('safety', { action, reason }, 5000);
    } catch (_e) {
      return null;
    }
  }

  _recordAuditEntry({
    tool,
    allowed,
    reason = '',
    targetWindow = '',
    processName = '',
    outboundNetwork = false,
    durationMs = 0
  }) {
    const entry = {
      ts: new Date().toISOString(),
      tool: String(tool || ''),
      autonomyMode: this.autonomyMode,
      allowed: Boolean(allowed),
      reason: redactSecretString(String(reason || (allowed ? 'allowed' : 'blocked'))).slice(0, 320),
      targetWindow: redactSecretString(String(targetWindow || '')).slice(0, 160),
      processName: redactSecretString(String(processName || '')).slice(0, 80),
      outboundNetwork: Boolean(outboundNetwork),
      durationMs: Math.max(0, Math.round(Number(durationMs) || 0))
    };

    this._auditLog.push(entry);
    if (this._auditLog.length > AUDIT_RING_MAX) {
      this._auditLog.splice(0, this._auditLog.length - AUDIT_RING_MAX);
    }

    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      fs.appendFileSync(this.auditLogPath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (_e) {
      // Never disrupt desktop tool calls if local audit file append fails
    }

    return entry;
  }

  _isDuplicateCommandId(commandId) {
    const id = String(commandId || '').trim();
    if (!id) return false;
    const now = Date.now();
    for (const [k, ts] of this._recentCommandIds.entries()) {
      if (now - ts > 15000) this._recentCommandIds.delete(k);
    }
    if (this._recentCommandIds.has(id)) return true;
    this._recentCommandIds.set(id, now);
    return false;
  }

  _recordPipelineEvent(correlationId, event, data = {}) {
    this._pipelineSeq += 1;
    const entry = {
      seq: this._pipelineSeq,
      correlationId: String(correlationId || 'none'),
      event: String(event || 'UNKNOWN'),
      ts: new Date().toISOString(),
      component: String(data.component || 'hub'),
      durationMs: Number.isFinite(data.durationMs) ? Math.max(0, Math.round(data.durationMs)) : (Number.isFinite(data.elapsedMs) ? Math.max(0, Math.round(data.elapsedMs)) : undefined),
      provider: data.provider ? redactSecretString(String(data.provider)).slice(0, 80) : undefined,
      result: data.result ? String(data.result).slice(0, 60) : undefined,
      error: data.error ? redactSecretString(String(data.error)).slice(0, 180) : undefined
    };
    this._pipelineEvents.push(entry);
    if (this._pipelineEvents.length > 300) {
      this._pipelineEvents.splice(0, this._pipelineEvents.length - 300);
    }
    return entry;
  }

  emitActivity(event = {}) {
    this._activitySeq += 1;
    const sanitized = {
      id: this._activitySeq,
      ts: new Date().toISOString(),
      type: String(event.type || 'activity'),
      runId: event.runId ? String(event.runId) : undefined,
      mode: event.mode ? String(event.mode) : undefined,
      intent: event.intent ? String(event.intent) : undefined,
      model: event.model ? String(event.model) : undefined,
      language: event.language ? String(event.language) : undefined,
      stepIndex: typeof event.stepIndex === 'number' ? event.stepIndex : undefined,
      totalSteps: typeof event.totalSteps === 'number' ? event.totalSteps : undefined,
      tool: event.tool ? String(event.tool) : undefined,
      target: event.target ? redactSecretString(String(event.target)).slice(0, 120) : undefined,
      prompt: event.prompt ? redactSecretString(String(event.prompt)).slice(0, 240) : undefined,
      narration: event.narration ? redactSecretString(String(event.narration)).slice(0, 280) : undefined,
      summary: event.summary ? redactSecretString(String(event.summary)).slice(0, 240) : undefined,
      error: event.error ? redactSecretString(String(event.error)).slice(0, 240) : undefined,
      durationMs: typeof event.durationMs === 'number' ? Math.max(0, Math.round(event.durationMs)) : undefined,
      ok: typeof event.ok === 'boolean' ? event.ok : undefined,
      skipped: typeof event.skipped === 'boolean' ? event.skipped : undefined,
      stage: event.type==='native_voice' ? String(event.stage||'') : undefined,
      device: event.type==='native_voice' && event.device ? String(event.device).slice(0,200) : undefined,
      db: event.type==='native_voice'&&Number.isFinite(event.db)?Math.max(-160,Math.min(0,event.db)):undefined,
      rms: event.type==='native_voice'&&Number.isFinite(event.rms)?event.rms:undefined,
      peak: event.type==='native_voice'&&Number.isFinite(event.peak)?event.peak:undefined,
      noiseFloor: event.type==='native_voice'&&Number.isFinite(event.noiseFloor)?event.noiseFloor:undefined,
      clippingPct: event.type==='native_voice'&&Number.isFinite(event.clippingPct)?event.clippingPct:undefined,
      speechProb: event.type==='native_voice'&&Number.isFinite(event.speechProb)?event.speechProb:undefined,
      frames: event.type==='native_voice'&&Number.isFinite(event.frames)?event.frames:undefined,
      dropped: event.type==='native_voice'&&Number.isFinite(event.dropped)?event.dropped:undefined,
      gain: event.type==='native_voice'&&Number.isFinite(event.gain)?event.gain:undefined,
      transcript: event.type==='native_voice'&&event.transcript ? redactSecretString(String(event.transcript)).slice(0,3000):undefined
    };

    for (const k of Object.keys(sanitized)) {
      if (sanitized[k] === undefined) delete sanitized[k];
    }

    // Live audio levels and interim transcripts are ephemeral, never replayed.
    if(event.type!=='native_voice')this._activityEvents.push(sanitized);
    if (this._activityEvents.length > ACTIVITY_RING_MAX) {
      this._activityEvents.splice(0, this._activityEvents.length - ACTIVITY_RING_MAX);
    }

    if (this._eventClients.size > 0) {
      const frame = `id: ${sanitized.id}\nevent: activity\ndata: ${JSON.stringify(sanitized)}\n\n`;
      for (const client of Array.from(this._eventClients)) {
        try {
          client.res.write(frame);
        } catch (_e) {
          this._removeEventClient(client);
        }
      }
    }

    return sanitized;
  }

  _removeEventClient(client) {
    if (!client) return;
    if (client.heartbeat) clearInterval(client.heartbeat);
    this._eventClients.delete(client);
    try {
      if (!client.res.writableEnded) client.res.end();
    } catch (_e) {}
  }

  _getAntigravityStatus() {
    if (!this.antigravityHostEnabled) {
      return { running: false, installed: false, version: null, daemonPort: null };
    }
    const now = Date.now();
    if (this._antigravityProbeCache.info && now - this._antigravityProbeCache.ts < 5000) {
      return this._antigravityProbeCache.info;
    }
    let info = { running: false, installed: false, version: null, daemonPort: null };
    try {
      const detected = detectAntigravity();
      info = {
        running: Boolean(detected && detected.running && detected.languageServer),
        installed: Boolean(detected && detected.installed),
        version: detected?.version || null,
        daemonPort: detected?.daemonPort || null
      };
    } catch (_e) {}
    this._antigravityProbeCache = { ts: now, info };
    return info;
  }

  _loadAuditTailFromDisk(maxEntries = AUDIT_RING_MAX) {
    try {
      if (!fs.existsSync(this.auditLogPath)) return [];
      const stat = fs.statSync(this.auditLogPath);
      if (!stat.size) return [];
      const readLen = Math.min(stat.size, 256 * 1024);
      const fd = fs.openSync(this.auditLogPath, 'r');
      let raw = '';
      try {
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, stat.size - readLen);
        raw = buf.toString('utf8');
      } finally {
        try { fs.closeSync(fd); } catch (_c) {}
      }
      const lines = raw.split(/\r?\n/);
      if (readLen < stat.size && lines.length > 0) lines.shift();
      const parsed = [];
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        try {
          const item = JSON.parse(t);
          if (item && typeof item === 'object' && item.tool) {
            parsed.push(item);
          }
        } catch (_bad) {}
      }
      return parsed.slice(-Math.max(1, maxEntries));
    } catch (_e) {
      return [];
    }
  }

  getSecurityTransparency() {
    const mergedAudit = this._getMergedAuditLog(AUDIT_RING_MAX);
    const outboundCloudCalls = mergedAudit.filter((e) => e.outboundNetwork).length;
    const geminiApiKeyConfigured = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
    const ag = this._getAntigravityStatus();
    return {
      bindAddress: this.host || '127.0.0.1',
      port: this.port,
      autonomyMode: this.autonomyMode,
      defaultModeEnv: 'DI_DIVE_AUTONOMY_MODE',
      outboundCloudPolicy:
        'Opt-in only when GEMINI_API_KEY is set and desktop_vision_locate or voice is called; local Antigravity IDE bridge uses loopback IPC; 0 bytes leave localhost for UIA/local tools',
      geminiApiKeyConfigured,
      antigravitySubscriptionConnected: Boolean(ag.running),
      outboundCloudCalls,
      sensitiveWindowAutoPause: true,
      sensitiveWindowCategories: ['password_manager', 'windows_security', 'banking_payment'],
      killSwitches: ['Ctrl+Alt+Shift+P', 'Double-Esc', 'Human Mouse Takeover (>80px)'],
      auditLogPath: this.auditLogPath,
      uninstallCommand: 'npx -y di-dive uninstall',
      localOnlyCapabilities: [
        'Windows UI Automation tree & Invoke/Value/Toggle patterns',
        'Local screenshots & 8x8 tile delta diff (stay on 127.0.0.1)',
        'Skydive click-through screen overlay & straight-line minimum-jerk input',
        'Tier-0 VionixAI Chrome Extension federation (127.0.0.1:17380-17410)'
      ]
    };
  }

  _getMergedAuditLog(limit = AUDIT_RING_MAX) {
    const diskTail = this._loadAuditTailFromDisk(limit);
    if (diskTail.length === 0) return this._auditLog.slice(-limit);
    const combined = [...diskTail];
    const seen = new Set(diskTail.map((e) => `${e.ts}|${e.tool}|${e.durationMs}|${e.allowed}`));
    for (const item of this._auditLog) {
      const key = `${item.ts}|${item.tool}|${item.durationMs}|${item.allowed}`;
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(item);
      }
    }
    combined.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
    return combined.slice(-limit);
  }

  getAuditSnapshot(limit = AUDIT_RING_MAX) {
    const safeLimit = Math.max(1, Math.min(AUDIT_RING_MAX, Number(limit) || AUDIT_RING_MAX));
    const recentActions = this._getMergedAuditLog(safeLimit);
    return {
      securityTransparency: this.getSecurityTransparency(),
      recentActions
    };
  }

  async _getActiveWindowCached(maxAgeMs = 1500) {
    const now = Date.now();
    const ttl = Number.isFinite(Number(maxAgeMs)) ? Math.max(0, Number(maxAgeMs)) : 1500;
    if (ttl > 0 && this._activeWindowCache.win && now - this._activeWindowCache.ts < ttl) {
      return this._activeWindowCache.win;
    }
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') {
      return this._activeWindowCache.win || null;
    }
    try {
      const win = await this.native.call('get_active_window', {}, 900);
      if (win && typeof win === 'object') {
        this._activeWindowCache = { ts: now, win };
        return win;
      }
    } catch (_e) {}
    return this._activeWindowCache.win || null;
  }

  _buildSafetySnapshot(nativeState = null) {
    if (nativeState && nativeState.paused === true && !this.paused) {
      this.paused = true;
      this.pauseReason = nativeState.pauseReason || 'native_pause';
    }
    return {
      paused: this.paused,
      pauseReason: this.pauseReason,
      pauseDetails: this.paused ? this.pauseDetails : null,
      killSwitchLatched: this.killSwitchLatched,
      autonomyMode: this.autonomyMode,
      healingMode: this.healingMode,
      inputMode: this.backgroundInputOnly
        ? (this.requireVirtualPointer ? 'virtual_pointer' : 'background_only')
        : (this.noPhysicalMouseDefault ? 'no_physical_mouse' : 'physical_allowed'),
      noPhysicalMouseDefault: Boolean(this.noPhysicalMouseDefault),
      backgroundInputOnly: Boolean(this.backgroundInputOnly),
      requireVirtualPointer: Boolean(this.requireVirtualPointer),
      showPointerInRecordings: Boolean(this.showPointerInRecordings),
      overlayExcludeFromCapture: !this.showPointerInRecordings,
      virtualPointer: {
        id: this.virtualPointerId,
        required: Boolean(this.requireVirtualPointer),
        ready: Boolean(this.native && this.native.isReady),
        separateFromPhysicalMouse: true
      },
      killSwitchHotkey: nativeState?.killSwitchHotkey || 'Ctrl+Alt+Shift+P',
      doubleEscapeKillSwitch: true,
      blockedWindowCount: this.blockedWindows.length,
      recentBlockedWindows: this.blockedWindows.slice(-10),
      securityTransparency: this.getSecurityTransparency()
    };
  }

  async executeWorkspaceOp(action, params = {}) {
    const started = Date.now();
    const op = String(action || 'overview').trim().toLowerCase();
    const isMutating = op === 'mkdir' || op === 'create_folder';

    try {
      this._loadSafetyStateFromDisk();

      // Gate 0: Hard Kill Switch OFF blocks ALL workspace reads & writes
      if (this.killSwitchLatched) {
        throw new Error(
          `[HARD KILL SWITCH OFF] DI Dive is turned OFF (${this.pauseReason || 'user_kill_switch'}). Workspace operation "${op}" blocked.`
        );
      }

      // Gate 1: Pause blocks mutating workspace ops
      if (this.paused && isMutating) {
        throw new Error(`DI Dive is PAUSED (${this.pauseReason || 'manual_pause'}). Cannot run "${op}".`);
      }

      // Gate 2: Autonomy Mode (`read_only` / `ask`)
      if (isMutating && this.autonomyMode === AUTONOMY_MODES.READ_ONLY) {
        throw new Error(`[Safety Block] Blocked workspace write "${op}" because autonomy mode is "read_only".`);
      }
      if (isMutating && this.autonomyMode === AUTONOMY_MODES.ASK && params.confirmHighRisk !== true) {
        throw new Error(`[Safety Block] Autonomy mode is "ask": workspace write "${op}" requires confirmHighRisk: true.`);
      }

      let result;
      if (op === 'resolve') {
        result = resolveUserFolder(params.path || params.folder || params.target, {
          allowMissing: Boolean(params.allowMissing)
        });
      } else if (op === 'list' || op === 'ls') {
        result = listFolder(params.path || params.folder || params.target, {
          maxEntries: params.maxEntries,
          includeHidden: Boolean(params.includeHidden),
          filter: params.filter || ''
        });
      } else if (op === 'find' || op === 'search') {
        result = findFiles(params.path || params.root || params.folder || 'home', {
          query: params.query || '',
          ext: params.ext || '',
          maxDepth: params.maxDepth,
          maxResults: params.maxResults
        });
      } else if (op === 'read' || op === 'preview') {
        result = readFileSnippet(params.path || params.file || params.target, {
          maxBytes: params.maxBytes
        });
      } else if (op === 'mkdir' || op === 'create_folder') {
        result = createFolder(params.path || params.folder || params.target);
      } else if (op === 'overview' || op === 'drives') {
        result = getWorkspaceOverview();
      } else {
        throw new Error(`Unsupported workspace action: "${op}". Use resolve, list, find, read, mkdir, or overview.`);
      }

      const durationMs = Date.now() - started;
      this._recordAuditEntry({
        tool: `workspace:${op}`,
        allowed: true,
        reason: 'allowed',
        targetWindow: String(result?.path || result?.root || params.path || params.folder || 'Local PC'),
        processName: 'workspace-ops',
        outboundNetwork: false,
        durationMs
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - started;
      const errMsg = redactSecrets(err?.message || String(err));
      this._recordAuditEntry({
        tool: `workspace:${op}`,
        allowed: false,
        reason: errMsg,
        targetWindow: String(params.path || params.folder || params.target || 'Local PC'),
        processName: 'workspace-ops',
        outboundNetwork: false,
        durationMs
      });
      throw err;
    }
  }

  _describeLiveToolAction(name, params = {}) {
    const short = (s, n = 34) => {
      const clean = String(s || '').replace(/\s+/g, ' ').trim();
      return clean.length > n ? `${clean.slice(0, n)}…` : clean;
    };
    switch (name) {
      case 'desktop_launch_app':
        return `DI Dive · Opening ${short(params.target || 'app')}`;
      case 'desktop_focus_window':
        return `DI Dive · Focusing ${short(params.titleContains || params.processName || 'window')}`;
      case 'desktop_click':
        return `DI Dive · Clicking ${short(params.name || params.ref || (Number.isFinite(params.x) ? `(${params.x}, ${params.y})` : 'target'))}`;
      case 'desktop_invoke':
        return `DI Dive · Activating ${short(params.name || params.ref || 'control')}`;
      case 'desktop_set_value':
        return `DI Dive · Filling ${short(params.name || params.ref || 'field')}`;
      case 'desktop_type':
        return `DI Dive · Writing (${String(params.text || '').length} chars)`;
      case 'desktop_smart_paste':
        return `DI Dive · Smart paste (${String(params.text || '').length} chars)`;
      case 'desktop_select_file':
        return `DI Dive · Selecting file ${short(path.basename(String(params.filePath || 'file')))}`;
      case 'desktop_capture_system_audio':
        return `DI Dive · Capturing audio (${Math.max(1, Math.min(60, Math.round(Number(params.durationSec) || 10)))}s)`;
      case 'desktop_ocr_region':
        return 'DI Dive · Local OCR';
      case 'desktop_hotkey':
        return `DI Dive · Shortcut ${short(params.keys || params.chord || '')}`;
      case 'desktop_scroll':
        return `DI Dive · Scrolling ${(Number(params.amount) || -360) < 0 ? 'down' : 'up'}`;
      case 'desktop_drag':
        return 'DI Dive · Dragging element';
      case 'desktop_clipboard':
        return String(params.action || '').toLowerCase() === 'set'
          ? `DI Dive · Preparing text (${String(params.text || '').length} chars)`
          : '';
      case 'desktop_browser_handoff':
        return String(params.action || '').toLowerCase() === 'call' && params.toolName
          ? `DI Dive · Chrome · ${short(params.toolName)}`
          : '';
      default:
        return '';
    }
  }

  _emitAutoLiveBanner(name, params = {}) {
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') return;
    if (this.killSwitchLatched || this.paused) return;
    const banner = this._describeLiveToolAction(name, params);
    if (!banner) return;
    const payload = { banner, durationMs: 2800 };
    if (
      this.observableNavigation &&
      (name === 'desktop_click' || name === 'desktop_move' || name === 'desktop_drag') &&
      Number.isFinite(Number(params.x)) &&
      Number.isFinite(Number(params.y))
    ) {
      payload.kind = 'ring';
      payload.x = Math.round(Number(params.x));
      payload.y = Math.round(Number(params.y));
      payload.label = String(params.name || params.ref || name.replace(/^desktop_/, '')).slice(0, 48);
    }
    this.native.call('annotate', payload, 600).catch(() => {});
  }

  _findVerifiedApprovalGrant(toolName, params = {}, opts = {}) {
    if (!this._approvalGrants || this._approvalGrants.size === 0) return null;
    const nowMs = Date.now();
    for (const [gid, g] of this._approvalGrants.entries()) {
      if (!g || g.consumed || nowMs > g.expiresAtMs) {
        this._approvalGrants.delete(gid);
      }
    }
    const requestedId = String(opts?.approvalGrantId || params?.approvalGrantId || '').trim();
    if (requestedId) {
      const exact = this._approvalGrants.get(requestedId);
      if (!exact || exact.consumed || nowMs > exact.expiresAtMs) return null;
      if (exact.targetTool && exact.targetTool !== toolName) return null;
      return exact;
    }
    for (const g of this._approvalGrants.values()) {
      if (g.consumed || nowMs > g.expiresAtMs) continue;
      if (g.targetTool && g.targetTool !== toolName) continue;
      return g;
    }
    return null;
  }

  _cacheElementFingerprints(windowInfo, elements) {
    if (!Array.isArray(elements) || elements.length === 0) return;
    const hwnd = windowInfo?.hwnd ? Number(windowInfo.hwnd) : null;
    const winBounds = windowInfo?.bounds || null;
    if (hwnd && windowInfo) {
      this._windowMetaCache.set(hwnd, {
        appName: String(windowInfo.processName || 'unknown'),
        appVersion: windowInfo.appVersion || null,
        windowTitle: String(windowInfo.title || '')
      });
      if (this._windowMetaCache.size > 64) {
        const oldest = this._windowMetaCache.keys().next().value;
        if (oldest !== undefined) this._windowMetaCache.delete(oldest);
      }
    }
    for (const el of elements) {
      if (!el || typeof el !== 'object') continue;
      const fp = buildElementFingerprint(el, winBounds);
      if (!fp) continue;
      const elHwnd = Number(el.hwnd || hwnd || 0) || 0;
      if (el.ref) {
        this._refFingerprints.set(String(el.ref), { hwnd: elHwnd, fp, ts: Date.now() });
        if (elHwnd) {
          this._refFingerprints.set(`${elHwnd}:${el.ref}`, { hwnd: elHwnd, fp, ts: Date.now() });
        }
      }
      if (fp.name) {
        const normName = fp.name.toLowerCase().trim();
        this._nameFingerprints.set(`${elHwnd}:${normName}`, { hwnd: elHwnd, fp, ts: Date.now() });
        this._nameFingerprints.set(`0:${normName}`, { hwnd: elHwnd, fp, ts: Date.now() });
      }
    }
    if (this._refFingerprints.size > 1200) {
      const excess = this._refFingerprints.size - 800;
      let removed = 0;
      for (const k of this._refFingerprints.keys()) {
        this._refFingerprints.delete(k);
        removed += 1;
        if (removed >= excess) break;
      }
    }
    if (this._nameFingerprints.size > 1200) {
      const excess = this._nameFingerprints.size - 800;
      let removed = 0;
      for (const k of this._nameFingerprints.keys()) {
        this._nameFingerprints.delete(k);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }

  _lookupCachedFingerprint(ref = null, hwnd = null, name = null) {
    const numHwnd = Number(hwnd || 0) || 0;
    if (ref) {
      const byHwnd = numHwnd ? this._refFingerprints.get(`${numHwnd}:${ref}`) : null;
      if (byHwnd?.fp) return byHwnd.fp;
      const plain = this._refFingerprints.get(String(ref));
      if (plain?.fp) return plain.fp;
    }
    if (name) {
      const normName = String(name).toLowerCase().trim();
      const byHwnd = numHwnd ? this._nameFingerprints.get(`${numHwnd}:${normName}`) : null;
      if (byHwnd?.fp) return byHwnd.fp;
      const any = this._nameFingerprints.get(`0:${normName}`);
      if (any?.fp) return any.fp;
    }
    return null;
  }

  _getTargetAppMeta(params = {}) {
    const numHwnd = Number(params?.hwnd || 0) || 0;
    const cached = numHwnd ? this._windowMetaCache.get(numHwnd) : null;
    if (cached) return cached;
    return {
      appName: String(params?.processName || 'unknown'),
      appVersion: null,
      windowTitle: String(params?.titleContains || params?.title || '')
    };
  }

  getHealingMemoryStatus() {
    return this.memoryEngine && typeof this.memoryEngine.inspectLearning === 'function'
      ? this.memoryEngine.inspectLearning()
      : { version: 2, total: 0, promoted: 0, suggested: 0, entries: [], lessons: [], skills: [] };
  }

  clearHealingMemory() {
    return this.memoryEngine && typeof this.memoryEngine.resetAllLearning === 'function'
      ? this.memoryEngine.resetAllLearning({ includeErrorJournal: true })
      : { ok: true, cleared: 0 };
  }

  getDailyLearningDigest(opts = {}) {
    return this.memoryEngine && typeof this.memoryEngine.getDailyDigest === 'function'
      ? this.memoryEngine.getDailyDigest(opts)
      : {
          generatedAt: new Date().toISOString(),
          windowHours: 24,
          newFailures: { total: 0, recovered: 0, unrecovered: 0, byFailureClass: {}, byApp: {}, recent: [] },
          learned: { totalLessons: 0, activeLessons: 0, promotedLessons: 0, disabledLessons: 0, learnedInWindow: 0, totalSkills: 0, activeSkills: 0, recallHits: 0, repeatFailuresPrevented: 0, lessons: [], skills: [] },
          needsHuman: { count: 0, proposedIssues: [] }
        };
  }

  _consumeApprovalGrant(grant) {
    if (!grant || !grant.id || !this._approvalGrants) return false;
    const stored = this._approvalGrants.get(grant.id);
    if (!stored || stored.consumed) return false;
    stored.consumed = true;
    this._approvalGrants.delete(grant.id);
    return true;
  }

  async executeTool(name, rawParams = {}, timeoutMs = 30000, opts = {}) {
    if (name === '_hub_telemetry') {
      return this.telemetry.getLearningsSnapshot();
    }
    if (name === '_hub_chrome_federation') {
      return sanitizeChromeFederationReport(await probeChromeHubs({ timeoutMs: 600 }));
    }
    if (name === '_hub_audit') {
      return this.getAuditSnapshot();
    }

    const started = Date.now();
    const params = normalizeParams(name, rawParams);
    const windowCtx = {
      targetWindow: String(params.titleContains || params.title || ''),
      processName: String(params.processName || '')
    };
    const explicitProfileHint = opts.hostProfile || opts.clientInfo || null;
    const resolvedProfile = explicitProfileHint
      ? detectClientProfile(opts.hostProfile || { clientInfo: opts.clientInfo })
      : null;
    let trackedSessionId = null;
    let trackedCallId = null;
    let trackedConsequential = false;

    try {
      const checkSafetyGates = () => {
        this._loadSafetyStateFromDisk();
        const write = isWriteTool(name, params);

        // Gate 0: Hard Kill Switch OFF — blocks ALL desktop tools (reads & writes) across every process until explicitly turned ON
        const isClearOverlayOnly = name === 'desktop_annotate' && params && params.clear === true;
        if (this.killSwitchLatched && name !== 'desktop_safety' && name !== 'desktop_status' && !isClearOverlayOnly) {
          throw new Error(
            `[HARD KILL SWITCH OFF] DI Drive is turned OFF (${this.pauseReason || 'user_kill_switch'}). STOP immediately — do NOT retry or call any other tools until the user explicitly turns DI Drive back ON.`
          );
        }

        // Gate 1: Pause latch blocks all write operations
        if (this.paused && write && name !== 'desktop_safety') {
          const pd = this.pauseDetails;
          const detailSuffix = pd && pd.windowTitle
            ? ` [rule=${pd.category || 'safety'}:${pd.ruleId || this.pauseReason}, window="${pd.windowTitle}"${pd.processName ? ` (${pd.processName})` : ''}]`
            : '';
          throw new Error(
            `DI Drive is currently PAUSED (${this.pauseReason || 'manual_pause'})${detailSuffix}. Only a human can resume via the DI Dive HUD or Companion Dock.`
          );
        }

        // Gate 2: Autonomy Mode & Action Risk policy (direct ASK mode requires genuine physical approval grant; model-supplied confirmHighRisk:true cannot bypass ASK)
        const useVerifiedAskGate = this.autonomyMode === 'ask';
        const matchingGrant = useVerifiedAskGate ? this._findVerifiedApprovalGrant(name, params, opts) : null;
        const risk = checkActionRisk(
          name,
          params,
          this.autonomyMode,
          useVerifiedAskGate
            ? { requireVerifiedApproval: true, verifiedUserApproval: Boolean(matchingGrant) }
            : {}
        );
        if (!risk.allowed) {
          throw new Error(`[Safety Block] ${risk.reason}`);
        }

        // Gate 2b: Lightweight CaMeL taint policy (when exported by ./security)
        if (typeof security.evaluateCamelPolicy === 'function') {
          const camelRes = security.evaluateCamelPolicy(name, params, this._getActiveTaintState());
          if (camelRes && (camelRes.allowed === false || camelRes.blocked === true)) {
            throw new Error(`[CaMeL Security Block] ${camelRes.reason || `Action "${name}" blocked by CaMeL taint policy.`}`);
          }
        }
        return { write, matchingGrant, risk };
      };

      let gateCheck = checkSafetyGates();
      const write = gateCheck.write;
      const runScheduled = async () => {
        const needsDesktopLock =
          !opts._holdsDesktopMutex &&
          name !== 'desktop_safety' &&
          name !== 'desktop_status' &&
          name !== 'desktop_tool_search' &&
          name !== 'desktop_browser_handoff' &&
          (write || name === 'desktop_focus_window' || name === 'desktop_batch_actions');

        let releaseMutex = null;
        try {
          if (needsDesktopLock && this._desktopActionMutex) {
            releaseMutex = await this._desktopActionMutex.acquire(opts.signal || null);
            // Re-verify Pause/Kill-Switch/Risk/Taint AFTER waiting in FIFO queue so Stop/Pause always wins immediately.
            gateCheck = checkSafetyGates();
          }

          // Gate 3: Sensitive Window Auto-Pause before reading sensitive content, capturing vision/screen, or mutating desktop state
          if (TOOLS_REQUIRING_WINDOW_CHECK.has(name)) {
            await this._enforceSensitiveWindowGuard(name, params, windowCtx);
          }

          opts.signal?.throwIfAborted();

          // Gate 4 (v0.10.0 Narrow-Only Lifecycle Hooks): PreToolUse runs STRICTLY AFTER Gates 0-3 pass.
          // Hooks can ONLY narrow/restrict/observe and can NEVER bypass safety or block emergency kill/pause/resume.
          let effectiveParams = params;
          const isClearOverlayOnly = name === 'desktop_annotate' && effectiveParams && effectiveParams.clear === true;
          const isEmergencySafetyControl =
            name === 'desktop_safety' &&
            ['status', 'kill', 'pause', 'resume', 'clear_kill_switch'].includes(String(effectiveParams.action || 'status').toLowerCase());
          const isKillSwitchExemptControl =
            this.killSwitchLatched && (name === 'desktop_status' || isClearOverlayOnly || name === 'desktop_safety');
          if (this.hookEngine && !isEmergencySafetyControl && !isKillSwitchExemptControl && !opts._skipLifecycleHooks) {
            const preHook = await this.hookEngine.evaluate(HOOK_EVENTS.PRE_TOOL_USE, {
              toolName: name,
              params: effectiveParams,
              window: {
                title: windowCtx.targetWindow || this._activeWindowCache?.win?.title || '',
                processName: windowCtx.processName || this._activeWindowCache?.win?.processName || ''
              },
              autonomyMode: this.autonomyMode,
              paused: this.paused,
              killSwitchLatched: this.killSwitchLatched,
              verifiedUserApproval: Boolean(gateCheck.matchingGrant),
              safetyCleared: true,
              host: resolvedProfile?.id || this._activeClientProfile || this.hostRouter?.getStatus()?.activeHost || 'local'
            });
            if (!preHook.allowed) {
              throw Object.assign(
                new Error(`[Harness Hook Veto] ${preHook.vetoReason || `Blocked by lifecycle hook "${preHook.vetoedBy || 'policy'}".`}`),
                { errorCode: 'HOOK_VETOED', vetoedBy: preHook.vetoedBy || null }
              );
            }
            if (preHook.enforcedPostcondition && typeof preHook.enforcedPostcondition === 'object') {
              const callerPc =
                effectiveParams.postcondition && typeof effectiveParams.postcondition === 'object'
                  ? effectiveParams.postcondition
                  : {};
              const enforcedPc = preHook.enforcedPostcondition;
              const mergedPc = {
                ...callerPc,
                ...enforcedPc
              };
              if (typeof callerPc.minChangedTiles === 'number' && typeof enforcedPc.minChangedTiles === 'number') {
                mergedPc.minChangedTiles = Math.max(callerPc.minChangedTiles, enforcedPc.minChangedTiles);
              }
              if (callerPc.screenChanged === true || enforcedPc.screenChanged === true) {
                mergedPc.screenChanged = true;
              }
              effectiveParams = {
                ...effectiveParams,
                postcondition: mergedPc
              };
            }
          }

          // Append to DurableSessionStore on mutating or explicitly tracked calls (never on noisy banner overlays)
          const shouldTrackSession =
            Boolean(this.sessionStore) &&
            name !== 'desktop_annotate' &&
            !opts._skipSessionLog &&
            (gateCheck.write === true || Boolean(opts.sessionId) || opts.trackSession === true);
          if (shouldTrackSession) {
            trackedSessionId = this._ensureHarnessSession(opts);
            if (trackedSessionId) {
              trackedCallId = `${name}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
              trackedConsequential = Boolean(gateCheck.write);
              try {
                this.sessionStore.recordToolCall(trackedSessionId, {
                  callId: trackedCallId,
                  stepId: opts.stepId || trackedCallId,
                  toolName: name,
                  params: effectiveParams,
                  consequential: trackedConsequential,
                  host: resolvedProfile?.id || this._activeClientProfile || 'local'
                });
              } catch (_sessErr) {
                trackedSessionId = null;
              }
            }
          }

          // Consume single-use verified physical approval grant atomically once right before dispatch
          if (this.autonomyMode === 'ask' && gateCheck.matchingGrant && isWriteTool(name, effectiveParams)) {
            this._consumeApprovalGrant(gateCheck.matchingGrant);
          }
          this._emitAutoLiveBanner(name, effectiveParams);
          const dispatchOpts = {
            ...opts,
            _insideHarnessScheduler: true,
            ...(releaseMutex ? { _holdsDesktopMutex: true } : {}),
            ...(gateCheck.matchingGrant ? { _batchVerifiedApproval: true } : {})
          };
          const useSelfHealing =
            shouldHealTool(name, effectiveParams) &&
            effectiveParams.dryRun !== true &&
            effectiveParams.healing?.enabled !== false &&
            this.healingMode !== 'off' &&
            !opts._insideSelfHealing;
          if (useSelfHealing) {
            return await runWriteWithSelfHealing({
              hub: this,
              toolName: name,
              params: effectiveParams,
              timeoutMs,
              healingOptions: { ...(effectiveParams.healing || {}), healingMode: effectiveParams.healing?.healingMode || this.healingMode },
              memoryEngine: this.memoryEngine,
              signal: opts.signal || null,
              dispatchOnce: async (attemptParams) =>
                this._dispatchTool(name, attemptParams, timeoutMs, { ...dispatchOpts, _insideSelfHealing: true })
            });
          }
          return await this._dispatchTool(name, effectiveParams, timeoutMs, dispatchOpts);
        } finally {
          if (releaseMutex) {
            releaseMutex();
          }
        }
      };

      const bypassScheduler =
        Boolean(opts._insideHarnessScheduler) ||
        Boolean(opts._holdsDesktopMutex) ||
        name === 'desktop_safety' ||
        !this.harnessScheduler;

      let result = bypassScheduler
        ? await runScheduled()
        : await this.harnessScheduler.schedule(name, params, runScheduled, { signal: opts.signal || null });

      const resWin = (result && (result.window || result.activeWindow)) || null;
      const targetWindow = (resWin && resWin.title) || windowCtx.targetWindow || '';
      const processName = (resWin && resWin.processName) || windowCtx.processName || '';
      const durationMs = Date.now() - started;

      // PostToolUse lifecycle hooks (observe/warn/annotate/audit-tag; never weaken truth or throw uncaught)
      const isFastSafetyPost =
        name === 'desktop_safety' &&
        ['kill', 'pause', 'resume', 'clear_kill_switch'].includes(String(params.action || 'status').toLowerCase()) &&
        !this._hookEngine;
      if (!isFastSafetyPost && this.hookEngine && !opts._skipLifecycleHooks) {
        try {
          await this.hookEngine.evaluate(HOOK_EVENTS.POST_TOOL_USE, {
            toolName: name,
            params,
            result: result && typeof result === 'object' ? result : { value: result },
            window: { title: targetWindow, processName },
            autonomyMode: this.autonomyMode,
            paused: this.paused,
            killSwitchLatched: this.killSwitchLatched,
            safetyCleared: true,
            durationMs,
            host: resolvedProfile?.id || this._activeClientProfile || 'local'
          });
        } catch (_postHookErr) {}
      }

      // Append sanitized, Tier-1 compacted tool_result to DurableSessionStore
      if (trackedSessionId && trackedCallId && this.sessionStore) {
        try {
          const compactRes = compactToolOutput(name, result, { textOnlyHost: true });
          this.sessionStore.recordToolResult(trackedSessionId, {
            callId: trackedCallId,
            stepId: opts.stepId || trackedCallId,
            toolName: name,
            ok: !(result && typeof result === 'object' && result.ok === false),
            verified: Boolean(result && typeof result === 'object' && result.verified === true),
            consequential: trackedConsequential,
            durationMs,
            result: compactRes.compacted
          });
        } catch (_sessResErr) {}
      }

      // Optional model-profile adaptive shaping when caller provides clientInfo / hostProfile / shapeForModel
      // Preserves exact existing result shapes when omitted so 0 existing tests break!
      if (
        (resolvedProfile || opts.shapeForModel === true) &&
        result &&
        typeof result === 'object' &&
        !Array.isArray(result) &&
        (name !== 'desktop_safety' || opts.shapeForModel === true)
      ) {
        const targetProfile = resolvedProfile || this._resolveHarnessProfile(opts);
        result = shapeToolResponseForModel(name, result, targetProfile);
      }

      const auditReason =
        name === 'desktop_request_confirm' && result && typeof result === 'object'
          ? `confirm:${result.approved ? 'approved' : 'denied'} physical=${Boolean(result.physicalInputVerified)} syntheticRejected=${Number(result.syntheticRejectedCount) || 0} (${result.reason || 'completed'})`
          : params.confirmHighRisk
            ? 'allowed (confirmed)'
            : 'allowed';

      this._recordAuditEntry({
        tool: name,
        allowed: true,
        reason: auditReason,
        targetWindow,
        processName,
        outboundNetwork: name === 'desktop_vision_locate',
        durationMs
      });

      this.telemetry.record({
        tool: name,
        ok: true,
        durationMs,
        result
      });
      if (name !== 'desktop_annotate') {
        this.emitActivity({
          type: 'tool_done',
          tool: name,
          target: targetWindow || processName || '',
          ok: true,
          durationMs
        });
      }
      return result;
    } catch (err) {
      const durationMs = Date.now() - started;
      const errMsg = err?.message || String(err);
      let targetWindow = windowCtx.targetWindow || '';
      let processName = windowCtx.processName || '';
      if ((!targetWindow || !processName) && /Sensitive Window Auto-Pause/i.test(errMsg) && this.blockedWindows.length > 0) {
        const latest = this.blockedWindows[this.blockedWindows.length - 1];
        if (latest && latest.window) {
          targetWindow = targetWindow || latest.window.title || '';
          processName = processName || latest.window.processName || '';
        }
      }

      // OnFailure lifecycle hooks (observe/tag failure without masking original error)
      if (this.hookEngine && !opts._skipLifecycleHooks) {
        try {
          await this.hookEngine.evaluate(HOOK_EVENTS.ON_FAILURE, {
            toolName: name,
            params,
            error: errMsg,
            errorCode: err?.errorCode || err?.code || 'TOOL_ERROR',
            window: { title: targetWindow, processName },
            autonomyMode: this.autonomyMode,
            paused: this.paused,
            killSwitchLatched: this.killSwitchLatched,
            host: resolvedProfile?.id || this._activeClientProfile || 'local'
          });
        } catch (_onFailErr) {}
      }

      // Close tracked tool_call in DurableSessionStore cleanly on failure so wake() sees the exact error
      if (trackedSessionId && trackedCallId && this.sessionStore) {
        try {
          this.sessionStore.recordToolResult(trackedSessionId, {
            callId: trackedCallId,
            stepId: opts.stepId || trackedCallId,
            toolName: name,
            ok: false,
            blocked: /Safety Block|HARD KILL SWITCH|PAUSED|Sensitive Window|Harness Hook Veto|CaMeL/i.test(errMsg),
            consequential: trackedConsequential,
            errorCode: err?.errorCode || err?.code || 'TOOL_ERROR',
            error: errMsg,
            durationMs
          });
        } catch (_sessErr) {}
      }

      this._recordAuditEntry({
        tool: name,
        allowed: false,
        reason: errMsg,
        targetWindow,
        processName,
        outboundNetwork: false,
        durationMs
      });

      this.telemetry.record({
        tool: name,
        ok: false,
        durationMs,
        error: err
      });
      this.emitActivity({
        type: 'tool_blocked',
        tool: name,
        target: targetWindow || processName || '',
        ok: false,
        durationMs,
        error: errMsg
      });
      throw err;
    }
  }

  async _dispatchTool(name, params, timeoutMs, opts = {}) {
    switch (name) {
      case 'desktop_status': {
        let ping = null;
        let nativeError = null;
        try {
          ping = await this.native.call('ping', {}, 6000);
          if (ping && typeof ping.paused === 'boolean' && ping.paused && !this.paused) {
            this.paused = true;
            this.pauseReason = ping.pauseReason || 'native_pause';
          }
        } catch (e) {
          nativeError = e.message;
        }
        const chromeFederation =
          params.probeChrome === false
            ? null
            : sanitizeChromeFederationReport(await probeChromeHubs({ timeoutMs: 450 }));
        const snap = this.telemetry.getLearningsSnapshot();

        const effectiveHudPort = this.port > 0 ? this.port : HUB_PORT;
        const effectiveHudUrl = `http://${this.host}:${effectiveHudPort}/hud`;
        const connectors = listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' });
        const companionDock = await this._syncCompanionDock('status');
        const hostStatus = this.hostRouter ? this.hostRouter.getStatus() : null;

        return {
          ok: Boolean(ping),
          service: SERVICE_NAME,
          version: VERSION,
          host: this.host,
          port: this.port,
          hudPort: effectiveHudPort,
          hudUrl: effectiveHudUrl,
          companionUrl: `http://${this.host}:${effectiveHudPort}/companion`,
          paused: this.paused,
          pauseReason: this.pauseReason,
          pauseDetails: this.paused ? this.pauseDetails : null,
          killSwitchLatched: this.killSwitchLatched,
          autonomyMode: this.autonomyMode,
          healingMode: this.healingMode,
          inputMode: this.backgroundInputOnly
            ? (this.requireVirtualPointer ? 'virtual_pointer' : 'background_only')
            : (this.noPhysicalMouseDefault ? 'no_physical_mouse' : 'physical_allowed'),
          noPhysicalMouseDefault: Boolean(this.noPhysicalMouseDefault),
          showPointerInRecordings: Boolean(ping?.showPointerInRecordings ?? this.showPointerInRecordings),
          overlayExcludeFromCapture: Boolean(ping?.overlayExcludeFromCapture ?? !this.showPointerInRecordings),
          touchAllowList: Array.isArray(ping?.touchAllowList) ? ping.touchAllowList : [],
          killSwitchHotkey: 'Ctrl+Alt+Shift+P',
          nativeReady: Boolean(ping),
          nativePid: ping?.pid || this.native.pid || null,
          ...(nativeError ? { nativeError } : {}),
          virtualScreen: ping?.virtualScreen || null,
          cursor: ping?.cursor || null,
          activeWindow: ping?.activeWindow || null,
          activeWindowSafety: checkWindowSafety(ping?.activeWindow),
          cachedRefCount: ping?.cachedRefCount ?? 0,
          toolCount: TOOLS.length,
          companionDock,
          hostStatus,
          activeHost: hostStatus?.activeHost || null,
          activeHostLabel: hostStatus?.activeHostLabel || null,
          preferredHost: hostStatus?.preferredHost || 'auto',
          dockedHost: hostStatus?.dockedHost || null,
          routingSource: hostStatus?.routingSource || 'none',
          connectors,
          healingMemory: (() => {
            const hm = this.getHealingMemoryStatus();
            return {
              total: hm.total,
              promoted: hm.promoted,
              suggested: hm.suggested,
              disabled: hm.disabled || 0,
              skills: (hm.skills || []).length,
              filePath: hm.filePath,
              journalPath: hm.journalPath
            };
          })(),
          learningDigest: (() => {
            const dg = this.getDailyLearningDigest();
            return {
              generatedAt: dg.generatedAt,
              windowHours: dg.windowHours,
              newFailures24h: dg.newFailures.total,
              recovered24h: dg.newFailures.recovered,
              unrecovered24h: dg.newFailures.unrecovered,
              activeLessons: dg.learned.activeLessons,
              promotedLessons: dg.learned.promotedLessons,
              conversationLessons: dg.learned.conversationLearnedCount || 0,
              episodicVerifiedCount: dg.learned.episodicVerifiedCount || 0,
              activeSkills: dg.learned.activeSkills,
              repeatFailuresPrevented: dg.learned.repeatFailuresPrevented,
              needsHumanCount: dg.needsHuman.count,
              proposedIssues: dg.needsHuman.proposedIssues.slice(0, 5)
            };
          })(),
          telemetry: {
            totalCalls: snap.totalCalls,
            totalErrors: snap.totalErrors,
            p50Ms: snap.p50Ms,
            p95Ms: snap.p95Ms,
            uiaCalls: snap.uiaCalls,
            visionCalls: snap.visionCalls,
            uiaEfficiencyPct: snap.uiaEfficiencyPct,
            chromeDelegations: snap.chromeDelegations,
            safetyBlocks: snap.safetyBlocks,
            killSwitchCount: snap.killSwitchCount
          },
          harness: (() => {
            const ts = this.toolSearchIndex.getStats();
            const hs = this.hookEngine.getStatus();
            const ss = this.sessionStore.getStats();
            const activeProf = this._resolveHarnessProfile({});
            return {
              activeHostProfile: activeProf.id,
              modelProfilesCount: PROFILE_IDS.length,
              toolSearch: {
                totalTools: ts.totalTools,
                coreToolCount: ts.coreToolCount,
                deferredToolCount: ts.deferredToolCount,
                baselineTokensSaved: ts.baselineTokensSaved,
                baselineSavingsPercent: ts.baselineSavingsPercent,
                totalSearches: ts.totalSearches,
                cumulativeTokensSaved: ts.cumulativeTokensSaved
              },
              hooks: {
                totalRules: hs.totalRules,
                enabledRules: hs.enabledRules,
                totalEvaluations: hs.telemetry?.totalEvaluations || 0,
                totalDenies: hs.telemetry?.totalDenies || 0
              },
              sessions: {
                sessionCount: ss.sessionCount,
                activeSessionId: this._activeSessionId,
                totalAppends: ss.totalAppends,
                totalWakes: ss.totalWakes
              },
              scheduler: this.harnessScheduler.getStats(),
              agentCardPath: '/.well-known/agent-card.json'
            };
          })(),
          chromeHubs: chromeFederation ? chromeFederation.hubs : [],
          chromeFederation
        };
      }

      case 'desktop_tool_search':
        return this.toolSearchIndex.search(params);

      case 'desktop_list_windows': {
        const res = await this.native.call('list_windows', { filter: params.filter || '' }, timeoutMs);
        const windows = (res?.windows || []).map((w) => ({
          ...w,
          isBrowser: isBrowserWindow(w),
          safety: checkWindowSafety(w)
        }));
        return {
          count: windows.length,
          windows
        };
      }

      case 'desktop_focus_window':
        return this.native.call('focus_window', params, timeoutMs);

      case 'desktop_launch_app': {
        const target = String(params.target || '').trim();
        if (!target) {
          throw new Error("Parameter 'target' is required.");
        }
        if (/[\\/]/.test(target) || target.startsWith('.')) {
          validatePathSafety(target);
        }
        return this.native.call(
          'launch_app',
          { target, arguments: params.arguments || '' },
          timeoutMs
        );
      }

      case 'desktop_ui_tree': {
        const uiParams = { ...params };
        if (
          uiParams.maxDepth === undefined &&
          /(?:chrome|msedge|brave|firefox|gmail|browser|antigravity|claude|chatgpt|code|cursor|windsurf|electron|slack|discord|teams)/i.test(`${uiParams.processName || ''} ${uiParams.titleContains || ''}`)
        ) {
          uiParams.maxDepth = 24;
        }
        const res = await this.native.call('ui_tree', uiParams, timeoutMs);
        const winSafety = checkWindowSafety(res?.window);
        if (winSafety.blocked) {
          this._handleSensitiveMatch(winSafety, name);
        }
        this._cacheElementFingerprints(res?.window, res?.elements);
        const browserWin = isBrowserWindow(res?.window);
        const uiaTextSample =
          typeof res?.formattedTree === 'string' && res.formattedTree
            ? res.formattedTree
            : Array.isArray(res?.elements)
              ? res.elements.map((e) => `${e?.name || ''} ${e?.value || ''}`).join(' ')
              : '';
        const uiaIpi = detectPromptInjectionSignals(uiaTextSample);
        const uiaOrigin = String(res?.window?.title || res?.window?.processName || 'desktop_ui_tree');
        const uiaProv =
          typeof security.createProvenanceRecord === 'function'
            ? security.createProvenanceRecord(
                security.PROVENANCE?.UNTRUSTED_UIA || 'UNTRUSTED_UIA',
                uiaTextSample
              )
            : {
                source: security.PROVENANCE?.UNTRUSTED_UIA || 'UNTRUSTED_UIA',
                tainted: Boolean(uiaIpi.suspicious),
                ipi: { ...uiaIpi, detected: Boolean(uiaIpi.suspicious) },
                ts: Date.now()
              };
        this._recordProvenance({
          source: uiaProv.source,
          sourceTool: 'desktop_ui_tree',
          origin: uiaOrigin,
          tainted: Boolean(uiaProv.tainted || uiaIpi.suspicious),
          ipi: uiaProv.ipi,
          signals: uiaIpi.signals,
          matchedRule: uiaIpi.signals[0] || (uiaIpi.suspicious ? 'ipi_detected' : null),
          ts: uiaProv.ts
        });
        const elementCount = Array.isArray(res?.elements) ? res.elements.length : Number(res?.elementCount || 0);
        const sparseUia = elementCount <= 6;
        const escalationHint = sparseUia
          ? browserWin
            ? 'Sparse UIA tree on a browser window (<=6 nodes). Escalate to Tier-0 desktop_browser_handoff(action="call") for DOM/CDP/WebMCP control instead of clicking pixels.'
            : 'Sparse UIA tree (<=6 nodes — likely Canvas/Electron/GPU UI). Escalate to Tier-2 desktop_screenshot(hwnd, backgroundCapture=true, annotateSom=true) or desktop_vision_locate instead of guessing coordinates.'
          : null;
        return {
          ...res,
          windowSafety: winSafety,
          isBrowserWindow: browserWin,
          sparseUia,
          ...(uiaIpi.suspicious ? { injectionCheck: uiaIpi } : {}),
          ...(escalationHint ? { escalationHint } : {})
        };
      }

      case 'desktop_find_elements': {
        const found = await this.native.call('find_elements', params, timeoutMs);
        if (found && Array.isArray(found.matches) && found.matches.length > 0) {
          const hwndHint = params.hwnd || found.matches[0]?.hwnd || null;
          this._cacheElementFingerprints(
            hwndHint ? { hwnd: hwndHint, processName: params.processName || '', title: params.titleContains || '' } : null,
            found.matches
          );
        }
        return found;
      }

      case 'desktop_invoke': {
        const physicalRequested = params.physicalMouse === true;
        const bgOnly = Boolean(
          (!physicalRequested && this.noPhysicalMouseDefault) ||
          this.backgroundInputOnly ||
          params.noPhysicalMouse ||
          params.backgroundOnly
        );
        const reqVPtr = Boolean(this.requireVirtualPointer || params.requireVirtualPointer);
        if (reqVPtr && (!this.native || !this.native.isReady)) {
          throw Object.assign(
            new Error(`[VIRTUAL_POINTER_REQUIRED] DI Dive cannot execute without its own identified, visible virtual mouse pointer (${this.virtualPointerId}).`),
            { errorCode: 'VIRTUAL_POINTER_REQUIRED' }
          );
        }
        const invParams = {
          movePointer: false,
          fallbackClick: false,
          ...params,
          ...(reqVPtr ? { requireVirtualPointer: true } : {}),
          ...(bgOnly ? { noPhysicalMouse: true, backgroundOnly: true, fallbackClick: false, movePointer: false } : {})
        };
        try {
          return await this.native.call('invoke', invParams, timeoutMs);
        } catch (err) {
          const msg = String(err?.message || '');
          if (/VIRTUAL_POINTER_REQUIRED/i.test(msg)) {
            throw Object.assign(new Error(msg), { errorCode: 'VIRTUAL_POINTER_REQUIRED' });
          }
          if (/NO_BACKGROUND_PATH/i.test(msg)) {
            throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          }
          if (/PHYSICAL_MOUSE_REQUIRED/i.test(msg)) {
            throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_REQUIRED' });
          }
          throw err;
        }
      }

      case 'desktop_set_value': {
        const physicalRequested = params.physicalMouse === true;
        const bgOnly = Boolean(
          (!physicalRequested && this.noPhysicalMouseDefault) ||
          this.backgroundInputOnly ||
          params.noPhysicalMouse ||
          params.backgroundOnly
        );
        const reqVPtr = Boolean(this.requireVirtualPointer || params.requireVirtualPointer);
        if (reqVPtr && (!this.native || !this.native.isReady)) {
          throw Object.assign(
            new Error(`[VIRTUAL_POINTER_REQUIRED] DI Dive cannot execute without its own identified, visible virtual mouse pointer (${this.virtualPointerId}).`),
            { errorCode: 'VIRTUAL_POINTER_REQUIRED' }
          );
        }
        const setParams = {
          movePointer: false,
          ...params,
          ...(reqVPtr ? { requireVirtualPointer: true } : {}),
          ...(bgOnly ? { noPhysicalMouse: true, backgroundOnly: true, movePointer: false } : {})
        };
        const useAlternateSetValue = setParams._healingAlternatePattern === true;
        delete setParams._healingAlternatePattern;
        try {
          if (useAlternateSetValue && (setParams.ref || setParams.name)) {
            // H3: Alternate safe pattern for desktop_set_value (zero physical mouse!):
            // invoke/focus control via background UIA, then insert text via safe background type_text
            await this.native.call(
              'invoke',
              {
                ...(setParams.ref ? { ref: setParams.ref } : {}),
                ...(setParams.name ? { name: setParams.name } : {}),
                ...(setParams.hwnd ? { hwnd: setParams.hwnd } : {}),
                movePointer: false,
                fallbackClick: false,
                noPhysicalMouse: true,
                backgroundOnly: true
              },
              Math.min(4000, timeoutMs)
            ).catch(() => {});
            const typedRes = await this.native.call(
              'type_text',
              {
                text: String(setParams.value ?? ''),
                ...(setParams.hwnd ? { hwnd: setParams.hwnd } : {}),
                clearFirst: true,
                pressEnter: Boolean(setParams.submit),
                focus: false
              },
              timeoutMs
            );
            return {
              ...typedRes,
              ok: typedRes?.ok !== false,
              verified: typedRes?.verified !== false,
              value: String(setParams.value ?? ''),
              mode: 'uia_alternate_type_healed'
            };
          }
          return await this.native.call('set_value', setParams, timeoutMs);
        } catch (err) {
          const msg = String(err?.message || '');
          if (/VIRTUAL_POINTER_REQUIRED/i.test(msg)) {
            throw Object.assign(new Error(msg), { errorCode: 'VIRTUAL_POINTER_REQUIRED' });
          }
          if (/NO_BACKGROUND_PATH/i.test(msg)) {
            throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          }
          if (/PHYSICAL_MOUSE_REQUIRED/i.test(msg)) {
            throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_REQUIRED' });
          }
          throw err;
        }
      }

      case 'desktop_click': {
        // Requirement A.5: Read-only probe (dryRun: true) — zero cursor motion, zero input!
        if (params.dryRun === true) {
          return this.native.call('probe_point', params, timeoutMs);
        }

        // Self-healing escalation: UIA InvokePattern fallback (still zero physical mouse, still hit-tested!)
        if ((params._triedUiaInvokeEscalation === true || params._healingAlternatePattern === true) && (params.ref || params.name)) {
          const escParams = { ...params };
          delete escParams._triedUiaInvokeEscalation;
          delete escParams._healingAlternatePattern;
          const inv = await this.native.call(
            'invoke',
            {
              ...escParams,
              verifyHitTest: true,
              movePointer: false,
              fallbackClick: false,
              noPhysicalMouse: true,
              backgroundOnly: true
            },
            timeoutMs
          );
          return {
            ...inv,
            clicked: true,
            verified: inv?.verified !== false,
            mode: 'uia_background_invoke_healed',
            virtualPointerId: this.virtualPointerId
          };
        }

        const strictBgOnly = Boolean(
          params.noPhysicalMouse ||
          params.backgroundOnly ||
          (this.backgroundInputOnly && !this.requireVirtualPointer)
        );
        const isVirtualPointerMode = Boolean(this.requireVirtualPointer && this.backgroundInputOnly && !params.noPhysicalMouse && !params.backgroundOnly);
        const reqVPtr = Boolean(this.requireVirtualPointer || params.requireVirtualPointer);
        const physicalExplicit = params.physicalMouse === true && !strictBgOnly;
        const noPhysical = !physicalExplicit && (this.noPhysicalMouseDefault || this.backgroundInputOnly || Boolean(params.noPhysicalMouse) || Boolean(params.backgroundOnly));
        const button = String(params.button || 'left').toLowerCase();
        const clickCount = Math.max(1, Math.min(3, Number(params.clicks ?? (params.doubleClick ? 2 : 1)) || 1));

        if (reqVPtr && (!this.native || !this.native.isReady)) {
          throw Object.assign(
            new Error(`[VIRTUAL_POINTER_REQUIRED] DI Dive cannot execute without its own identified, visible virtual mouse pointer (${this.virtualPointerId}).`),
            { errorCode: 'VIRTUAL_POINTER_REQUIRED' }
          );
        }

        // Requirement B.6-B.7: Resolve {captureId, x, y} image pixels -> physical screen pixels & refuse stale captures
        let effParams = { ...params };
        let resolvedCaptureMeta = null;
        if (effParams.captureId) {
          const capResolved = await this._resolveCapturePointForHub(effParams.captureId, effParams.x, effParams.y, timeoutMs);
          resolvedCaptureMeta = capResolved;
          effParams = {
            ...effParams,
            x: capResolved.x,
            y: capResolved.y,
            ...(capResolved.hwnd && !effParams.hwnd ? { hwnd: capResolved.hwnd } : {})
          };
          delete effParams.captureId;
        }

        // Tier B.1: Chromium / Electron Direct CDP or VionixAI Chrome Extension CDP (supports left, right, middle, double/triple!)
        const resolvedClickWin = await this._resolveTargetWindowForCdp(effParams);
        const effectiveClickCdpPort = await this._resolveAutoCdpPort(effParams, resolvedClickWin);
        const allowAutoCdp = Boolean(
          (this.autoChromeCdpClick || Number(effectiveClickCdpPort) >= 1024) &&
          effParams.autoChromeCdp !== false &&
          !physicalExplicit &&
          !effParams.ref &&
          !effParams.name &&
          (effParams.selector || Number(effectiveClickCdpPort) >= 1024 || (Number.isFinite(Number(effParams.x)) && Number.isFinite(Number(effParams.y))))
        );
        if (allowAutoCdp) {
          // Enforce pre-click expect:{name, role, hwnd} BEFORE sending CDP input!
          if (effParams.expect && typeof effParams.expect === 'object' && this.native && this.native.isReady) {
            const probeRes = await this.native.call('probe_point', {
              x: effParams.x,
              y: effParams.y,
              ...(effParams.hwnd ? { hwnd: effParams.hwnd } : {}),
              expect: effParams.expect
            }, Math.min(3000, timeoutMs));
            if (probeRes && probeRes.wouldClick === false) {
              throw Object.assign(
                new Error(probeRes.mismatchReason || '[TARGET_MISMATCH] Pre-click expectation failed.'),
                { errorCode: probeRes.errorCode || 'TARGET_MISMATCH' }
              );
            }
          }
          try {
            const activeWin = resolvedClickWin || (await this._getActiveWindowCached(0));
            const hasDirectCdp = Number(effectiveClickCdpPort) >= 1024;
            if ((hasDirectCdp || isBrowserWindow(activeWin)) && !checkWindowSafety(activeWin).blocked) {
              const curBefore = await this._measureCursorPos();
              const cdpRes = await this._chromeCdpClicker({
                x: effParams.x,
                y: effParams.y,
                clientX: effParams.clientX,
                clientY: effParams.clientY,
                button,
                clicks: clickCount,
                selector: effParams.selector || null,
                activeWindow: activeWin,
                cdpPort: effectiveClickCdpPort || null,
                targetUrlContains: effParams.targetUrlContains || '',
                titleContains: effParams.titleContains || effParams.title || '',
                preferredBrand: effParams.preferredBrand || null,
                preferredPort: effParams.chromePort || null,
                timeoutMs: Math.min(2500, timeoutMs)
              });
              if (cdpRes && cdpRes.matched) {
                if (this.native && this.native.isReady && Number.isFinite(Number(effParams.x)) && Number.isFinite(Number(effParams.y))) {
                  await this.native.call('virtual_pointer_move', {
                    x: Number(effParams.x),
                    y: Number(effParams.y),
                    durationMs: 130,
                    badge: cdpRes.label ? `DI Dive [CDP] · ${cdpRes.label.slice(0, 18)}` : `DI Dive [CDP] · ${button}`,
                    requireVirtualPointer: false
                  }, 1200).catch(() => {});
                }
                const curAfter = await this._measureCursorPos();
                const cursorMeta = this._buildMeasuredCursorMeta(curBefore, curAfter);
                if (cursorMeta.physicalMouseTouched) {
                  throw Object.assign(
                    new Error(`[PHYSICAL_MOUSE_MOVED] Chrome CDP click unexpectedly moved system cursor by ${cursorMeta.cursorDeltaPx}px.`),
                    { errorCode: 'PHYSICAL_MOUSE_MOVED' }
                  );
                }
                return {
                  clicked: true,
                  verified: cdpRes.verified !== false,
                  mode: cdpRes.mode || 'chrome_cdp_auto_click',
                  strategy: cdpRes.strategy || 'viewport_element_from_point',
                  hub: cdpRes.hub || null,
                  tag: cdpRes.tag || null,
                  role: cdpRes.role || null,
                  label: cdpRes.label || '',
                  clientX: cdpRes.clientX ?? null,
                  clientY: cdpRes.clientY ?? null,
                  x: Number.isFinite(Number(effParams.x)) ? Number(effParams.x) : null,
                  y: Number.isFinite(Number(effParams.y)) ? Number(effParams.y) : null,
                  button,
                  clicks: clickCount,
                  virtualPointerId: this.virtualPointerId,
                  focusStolen: false,
                  ...(resolvedCaptureMeta ? { capture: resolvedCaptureMeta } : {}),
                  ...cursorMeta
                };
              }
            }
          } catch (cdpErr) {
            if (cdpErr?.errorCode === 'PHYSICAL_MOUSE_MOVED' || cdpErr?.errorCode === 'TARGET_MISMATCH') throw cdpErr;
            // Fall through cleanly to Tier B.2 UIA -> Tier B.3 Win32 PostMessage -> Tier B.4 allow-list touch -> B.5 NO_BACKGROUND_PATH
          }
        }

        if (strictBgOnly && !effParams.hwnd && !effParams.titleContains && !effParams.title && !effParams.processName) {
          if (effParams.ref || effParams.name) {
            try {
              const inv = await this.native.call(
                'invoke',
                {
                  ...effParams,
                  verifyHitTest: true,
                  movePointer: false,
                  fallbackClick: false,
                  noPhysicalMouse: true,
                  backgroundOnly: true,
                  ...(reqVPtr ? { requireVirtualPointer: true } : {})
                },
                timeoutMs
              );
              return { ...inv, clicked: true, mode: 'uia_background_invoke', virtualPointerId: this.virtualPointerId };
            } catch (err) {
              const msg = String(err?.message || '');
              if (/TARGET_MISMATCH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_MISMATCH' });
              if (/TARGET_OCCLUDED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_OCCLUDED' });
              if (/TARGET_GONE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_GONE' });
              if (/VIRTUAL_POINTER_REQUIRED/i.test(msg)) {
                throw Object.assign(new Error(msg), { errorCode: 'VIRTUAL_POINTER_REQUIRED' });
              }
              throw Object.assign(
                new Error(
                  /PHYSICAL_MOUSE_REQUIRED/i.test(msg)
                    ? msg
                    : `[PHYSICAL_MOUSE_REQUIRED] Background UIA invoke failed for "${effParams.name || effParams.ref}": ${msg}`
                ),
                { errorCode: 'PHYSICAL_MOUSE_REQUIRED' }
              );
            }
          }
          throw Object.assign(
            new Error('[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] Raw physical coordinate click without window target is blocked in background_only/noPhysicalMouse mode. Specify hwnd/titleContains, UIA ref/name, or Chrome CDP.'),
            { errorCode: 'PHYSICAL_MOUSE_REQUIRED' }
          );
        }

        if (isVirtualPointerMode && button !== 'left' && !effParams.hwnd && !effParams.titleContains && !effParams.title && !effParams.processName) {
          throw Object.assign(
            new Error(`[PHYSICAL_MOUSE_REQUIRED] ${button} click without an explicit Win32/CDP window target cannot run in virtual_pointer mode; pass hwnd/titleContains or cdpPort.`),
            { errorCode: 'PHYSICAL_MOUSE_REQUIRED' }
          );
        }

        const useVirtualTap = Boolean(
          (isVirtualPointerMode || this.virtualPointerTapDefault) &&
          button === 'left' &&
          !physicalExplicit
        );
        const clickParams = {
          ...(this.observableNavigation ? { smooth: true, takeoverGuard: true } : {}),
          ...(useVirtualTap ? { virtualPointerTap: true } : {}),
          ...(reqVPtr ? { requireVirtualPointer: true } : {}),
          ...effParams,
          ...(noPhysical ? { noPhysicalMouse: true, physicalMouse: false } : {})
        };
        const prevPhys = this._activePhysicalMouseCall;
        this._activePhysicalMouseCall = Boolean(physicalExplicit && !noPhysical);
        try {
          const clickRes = await this.native.call('click', clickParams, timeoutMs);
          if (resolvedCaptureMeta && clickRes && typeof clickRes === 'object' && !clickRes.capture) {
            return { ...clickRes, capture: resolvedCaptureMeta };
          }
          return clickRes;
        } catch (err) {
          const msg = String(err?.message || '');
          if (/CAPTURE_STALE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'CAPTURE_STALE' });
          if (/CAPTURE_OUT_OF_BOUNDS/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'CAPTURE_OUT_OF_BOUNDS' });
          if (/TARGET_MISMATCH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_MISMATCH' });
          if (/TARGET_GONE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_GONE' });
          if (/TARGET_OCCLUDED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_OCCLUDED' });
          if (/PHYSICAL_MOUSE_MOVED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_MOVED' });
          if (/VIRTUAL_POINTER_REQUIRED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'VIRTUAL_POINTER_REQUIRED' });
          if (/NO_BACKGROUND_PATH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          if (/PHYSICAL_MOUSE_REQUIRED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_REQUIRED' });
          throw err;
        } finally {
          this._activePhysicalMouseCall = prevPhys;
        }
      }

      case 'desktop_move': {
        const reqVPtr = Boolean(this.requireVirtualPointer || params.requireVirtualPointer);
        const strictBgOnly = Boolean(
          params.noPhysicalMouse ||
          params.backgroundOnly ||
          (this.backgroundInputOnly && !this.requireVirtualPointer)
        );
        const physicalExplicit = params.physicalMouse === true && !strictBgOnly;
        let moveEff = { ...params };
        let moveCaptureMeta = null;
        if (moveEff.captureId) {
          moveCaptureMeta = await this._resolveCapturePointForHub(moveEff.captureId, moveEff.x, moveEff.y, timeoutMs);
          moveEff = {
            ...moveEff,
            x: moveCaptureMeta.x,
            y: moveCaptureMeta.y,
            ...(moveCaptureMeta.hwnd && !moveEff.hwnd ? { hwnd: moveCaptureMeta.hwnd } : {})
          };
          delete moveEff.captureId;
        }
        if (!moveEff.ref && !moveEff.name && (!Number.isFinite(Number(moveEff.x)) || !Number.isFinite(Number(moveEff.y)))) {
          throw new Error('desktop_move requires numeric x and y coordinates (or UIA ref/name).');
        }
        if (moveEff.virtualOnly === true || (!strictBgOnly && !physicalExplicit && (this.noPhysicalMouseDefault || (this.backgroundInputOnly && this.requireVirtualPointer)))) {
          if (!this.native || !this.native.isReady) {
            throw Object.assign(
              new Error(`[VIRTUAL_POINTER_REQUIRED] DI Dive cannot move its virtual pointer (${this.virtualPointerId}) because the native overlay is unavailable.`),
              { errorCode: 'VIRTUAL_POINTER_REQUIRED' }
            );
          }
          const curBefore = await this._measureCursorPos();
          const vRes = await this.native.call('virtual_pointer_move', {
            x: Number(moveEff.x),
            y: Number(moveEff.y),
            durationMs: moveEff.durationMs ?? 160,
            badge: moveEff.name ? `DI Dive [vPtr] · ${moveEff.name}` : 'DI Dive [vPtr]',
            requireVirtualPointer: reqVPtr
          }, timeoutMs);
          const curAfter = await this._measureCursorPos();
          return {
            ok: true,
            x: Number(moveEff.x),
            y: Number(moveEff.y),
            mode: 'virtual_pointer',
            virtualPointerId: this.virtualPointerId,
            ...(moveCaptureMeta ? { capture: moveCaptureMeta } : {}),
            ...(vRes && typeof vRes === 'object' ? vRes : {}),
            ...this._buildMeasuredCursorMeta(curBefore, curAfter)
          };
        }
        if (strictBgOnly) {
          throw Object.assign(
            new Error('[PHYSICAL_MOUSE_REQUIRED] desktop_move requires physical pointer motion and is blocked in background_only/noPhysicalMouse mode. Pass virtualOnly=true to glide DI Dive virtual pointer without touching the physical mouse.'),
            { errorCode: 'PHYSICAL_MOUSE_REQUIRED' }
          );
        }
        if (reqVPtr && (!this.native || !this.native.isReady)) {
          throw Object.assign(
            new Error(`[VIRTUAL_POINTER_REQUIRED] DI Dive cannot execute without its own identified, visible virtual mouse pointer (${this.virtualPointerId}).`),
            { errorCode: 'VIRTUAL_POINTER_REQUIRED' }
          );
        }
        const useVirtualMove = Boolean(this.virtualPointerTapDefault && !physicalExplicit);
        const moveParams = {
          ...(this.observableNavigation ? { smooth: true, takeoverGuard: true } : {}),
          ...(useVirtualMove ? { virtualPointerTap: true } : {}),
          ...(reqVPtr ? { requireVirtualPointer: true } : {}),
          ...moveEff
        };
        return this.native.call('move', moveParams, timeoutMs);
      }

      case 'desktop_drag': {
        const strictBgOnly = Boolean(
          params.noPhysicalMouse ||
          params.backgroundOnly ||
          (this.backgroundInputOnly && !this.requireVirtualPointer)
        );
        const reqVPtr = Boolean(this.requireVirtualPointer || params.requireVirtualPointer);
        const physicalExplicit = params.physicalMouse === true && !strictBgOnly;
        const noPhysical = !physicalExplicit && (this.noPhysicalMouseDefault || this.backgroundInputOnly || Boolean(params.noPhysicalMouse) || Boolean(params.backgroundOnly));

        let dragEff = { ...params };
        if (dragEff.captureId) {
          const fromRes = await this._resolveCapturePointForHub(dragEff.captureId, dragEff.fromX, dragEff.fromY, timeoutMs);
          const toRes = await this._resolveCapturePointForHub(dragEff.captureId, dragEff.toX, dragEff.toY, timeoutMs);
          dragEff = {
            ...dragEff,
            fromX: fromRes.x,
            fromY: fromRes.y,
            toX: toRes.x,
            toY: toRes.y,
            ...(fromRes.hwnd && !dragEff.hwnd ? { hwnd: fromRes.hwnd } : {})
          };
          delete dragEff.captureId;
        }

        // Tier B.1: Chromium / Electron CDP drag
        if (!physicalExplicit && !dragEff.fromRef && !dragEff.toRef && (Number(dragEff.cdpPort) >= 1024 || this.autoChromeCdpClick)) {
          try {
            const activeWin = await this._getActiveWindowCached(0);
            if ((Number(dragEff.cdpPort) >= 1024 || isBrowserWindow(activeWin)) && !checkWindowSafety(activeWin).blocked) {
              const curBefore = await this._measureCursorPos();
              const cdpDragRes = await tryAutoChromeCdpDrag({
                fromX: dragEff.fromX,
                fromY: dragEff.fromY,
                toX: dragEff.toX,
                toY: dragEff.toY,
                fromClientX: dragEff.fromClientX,
                fromClientY: dragEff.fromClientY,
                toClientX: dragEff.toClientX,
                toClientY: dragEff.toClientY,
                activeWindow: activeWin,
                cdpPort: dragEff.cdpPort || null,
                targetUrlContains: dragEff.targetUrlContains || '',
                titleContains: dragEff.titleContains || dragEff.title || '',
                timeoutMs: Math.min(3000, timeoutMs)
              });
              if (cdpDragRes && cdpDragRes.matched) {
                const curAfter = await this._measureCursorPos();
                return { ...cdpDragRes, virtualPointerId: this.virtualPointerId, ...this._buildMeasuredCursorMeta(curBefore, curAfter) };
              }
            }
          } catch (_e) {}
        }

        if (strictBgOnly && !dragEff.hwnd && !dragEff.titleContains && !dragEff.title && !dragEff.processName) {
          throw Object.assign(
            new Error('[NO_BACKGROUND_PATH] [PHYSICAL_MOUSE_REQUIRED] desktop_drag without explicit Win32/CDP target is blocked in background_only/noPhysicalMouse mode.'),
            { errorCode: 'PHYSICAL_MOUSE_REQUIRED' }
          );
        }
        if (reqVPtr && (!this.native || !this.native.isReady)) {
          throw Object.assign(
            new Error(`[VIRTUAL_POINTER_REQUIRED] DI Dive cannot execute desktop_drag without its own identified, visible virtual mouse pointer (${this.virtualPointerId}).`),
            { errorCode: 'VIRTUAL_POINTER_REQUIRED' }
          );
        }
        const useVirtualDrag = Boolean(
          ((this.backgroundInputOnly && this.requireVirtualPointer) || this.virtualPointerTapDefault) &&
          !physicalExplicit
        );
        try {
          return await this._handleDrag(
            {
              ...dragEff,
              ...(useVirtualDrag ? { virtualPointerTap: true } : {}),
              ...(reqVPtr ? { requireVirtualPointer: true } : {}),
              ...(noPhysical ? { noPhysicalMouse: true, physicalMouse: false } : {})
            },
            timeoutMs
          );
        } catch (err) {
          const msg = String(err?.message || '');
          if (/CAPTURE_STALE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'CAPTURE_STALE' });
          if (/TARGET_MISMATCH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_MISMATCH' });
          if (/TARGET_GONE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_GONE' });
          if (/TARGET_OCCLUDED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_OCCLUDED' });
          if (/PHYSICAL_MOUSE_MOVED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_MOVED' });
          if (/NO_BACKGROUND_PATH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          if (/PHYSICAL_MOUSE_REQUIRED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_REQUIRED' });
          throw err;
        }
      }

      case 'desktop_type': {
        if (Number(params.cdpPort) >= 1024) {
          const curBefore = await this._measureCursorPos();
          const cdpTypeRes = await tryAutoChromeCdpType({
            text: params.text,
            clearFirst: Boolean(params.clearFirst),
            pressEnter: Boolean(params.pressEnter),
            cdpPort: params.cdpPort,
            targetUrlContains: params.targetUrlContains || '',
            titleContains: params.titleContains || params.title || '',
            timeoutMs: Math.min(3000, timeoutMs)
          });
          if (cdpTypeRes && cdpTypeRes.matched) {
            const curAfter = await this._measureCursorPos();
            return { ...cdpTypeRes, ...this._buildMeasuredCursorMeta(curBefore, curAfter) };
          }
        }
        try {
          return await this.native.call('type_text', params, timeoutMs);
        } catch (err) {
          const msg = String(err?.message || '');
          if (/FOCUS_REQUIRED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'FOCUS_REQUIRED' });
          if (/NO_BACKGROUND_PATH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          throw err;
        }
      }

      case 'desktop_hotkey': {
        const hkTargetWin = await this._resolveTargetWindowForCdp(params);
        const effectiveHkCdpPort = await this._resolveAutoCdpPort(params, hkTargetWin);
        if (Number(effectiveHkCdpPort) >= 1024) {
          const curBefore = await this._measureCursorPos();
          const cdpKeyRes = await tryAutoChromeCdpHotkey({
            keys: params.keys || params.chord || '',
            cdpPort: effectiveHkCdpPort,
            targetUrlContains: params.targetUrlContains || '',
            titleContains: params.titleContains || params.title || '',
            timeoutMs: Math.min(3000, timeoutMs)
          });
          if (cdpKeyRes && cdpKeyRes.matched) {
            const curAfter = await this._measureCursorPos();
            return { ...cdpKeyRes, ...this._buildMeasuredCursorMeta(curBefore, curAfter) };
          }
        }
        try {
          return await this.native.call('hotkey', params, timeoutMs);
        } catch (err) {
          const msg = String(err?.message || '');
          if (/FOCUS_REQUIRED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'FOCUS_REQUIRED' });
          if (/NO_BACKGROUND_PATH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          throw err;
        }
      }

      case 'desktop_scroll': {
        const physicalExplicit = params.physicalMouse === true && !params.noPhysicalMouse && !params.backgroundOnly;
        const noPhysical = !physicalExplicit && (this.noPhysicalMouseDefault || this.backgroundInputOnly || Boolean(params.noPhysicalMouse) || Boolean(params.backgroundOnly));
        const reqVPtr = Boolean(this.requireVirtualPointer || params.requireVirtualPointer);

        let scrollEff = { ...params };
        let scrollCaptureMeta = null;
        if (scrollEff.captureId) {
          scrollCaptureMeta = await this._resolveCapturePointForHub(scrollEff.captureId, scrollEff.x, scrollEff.y, timeoutMs);
          scrollEff = {
            ...scrollEff,
            x: scrollCaptureMeta.x,
            y: scrollCaptureMeta.y,
            ...(scrollCaptureMeta.hwnd && !scrollEff.hwnd ? { hwnd: scrollCaptureMeta.hwnd } : {})
          };
          delete scrollEff.captureId;
        }

        // Tier B.1: Chromium / Electron CDP scroll (mouseWheel / scrollBy with before/after read-back!)
        if (!physicalExplicit && (Number(scrollEff.cdpPort) >= 1024 || this.autoChromeCdpClick)) {
          try {
            const activeWin = await this._getActiveWindowCached(0);
            if ((Number(scrollEff.cdpPort) >= 1024 || isBrowserWindow(activeWin)) && !checkWindowSafety(activeWin).blocked) {
              const curBefore = await this._measureCursorPos();
              const cdpScrollRes = await tryAutoChromeCdpScroll({
                x: scrollEff.x,
                y: scrollEff.y,
                clientX: scrollEff.clientX,
                clientY: scrollEff.clientY,
                amount: scrollEff.amount ?? -360,
                horizontal: Boolean(scrollEff.horizontal),
                activeWindow: activeWin,
                cdpPort: scrollEff.cdpPort || null,
                targetUrlContains: scrollEff.targetUrlContains || '',
                titleContains: scrollEff.titleContains || scrollEff.title || '',
                timeoutMs: Math.min(2500, timeoutMs)
              });
              if (cdpScrollRes && cdpScrollRes.matched) {
                const curAfter = await this._measureCursorPos();
                return {
                  ...cdpScrollRes,
                  ...(scrollCaptureMeta ? { capture: scrollCaptureMeta } : {}),
                  virtualPointerId: this.virtualPointerId,
                  ...this._buildMeasuredCursorMeta(curBefore, curAfter)
                };
              }
            }
          } catch (_e) {}
        }

        // Tier B.2 (UIA ScrollPattern) -> Tier B.3 (Win32 PostMessage WM_MOUSEWHEEL/HWHEEL) -> B.5 NO_BACKGROUND_PATH
        try {
          const scrollRes = await this.native.call(
            'scroll',
            {
              ...scrollEff,
              ...(reqVPtr ? { requireVirtualPointer: true } : {}),
              ...(noPhysical ? { noPhysicalMouse: true, physicalMouse: false } : {})
            },
            timeoutMs
          );
          if (scrollCaptureMeta && scrollRes && typeof scrollRes === 'object') {
            return { ...scrollRes, capture: scrollCaptureMeta };
          }
          return scrollRes;
        } catch (err) {
          const msg = String(err?.message || '');
          if (/CAPTURE_STALE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'CAPTURE_STALE' });
          if (/TARGET_MISMATCH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_MISMATCH' });
          if (/TARGET_OCCLUDED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_OCCLUDED' });
          if (/PHYSICAL_MOUSE_MOVED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_MOVED' });
          if (/NO_BACKGROUND_PATH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'NO_BACKGROUND_PATH' });
          if (/PHYSICAL_MOUSE_REQUIRED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'PHYSICAL_MOUSE_REQUIRED' });
          throw err;
        }
      }

      case 'desktop_screenshot': {
        const shotParams = await this._resolveScreenshotParams(params);
        const zoomMeta = shotParams._zoomMeta || null;
        delete shotParams._zoomMeta;
        const shotRes = await this.native.call('screenshot', shotParams, timeoutMs);
        if (zoomMeta && shotRes && typeof shotRes === 'object') {
          return { ...shotRes, zoom: zoomMeta };
        }
        return shotRes;
      }

      case 'desktop_vision_locate':
        return this._handleVisionLocate(params, timeoutMs);

      case 'desktop_annotate':
        return this.native.call('annotate', params, timeoutMs);

      case 'desktop_clipboard': {
        const action = String(params.action || 'get').toLowerCase();
        const res = await this.native.call('clipboard', { action, text: params.text || '' }, timeoutMs);
        if (action !== 'set') {
          const analysis = detectPromptInjectionSignals(res?.text || '');
          const clipProv =
            typeof security.createProvenanceRecord === 'function'
              ? security.createProvenanceRecord(
                  security.PROVENANCE?.UNTRUSTED_CLIPBOARD || 'UNTRUSTED_CLIPBOARD',
                  res?.text || ''
                )
              : {
                  source: security.PROVENANCE?.UNTRUSTED_CLIPBOARD || 'UNTRUSTED_CLIPBOARD',
                  tainted: Boolean(analysis.suspicious),
                  ipi: { ...analysis, detected: Boolean(analysis.suspicious) },
                  ts: Date.now()
                };
          this._recordProvenance({
            source: clipProv.source,
            sourceTool: 'desktop_clipboard',
            origin: 'windows-clipboard',
            tainted: Boolean(clipProv.tainted || analysis.suspicious),
            ipi: clipProv.ipi,
            signals: analysis.signals,
            matchedRule: analysis.signals[0] || (analysis.suspicious ? 'ipi_detected' : null),
            ts: clipProv.ts
          });
          return { ...res, injectionCheck: analysis };
        }
        return res;
      }

      case 'desktop_smart_paste':
        return this._handleSmartPaste(params, timeoutMs, opts);

      case 'desktop_select_file':
        return this._handleSelectFile(params, timeoutMs, opts);

      case 'desktop_capture_system_audio':
        return this._handleCaptureSystemAudio(params, opts);

      case 'desktop_ocr_region':
        return this._handleOcrRegion(params, timeoutMs, opts);

      case 'desktop_request_confirm':
        return this._handleRequestConfirm(params, timeoutMs, opts);

      case 'desktop_wait_for':
        return this._handleWaitFor(params, opts);

      case 'desktop_batch_actions':
        return this._handleBatchActions(params, timeoutMs, opts);

      case 'desktop_safety':
        return this._handleSafety(params, opts);

      case 'desktop_browser_handoff': {
        const handoffAction = String(params.action || 'advise').toLowerCase();
        if (handoffAction === 'call') {
          const toolName = params.toolName;
          const args = normalizeChromeToolArgs(toolName, params.arguments || {});
          const call = async (name, input, port = params.port || null) => {
            const normalizedInput = normalizeChromeToolArgs(name, input);
            try {
              return await callChromeTool({
                toolName: name,
                args: normalizedInput,
                preferredBrand: params.preferredBrand || null,
                preferredPort: port,
                timeoutMs: params.timeoutMs || 30000
              });
            } catch (err) {
              const msg = String(err?.message || err);
              if (/parameter|required|missing|invalid.*arg|schema|expected/i.test(msg)) {
                const hint = this._buildChromeParamHint(name, msg);
                const enriched = new Error(`${msg} [Hint: ${hint.suggestion}]`);
                enriched.hint = hint;
                throw enriched;
              }
              throw err;
            }
          };
          let pointerMoved = false;
          const cache = this._visibleBrowserTargets || (this._visibleBrowserTargets = new Map());
          const now = Date.now();
          for (const [key,v] of cache) if (v.expires < now) cache.delete(key);
          if (/^chrome_(click|type|hover|select_option)$/.test(toolName) && args.tabId != null && (args.ref || args.selector)) {
            let candidates = [...cache.values()].filter(v => v.tabId === args.tabId &&
              (!params.port || params.port === v.port) && (args.ref ? v.ref === args.ref : v.selector === args.selector));
            // A CSS selector can be grounded freshly rather than relying on an old
            // find-elements result. Ambiguous or occluded matches remain DOM-only.
            if (!candidates.length && args.selector && !args.ref && this.native.isReady) {
              try {
                const fresh = await call('chrome_find_elements',{tabId:args.tabId,query:args.selector,limit:4});
                const data=fresh.data?.result||fresh.data;
                const matches=(data?.matches||data?.elements||[]).filter(el=>el.selector===args.selector&&el.visible!==false&&el.screenCenter&&el.screenRect?.width>=2&&el.screenRect?.height>=2&&(el.rect||el.bounds));
                if(matches.length===1&&data.tabId===args.tabId){
                  const el=matches[0],rect=el.rect||el.bounds,c=el.screenCenter;
                  if(Number.isFinite(c.x)&&Number.isFinite(c.y)&&(rect.left??rect.x??-1)>=0&&(rect.top??rect.y??-1)>=0)
                    candidates=[{port:fresh.hub.port,tabId:args.tabId,x:c.x,y:c.y,expires:Date.now()+3500}];
                }
              } catch (error) { opts.signal?.throwIfAborted(); }
            }
            if (candidates.length === 1 && this.native.isReady) {
              const target = candidates[0];
              const tabsResult = await call('chrome_list_tabs', {includeViewport:false}, target.port);
              const tabs = tabsResult.data?.result || tabsResult.data;
              const active = tabs?.tabs?.find(t => t.tabId === args.tabId && t.active);
              const win = await this.native.call('get_active_window', {}, 1500);
              const bounds = win?.bounds;
              const x = target.x, y = target.y;
              if (tabs?.activeTabId === args.tabId && active?.title && win?.isForeground &&
                  /^(chrome|msedge|brave|vivaldi|opera)$/i.test(win.processName || '') &&
                  String(win.title || '').includes(active.title) && bounds &&
                  x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height &&
                  Date.now() <= target.expires) {
                await this.executeTool('desktop_move', { x, y, virtualOnly: true, smooth: true, durationMs: 140 }, 3000, opts);
                pointerMoved = false;
                params = {...params, port:target.port};
              }
            }
          }
          opts.signal?.throwIfAborted();
          const result = await call(toolName,args,params.port || null);
          const found = result.data?.result || result.data;
          if (toolName === 'chrome_find_elements' && found?.tabId != null) {
            for (const el of found.matches || found.elements || []) {
              const c = el.screenCenter, r = el.screenRect, rect = el.rect || el.bounds;
              if (!c || !r || !rect || el.visible === false || r.width < 2 || r.height < 2 ||
                  !Number.isFinite(c.x) || !Number.isFinite(c.y) ||
                  (rect.left ?? rect.x ?? -1) < 0 || (rect.top ?? rect.y ?? -1) < 0) continue;
              const ref = el.ref, selector = el.selector;
              if (!ref && !selector) continue;
              cache.set([result.hub.port,found.tabId,ref || selector].join(':'),{port:result.hub.port,tabId:found.tabId,ref,selector,x:c.x,y:c.y,expires:Date.now()+3500});
            }
          }
          if (/^chrome_(click|type|hover|select_option)$/.test(toolName)) return {...result,pointerMoved};
          return result;
        }
        if (handoffAction === 'telemetry') {
          return fetchChromeTelemetry({
            preferredBrand: params.preferredBrand || null,
            preferredPort: params.port || null,
            timeoutMs: params.timeoutMs || 2500
          });
        }
        let activeWin = null;
        try {
          if (this.native.isReady) {
            activeWin = await this.native.call('get_active_window', {}, 2500);
          }
        } catch (_e) {}
        return adviseBrowserHandoff({
          intent: params.intent || '',
          url: params.url || '',
          preferredBrand: params.preferredBrand || null,
          activeWindow: activeWin,
          timeoutMs: params.timeoutMs || 600
        });
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  async _resolveCapturePointForHub(captureId, imgX, imgY, timeoutMs = 4000) {
    if (!this.native || !this.native.isReady) {
      throw Object.assign(
        new Error('[CAPTURE_STALE] Native capture registry unavailable to resolve captureId.'),
        { errorCode: 'CAPTURE_STALE' }
      );
    }
    try {
      return await this.native.call(
        'resolve_capture_point',
        { captureId: String(captureId), x: Number(imgX), y: Number(imgY) },
        Math.min(4000, timeoutMs)
      );
    } catch (err) {
      const msg = String(err?.message || '');
      if (/CAPTURE_OUT_OF_BOUNDS/i.test(msg)) {
        throw Object.assign(new Error(msg), { errorCode: 'CAPTURE_OUT_OF_BOUNDS' });
      }
      throw Object.assign(new Error(msg), { errorCode: 'CAPTURE_STALE' });
    }
  }

  async _handleDrag(params, timeoutMs) {
    const req = { ...params };
    // Keep fromRef/toRef on req so the real C# HandleDrag ALWAYS runs live UIA re-resolution & hit-testing
    // (never acting on cached bounds), while also checking ref existence for mock-native callers.
    if ((req.fromRef || req.toRef) && (req.fromX === undefined || req.toX === undefined)) {
      const found = await this.native.call('find_elements', { refresh: false }, 5000);
      const matches = found?.matches || [];
      if (req.fromRef && req.fromX === undefined) {
        const src = matches.find((m) => m.ref === req.fromRef);
        if (!src) throw Object.assign(new Error(`[TARGET_GONE] Source UIA ref not found: ${req.fromRef}`), { errorCode: 'TARGET_GONE' });
        req.fromX = src.center.x;
        req.fromY = src.center.y;
      }
      if (req.toRef && req.toX === undefined) {
        const dst = matches.find((m) => m.ref === req.toRef);
        if (!dst) throw Object.assign(new Error(`[TARGET_GONE] Destination UIA ref not found: ${req.toRef}`), { errorCode: 'TARGET_GONE' });
        req.toX = dst.center.x;
        req.toY = dst.center.y;
      }
    }
    return this.native.call('drag', req, timeoutMs);
  }

  async _resolveTargetWindowForCdp(params = {}) {
    if (!this.native || !this.native.isReady || typeof this.native.call !== 'function') return null;
    try {
      const activeWin = await this._getActiveWindowCached(0);
      if (params.hwnd && (!activeWin || Number(activeWin.hwnd) !== Number(params.hwnd))) {
        const listed = await this.native.call('list_windows', {}, 1500);
        const match = (listed?.windows || []).find((w) => Number(w.hwnd) === Number(params.hwnd));
        if (match) return match;
      }
      return activeWin;
    } catch (_e) {
      return null;
    }
  }

  async _resolveAutoCdpPort(params = {}, targetWin = null) {
    if (Number(params.cdpPort) >= 1024) return Number(params.cdpPort);
    if (!this.autoChromeCdpClick || params.autoChromeCdp === false) return null;
    if (!targetWin || !targetWin.pid) return null;
    try {
      return await discoverCdpPortForProcess({
        pid: targetWin.pid,
        processName: targetWin.processName || '',
        timeoutMs: 2500
      });
    } catch (_e) {
      return null;
    }
  }

  async _resolveScreenshotParams(params = {}) {
    const out = { ...params };
    // U2: Anthropic-style magnified `zoom: { x, y, width?, height?, factor? }` region crop with exact screen coordinate mapping
    if (out.zoom && typeof out.zoom === 'object' && Number.isFinite(Number(out.zoom.x)) && Number.isFinite(Number(out.zoom.y))) {
      const cx = Math.round(Number(out.zoom.x));
      const cy = Math.round(Number(out.zoom.y));
      const factor = Math.max(1, Math.min(6, Number(out.zoom.factor) || 2));
      const w = Math.max(48, Math.min(1920, Math.round(Number(out.zoom.width) || (320 / factor))));
      const h = Math.max(48, Math.min(1080, Math.round(Number(out.zoom.height) || (240 / factor))));
      const rx = Math.round(cx - w / 2);
      const ry = Math.round(cy - h / 2);
      out.region = { x: rx, y: ry, width: w, height: h };
      out._zoomMeta = { centerX: cx, centerY: cy, factor, region: out.region };
      delete out.zoom;
    }
    if (out._forceWindowOnlyCapture) {
      out.backgroundCapture = true;
      out.strictWindowOnly = true;
      delete out._forceWindowOnlyCapture;
    }
    const hasExplicitTarget = Boolean(
      (out.hwnd !== undefined && out.hwnd !== null && out.hwnd !== '') ||
      out.titleContains ||
      out.processName
    );
    if (hasExplicitTarget && out.backgroundCapture === undefined) {
      try {
        if (this.native.isReady) {
          const active = await this.native.call('get_active_window', {}, 1500);
          const sameHwnd = out.hwnd && Number(active?.hwnd) === Number(out.hwnd);
          const sameTitle =
            out.titleContains &&
            String(active?.title || '').toLowerCase().includes(String(out.titleContains).toLowerCase());
          const sameProc =
            out.processName &&
            String(active?.processName || '').toLowerCase().includes(String(out.processName).toLowerCase());
          if (!sameHwnd && !sameTitle && !sameProc) {
            out.backgroundCapture = true;
          }
        }
      } catch (_e) {
        out.backgroundCapture = true;
      }
    }
    return out;
  }

  async _handleVisionLocate(params, timeoutMs) {
    let visionMod;
    try {
      visionMod = require('./vision-fallback');
    } catch (err) {
      throw new Error(`Vision fallback module (src/vision-fallback.js) is unavailable: ${err.message}`);
    }

    const target = String(params.target || params.description || '').trim();
    if (!target) {
      throw new Error("Parameter 'target' is required for desktop_vision_locate.");
    }

    const shotParams = await this._resolveScreenshotParams({
      hwnd: params.hwnd,
      titleContains: params.titleContains,
      activeWindowOnly: Boolean(params.activeWindowOnly),
      deltaOnly: Boolean(params.deltaOnly),
      backgroundCapture: params._forceWindowOnlyCapture ? true : params.backgroundCapture,
      _forceWindowOnlyCapture: Boolean(params._forceWindowOnlyCapture),
      region: params.region,
      maxWidth: Math.min(1920, Number(params.maxWidth) || 1024),
      format: 'jpeg',
      quality: 82
    });

    const screenshot =
      params.screenshot ||
      (await this.native.call('screenshot', shotParams, timeoutMs));

    const located = await visionMod.locateElementWithVision({
      target,
      screenshot,
      uiaHint: params.uiaHint || '',
      model: params.model,
      fast: Boolean(params.fast)
    });

    if (params.annotate && located?.found && located?.center) {
      await this.native
        .call(
          'annotate',
          {
            kind: 'ring',
            x: located.center.x,
            y: located.center.y,
            label: located.label || target,
            durationMs: 2200
          },
          3000
        )
        .catch(() => {});
    }

    return located;
  }

  async _handleWaitFor(params, opts = {}) {
    const maxWait = Math.max(250, Math.min(60000, Number(params.timeoutMs) || 10000));
    const interval = Math.max(100, Math.min(5000, Number(params.intervalMs) || 250));
    const started = Date.now();
    let attempts = 0;

    if (params.visualChange) {
      // Seed baseline tile hash before polling for change
      await this.native.call(
        'screenshot',
        {
          hwnd: params.hwnd,
          maxWidth: 640,
          format: 'jpeg',
          quality: 60
        },
        10000
      );
    }

    while (Date.now() - started < maxWait) {
      this._loadSafetyStateFromDisk();
      if (this.killSwitchLatched || this.paused) {
        throw new Error(`[HARD KILL SWITCH OFF] desktop_wait_for aborted (${this.pauseReason || 'kill_switch'}).`);
      }
      if (opts.signal?.aborted) {
        throw new Error('desktop_wait_for cancelled.');
      }
      attempts += 1;

      if (params.windowTitle || params.processName) {
        const list = await this.native.call(
          'list_windows',
          { filter: params.windowTitle || params.processName },
          5000
        );
        const match = (list?.windows || []).find((w) => {
          const okT =
            !params.windowTitle ||
            String(w.title || '').toLowerCase().includes(String(params.windowTitle).toLowerCase());
          const okP =
            !params.processName ||
            String(w.processName || '').toLowerCase().includes(String(params.processName).toLowerCase());
          return okT && okP;
        });
        if (match) {
          return { matched: true, condition: 'window', elapsedMs: Date.now() - started, attempts, match };
        }
      } else if (params.elementName || params.role || params.automationId) {
        const res = await this.native.call(
          'find_elements',
          {
            hwnd: params.hwnd,
            query: params.elementName || '',
            role: params.role || '',
            automationId: params.automationId || '',
            refresh: true
          },
          6000
        );
        if (res && res.count > 0) {
          return {
            matched: true,
            condition: 'element',
            elapsedMs: Date.now() - started,
            attempts,
            match: res.matches[0],
            count: res.count
          };
        }
      } else if (params.visualChange) {
        const minTiles = Math.max(1, Number(params.minChangedTiles) || 1);
        const shot = await this.native.call(
          'screenshot',
          { hwnd: params.hwnd, maxWidth: 640, format: 'jpeg', quality: 60 },
          10000
        );
        if (shot?.delta?.hadPreviousFrame && shot.delta.changedTiles >= minTiles) {
          return {
            matched: true,
            condition: 'visualChange',
            elapsedMs: Date.now() - started,
            attempts,
            delta: shot.delta
          };
        }
      } else {
        throw new Error('desktop_wait_for requires windowTitle, processName, elementName/role/automationId, or visualChange=true.');
      }

      await sleep(Math.min(interval, Math.max(50, maxWait - (Date.now() - started))));
    }

    return {
      matched: false,
      timedOut: true,
      elapsedMs: Date.now() - started,
      attempts
    };
  }

  _emitBatchStepProgress(payload = {}) {
    const clean = {
      ts: new Date().toISOString(),
      step: payload.step,
      totalSteps: payload.totalSteps,
      action: String(payload.action || ''),
      tool: String(payload.tool || payload.action || ''),
      status: String(payload.status || 'running'),
      ...(typeof payload.verified === 'boolean' ? { verified: payload.verified } : {}),
      ...(typeof payload.retried === 'boolean' ? { retried: payload.retried } : {}),
      ...(payload.error ? { error: redactSecretString(String(payload.error)).slice(0, 180) } : {})
    };
    if (this._eventClients.size > 0) {
      const frame = `event: batch_step_progress\ndata: ${JSON.stringify(clean)}\n\n`;
      for (const client of Array.from(this._eventClients)) {
        try {
          client.res.write(frame);
        } catch (_e) {
          this._removeEventClient(client);
        }
      }
    }
    this.emitActivity({
      type: 'batch_step_progress',
      tool: clean.tool,
      stepIndex: clean.step,
      totalSteps: clean.totalSteps,
      narration: `Step ${clean.step}/${clean.totalSteps}: ${clean.action} (${clean.status})`,
      ok: clean.status !== 'failed' && clean.status !== 'verify_failed'
    });
  }

  _buildChromeParamHint(toolName, errorMsg = '') {
    const name = String(toolName || '').trim().toLowerCase();
    if (name === 'chrome_evaluate') {
      return {
        toolName: 'chrome_evaluate',
        expectedParams: ['expression'],
        acceptedAliases: ['code', 'script', 'js'],
        suggestion: 'Pass { expression: "..." } (DI Dive auto-normalizes code/script/js -> expression).'
      };
    }
    if (name === 'chrome_open_url') {
      return {
        toolName: 'chrome_open_url',
        expectedParams: ['url'],
        acceptedAliases: ['href', 'uri'],
        suggestion: 'Pass { url: "https://..." } (DI Dive auto-normalizes href/uri -> url).'
      };
    }
    if (name === 'chrome_click' || name === 'chrome_type' || name === 'chrome_fill_form') {
      return {
        toolName: name,
        expectedParams: name === 'chrome_type' ? ['selector or ref', 'text'] : ['selector or ref'],
        acceptedAliases: name === 'chrome_type' ? { css: 'selector', value: 'text' } : { css: 'selector' },
        suggestion:
          name === 'chrome_type'
            ? 'Pass { selector: "...", text: "..." } or { ref: "...", text: "..." } (css->selector and value->text are auto-normalized).'
            : 'Pass { selector: "..." } or { ref: "..." } (css->selector is auto-normalized).'
      };
    }
    return {
      toolName: name || String(toolName || ''),
      error: redactSecretString(String(errorMsg || '')).slice(0, 180),
      suggestion: 'Check required parameter names for the target chrome_* MCP tool and retry with explicit schema keys.'
    };
  }

  async _handleSmartPaste(params = {}, timeoutMs = 30000, opts = {}) {
    const text = params.text;
    if (typeof text !== 'string' || text.length === 0) {
      throw new Error('Parameter "text" must be a non-empty string for desktop_smart_paste.');
    }

    // Requirement B.6-B.7: Resolve {captureId, x, y} BEFORE any focus/clipboard change so stale captures refuse immediately!
    let effParams = { ...params };
    let pasteCaptureMeta = null;
    if (effParams.captureId) {
      pasteCaptureMeta = await this._resolveCapturePointForHub(effParams.captureId, effParams.x, effParams.y, timeoutMs);
      effParams = {
        ...effParams,
        x: pasteCaptureMeta.x,
        y: pasteCaptureMeta.y,
        ...(pasteCaptureMeta.hwnd && !effParams.hwnd ? { hwnd: pasteCaptureMeta.hwnd } : {})
      };
      delete effParams.captureId;
    }

    const curBefore = await this._measureCursorPos();

    // Direct CDP Input.insertText path for Chromium/Electron when cdpPort is specified or auto-discovered
    const pasteTargetWin = await this._resolveTargetWindowForCdp(effParams);
    const effectivePasteCdpPort = await this._resolveAutoCdpPort(effParams, pasteTargetWin);
    if (Number(effectivePasteCdpPort) >= 1024) {
      const cdpInspect = await tryAutoChromeCdpInspectEditable({
        cdpPort: effectivePasteCdpPort,
        targetUrlContains: params.targetUrlContains || '',
        titleContains: params.titleContains || params.title || '',
        timeoutMs: Math.min(2000, timeoutMs)
      });
      if (cdpInspect && cdpInspect.matched && cdpInspect.editable === false) {
        throw Object.assign(
          new Error('[TARGET_NOT_EDITABLE] Active CDP element is not editable; refusing smart paste.'),
          { errorCode: 'TARGET_NOT_EDITABLE' }
        );
      }
      const cdpInserted = await tryAutoChromeCdpType({
        text,
        clearFirst: Boolean(params.clearFirst),
        pressEnter: params.submit === true,
        cdpPort: effectivePasteCdpPort,
        targetUrlContains: params.targetUrlContains || '',
        titleContains: params.titleContains || params.title || '',
        timeoutMs: Math.min(4000, timeoutMs)
      });
      if (cdpInserted && cdpInserted.matched) {
        const curAfter = await this._measureCursorPos();
        if (!cdpInserted.verified) {
          throw Object.assign(
            new Error('[PASTE_NOT_VERIFIED] CDP text insertion dispatched but read-back did not confirm text arrival.'),
            { errorCode: 'PASTE_NOT_VERIFIED' }
          );
        }
        return {
          ok: true,
          pasted: true,
          pasteDispatched: true,
          pasteVerified: true,
          verificationStatus: 'verified',
          verificationMethod: 'cdp_readback',
          readBack: cdpInserted.readBack || '',
          shortcutUsed: 'CDP Input.insertText',
          length: text.length,
          clearedFirst: Boolean(params.clearFirst),
          submitted: params.submit === true,
          clipboardBackedUp: false,
          clipboardBackupMode: 'cdp_direct_no_clipboard',
          clipboardRestored: true,
          ...this._buildMeasuredCursorMeta(curBefore, curAfter)
        };
      }
    }

    const isMac = process.platform === 'darwin';
    const selectAllKeys = isMac ? 'Cmd+A' : 'Ctrl+A';
    const pasteKeys = isMac ? 'Cmd+V' : 'Ctrl+V';

    const restoreClipboard = params.restoreClipboard !== false;
    const allowClipboardLoss = Boolean(params.allowClipboardLoss === true);
    let previousClipboard = '';
    let richSnapshot = null;
    let backupMode = 'skipped';
    let hadPreviousRead = false;
    let clipboardRestored = false;

    if (restoreClipboard) {
      try {
        const snap = await this.native.call('clipboard', { action: 'snapshot' }, Math.min(4000, timeoutMs));
        if (
          snap &&
          snap.ok !== false &&
          (typeof snap.snapshotId === 'string' && snap.snapshotId.length > 0 ||
            snap.snapshot !== undefined ||
            snap.richSnapshot === true ||
            Array.isArray(snap.formats))
        ) {
          richSnapshot = snap;
          hadPreviousRead = true;
          backupMode = 'rich_snapshot';
        }
      } catch (_snapErr) {
        richSnapshot = null;
      }

      if (!hadPreviousRead) {
        try {
          const prev = await this.native.call('clipboard', { action: 'get' }, Math.min(4000, timeoutMs));
          if (prev && prev.ok !== false && typeof prev.text === 'string') {
            previousClipboard = prev.text;
            hadPreviousRead = true;
            backupMode = 'text';
          }
        } catch (_e) {
          hadPreviousRead = false;
        }
      }

      if (!hadPreviousRead && !allowClipboardLoss) {
        throw new Error(
          'desktop_smart_paste refused destructive clipboard overwrite: could not back up previous clipboard (pass allowClipboardLoss: true to proceed anyway).'
        );
      }
    }

    let pasteHotkeyResult = null;
    let readBackInfo = null;
    let usedDirectValuePattern = false;
    const inspectTarget = async () => {
      try {
        const q = {};
        if (params.ref) q.ref = params.ref;
        if (params.name) q.name = params.name;
        if (Number.isFinite(Number(params.x)) && Number.isFinite(Number(params.y))) {
          q.x = Number(params.x);
          q.y = Number(params.y);
        }
        const info = await this.native.call('inspect_focused_editable', q, 2000);
        if (info && typeof info.editable === 'boolean') return info;
      } catch (_e) {}
      return null;
    };

    let focusRecovered = false;
    try {
      opts.signal?.throwIfAborted();
      this._loadSafetyStateFromDisk();
      if (this.killSwitchLatched || this.paused) {
        throw new Error(`desktop_smart_paste aborted: DI Dive is paused or OFF (${this.pauseReason || 'kill_switch'}).`);
      }

      if (effParams.hwnd || effParams.titleContains || effParams.processName) {
        const focusReq = { action: 'focus' };
        if (effParams.hwnd !== undefined && effParams.hwnd !== null) focusReq.hwnd = effParams.hwnd;
        if (effParams.titleContains) focusReq.titleContains = effParams.titleContains;
        if (effParams.processName) focusReq.processName = effParams.processName;
        try {
          await this.native.call('focus_window', focusReq, Math.min(5000, timeoutMs));
        } catch (focusErr) {
          const fMsg = String(focusErr?.message || '');
          if (!/foreground verification failed/i.test(fMsg)) {
            throw focusErr;
          }
          // Safe single re-focus retry when another window stole focus (re-checking pause, kill-switch & sensitive window guard!)
          opts.signal?.throwIfAborted();
          this._loadSafetyStateFromDisk();
          if (this.killSwitchLatched || this.paused) {
            throw new Error(`desktop_smart_paste aborted before focus recovery: DI Dive is paused or OFF (${this.pauseReason || 'kill_switch'}).`);
          }
          await this._enforceSensitiveWindowGuard('desktop_smart_paste', {
            ...(effParams.hwnd !== undefined && effParams.hwnd !== null ? { hwnd: effParams.hwnd } : {}),
            ...(effParams.titleContains ? { titleContains: effParams.titleContains } : {}),
            ...(effParams.processName ? { processName: effParams.processName } : {})
          });
          await new Promise((r) => setTimeout(r, 70));
          await this.native.call('focus_window', { ...focusReq, showCursor: false }, Math.min(5000, timeoutMs));
          focusRecovered = true;
        }
        await new Promise((r) => setTimeout(r, 50));
        await this._enforceSensitiveWindowGuard('desktop_smart_paste', {
          ...(effParams.hwnd !== undefined && effParams.hwnd !== null ? { hwnd: effParams.hwnd } : {}),
          ...(effParams.titleContains ? { titleContains: effParams.titleContains } : {}),
          ...(effParams.processName ? { processName: effParams.processName } : {})
        });
      }

      const hasCoords = Number.isFinite(Number(effParams.x)) && Number.isFinite(Number(effParams.y));
      if (effParams.ref || hasCoords) {
        const useVirtualTap = Boolean(
          ((this.backgroundInputOnly && this.requireVirtualPointer) || this.virtualPointerTapDefault) &&
          effParams.physicalMouse !== true &&
          !effParams.noPhysicalMouse &&
          !effParams.backgroundOnly
        );
        const clickReq = effParams.ref
          ? {
              ref: effParams.ref,
              ...(effParams.hwnd ? { hwnd: effParams.hwnd } : {}),
              ...(effParams.expect ? { expect: effParams.expect } : {}),
              smooth: true,
              noPhysicalMouse: effParams.physicalMouse !== true,
              ...(useVirtualTap ? { virtualPointerTap: true } : {}),
              ...(this.requireVirtualPointer ? { requireVirtualPointer: true } : {})
            }
          : {
              x: Number(effParams.x),
              y: Number(effParams.y),
              ...(effParams.hwnd ? { hwnd: effParams.hwnd } : {}),
              ...(effParams.expect ? { expect: effParams.expect } : {}),
              smooth: true,
              noPhysicalMouse: effParams.physicalMouse !== true,
              ...(useVirtualTap ? { virtualPointerTap: true } : {}),
              ...(this.requireVirtualPointer ? { requireVirtualPointer: true } : {})
            };
        try {
          await this.native.call('click', clickReq, Math.min(5000, timeoutMs));
        } catch (clickErr) {
          const msg = String(clickErr?.message || '');
          if (/TARGET_MISMATCH/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_MISMATCH' });
          if (/TARGET_GONE/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_GONE' });
          if (/TARGET_OCCLUDED/i.test(msg)) throw Object.assign(new Error(msg), { errorCode: 'TARGET_OCCLUDED' });
          throw clickErr;
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      // Requirement 2: Check focused/target element is genuinely editable BEFORE pasting!
      // Allow Chromium/Electron container panes when UIA did not expose a specific Edit sub-element yet,
      // while still rejecting unambiguous non-editable controls (Button, CheckBox, MenuItem, etc.).
      const preInspect = await inspectTarget();
      if (preInspect && preInspect.editable === false) {
        const preCls = String(preInspect.className || '');
        const preCt = String(preInspect.controlType || '').toLowerCase();
        const isChromiumAmbiguousPane =
          (preInspect.isChromiumHost === true || /^chrome_/i.test(preCls)) &&
          (preCt.includes('pane') || preCt.includes('document') || preCt.includes('group') || preCt.includes('custom') || preCt === '');
        if (!isChromiumAmbiguousPane) {
          throw Object.assign(
            new Error(`[TARGET_NOT_EDITABLE] Focused element (${preInspect.controlType || 'unknown'} "${preInspect.name || ''}") is not editable; refusing smart paste rather than dispatching into void.`),
            { errorCode: 'TARGET_NOT_EDITABLE' }
          );
        }
      }

      if (params.clearFirst) {
        await this.native.call('hotkey', { keys: selectAllKeys }, Math.min(4000, timeoutMs));
        await new Promise((r) => setTimeout(r, 25));
        await this.native.call('hotkey', { keys: 'Backspace' }, Math.min(4000, timeoutMs));
        await new Promise((r) => setTimeout(r, 25));
      }

      opts.signal?.throwIfAborted();
      this._loadSafetyStateFromDisk();
      if (this.killSwitchLatched || this.paused) {
        throw new Error(`desktop_smart_paste aborted before paste: DI Drive is paused or OFF (${this.pauseReason || 'kill_switch'}).`);
      }

      await this.native.call('clipboard', { action: 'set', text }, Math.min(5000, timeoutMs));
      await new Promise((r) => setTimeout(r, 60));
      pasteHotkeyResult = await this.native.call('hotkey', { keys: pasteKeys }, Math.min(5000, timeoutMs));
      await new Promise((r) => setTimeout(r, 140));

      // Read back from UIA ValuePattern / TextPattern / Win32 WM_GETTEXT BEFORE submitting!
      readBackInfo = await inspectTarget();

      if (params.submit === true) {
        const submitReq = { keys: 'Enter' };
        if (params.hwnd !== undefined && params.hwnd !== null) {
          submitReq.hwnd = params.hwnd;
          submitReq.focus = true;
        }
        await this.native.call('hotkey', submitReq, Math.min(4000, timeoutMs));
      }
    } finally {
      if (restoreClipboard && hadPreviousRead) {
        try {
          if (backupMode === 'rich_snapshot' && richSnapshot) {
            const restoreReq = { action: 'restore_snapshot' };
            if (richSnapshot.snapshotId) restoreReq.snapshotId = richSnapshot.snapshotId;
            if (richSnapshot.snapshot !== undefined) restoreReq.snapshot = richSnapshot.snapshot;
            const restored = await this.native.call('clipboard', restoreReq, 4000);
            clipboardRestored = restored?.ok !== false;
          } else {
            await this.native.call('clipboard', { action: 'set', text: previousClipboard }, 4000);
            clipboardRestored = true;
          }
        } catch (_restoreErr) {
          clipboardRestored = false;
        }
      }
    }

    const curAfter = await this._measureCursorPos();
    const normWanted = text.replace(/\r\n/g, '\n').trim();
    const sampleNeedle = normWanted.slice(0, 120);
    let pasteVerified = Boolean(pasteHotkeyResult?.pasteVerified === true || pasteHotkeyResult?.verified === true);
    let verificationStatus = pasteVerified ? 'verified' : 'unverified';
    let verificationMethod = pasteVerified ? 'hotkey_verified' : 'unverified';
    let verificationNote = null;

    if (readBackInfo && typeof readBackInfo.editable === 'boolean') {
      const readSource = String(readBackInfo.readSource || 'none');
      const readText = String(readBackInfo.text || '').replace(/\r\n/g, '\n');
      const arrived = sampleNeedle.length === 0 ? true : readText.includes(sampleNeedle);
      const isReliableReader =
        readBackInfo.readable === true ||
        (readBackInfo.readable !== false &&
          readSource !== 'none' &&
          readSource !== 'chromium_unreadable' &&
          readSource !== 'unreadable' &&
          !(readBackInfo.isChromiumHost === true && readSource === 'WM_GETTEXT'));

      if (arrived && readSource !== 'none' && readSource !== 'chromium_unreadable') {
        pasteVerified = true;
        verificationStatus = 'verified';
        verificationMethod = readSource;
      } else if (isReliableReader) {
        // Control genuinely exposes readable text (Win32 Edit / WPF / UIA ValuePattern) and confirmed text did NOT arrive!
        throw Object.assign(
          new Error(`[PASTE_NOT_VERIFIED] desktop_smart_paste sent ${pasteKeys} but read-back (${readSource}) confirmed the text did not arrive in the target control.`),
          { errorCode: 'PASTE_NOT_VERIFIED' }
        );
      } else {
        // Item 3: Chromium/Electron rich-text inputs cannot be read via WM_GETTEXT (and often expose empty UIA ValuePattern);
        // report honest "unverified" instead of throwing a false failure!
        pasteVerified = false;
        verificationStatus = 'unverified';
        verificationMethod = 'unverified';
        verificationNote = `Paste (${pasteKeys}) dispatched, but target control (${readBackInfo.className || readBackInfo.controlType || 'Chromium/Electron'}) does not expose readable text over UIA/WM_GETTEXT.`;
      }
    }

    return {
      ok: true,
      pasted: true,
      pasteDispatched: true,
      pasteVerified,
      verificationStatus,
      verificationMethod,
      ...(verificationNote ? { verificationNote } : {}),
      readBack: readBackInfo?.text ? String(readBackInfo.text).slice(0, 240) : null,
      shortcutUsed: usedDirectValuePattern ? 'ValuePattern' : pasteKeys,
      length: text.length,
      clearedFirst: Boolean(params.clearFirst),
      submitted: params.submit === true,
      clipboardBackedUp: hadPreviousRead,
      clipboardBackupMode: backupMode,
      clipboardRestored,
      ...(focusRecovered ? { focusRecovered: true } : {}),
      ...(pasteCaptureMeta ? { capture: pasteCaptureMeta } : {}),
      ...this._buildMeasuredCursorMeta(curBefore, curAfter)
    };
  }

  async _handleSelectFile(params = {}, timeoutMs = 30000, opts = {}) {
    const rawFilePath = String(params.filePath || params.path || '').trim();
    if (!rawFilePath) {
      throw new Error('Parameter "filePath" is required for desktop_select_file.');
    }

    let resolvedPath;
    if (typeof security.checkPathSafety === 'function') {
      const check = security.checkPathSafety(rawFilePath);
      if (check && typeof check === 'object' && (check.safe === false || check.blocked === true)) {
        throw new Error(`[Security Block] ${check.reason || `Blocked access to sensitive local path "${path.basename(rawFilePath)}".`}`);
      }
      resolvedPath = typeof check === 'string' ? check : validatePathSafety(rawFilePath);
    } else {
      resolvedPath = validatePathSafety(rawFilePath);
    }

    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`File not found: "${resolvedPath}".`);
    }
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile()) {
      throw new Error(`Path is not a file: "${resolvedPath}".`);
    }

    const confirm = params.confirm !== false;
    opts.signal?.throwIfAborted();
    const res = await this.native.call(
      'select_file_dialog',
      {
        filePath: resolvedPath,
        dialogTitleContains: params.dialogTitleContains ? String(params.dialogTitleContains) : '',
        confirm
      },
      timeoutMs
    );

    const nativeObj = res && typeof res === 'object' ? res : {};
    const confirmationRequested = Boolean(confirm);
    const hasExplicitDialogClosed = typeof nativeObj.dialogClosed === 'boolean';
    const dialogClosed = hasExplicitDialogClosed ? nativeObj.dialogClosed : null;
    const buttonInvoked =
      typeof nativeObj.buttonInvoked === 'boolean'
        ? nativeObj.buttonInvoked
        : Boolean(confirmationRequested && (nativeObj.confirmed === true || dialogClosed === true));
    const confirmFailedToClose = confirmationRequested && dialogClosed === false;
    const ok = nativeObj.ok !== false && !confirmFailedToClose;
    const confirmed = confirmationRequested
      ? (confirmFailedToClose ? false : Boolean(nativeObj.confirmed !== false && ok))
      : false;
    const selectionVerified = Boolean(
      ok && (confirmationRequested ? (hasExplicitDialogClosed ? dialogClosed === true : confirmed) : true)
    );

    return {
      ...nativeObj,
      ok,
      filePath: resolvedPath,
      confirm: confirmationRequested,
      confirmationRequested,
      buttonInvoked,
      confirmed,
      dialogClosed,
      selectionVerified,
      ...(confirmFailedToClose && !nativeObj.error
        ? { error: 'File dialog remained open after confirmation was requested.' }
        : {})
    };
  }

  _pruneOldLoopbackWavs(voiceDir, maxAgeMs = 15 * 60 * 1000) {
    let prunedCount = 0;
    try {
      if (!fs.existsSync(voiceDir)) return 0;
      const now = Date.now();
      for (const entry of fs.readdirSync(voiceDir)) {
        if (!/^loopback_.*\.wav$/i.test(entry)) continue;
        const fullPath = path.join(voiceDir, entry);
        try {
          const st = fs.statSync(fullPath);
          if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
            fs.unlinkSync(fullPath);
            prunedCount += 1;
          }
        } catch (_e) {}
      }
    } catch (_e) {}
    return prunedCount;
  }

  async _handleCaptureSystemAudio(params = {}, opts = {}) {
    this._loadSafetyStateFromDisk();
    if (this.killSwitchLatched) {
      throw new Error(`[HARD KILL SWITCH OFF] desktop_capture_system_audio blocked (${this.pauseReason || 'user_kill_switch'}).`);
    }
    if (this.paused) {
      throw new Error(`DI Drive is currently PAUSED (${this.pauseReason || 'manual_pause'}). desktop_capture_system_audio blocked.`);
    }
    const useVerifiedAskGate = this.autonomyMode === 'ask';
    const matchingGrant = useVerifiedAskGate ? this._findVerifiedApprovalGrant('desktop_capture_system_audio', params, opts) : null;
    const risk = checkActionRisk(
      'desktop_capture_system_audio',
      params,
      this.autonomyMode,
      useVerifiedAskGate
        ? { requireVerifiedApproval: true, verifiedUserApproval: Boolean(matchingGrant || opts?._batchVerifiedApproval) }
        : {}
    );
    if (!risk.allowed) {
      throw new Error(`[Safety Block] ${risk.reason}`);
    }
    if (useVerifiedAskGate && matchingGrant && !opts?._batchVerifiedApproval) {
      this._consumeApprovalGrant(matchingGrant);
    }

    const rawDuration = params.durationSec === undefined || params.durationSec === null ? 10 : Number(params.durationSec);
    const durationSec = Number.isFinite(rawDuration)
      ? Math.max(1, Math.min(60, Math.round(rawDuration)))
      : 10;

    const voiceDir = path.join(this.stateDir, 'voice');
    fs.mkdirSync(voiceDir, { recursive: true });
    const prunedFiles = this._pruneOldLoopbackWavs(voiceDir, 15 * 60 * 1000);
    const outputPath = path.join(voiceDir, `loopback_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.wav`);
    const callTimeoutMs = (durationSec + 10) * 1000;

    opts.signal?.throwIfAborted();
    const res = await this.native.call(
      'capture_system_audio',
      {
        durationSec,
        outputPath
      },
      callTimeoutMs
    );

    const capturedPath = String(res?.wavPath || res?.audioPath || res?.filePath || res?.path || outputPath);
    let bytes = Number.isFinite(Number(res?.bytes))
      ? Number(res.bytes)
      : Number.isFinite(Number(res?.sizeBytes))
        ? Number(res.sizeBytes)
        : 0;
    if (!bytes) {
      try {
        if (fs.existsSync(capturedPath)) bytes = fs.statSync(capturedPath).size;
      } catch (_e) {}
    }

    const captureOk = res?.ok !== false && res?.abortedByKillSwitch !== true;
    return {
      ok: captureOk,
      wavPath: redactSecretString(capturedPath),
      durationSec: Number.isFinite(Number(res?.durationSec)) ? Number(res.durationSec) : durationSec,
      ...(Number.isFinite(Number(res?.durationMs)) ? { durationMs: Number(res.durationMs) } : {}),
      ...(Number.isFinite(Number(res?.actualDurationMs)) ? { actualDurationMs: Number(res.actualDurationMs) } : {}),
      ...(Number.isFinite(Number(res?.sampleRate)) ? { sampleRate: Number(res.sampleRate) } : {}),
      ...(Number.isFinite(Number(res?.channels)) ? { channels: Number(res.channels) } : {}),
      ...(typeof res?.silent === 'boolean' ? { silent: res.silent } : {}),
      ...(typeof res?.abortedByKillSwitch === 'boolean' ? { abortedByKillSwitch: res.abortedByKillSwitch } : {}),
      ...(Number.isFinite(Number(res?.peakLevel)) ? { peakLevel: Number(res.peakLevel) } : {}),
      ...(Number.isFinite(Number(res?.rmsLevel)) ? { rmsLevel: Number(res.rmsLevel) } : {}),
      ...(res?.engine ? { engine: String(res.engine) } : {}),
      ...(res?.status ? { status: String(res.status) } : {}),
      ...(Number.isFinite(Number(res?.capturedFrames)) ? { capturedFrames: Number(res.capturedFrames) } : {}),
      bytes,
      prunedFiles,
      ...(res?.reason ? { reason: redactSecretString(String(res.reason)).slice(0, 160) } : {}),
      ...(res?.error ? { error: redactSecretString(String(res.error)).slice(0, 240) } : {})
    };
  }

  async _handleOcrRegion(params = {}, timeoutMs = 30000, opts = {}) {
    const req = {};
    if (params.hwnd !== undefined && params.hwnd !== null) req.hwnd = params.hwnd;
    if (params.titleContains) req.titleContains = String(params.titleContains);
    if (params.processName) req.processName = String(params.processName);
    if (params.region && typeof params.region === 'object') req.region = params.region;
    if (params.language) req.language = String(params.language);
    if (params.backgroundCapture !== undefined) req.backgroundCapture = Boolean(params.backgroundCapture);
    if (params._forceWindowOnlyCapture) {
      req.backgroundCapture = true;
      req.strictWindowOnly = true;
    }

    opts.signal?.throwIfAborted();
    const res = await this.native.call('ocr_region', req, timeoutMs);

    const ocrWindowIdentity = res?.window && typeof res.window === 'object'
      ? res.window
      : res?.activeWindow && typeof res.activeWindow === 'object'
        ? res.activeWindow
        : (res?.windowTitle || res?.title || res?.processName)
          ? { title: res?.windowTitle || res?.title || '', processName: res?.processName || '' }
          : null;
    const winSafety = checkWindowSafety(ocrWindowIdentity);
    if (winSafety.blocked) {
      this._handleSensitiveMatch(winSafety, 'desktop_ocr_region');
    }

    const rawText = typeof res?.text === 'string'
      ? res.text
      : Array.isArray(res?.lines)
        ? res.lines.map((l) => (typeof l === 'string' ? l : String(l?.text || ''))).join('\n')
        : '';
    const ocrOrigin = String(
      ocrWindowIdentity?.title ||
      ocrWindowIdentity?.processName ||
      params.titleContains ||
      params.processName ||
      'desktop_ocr_region'
    );

    const spotlight =
      typeof security.spotlightUntrustedText === 'function'
        ? security.spotlightUntrustedText(rawText, {
            origin: ocrOrigin,
            sourceType: 'DESKTOP_OCR'
          })
        : {
            framed: rawText,
            provenance: {
              untrusted: true,
              origin: ocrOrigin,
              sourceType: 'DESKTOP_OCR',
              ...detectPromptInjectionSignals(rawText)
            }
          };

    const provenanceRecord =
      typeof security.createProvenanceRecord === 'function'
        ? security.createProvenanceRecord(
            security.PROVENANCE?.UNTRUSTED_UIA || 'UNTRUSTED_UIA',
            rawText
          )
        : {
            source: security.PROVENANCE?.UNTRUSTED_UIA || 'UNTRUSTED_UIA',
            tainted: Boolean(spotlight.provenance?.suspicious),
            ipi: {
              ...(spotlight.provenance || {}),
              detected: Boolean(spotlight.provenance?.suspicious)
            },
            ts: Date.now()
          };

    const isOcrTainted = Boolean(provenanceRecord.tainted || provenanceRecord.ipi?.detected || provenanceRecord.ipi?.suspicious);
    this._recordProvenance({
      source: provenanceRecord.source,
      sourceTool: 'desktop_ocr_region',
      origin: ocrOrigin,
      tainted: isOcrTainted,
      ipi: provenanceRecord.ipi,
      signals: provenanceRecord.ipi?.signals || [],
      matchedRule: isOcrTainted ? (provenanceRecord.ipi?.signals?.[0] || 'ipi_detected') : null,
      ts: provenanceRecord.ts
    });

    const out = {
      ...(res && typeof res === 'object' ? res : {}),
      ok: res?.ok !== false,
      text: spotlight.framed,
      rawTextLength: rawText.length,
      spotlighted: true,
      provenance: {
        ...spotlight.provenance,
        source: provenanceRecord.source,
        tainted: Boolean(provenanceRecord.tainted)
      },
      windowSafety: winSafety,
      ...(provenanceRecord.tainted ? { injectionCheck: provenanceRecord.ipi } : {})
    };
    if (Array.isArray(res?.lines)) {
      out.lineCount = res.lines.length;
      delete out.lines;
    }
    return out;
  }

  async _handleRequestConfirm(params = {}, timeoutMs = 30000, opts = {}) {
    const title = String(params.title || '').trim();
    const detail = String(params.detail || '').trim();
    if (!title) {
      throw new Error('Parameter "title" is required for desktop_request_confirm.');
    }
    if (!detail) {
      throw new Error('Parameter "detail" is required for desktop_request_confirm.');
    }
    const riskTier = String(params.riskTier || 'tier_c').toLowerCase();
    if (riskTier !== 'tier_b' && riskTier !== 'tier_c') {
      throw new Error('Parameter "riskTier" must be "tier_b" or "tier_c".');
    }
    const rawTimeout = params.timeoutMs === undefined || params.timeoutMs === null ? 15000 : Number(params.timeoutMs);
    const confirmTimeoutMs = Number.isFinite(rawTimeout)
      ? Math.max(3000, Math.min(60000, Math.round(rawTimeout)))
      : 15000;
    const dryRun = Boolean(params.dryRun);

    opts.signal?.throwIfAborted();
    const res = await this.native.call(
      'request_confirm',
      {
        title,
        detail,
        riskTier,
        timeoutMs: confirmTimeoutMs,
        dryRun
      },
      Math.max(timeoutMs, confirmTimeoutMs + 5000)
    );

    const approved = Boolean(res?.approved === true);
    const physicalInputVerified = Boolean(res?.physicalInputVerified === true);
    const syntheticRejectedCount = Math.max(0, Math.round(Number(res?.syntheticRejectedCount) || 0));
    const reason = redactSecretString(
      String(res?.reason || (approved ? 'approved' : dryRun ? 'dry_run' : 'denied'))
    ).slice(0, 200);

    // Mint a short-lived single-use server approval grant ONLY on genuine physical user approval (never on dryRun or synthetic input)
    let approvalGrantId = null;
    let approvalExpiresAt = null;
    if (approved && physicalInputVerified && !dryRun) {
      const nowMs = Date.now();
      for (const [gid, g] of this._approvalGrants.entries()) {
        if (g.consumed || nowMs > g.expiresAtMs) this._approvalGrants.delete(gid);
      }
      approvalGrantId = `appr_${crypto.randomBytes(16).toString('hex')}`;
      const expiresAtMs = nowMs + 60000;
      approvalExpiresAt = new Date(expiresAtMs).toISOString();
      const targetTool = params.targetTool ? String(params.targetTool).trim() : null;
      this._approvalGrants.set(approvalGrantId, {
        id: approvalGrantId,
        riskTier,
        targetTool,
        issuedAtMs: nowMs,
        expiresAtMs,
        consumed: false
      });
      if (this._approvalGrants.size > 32) {
        const oldestKey = this._approvalGrants.keys().next().value;
        if (oldestKey) this._approvalGrants.delete(oldestKey);
      }
    }

    return {
      ok: res?.ok !== false,
      approved,
      physicalInputVerified,
      syntheticRejectedCount,
      reason,
      ...(approvalGrantId ? { approvalGrantId, approvalExpiresAt } : {})
    };
  }

  _isIrreversibleStep(mappedTool, stepParams = {}, stepRisk = null) {
    if (stepRisk?.riskTier === 'tier_c' || stepRisk?.riskLevel === 'high') return true;
    if (mappedTool === 'desktop_focus_window' && String(stepParams.action || '').toLowerCase() === 'close') return true;
    if (mappedTool === 'desktop_launch_app') return true;
    if (mappedTool === 'desktop_smart_paste' && stepParams.submit === true) return true;
    if (mappedTool === 'desktop_hotkey' && /\b(?:del|delete|f4|win\+r|win\+x)\b/i.test(String(stepParams.keys || ''))) return true;
    return false;
  }

  async _verifyBatchStepPostCondition(verifyAfter, hadPreShotBaseline, opts = {}) {
    if (!verifyAfter || typeof verifyAfter !== 'object' || Array.isArray(verifyAfter)) {
      return { matched: false, reason: 'Invalid verifyAfter specification.' };
    }
    const maxWait = Math.max(100, Math.min(30000, Number(verifyAfter.timeoutMs) || 2000));
    const interval = Math.min(150, Math.max(50, Math.floor(maxWait / 3)));
    const checks = [];

    if (verifyAfter.windowTitle || verifyAfter.processName) {
      checks.push({
        label: `window(${verifyAfter.windowTitle || verifyAfter.processName})`,
        run: async (remainingMs) => {
          const started = Date.now();
          while (Date.now() - started < Math.max(100, remainingMs)) {
            opts.signal?.throwIfAborted();
            const list = await this.native.call(
              'list_windows',
              { filter: verifyAfter.windowTitle || verifyAfter.processName },
              3000
            );
            const match = (list?.windows || []).find((w) => {
              const okT =
                !verifyAfter.windowTitle ||
                String(w.title || '').toLowerCase().includes(String(verifyAfter.windowTitle).toLowerCase());
              const okP =
                !verifyAfter.processName ||
                String(w.processName || '').toLowerCase().includes(String(verifyAfter.processName).toLowerCase());
              return okT && okP;
            });
            if (match) return true;
            await new Promise((r) => setTimeout(r, Math.min(interval, Math.max(25, remainingMs - (Date.now() - started)))));
          }
          return false;
        }
      });
    }

    if (verifyAfter.elementExists) {
      checks.push({
        label: `elementExists("${verifyAfter.elementExists}")`,
        run: async (remainingMs) => {
          const started = Date.now();
          while (Date.now() - started < Math.max(100, remainingMs)) {
            opts.signal?.throwIfAborted();
            const found = await this.native.call(
              'find_elements',
              {
                query: String(verifyAfter.elementExists),
                role: verifyAfter.role ? String(verifyAfter.role) : '',
                refresh: true
              },
              3000
            );
            if (found && found.count > 0) return true;
            await new Promise((r) => setTimeout(r, Math.min(interval, Math.max(25, remainingMs - (Date.now() - started)))));
          }
          return false;
        }
      });
    }

    if (verifyAfter.screenChanged === true) {
      checks.push({
        label: 'screenChanged',
        run: async (remainingMs) => {
          const minTiles = Math.max(1, Number(verifyAfter.minChangedTiles) || 1);
          if (!hadPreShotBaseline) {
            await this.native.call('screenshot', { maxWidth: 640, format: 'jpeg', quality: 60 }, 5000);
          }
          const started = Date.now();
          while (Date.now() - started < Math.max(100, remainingMs)) {
            opts.signal?.throwIfAborted();
            const shot = await this.native.call('screenshot', { maxWidth: 640, format: 'jpeg', quality: 60 }, 5000);
            if (shot?.delta?.hadPreviousFrame && shot.delta.changedTiles >= minTiles) return true;
            await new Promise((r) => setTimeout(r, Math.min(interval, Math.max(25, remainingMs - (Date.now() - started)))));
          }
          return false;
        }
      });
    }

    // H7: Unified postcondition predicates inside batch verifyAfter
    const unifiedPostSpec = {};
    for (const key of ['valueEquals', 'valueContains', 'elementAppears', 'elementGone', 'windowOpens']) {
      if (verifyAfter[key] !== undefined) unifiedPostSpec[key] = verifyAfter[key];
    }
    if (Object.keys(unifiedPostSpec).length > 0) {
      checks.push({
        label: `postcondition(${Object.keys(unifiedPostSpec).join(',')})`,
        run: async (remainingMs) => {
          const started = Date.now();
          while (Date.now() - started < Math.max(100, remainingMs)) {
            opts.signal?.throwIfAborted();
            const post = await evaluatePostcondition(unifiedPostSpec, {
              hub: this,
              hwnd: opts.hwnd || null,
              ref: opts.ref || null,
              result: opts.stepResult || null,
              timeoutMs: Math.min(3000, Math.max(250, remainingMs))
            });
            if (post.checked && post.verified) return true;
            await new Promise((r) => setTimeout(r, Math.min(interval, Math.max(25, remainingMs - (Date.now() - started)))));
          }
          return false;
        }
      });
    }

    if (checks.length === 0) {
      return {
        matched: false,
        reason: 'Empty verifyAfter object: specify at least one valid assertion (windowTitle, processName, elementExists, or screenChanged: true).'
      };
    }
    const startedAll = Date.now();
    for (const check of checks) {
      const remaining = Math.max(100, maxWait - (Date.now() - startedAll));
      const ok = await check.run(remaining);
      if (!ok) {
        return { matched: false, reason: `Post-condition verification failed: ${check.label}` };
      }
    }
    return { matched: true, reason: null };
  }

  async _handleBatchActions(params, timeoutMs, opts = {}) {
    const steps = Array.isArray(params.steps) ? params.steps : [];
    if (steps.length === 0) {
      throw new Error('desktop_batch_actions requires a non-empty "steps" array.');
    }

    const continueOnError = Boolean(params.continueOnError);
    const results = [];
    let lastMatchedRef = null;
    let lastMatchedHwnd = null;

    // H1: Optional ContinuityCheckpointStore integration for resumable multi-step batch workflows
    const useCheckpoint = Boolean(params.checkpoint === true || params.checkpointId || params.resumeCheckpointId);
    const requestedCpId = params.resumeCheckpointId || params.checkpointId || null;
    let batchCheckpoint = null;
    if (useCheckpoint && this.continuityStore) {
      batchCheckpoint = requestedCpId ? this.continuityStore.getCheckpoint(requestedCpId) : null;
      if (!batchCheckpoint) {
        batchCheckpoint = this.continuityStore.createCheckpoint({
          checkpointId: requestedCpId,
          goal: `desktop_batch_actions (${steps.length} steps)`,
          hostId: 'batch',
          autonomyMode: this.autonomyMode,
          steps: steps.map((st, idx) => ({
            stepId: `step_${idx + 1}`,
            description: String(st?.tool || st?.action || st?.type || `step_${idx + 1}`),
            consequential: Boolean(st?.consequential)
          }))
        });
      }
    }

    const toolMap = {
      focus: 'desktop_focus_window',
      focus_window: 'desktop_focus_window',
      launch: 'desktop_launch_app',
      launch_app: 'desktop_launch_app',
      ui_tree: 'desktop_ui_tree',
      find_elements: 'desktop_find_elements',
      invoke: 'desktop_invoke',
      set_value: 'desktop_set_value',
      click: 'desktop_click',
      move: 'desktop_move',
      drag: 'desktop_drag',
      type: 'desktop_type',
      type_text: 'desktop_type',
      smart_paste: 'desktop_smart_paste',
      select_file: 'desktop_select_file',
      hotkey: 'desktop_hotkey',
      scroll: 'desktop_scroll',
      screenshot: 'desktop_screenshot',
      annotate: 'desktop_annotate',
      clipboard: 'desktop_clipboard',
      wait: 'desktop_wait_for',
      wait_for: 'desktop_wait_for'
    };

    for (let i = 0; i < steps.length; i++) {
      this._loadSafetyStateFromDisk();
      if (this.killSwitchLatched) {
        throw new Error(`[HARD KILL SWITCH OFF] Batch aborted at step #${i + 1}: DI Drive is turned OFF (${this.pauseReason}).`);
      }
      if (this.paused) {
        throw new Error(`Batch aborted at step #${i + 1}: DI Drive is PAUSED (${this.pauseReason}).`);
      }
      if (opts.signal?.aborted) {
        throw new Error(`Batch cancelled at step #${i + 1}.`);
      }

      const step = steps[i] || {};
      const stepCpId = `step_${i + 1}`;
      // H1: Resume guard — skip completed steps & NEVER auto-repeat uncertain consequential steps!
      if (batchCheckpoint) {
        const cpStep = (batchCheckpoint.steps || []).find((s) => s.stepId === stepCpId);
        if (cpStep && cpStep.status === 'completed') {
          results.push({
            step: i + 1,
            action: String(step.tool || step.action || step.type || '').toLowerCase(),
            ok: true,
            skipped: true,
            reason: 'already_completed_in_checkpoint'
          });
          continue;
        }
        if (cpStep && cpStep.status === 'uncertain' && cpStep.consequential) {
          throw Object.assign(
            new Error(`[CONSEQUENTIAL_STEP_UNCERTAIN] Batch step #${i + 1} previously ended uncertain; automatic retry forbidden until human verifies.`),
            { errorCode: 'CONSEQUENTIAL_STEP_UNCERTAIN', checkpointId: batchCheckpoint.checkpointId }
          );
        }
      }
      const rawAction = String(step.tool || step.action || step.type || '').toLowerCase();
      const stepParams = { ...(step.params || step) };
      if (!rawAction.startsWith('desktop_')) {
        delete stepParams.action;
      }
      const verifyAfter =
        step.verifyAfter && typeof step.verifyAfter === 'object'
          ? step.verifyAfter
          : stepParams.verifyAfter && typeof stepParams.verifyAfter === 'object'
            ? stepParams.verifyAfter
            : null;
      delete stepParams.verifyAfter;
      const usePrevRef = Boolean(step.usePreviousRef || stepParams.usePreviousRef);
      delete stepParams.usePreviousRef;
      delete stepParams.tool;
      delete stepParams.type;
      delete stepParams.params;
      if (params.confirmHighRisk && stepParams.confirmHighRisk === undefined) {
        stepParams.confirmHighRisk = true;
      }

      const mappedTool = rawAction.startsWith('desktop_') ? rawAction : toolMap[rawAction] || null;
      this._emitBatchStepProgress({
        step: i + 1,
        totalSteps: steps.length,
        action: rawAction,
        tool: mappedTool || rawAction,
        status: 'running'
      });

      try {
        let stepRes;
        let stepRisk = null;
        let normalizedStepParams = stepParams;
        let hadPreShotBaseline = false;

        const runSingleStep = async () => {
          if (rawAction === 'sleep' || rawAction === 'delay') {
            const ms = Math.max(0, Math.min(15000, Number(step.ms ?? stepParams.ms ?? 250)));
            await sleep(ms);
            return { sleptMs: ms };
          }
          if (!mappedTool) {
            throw new Error(`Unsupported batch step action: "${rawAction}"`);
          }
          if (mappedTool === 'desktop_focus_window' && step.windowAction) {
            stepParams.action = step.windowAction;
          }
          if (mappedTool === 'desktop_clipboard' && step.clipboardAction) {
            stepParams.action = step.clipboardAction;
          }
          if (usePrevRef && lastMatchedRef && !stepParams.ref) {
            stepParams.ref = lastMatchedRef;
          }
          if (
            (mappedTool === 'desktop_click' || mappedTool === 'desktop_invoke' || mappedTool === 'desktop_move' || mappedTool === 'desktop_set_value') &&
            !stepParams.ref &&
            stepParams.name &&
            stepParams.x === undefined &&
            stepParams.y === undefined
          ) {
            // H1: Auto-ground name against live UIA with STRICT ambiguity rejection (NEVER blindly pick matches[0] on twins!)
            const grounded = await this.native.call(
              'find_elements',
              { hwnd: stepParams.hwnd || lastMatchedHwnd || undefined, query: stepParams.name, refresh: true },
              5000
            ).catch(() => null);
            const matchList = Array.isArray(grounded?.matches) ? grounded.matches : [];
            if (matchList.length === 1 && matchList[0]?.ref) {
              stepParams.ref = matchList[0].ref;
              lastMatchedRef = matchList[0].ref;
            } else if (matchList.length > 1) {
              const targetFp =
                this._lookupCachedFingerprint(null, stepParams.hwnd || lastMatchedHwnd, stepParams.name) ||
                buildElementFingerprint({ role: stepParams.expect?.role || '', name: stepParams.name });
              const scored = matchFingerprintCandidates(targetFp, matchList);
              if (scored.matched && scored.candidate?.ref) {
                stepParams.ref = scored.candidate.ref;
                lastMatchedRef = scored.candidate.ref;
              } else if (scored.ambiguous) {
                throw Object.assign(
                  new Error(`[AMBIGUOUS_TARGET] Batch step #${i + 1} refused ambiguous UIA match for "${stepParams.name}": ${scored.reason}`),
                  { errorCode: 'AMBIGUOUS_TARGET', topCandidates: scored.topCandidates }
                );
              }
            }
          }
          normalizedStepParams = normalizeParams(mappedTool, stepParams);
          const useVerifiedAskGate = this.autonomyMode === 'ask';
          stepRisk = checkActionRisk(
            mappedTool,
            normalizedStepParams,
            this.autonomyMode,
            useVerifiedAskGate
              ? { requireVerifiedApproval: true, verifiedUserApproval: Boolean(opts?._batchVerifiedApproval) }
              : {}
          );
          if (!stepRisk.allowed) {
            throw new Error(`[Safety Block] ${stepRisk.reason}`);
          }
          if (typeof security.evaluateCamelPolicy === 'function') {
            const camelRes = security.evaluateCamelPolicy(mappedTool, normalizedStepParams, this._getActiveTaintState());
            if (camelRes && (camelRes.allowed === false || camelRes.blocked === true)) {
              throw new Error(`[CaMeL Security Block] ${camelRes.reason || `Action "${mappedTool}" blocked by CaMeL taint policy.`}`);
            }
          }
          if (TOOLS_REQUIRING_WINDOW_CHECK.has(mappedTool)) {
            await this._enforceSensitiveWindowGuard(mappedTool, normalizedStepParams);
          }
          if (verifyAfter && verifyAfter.screenChanged === true && this.native.isReady) {
            try {
              await this.native.call('screenshot', { maxWidth: 640, format: 'jpeg', quality: 60 }, 5000);
              hadPreShotBaseline = true;
            } catch (_e) {}
          }
          opts.signal?.throwIfAborted();
          this._emitAutoLiveBanner(mappedTool, normalizedStepParams);
          const enableStepSelfHealing =
            shouldHealTool(mappedTool, normalizedStepParams) &&
            normalizedStepParams.dryRun !== true &&
            params.healing?.enabled !== false &&
            step.healing?.enabled !== false &&
            normalizedStepParams.healing?.enabled !== false &&
            this.healingMode !== 'off';
          const out = enableStepSelfHealing
            ? await runWriteWithSelfHealing({
                hub: this,
                toolName: mappedTool,
                params: normalizedStepParams,
                timeoutMs,
                healingOptions: {
                  ...(params.healing || {}),
                  ...(step.healing || {}),
                  ...(normalizedStepParams.healing || {}),
                  healingMode: step.healing?.healingMode || params.healing?.healingMode || this.healingMode
                },
                memoryEngine: this.memoryEngine,
                signal: opts.signal || null,
                dispatchOnce: async (attemptParams) =>
                  this._dispatchTool(mappedTool, attemptParams, timeoutMs, { ...opts, _holdsDesktopMutex: true, _insideSelfHealing: true })
              })
            : await this._dispatchTool(mappedTool, normalizedStepParams, timeoutMs, opts);
          if (out?.match?.ref) lastMatchedRef = out.match.ref;
          else if (out?.matches?.[0]?.ref) lastMatchedRef = out.matches[0].ref;
          if (out?.match?.hwnd) lastMatchedHwnd = out.match.hwnd;
          else if (out?.window?.hwnd) lastMatchedHwnd = out.window.hwnd;
          return out;
        };

        stepRes = await runSingleStep();

        if (verifyAfter) {
          const verifyOpts = { ...opts, hwnd: normalizedStepParams?.hwnd || lastMatchedHwnd, ref: normalizedStepParams?.ref || lastMatchedRef, stepResult: stepRes };
          let check = await this._verifyBatchStepPostCondition(verifyAfter, hadPreShotBaseline, verifyOpts);
          let retried = false;
          const irreversible = this._isIrreversibleStep(mappedTool, normalizedStepParams, stepRisk);
          if (!check.matched && verifyAfter.retryOnce === true && !irreversible) {
            retried = true;
            this._emitBatchStepProgress({
              step: i + 1,
              totalSteps: steps.length,
              action: rawAction,
              tool: mappedTool || rawAction,
              status: 'retrying',
              retried: true
            });
            hadPreShotBaseline = false;
            stepRes = await runSingleStep();
            check = await this._verifyBatchStepPostCondition(verifyAfter, hadPreShotBaseline, { ...verifyOpts, stepResult: stepRes });
          }
          const verified = Boolean(check.matched);
          const verifyReason = check.reason || (verified ? null : 'Post-condition verification failed');
          const stepOk = stepRes?.ok !== false && (!verifyAfter || verified === true);
          this._emitBatchStepProgress({
            step: i + 1,
            totalSteps: steps.length,
            action: rawAction,
            tool: mappedTool || rawAction,
            status: stepOk ? 'verified' : 'verify_failed',
            verified,
            retried,
            ...(stepOk ? {} : { error: verifyReason })
          });
          results.push({
            step: i + 1,
            action: rawAction,
            ok: stepOk,
            executed: true,
            result: stepRes,
            verified,
            retried,
            ...(stepOk ? {} : { error: verifyReason || 'Post-condition verification failed' })
          });
          if (batchCheckpoint && this.continuityStore) {
            this.continuityStore.updateCheckpoint(batchCheckpoint.checkpointId, (c) => {
              const sRec = c.steps[i];
              if (sRec) {
                sRec.status = stepOk ? 'completed' : (sRec.consequential ? 'uncertain' : 'failed');
                sRec.attempts = (sRec.attempts || 0) + 1;
                sRec.lastError = stepOk ? null : (verifyReason || 'Post-condition verification failed');
                if (stepOk) sRec.completedAt = new Date().toISOString();
              }
            });
          }
          if (!stepOk && !continueOnError) {
            break;
          }
        } else {
          const stepOk = stepRes?.ok !== false;
          this._emitBatchStepProgress({
            step: i + 1,
            totalSteps: steps.length,
            action: rawAction,
            tool: mappedTool || rawAction,
            status: stepOk ? 'done' : 'failed',
            ...(stepOk ? {} : { error: stepRes?.error || 'Step returned ok=false' })
          });
          results.push({
            step: i + 1,
            action: rawAction,
            ok: stepOk,
            executed: true,
            result: stepRes,
            ...(stepOk ? {} : { error: stepRes?.error || 'Step returned ok=false' })
          });
          if (batchCheckpoint && this.continuityStore) {
            this.continuityStore.updateCheckpoint(batchCheckpoint.checkpointId, (c) => {
              const sRec = c.steps[i];
              if (sRec) {
                sRec.status = stepOk ? 'completed' : (sRec.consequential ? 'uncertain' : 'failed');
                sRec.attempts = (sRec.attempts || 0) + 1;
                sRec.lastError = stepOk ? null : (stepRes?.error || 'Step returned ok=false');
                if (stepOk) sRec.completedAt = new Date().toISOString();
              }
            });
          }
          if (!stepOk && !continueOnError) {
            break;
          }
        }
      } catch (err) {
        const msg = err?.message || String(err);
        if (batchCheckpoint && this.continuityStore) {
          this.continuityStore.updateCheckpoint(batchCheckpoint.checkpointId, (c) => {
            const sRec = c.steps[i];
            if (sRec) {
              sRec.status = sRec.consequential ? 'uncertain' : 'failed';
              sRec.attempts = (sRec.attempts || 0) + 1;
              sRec.lastError = msg.slice(0, 180);
            }
            c.status = 'failed_resumable';
            c.haltReason = msg.slice(0, 200);
          });
        }
        this._emitBatchStepProgress({
          step: i + 1,
          totalSteps: steps.length,
          action: rawAction,
          tool: mappedTool || rawAction,
          status: 'failed',
          error: msg
        });
        results.push({ step: i + 1, action: rawAction, ok: false, error: msg });
        const isSecurityError = /Sensitive Window Auto-Pause|Safety Block|CaMeL Security Block|PAUSED|AMBIGUOUS_TARGET/i.test(msg);
        if (!continueOnError || isSecurityError) {
          throw new Error(`Batch failed at step #${i + 1} (${rawAction}): ${msg}`);
        }
      }
    }

    const allOk = results.every((r) => r.ok);
    if (batchCheckpoint && this.continuityStore && allOk && results.length === steps.length) {
      batchCheckpoint = this.continuityStore.updateCheckpoint(batchCheckpoint.checkpointId, (c) => {
        c.status = 'completed';
        c.haltReason = null;
      });
    }

    return {
      completedSteps: results.length,
      totalSteps: steps.length,
      allOk,
      ...(batchCheckpoint ? { checkpointId: batchCheckpoint.checkpointId, checkpointStatus: batchCheckpoint.status } : {}),
      results
    };
  }

  async _handleSafety(params = {}, opts = {}) {
    this._loadSafetyStateFromDisk();
    const action = String(params.action || 'status').toLowerCase();

    if (params.mode !== undefined) {
      const requestedMode = String(params.mode).toLowerCase();
      if (!VALID_AUTONOMY_MODES.includes(requestedMode)) {
        throw new Error(`Invalid autonomy mode "${params.mode}". Expected one of: ${VALID_AUTONOMY_MODES.join(', ')}.`);
      }
      this.autonomyMode = requestedMode;
    }

    let nativeState = null;
    if (action === 'kill' || action === 'off' || action === 'hard_stop') {
      this.paused = true;
      this.killSwitchLatched = true;
      this.pauseReason = String(params.reason || 'user_kill_switch');
      this.pauseDetails = {
        ts: new Date().toISOString(),
        category: 'kill_switch',
        ruleId: this.pauseReason,
        reason: 'Hard kill switch engaged.',
        windowTitle: '',
        processName: ''
      };
      this._persistSafetyState();
      this._abortActiveRun(`DI Drive turned OFF (${this.pauseReason})`, { notifyAntigravity: true });
      this.telemetry.recordKillSwitch(this.pauseReason);
      nativeState = await this._syncNativeSafety('kill', this.pauseReason);
    } else if (action === 'pause') {
      this.paused = true;
      this.pauseReason = String(params.reason || 'manual_pause');
      if (params.killSwitch === true || /kill|off|hud_pause|natural_command/i.test(this.pauseReason)) {
        this.killSwitchLatched = true;
      }
      this.pauseDetails = {
        ts: new Date().toISOString(),
        category: this.killSwitchLatched ? 'kill_switch' : 'manual_pause',
        ruleId: this.pauseReason,
        reason: this.pauseReason,
        windowTitle: '',
        processName: ''
      };
      this._persistSafetyState();
      if (this.killSwitchLatched) {
        this._abortActiveRun(`DI Drive turned OFF (${this.pauseReason})`, { notifyAntigravity: true });
        this.telemetry.recordKillSwitch(this.pauseReason);
      }
      nativeState = await this._syncNativeSafety(this.killSwitchLatched ? 'kill' : 'pause', this.pauseReason);
    } else if (action === 'resume' || action === 'clear_kill_switch' || action === 'on') {
      // Requirement 6: No MCP agent or automated API caller may resume a safety pause or kill switch by itself!
      const isAgentCaller = opts?.callerSource === 'mcp_agent' || (opts?.callerSource === 'http_api' && opts?.humanInitiated !== true);
      if (isAgentCaller && (this.paused || this.killSwitchLatched)) {
        const pd = this.pauseDetails;
        const ruleTxt = pd ? `${pd.category || 'safety'}:${pd.ruleId || this.pauseReason}` : (this.pauseReason || 'safety_pause');
        throw Object.assign(
          new Error(`[HUMAN_RESUME_REQUIRED] Safety pause (${ruleTxt}) cannot be resumed by an agent. Only a human can resume via one-click Resume in the DI Dive HUD or Companion Dock.`),
          { errorCode: 'HUMAN_RESUME_REQUIRED' }
        );
      }
      this.paused = false;
      this.pauseReason = '';
      this.pauseDetails = null;
      this.killSwitchLatched = false;
      this._persistSafetyState();
      nativeState = await this._syncNativeSafety('resume', '');
    } else if (action === 'child_session_status') {
      const childSession = await getChildSessionStatus(this.native);
      nativeState = await this._syncNativeSafety('status', '');
      return { ...this._buildSafetySnapshot(nativeState), childSession };
    } else if (action === 'child_session_launch') {
      const childSession = await launchChildSessionPip(this.native, {
        width: params.width,
        height: params.height,
        title: params.title
      });
      nativeState = await this._syncNativeSafety('status', '');
      return { ...this._buildSafetySnapshot(nativeState), childSession };
    } else if (action === 'child_session_stop') {
      const childSession = await stopChildSessionPip(this.native);
      nativeState = await this._syncNativeSafety('status', '');
      return { ...this._buildSafetySnapshot(nativeState), childSession };
    } else if (action === 'set_mode') {
      if (!params.mode) {
        throw new Error("Parameter 'mode' ('auto' | 'ask' | 'read_only') is required for action='set_mode'.");
      }
      this._persistSafetyState();
      nativeState = await this._syncNativeSafety('status', '');
      await this._syncCompanionDock('update', { mode: this.autonomyMode });
    } else if (action === 'set_input_mode') {
      if (opts?.callerSource === 'mcp_agent') {
        throw Object.assign(
          new Error('[HUMAN_CONTROL_REQUIRED] Agents cannot change DI Dive input safety rules. Use the DI Dive HUD or Companion UI.'),
          { errorCode: 'HUMAN_CONTROL_REQUIRED' }
        );
      }
      const requestedInput = String(params.inputMode || '').trim().toLowerCase();
      if (requestedInput !== 'virtual_pointer' && requestedInput !== 'background_only' && requestedInput !== 'physical_allowed' && requestedInput !== 'no_physical_mouse') {
        throw new Error("Parameter 'inputMode' ('no_physical_mouse' | 'virtual_pointer' | 'background_only' | 'physical_allowed') is required for action='set_input_mode'.");
      }
      this.backgroundInputOnly = requestedInput === 'background_only' || requestedInput === 'virtual_pointer';
      this.noPhysicalMouseDefault = requestedInput !== 'physical_allowed';
      this.requireVirtualPointer = requestedInput === 'virtual_pointer' || params.requireVirtualPointer === true;
      nativeState = await this._syncNativeSafety('status', '');
    } else if (action === 'set_healing_mode') {
      if (opts?.callerSource === 'mcp_agent') {
        throw Object.assign(
          new Error('[HUMAN_CONTROL_REQUIRED] Agents cannot change DI Dive self-healing governance mode. Use the DI Dive HUD or Settings.'),
          { errorCode: 'HUMAN_CONTROL_REQUIRED' }
        );
      }
      const requestedHeal = String(params.healingMode || '').trim().toLowerCase();
      if (!VALID_HEALING_MODES.includes(requestedHeal)) {
        throw new Error(`Parameter 'healingMode' must be one of: ${VALID_HEALING_MODES.join(', ')}.`);
      }
      this.healingMode = requestedHeal;
      this._persistSafetyState();
      nativeState = await this._syncNativeSafety('status', '');
    } else if (action === 'set_recording_visibility') {
      // Item 5: Strictly human-only switch ("Show pointer in recordings") — agents cannot toggle WDA_EXCLUDEFROMCAPTURE!
      const isHumanCaller = opts?.callerSource === 'human_ui' && opts?.humanInitiated === true;
      if (!isHumanCaller) {
        throw Object.assign(
          new Error('[HUMAN_CONTROL_REQUIRED] "Show pointer in recordings" can only be toggled by a human in the DI Dive HUD or Companion UI.'),
          { errorCode: 'HUMAN_CONTROL_REQUIRED' }
        );
      }
      this.showPointerInRecordings = Boolean(params.showPointerInRecordings);
      this._persistSafetyState();
      if (this.native && typeof this.native.call === 'function') {
        try {
          nativeState = await this.native.call(
            'safety',
            { action: 'set_recording_visibility', showPointerInRecordings: this.showPointerInRecordings },
            5000
          );
        } catch (_e) {
          nativeState = null;
        }
      }
    } else if (action === 'dock_show' || action === 'dock_hide' || action === 'dock_collapse' || action === 'dock_expand' || action === 'dock_reset') {
      const dockActionMap = {
        dock_show: 'show',
        dock_hide: 'hide',
        dock_collapse: 'collapse',
        dock_expand: 'expand',
        dock_reset: 'reset_position'
      };
      const dockState = await this._syncCompanionDock(dockActionMap[action], {
        host: params.host,
        side: params.side,
        resetPosition: action === 'dock_reset'
      });
      // When docking beside a specific supported AI host, sync primary voice target immediately!
      const syncedHostStatus =
        action === 'dock_show' && params.host
          ? this._syncPrimaryHostFromDock(params.host, { allowAuto: false })
          : null;
      const hostStatus = syncedHostStatus || (this.hostRouter ? this.hostRouter.getStatus({ forceRefresh: true }) : null);
      nativeState = await this._syncNativeSafety('status', '');
      return { ...this._buildSafetySnapshot(nativeState), companionDock: dockState, hostStatus };
    } else if (action === 'connect_host') {
      const targetHost = String(params.host || 'all').trim().toLowerCase();
      const report = connectHostTarget(targetHost);
      const dockState = targetHost !== 'all'
        ? await this._syncCompanionDock('show', { host: targetHost })
        : await this._syncCompanionDock('status');
      const hostStatus =
        (targetHost !== 'all' ? this._syncPrimaryHostFromDock(targetHost, { allowAuto: false }) : null) ||
        (this.hostRouter ? this.hostRouter.getStatus({ forceRefresh: true }) : null);
      nativeState = await this._syncNativeSafety('status', '');
      return {
        ...this._buildSafetySnapshot(nativeState),
        connectReport: report,
        hostStatus,
        companionDock: dockState,
        connectors: listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' })
      };
    } else if (action === 'select_host') {
      const hostStatus = this.hostRouter.setPreferredHost(params.host || 'auto');
      if (hostStatus.activeHost && !hostStatus.supportsAudioInput) {
        try { voiceEngine.warmupLocalWorker(); } catch (_e) {}
      }
      this._syncDockHostFromPrimary(hostStatus.preferredHost);
      const dockState = await this._syncCompanionDock('update', { host: this._companionDockState.host });
      nativeState = await this._syncNativeSafety('status', '');
      return {
        ...this._buildSafetySnapshot(nativeState),
        hostStatus,
        companionDock: dockState,
        connectors: listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' })
      };
    } else if (action === 'cursor_demo') {
      const demo = await this._runSmoothCursorDemo();
      nativeState = await this._syncNativeSafety('status', '');
      return { ...this._buildSafetySnapshot(nativeState), ...demo };
    } else {
      nativeState = await this._syncNativeSafety('status', '');
    }

    if (action === 'kill' || action === 'off' || action === 'hard_stop' || action === 'pause' || action === 'resume' || action === 'on' || action === 'clear_kill_switch') {
      this._syncCompanionDock('update', { mode: this.autonomyMode }).catch(() => {});
    }
    return this._buildSafetySnapshot(nativeState);
  }

  _isLoopbackRequest(req) {
    const remote = req.socket?.remoteAddress || '';
    return LOOPBACK_ADDRS.has(remote);
  }

  _isAllowedHostHeader(req) {
    const rawHost = String(req.headers.host || '').trim().toLowerCase();
    if (!rawHost) return false;
    const match = rawHost.match(/^(127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/);
    if (!match) return false;
    if (match[2] !== undefined && this.port > 0 && Number(match[2]) !== this.port) {
      return false;
    }
    return true;
  }

  _isAllowedOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    const allowed = new Set([
      `http://127.0.0.1:${this.port}`,
      `http://localhost:${this.port}`,
      `http://[::1]:${this.port}`
    ]);
    return allowed.has(String(origin).trim().toLowerCase());
  }

  _isAuthorizedBearer(req) {
    const header = String(req.headers.authorization || '');
    if (!header.toLowerCase().startsWith('bearer ')) return false;
    const supplied = header.slice(7).trim();
    return timingSafeEquals(supplied, this.token);
  }

  _getVoiceConfigSafe() {
    let voiceMod = null;
    try {
      voiceMod = require('./voice-live');
    } catch (_e) {}

    let cfg;
    if (voiceMod && typeof voiceMod.createVoiceSessionConfig === 'function') {
      cfg = voiceMod.createVoiceSessionConfig({ tools: TOOLS });
    } else {
      cfg = {
        model: 'gemini-live-1',
        apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
        available: false
      };
    }

    // Defense-in-depth: guarantee no raw API key ever leaks from GET /api/voice/config
    const sanitized = JSON.parse(redactSecrets(JSON.stringify(cfg)));
    if (sanitized && typeof sanitized === 'object') {
      delete sanitized.apiKey;
      delete sanitized.key;
      const ag = this._getAntigravityStatus();
      sanitized.antigravityRunning = ag.running;
      sanitized.antigravityVersion = ag.version;
    }
    return sanitized;
  }

  _serveHud(req, res) {
    if (!this._isLoopbackRequest(req) || !this._isAllowedHostHeader(req) || !this._isAllowedOrigin(req)) {
      sendJson(res, 403, { error: 'Forbidden: HUD is strictly loopback-only with valid local Host and no foreign Origin.' });
      return;
    }

    const hudPath = path.join(PROJECT_ROOT, 'ui', 'hud.html');
    let html;
    try {
      html = fs.readFileSync(hudPath, 'utf8');
    } catch (_e) {
      html =
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>DI Dive Command HUD</title></head>' +
        '<body><h1>DI Dive Command HUD</h1><script>const DI_TOKEN = "{{DI_DIVE_TOKEN}}";</script></body></html>';
    }

    // Inject local Bearer token ONLY for verified loopback requests with no foreign Origin
    const injected = html
      .replace('{{DI_DIVE_TOKEN}}', () => this.token)
      .replace('{{DI_DRIVE_TOKEN}}', () => this.token)
      .replace('/* DI_DIVE_VOICE_POLICY */', () => fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'voice-policy.js'), 'utf8'));
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(injected);
  }

  async _handleHttpRequest(req, res) {
    const parsedUrl = new URL(req.url || '/', `http://${this.host}:${this.port || HUB_PORT}`);
    const pathname = parsedUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    // 0. DNS Rebinding Guard: reject any foreign Host header on all routes
    if (!this._isAllowedHostHeader(req)) {
      sendJson(res, 403, { error: 'Forbidden: invalid or foreign Host header rejected by DI Drive DNS Rebinding Guard.' });
      return;
    }

    if (method === 'OPTIONS') {
      if (!this._isAllowedOrigin(req)) {
        sendJson(res, 403, { error: 'Forbidden Origin' });
        return;
      }
      const origin = req.headers.origin;
      res.writeHead(204, {
        ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-DI-Dive-Host-Profile'
      });
      res.end();
      return;
    }

    // 1a. A2A-v1 Well-Known Read-Only Loopback Agent Capability Card (zero secrets, strict Host/Origin/loopback guard)
    if (method === 'GET' && pathname === '/.well-known/agent-card.json') {
      if (!this._isLoopbackRequest(req) || !this._isAllowedHostHeader(req) || !this._isAllowedOrigin(req)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      sendJson(res, 200, this.getAgentCapabilityCard());
      return;
    }

    // 1. Public safe loopback health check
    if (method === 'GET' && pathname === '/health') {
      this._loadSafetyStateFromDisk();
      const ag = this._getAntigravityStatus();
      const hostStatus = this.hostRouter
        ? this.hostRouter.getStatus()
        : { preferredHost: 'auto', activeHost: ag.running ? 'antigravity' : null, activeHostLabel: ag.running ? 'Antigravity' : null, supportsAudioInput: Boolean(ag.running), zeroApiKeyReady: Boolean(ag.running), hosts: {} };
      const activeWindow = await this._getActiveWindowCached();
      const voiceStatus = voiceEngine.getVoiceEngineStatus();
      const deploymentMode = this.native?.deploymentMode || detectDeploymentMode().deploymentMode;
      sendJson(res, 200, {
        ok: true,
        service: SERVICE_NAME,
        version: VERSION,
        buildCommit: BUILD_COMMIT,
        protocolVersion: PROTOCOL_VERSION,
        nativeVersion: this.native?.readyInfo?.version || null,
        runtimeCompatible: true,
        restartRequired: false,
        deploymentMode,
        host: this.host,
        port: this.port,
        paused: this.paused,
        pauseReason: this.pauseReason,
        pauseDetails: this.paused ? this.pauseDetails : null,
        killSwitchLatched: this.killSwitchLatched,
        autonomyMode: this.autonomyMode,
        healingMode: this.healingMode,
        inputMode: this.backgroundInputOnly
          ? (this.requireVirtualPointer ? 'virtual_pointer' : 'background_only')
          : (this.noPhysicalMouseDefault ? 'no_physical_mouse' : 'physical_allowed'),
        noPhysicalMouseDefault: Boolean(this.noPhysicalMouseDefault),
        showPointerInRecordings: Boolean(this.showPointerInRecordings),
        overlayExcludeFromCapture: Boolean(
          this.native?.readyInfo?.overlayExcludeFromCapture !== undefined
            ? (this.showPointerInRecordings ? false : this.native.readyInfo.overlayExcludeFromCapture)
            : !this.showPointerInRecordings
        ),
        killSwitchHotkey: 'Ctrl+Alt+Shift+P',
        nativeReady: this.native.isReady,
        nativePid: this.native?.pid || null,
        memoryReady: Boolean(this.memoryEngine),
        cognitiveMemory: this.memoryEngine ? this.memoryEngine.getSummary().counts : null,
        activeWindow: activeWindow
          ? {
              hwnd: activeWindow.hwnd,
              title: redactSecretString(String(activeWindow.title || '')).slice(0, 140),
              processName: String(activeWindow.processName || '')
            }
          : null,
        toolCount: TOOLS.length,
        activeHost: hostStatus.activeHost,
        activeHostLabel: hostStatus.activeHostLabel,
        preferredHost: hostStatus.preferredHost,
        dockedHost: hostStatus.dockedHost || null,
        dockedHostRaw: hostStatus.dockedHostRaw || null,
        routingSource: hostStatus.routingSource || 'none',
        unavailableTargetHost: hostStatus.unavailableTargetHost || null,
        unavailableReason: hostStatus.unavailableReason || null,
        supportsAudioInput: hostStatus.supportsAudioInput,
        zeroApiKeyReady: hostStatus.zeroApiKeyReady,
        hosts: hostStatus.hosts,
        antigravityRunning: ag.running,
        antigravityVersion: ag.version,
        antigravityHostEnabled: this.antigravityHostEnabled,
        geminiApiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
        geminiApiQuotaBlocked: !isGeminiApiAvailable(),
        realtimeCloudSttAvailable: Boolean(
          !hostStatus.zeroApiKeyReady &&
          ((process.env.DI_DIVE_STT_PROVIDER === 'openai' && process.env.OPENAI_API_KEY && isProviderAvailable('openai_realtime')) ||
          ((process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) && isGeminiApiAvailable()))
        ),
        voicePipelineRevision: "2026-12-29-zero-key-v4",
        providerHealth: getAllProviderHealth(),
        voiceEngine: voiceStatus,
        captureState: voiceStatus.captureState,
        firstFrameReceived: Boolean(voiceStatus.firstFrameReceived),
        nativeVoiceAvailable: Boolean(voiceStatus.nativeVoiceAvailable),
        voiceStates: voiceEngine.VOICE_STATES,
        voiceDiagnostics: {
          captureState: voiceStatus.captureState,
          firstFrameReceived: Boolean(voiceStatus.firstFrameReceived),
          nativeVoiceAvailable: Boolean(voiceStatus.nativeVoiceAvailable),
          localModelReady: Boolean(voiceStatus.localModelReady),
          captureWorkerRunning: Boolean(voiceStatus.captureWorkerRunning),
          captureWorkerWarm: Boolean(voiceStatus.captureWorkerWarm),
          workerRunning: Boolean(voiceStatus.workerRunning),
          workerWarm: Boolean(voiceStatus.workerWarm),
          lastWorkerError: voiceStatus.lastWorkerError || null,
          lastCaptureError: voiceStatus.lastCaptureError || null,
          lastAudioDiagnostics: this._lastAudioDiagnostics
        },
        lastAudioDiagnostics: this._lastAudioDiagnostics,
        swarmEnabled: true,
        maxSwarmWorkers: MAX_SWARM_CONCURRENCY,
        workspaceOpsEnabled: true,
        nativeVoice: true,
        localVoiceModel: voiceEngine.localModelReady(),
        liveTranscriptionModel:'gemini-transcribe-live-1',
        openaiTranscriptionConfigured:Boolean(process.env.DI_DIVE_STT_PROVIDER==='openai'&&process.env.OPENAI_API_KEY),
        voiceAudioBridge: Boolean(ag.running || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
        agentBusy: Boolean(this._activeRunAbort),
        uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
        securityTransparency: this.getSecurityTransparency()
      });
      return;
    }

    // 2. Local Command HUD & Skydive Companion Panel (loopback + no foreign Origin)
    if (method === 'GET' && pathname === '/companion') {
      if (!this._isLoopbackRequest(req) || !this._isAllowedHostHeader(req) || !this._isAllowedOrigin(req)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      const compPath = path.join(PROJECT_ROOT, 'ui', 'companion-app.html');
      const html = fs.readFileSync(compPath, 'utf8')
        .replace('{{DI_DIVE_TOKEN}}', () => this.token)
        .replace('{{DI_DRIVE_TOKEN}}', () => this.token);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      });
      res.end(html);
      return;
    }

    if (method === 'GET' && (pathname === '/hud' || pathname === '/')) {
      this._serveHud(req, res);
      return;
    }

    // 2b. App icon favicon (loopback-only)
    if (method === 'GET' && pathname === '/favicon.ico') {
      const icoPath = path.join(PROJECT_ROOT, 'assets', 'di-dive.ico');
      try {
        if (fs.existsSync(icoPath)) {
          const buf = fs.readFileSync(icoPath);
          res.writeHead(200, {
            'Content-Type': 'image/x-icon',
            'Cache-Control': 'public, max-age=3600',
            'Content-Length': buf.length
          });
          res.end(buf);
          return;
        }
      } catch (_e) {}
      res.writeHead(204);
      res.end();
      return;
    }

    // 3. All privileged routes enforce Origin Guard (403) + Bearer Auth (401)
    if (!this._isAllowedOrigin(req)) {
      sendJson(res, 403, { error: 'Forbidden: cross-origin request rejected by DI Drive Origin Guard.' });
      return;
    }
    if (!this._isAuthorizedBearer(req)) {
      sendJson(res, 401, { error: 'Unauthorized: missing or invalid Bearer token.' });
      return;
    }

    const corsHeaders = req.headers.origin
      ? { 'Access-Control-Allow-Origin': req.headers.origin, Vary: 'Origin' }
      : {};

    try {
      if (method === 'POST' && pathname === '/mcp') {
        const body = await readJsonBody(req);
        if (Array.isArray(body)) {
          const responses = [];
          for (const item of body) {
            if (item && (item.id === undefined || item.id === null)) {
              this.dispatcher.handleNotification(item);
            } else {
              const r = await this.dispatcher.handleRequest(item);
              if (r) responses.push(r);
            }
          }
          sendJson(res, 200, responses, corsHeaders);
          return;
        }
        if (body && (body.id === undefined || body.id === null)) {
          this.dispatcher.handleNotification(body);
          res.writeHead(202, corsHeaders);
          res.end();
          return;
        }
        const response = await this.dispatcher.handleRequest(body);
        sendJson(res, 200, response, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/telemetry') {
        sendJson(res, 200, this.telemetry.getLearningsSnapshot(), corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/audit') {
        const limitParam = Number(parsedUrl.searchParams.get('limit')) || AUDIT_RING_MAX;
        const limit = Math.max(1, Math.min(AUDIT_RING_MAX, limitParam));
        sendJson(res, 200, this.getAuditSnapshot(limit), corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/healing/memory') {
        sendJson(res, 200, { ok: true, ...this.getHealingMemoryStatus() }, corsHeaders);
        return;
      }

      if (method === 'DELETE' && pathname === '/api/healing/memory') {
        sendJson(res, 200, this.clearHealingMemory(), corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/learning/digest') {
        const hours = Math.max(1, Math.min(720, Number(parsedUrl.searchParams.get('hours')) || 24));
        sendJson(res, 200, { ok: true, digest: this.getDailyLearningDigest({ windowMs: hours * 3600000 }) }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/learning/lessons') {
        sendJson(res, 200, { ok: true, ...this.getHealingMemoryStatus() }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/learning/lessons/disable') {
        const body = await readJsonBody(req);
        const id = String(body.id || '').trim();
        const disabled = body.disabled !== false;
        const out = this.memoryEngine.setLessonDisabled(id, disabled);
        sendJson(res, out.ok ? 200 : 404, out, corsHeaders);
        return;
      }

      if (method === 'DELETE' && pathname === '/api/learning/lessons') {
        const id = String(parsedUrl.searchParams.get('id') || '').trim();
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Query parameter "id" is required.' }, corsHeaders);
          return;
        }
        const out = this.memoryEngine.deleteLearnedItem(id);
        sendJson(res, out.ok ? 200 : 404, out, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/learning/reset') {
        const out = this.memoryEngine.resetAllLearning({ includeErrorJournal: true, includeConversationLessons: true });
        sendJson(res, 200, out, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/learning/consolidate') {
        const consolidation = this.memoryEngine.consolidateMemory();
        const digest = this.getDailyLearningDigest();
        sendJson(res, 200, { ok: true, consolidation, digest }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/learning/skills') {
        const skills = this.memoryEngine.listReplayableSkills({ includeDisabled: true });
        sendJson(res, 200, { ok: true, count: skills.length, skills }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/learning/skills/replay') {
        const body = await readJsonBody(req);
        const skillId = String(body.id || body.skillId || body.name || '').trim();
        if (!skillId) {
          sendJson(res, 400, { ok: false, error: 'Missing "id" or "name" for replayable skill.' }, corsHeaders);
          return;
        }
        const dryRun = body.dryRun === true;
        const replayRes = await this.memoryEngine.replaySkill(skillId, async (step) => {
          const act = String(step.action || '').trim();
          if (dryRun) {
            return { ok: true, verified: true, dryRun: true, action: act };
          }
          if (act.startsWith('desktop_')) {
            return this.executeTool(act, step.params || {}, 15000);
          }
          // Non-tool recovery strategy steps are validated cleanly without bypassing any safety guard
          this._loadSafetyStateFromDisk();
          if (this.killSwitchLatched || this.paused) {
            throw new Error('[HARD KILL SWITCH OFF] Replay halted by active safety pause or kill switch.');
          }
          return { ok: true, verified: true, strategyChecked: act };
        });
        sendJson(res, replayRes.ok ? 200 : 400, replayRes, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/harness/status') {
        const headerProfile = req.headers['x-di-dive-host-profile'] ? String(req.headers['x-di-dive-host-profile']).trim() : null;
        sendJson(res, 200, this.getHarnessStatus({ clientInfo: headerProfile || null }), corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/harness/agent-card') {
        sendJson(res, 200, this.getAgentCapabilityCard(), corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/harness/hooks') {
        sendJson(
          res,
          200,
          {
            ok: true,
            status: this.hookEngine.getStatus(),
            rules: this.hookEngine.listRules()
          },
          corsHeaders
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/harness/hooks') {
        const body = await readJsonBody(req);
        if (
          body &&
          typeof body === 'object' &&
          body.id &&
          typeof body.enabled === 'boolean' &&
          !body.event &&
          (!body.action || body.action === 'toggle')
        ) {
          const updated = this.hookEngine.setRuleEnabled(String(body.id).trim(), body.enabled, {
            persist: body.persist !== false
          });
          if (!updated || !updated.ok) {
            sendJson(res, 404, { ok: false, error: `Hook rule "${body.id}" not found.` }, corsHeaders);
            return;
          }
          sendJson(res, 200, { ok: true, rule: updated.rule, status: this.hookEngine.getStatus() }, corsHeaders);
          return;
        }
        const registered = this.hookEngine.registerRule(body, {
          persist: body?.persist !== false,
          overwrite: body?.overwrite === true
        });
        sendJson(res, 200, { ok: true, rule: registered, status: this.hookEngine.getStatus() }, corsHeaders);
        return;
      }

      if (method === 'DELETE' && pathname === '/api/harness/hooks') {
        const id = String(parsedUrl.searchParams.get('id') || '').trim();
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Query parameter "id" is required.' }, corsHeaders);
          return;
        }
        const removed = this.hookEngine.removeRule(id, { persist: true });
        const wasRemoved = Boolean(removed && removed.ok && removed.removed);
        sendJson(
          res,
          wasRemoved ? 200 : 404,
          { ok: wasRemoved, deleted: wasRemoved ? id : null, status: this.hookEngine.getStatus() },
          corsHeaders
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/harness/sessions') {
        const limit = Math.max(1, Math.min(100, Number(parsedUrl.searchParams.get('limit')) || 25));
        const includeEnded = parsedUrl.searchParams.get('includeEnded') !== '0';
        const sessions = this.sessionStore.listSessions({ limit, includeEnded });
        sendJson(
          res,
          200,
          {
            ok: true,
            activeSessionId: this._activeSessionId,
            count: sessions.length,
            resumableCount: sessions.filter((s) => s.resumable).length,
            stats: this.sessionStore.getStats(),
            sessions
          },
          corsHeaders
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/harness/sessions/wake') {
        const body = await readJsonBody(req);
        const sessionId = String(body.sessionId || body.id || '').trim();
        if (!sessionId) {
          sendJson(res, 400, { ok: false, error: 'Field "sessionId" is required.' }, corsHeaders);
          return;
        }
        const woke = this.sessionStore.wake(sessionId);
        if (!woke.found) {
          sendJson(res, 404, { ok: false, error: `Session "${sessionId}" not found.`, ...woke }, corsHeaders);
          return;
        }
        this._activeSessionId = woke.sessionId;
        try {
          await this.hookEngine.evaluate(HOOK_EVENTS.SESSION_START, {
            host: woke.host || this._activeClientProfile || 'local',
            sessionId: woke.sessionId,
            resumed: true,
            autonomyMode: this.autonomyMode,
            paused: this.paused,
            killSwitchLatched: this.killSwitchLatched,
            safetyCleared: true
          });
        } catch (_e) {}
        sendJson(res, 200, { ok: true, ...woke }, corsHeaders);
        return;
      }

      if (method === 'DELETE' && pathname === '/api/harness/sessions') {
        const id = String(parsedUrl.searchParams.get('id') || parsedUrl.searchParams.get('sessionId') || '').trim();
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Query parameter "id" is required.' }, corsHeaders);
          return;
        }
        const del = this.sessionStore.deleteSession(id);
        if (del.ok) {
          this._knownSessionIds.delete(id);
          if (this._activeSessionId === id) {
            this._activeSessionId = null;
          }
        }
        sendJson(res, del.ok ? 200 : 404, del, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/tool') {
        const body = await readJsonBody(req);
        const tool = String(body.tool || '').trim();
        if (!tool) {
          sendJson(res, 400, { ok: false, error: 'Missing "tool" parameter.' }, corsHeaders);
          return;
        }
        const headerProfile = req.headers['x-di-dive-host-profile'] ? String(req.headers['x-di-dive-host-profile']).trim() : null;
        const toolOpts = {
          ...(body.hostProfile || headerProfile ? { hostProfile: body.hostProfile || headerProfile } : {}),
          ...(body.sessionId ? { sessionId: String(body.sessionId) } : {}),
          ...(body.trackSession === true ? { trackSession: true } : {}),
          ...(body.shapeForModel === true ? { shapeForModel: true } : {})
        };
        const result = await this.executeTool(tool, body.params || {}, 30000, toolOpts);
        sendJson(res, 200, { ok: true, tool, result }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/chrome/call') {
        const body = await readJsonBody(req);
        const toolName = String(body.toolName || body.tool || '').trim();
        if (!toolName) {
          sendJson(res, 400, { ok: false, error: 'Missing "toolName" parameter.' }, corsHeaders);
          return;
        }
        const result = await this.executeTool('desktop_browser_handoff', {
          action: 'call',
          toolName,
          arguments: body.arguments || body.params || {},
          preferredBrand: body.preferredBrand || null,
          port: body.port || null,
          timeoutMs: body.timeoutMs
        });
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/chrome/telemetry') {
        const preferredBrand = parsedUrl.searchParams.get('brand') || null;
        const portParam = parsedUrl.searchParams.get('port');
        const result = await this.executeTool('desktop_browser_handoff', {
          action: 'telemetry',
          preferredBrand,
          port: portParam ? Number(portParam) : null
        });
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/fs') {
        const body = await readJsonBody(req);
        const action = String(body.action || 'overview').trim();
        const result = await this.executeWorkspaceOp(action, body);
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/safety') {
        const body = await readJsonBody(req);
        const isHumanUi = String(req.headers['x-di-dive-human-ui'] || '') === '1' && body.humanInitiated === true;
        const result = await this.executeTool(
          'desktop_safety',
          {
            action: body.action || (body.mode ? 'set_mode' : (body.healingMode ? 'set_healing_mode' : 'status')),
            mode: body.mode,
            reason: body.reason,
            inputMode: body.inputMode,
            ...(body.healingMode !== undefined ? { healingMode: body.healingMode } : {}),
            ...(body.showPointerInRecordings !== undefined ? { showPointerInRecordings: Boolean(body.showPointerInRecordings) } : {})
          },
          30000,
          { callerSource: isHumanUi ? 'human_ui' : 'http_api', humanInitiated: isHumanUi }
        );
        sendJson(res, 200, { ok: true, ...result }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/voice/config') {
        sendJson(res, 200, this._getVoiceConfigSafe(), corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/question') {
        const body = await readJsonBody(req);
        if (this.killSwitchLatched || this._question) {
          sendJson(res,409,{ok:false,error:'Unavailable or busy'},corsHeaders);
          return;
        }
        const controller = new AbortController();
        this._question = controller;
        res.once('close', () => controller.abort());
        try {
          const result = await answerQuestion({image:body.image,question:body.question,apiKey:body.apiKey,signal:controller.signal});
          if (!controller.signal.aborted) sendJson(res,200,result,corsHeaders);
        } finally { this._question = null; }
        return;
      }

      if (method === 'POST' && pathname === '/api/voice/transcribe') {
        const body = await readJsonBody(req);
        const started = Date.now();
        const result = await transcribeAudioAutoLang({
          audioBase64: body.audioBase64,
          mimeType: body.mimeType,
          apiKey: body.apiKey,
          model: body.model
        });
        this._recordAuditEntry({
          tool: `voice_transcribe:${result.model}`,
          allowed: true,
          reason: `auto-detected ${result.detectedLang} (${result.bcp47})`,
          targetWindow: 'Voice Microphone',
          processName: result.model,
          outboundNetwork: true,
          durationMs: Date.now() - started
        });
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/events') {
        const wantsStream =
          String(req.headers.accept || '').toLowerCase().includes('text/event-stream') ||
          parsedUrl.searchParams.get('stream') === '1';

        if (!wantsStream) {
          const limit = Math.max(1, Math.min(ACTIVITY_RING_MAX, Number(parsedUrl.searchParams.get('limit')) || 40));
          sendJson(
            res,
            200,
            {
              ok: true,
              paused: this.paused,
              autonomyMode: this.autonomyMode,
              events: this._activityEvents.slice(-limit)
            },
            corsHeaders
          );
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Content-Type-Options': 'nosniff',
          ...corsHeaders
        });

        const snapshot = {
          ok: true,
          paused: this.paused,
          autonomyMode: this.autonomyMode,
          events: this._activityEvents.slice(-20)
        };
        res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);

        const client = {
          res,
          heartbeat: setInterval(() => {
            try {
              res.write(': keepalive\n\n');
            } catch (_e) {
              this._removeEventClient(client);
            }
          }, 15000)
        };
        client.heartbeat.unref?.();
        this._eventClients.add(client);
        req.on('close', () => this._removeEventClient(client));
        return;
      }

      if (method === 'POST' && pathname === '/api/orchestrator/plan') {
        const body = await readJsonBody(req);
        const rawPrompt = String(body.prompt || '').trim();
        if (!rawPrompt) {
          sendJson(res, 400, { ok: false, error: 'Missing "prompt" parameter.' }, corsHeaders);
          return;
        }
        const activeWindow = await this._getActiveWindowCached();
        const activeHostId = this.hostRouter?.resolveActiveHost()?.id || this.hostRouter?.getPreferredHost() || 'default';
        const recentTurns = this._hostContextStore
          ? this._hostContextStore.getRecentTurnsForHost(activeHostId, 4)
          : (Array.isArray(this._conversationMemory) ? this._conversationMemory.slice(-4) : []);
        const context = {
          foregroundWindow: activeWindow,
          recentConversation: recentTurns
        };
        const normalized = normalizeAndGroundUtterance(rawPrompt, context);
        const plan = deconstructExecutionPlan(normalized, context);
        const executionContract = compileExecutionContract(rawPrompt, {
          memoryEngine: this.memoryEngine,
          foregroundWindow: activeWindow,
          foregroundApp: activeWindow?.processName || '',
          projectHint: body.projectHint || '',
          recentConversation: context.recentConversation
        });
        sendJson(res, 200, {
          ok: true,
          normalized,
          transcriptAudit: normalized.transcriptAudit || null,
          plan,
          executionContract,
          hostContext: this._hostContextStore ? this._hostContextStore.getHostState(activeHostId) : null
        }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/diagnose') {
        const body = await readJsonBody(req);
        const promptText = String(body.prompt || body.symptom || '').trim();
        const classified = promptText ? classifyProblemReport(promptText) : { isProblemReport: true, category: 'general_problem', evidenceChecklist: [] };
        const category = String(body.category || (classified.category !== 'none' ? classified.category : 'general_problem')).trim();
        const evidence =
          body.evidence && typeof body.evidence === 'object'
            ? body.evidence
            : collectLocalSystemEvidenceReadOnly({
                category,
                hostRouter: this.hostRouter,
                hub: this,
                voiceEngine
              });
        const diagnosis = analyzeDiagnosticEvidence(category, evidence);
        const workflowPlan = planAuthorizedWorkflow({
          goal: promptText || `Diagnose ${category}`,
          diagnosis,
          proposedFixSteps: Array.isArray(body.proposedFixSteps) ? body.proposedFixSteps : []
        });
        const authorization = evaluateWorkflowAuthorization(workflowPlan, {
          autonomyMode: this.autonomyMode,
          explicitApproval: body.explicitApproval === true,
          paused: this.paused,
          killSwitchLatched: this.killSwitchLatched
        });
        const activeHostId = this.hostRouter?.resolveActiveHost()?.id || this.hostRouter?.getPreferredHost() || 'default';
        if (this._hostContextStore) {
          this._hostContextStore.recordDiagnosis(activeHostId, diagnosis);
        }
        sendJson(res, 200, {
          ok: true,
          readOnly: true,
          category,
          activeHost: activeHostId,
          diagnosis,
          workflowPlan,
          authorization
        }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/workflow/navigate') {
        const body = await readJsonBody(req);
        const instruction = String(body.instruction || body.prompt || '').trim();
        const navigation = resolveProjectAndToolNavigation(instruction, {
          autonomyMode: this.autonomyMode,
          preferredHost: this.hostRouter?.getPreferredHost?.() || 'auto',
          dockedHost: this._companionDockState?.enabled ? this._companionDockState.host : null,
          activeProjectPath: body.activeProjectPath || null,
          projectRoots: Array.isArray(body.projectRoots) ? body.projectRoots : null,
          observableNavigation: this.observableNavigation
        });
        sendJson(res, 200, { ok: true, readOnly: true, navigation }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/workflow/self-review') {
        const body = await readJsonBody(req);
        const selfReview = auditCompletedTask({
          instruction: String(body.instruction || ''),
          constraints: Array.isArray(body.constraints) ? body.constraints : null,
          result: body.result && typeof body.result === 'object' ? body.result : {},
          autonomyMode: this.autonomyMode
        });
        sendJson(res, 200, { ok: true, readOnly: true, selfReview }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/continuity/checkpoints') {
        sendJson(res, 200, {
          ok: true,
          independentOfSkydive: true,
          checkpoints: this.continuityStore.listCheckpoints({ limit: 20 })
        }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/continuity/handoff') {
        const body = await readJsonBody(req);
        const checkpointId = String(body.checkpointId || '').trim();
        const targetHost = String(body.targetHost || body.host || '').trim();
        const reason = String(body.reason || 'user_host_handoff').trim();
        if (!checkpointId || !targetHost) {
          sendJson(res, 400, { ok: false, error: 'checkpointId and targetHost are required.' }, corsHeaders);
          return;
        }
        const updated = this.continuityStore.handoffHost(checkpointId, targetHost, reason);
        sendJson(res, 200, { ok: true, checkpoint: updated }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/continuity/resolve-step') {
        const body = await readJsonBody(req);
        const isHumanUi = String(req.headers['x-di-dive-human-ui'] || '') === '1' && body.humanInitiated === true;
        const checkpointId = String(body.checkpointId || '').trim();
        const stepId = String(body.stepId || '').trim();
        const outcome = String(body.outcome || '').trim();
        if (!checkpointId || !stepId || !outcome) {
          sendJson(res, 400, { ok: false, error: 'checkpointId, stepId, and outcome ("already_applied" | "safe_to_retry") are required.' }, corsHeaders);
          return;
        }
        const updated = this.continuityStore.resolveUncertainStep(checkpointId, stepId, {
          outcome,
          verifiedByHuman: isHumanUi,
          note: String(body.note || '')
        });
        sendJson(res, 200, { ok: true, checkpoint: updated }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/memory') {
        sendJson(res, 200, { ok: true, memory: this.memoryEngine.getSummary() }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/memory/query') {
        const body = await readJsonBody(req);
        const q = String(body.query || body.prompt || '').trim();
        if (!q) {
          sendJson(res, 400, { ok: false, error: 'Missing "query" parameter.' }, corsHeaders);
          return;
        }
        const result = this.memoryEngine.queryMemory(
          q,
          {
            projectHint: body.projectHint || body.project || '',
            domainHint: body.domainHint || body.domain || '',
            foregroundApp: body.foregroundApp || ''
          },
          { topK: body.topK || 6 }
        );
        sendJson(res, 200, { ok: true, ...result }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/memory/learn') {
        const body = await readJsonBody(req);
        const activeTaint = Boolean(this._lastTaintState?.tainted);
        const resLearn = this.memoryEngine.admitMemoryWrite(
          body.tier || 'semantic',
          body.entry || body,
          {
            source: body.source || (activeTaint ? 'UNTRUSTED_WEB' : 'TRUSTED_USER'),
            tainted: Boolean(body.tainted || activeTaint),
            verified: body.verified === true
          }
        );
        sendJson(res, resLearn.admitted ? 200 : 403, { ok: resLearn.admitted, ...resLearn }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/prompt/compile') {
        const body = await readJsonBody(req);
        const rawPrompt = String(body.prompt || '').trim();
        if (!rawPrompt) {
          sendJson(res, 400, { ok: false, error: 'Missing "prompt" parameter.' }, corsHeaders);
          return;
        }
        const activeWindow = await this._getActiveWindowCached();
        const contract = compileExecutionContract(rawPrompt, {
          memoryEngine: this.memoryEngine,
          foregroundWindow: activeWindow,
          foregroundApp: body.foregroundApp || activeWindow?.processName || '',
          projectHint: body.projectHint || '',
          recentConversation: Array.isArray(this._conversationMemory) ? this._conversationMemory.slice(-4) : []
        });
        sendJson(res, 200, { ok: true, contract }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/hosts/connectors') {
        const connectors = listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' });
        sendJson(res, 200, { ok: true, connectors, companionDock: this._companionDockState }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/hosts/connect') {
        const body = await readJsonBody(req);
        const targetHost = String(body.host || 'all').trim().toLowerCase();
        const report = connectHostTarget(targetHost);
        const companionDock =
          body.dock !== false && targetHost !== 'all'
            ? await this._syncCompanionDock('show', { host: targetHost, side: body.side })
            : await this._syncCompanionDock('status');
        const hostStatus =
          (targetHost !== 'all' ? this._syncPrimaryHostFromDock(targetHost, { allowAuto: false }) : null) ||
          this.hostRouter.getStatus({ forceRefresh: true });
        const connectors = listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' });
        sendJson(res, 200, { ok: true, report, hostStatus, companionDock, connectors }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/companion/dock') {
        const dockState = await this._syncCompanionDock('status');
        sendJson(res, 200, { ok: true, companionDock: dockState, hostStatus: this.hostRouter.getStatus() }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/companion/dock') {
        const body = await readJsonBody(req);
        const dockAction = String(body.action || 'show').toLowerCase();
        const dockState = await this._syncCompanionDock(dockAction, {
          host: body.host,
          side: body.side,
          alwaysVisible: typeof body.alwaysVisible === 'boolean' ? body.alwaysVisible : undefined,
          collapsed: typeof body.collapsed === 'boolean' ? body.collapsed : undefined,
          resetPosition: Boolean(body.resetPosition)
        });
        const syncedHostStatus =
          dockAction === 'show' && body.host
            ? this._syncPrimaryHostFromDock(body.host, { allowAuto: false })
            : null;
        const hostStatus = syncedHostStatus || this.hostRouter.getStatus({ forceRefresh: true });
        const connectors = listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' });
        sendJson(res, 200, { ok: true, companionDock: dockState, hostStatus, connectors }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/hosts/status') {
        const forceRefresh = parsedUrl.searchParams.get('refresh') === '1';
        const status = this.hostRouter.getStatus({ forceRefresh, probeVersion: forceRefresh });
        sendJson(res, 200, status, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/hosts/select') {
        const body = await readJsonBody(req);
        const status = this.hostRouter.setPreferredHost(body.host || 'auto');
        if (status.activeHost && !status.supportsAudioInput) {
          try { voiceEngine.warmupLocalWorker(); } catch (_e) {}
        }
        this._syncDockHostFromPrimary(status.preferredHost);
        const companionDock = await this._syncCompanionDock('update', { host: this._companionDockState.host });
        const connectors = listHostConnectorStatuses({ pairedHost: this._companionDockState?.host || 'auto' });
        sendJson(res, 200, { ...status, companionDock, connectors }, corsHeaders);
        return;
      }

      if (method === 'GET' && pathname === '/api/voice/devices') {
        const refresh = parsedUrl.searchParams.get('refresh') === '1';
        const result=await voiceEngine.voiceProcess('devices', { refresh }).promise;
        sendJson(res,200,{ok:true,devices:result.devices,engine:voiceEngine.getVoiceEngineStatus()},corsHeaders);return;
      }
      if (method === 'GET' && pathname === '/api/voice/diagnostics') {
        const hostStatus = this.hostRouter.getStatus();
        const voiceStatus = voiceEngine.getVoiceEngineStatus();
        sendJson(res,200,{
          ok:true,
          version:VERSION,
          voicePipelineRevision:'2026-12-29-zero-key-v4',
          activeHost:hostStatus.activeHost,
          activeHostLabel:hostStatus.activeHostLabel,
          preferredHost:hostStatus.preferredHost,
          dockedHost:hostStatus.dockedHost||null,
          dockedHostRaw:hostStatus.dockedHostRaw||null,
          routingSource:hostStatus.routingSource||'none',
          unavailableTargetHost:hostStatus.unavailableTargetHost||null,
          unavailableReason:hostStatus.unavailableReason||null,
          supportsAudioInput:hostStatus.supportsAudioInput,
          zeroApiKeyReady:hostStatus.zeroApiKeyReady,
          hosts:hostStatus.hosts,
          realtimeCloudSttAvailable:Boolean(
            !hostStatus.zeroApiKeyReady &&
            ((process.env.DI_DIVE_STT_PROVIDER==='openai'&&process.env.OPENAI_API_KEY&&isProviderAvailable('openai_realtime'))||
            ((process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY)&&isGeminiApiAvailable()))
          ),
          providerHealth:getAllProviderHealth(),
          voiceEngine:voiceStatus,
          captureState:voiceStatus.captureState,
          voiceCapabilityProfile: typeof voiceEngine.getVoiceCapabilityProfile === 'function'
            ? voiceEngine.getVoiceCapabilityProfile({ hostStatus })
            : null,
          firstFrameReceived:Boolean(voiceStatus.firstFrameReceived),
          nativeVoiceAvailable:Boolean(voiceStatus.nativeVoiceAvailable),
          voiceStates:voiceEngine.VOICE_STATES,
          voiceDiagnostics:{
            captureState:voiceStatus.captureState,
          voiceCapabilityProfile: typeof voiceEngine.getVoiceCapabilityProfile === 'function'
            ? voiceEngine.getVoiceCapabilityProfile({ hostStatus })
            : null,
            firstFrameReceived:Boolean(voiceStatus.firstFrameReceived),
            nativeVoiceAvailable:Boolean(voiceStatus.nativeVoiceAvailable),
            localModelReady:Boolean(voiceStatus.localModelReady),
            captureWorkerRunning:Boolean(voiceStatus.captureWorkerRunning),
            captureWorkerWarm:Boolean(voiceStatus.captureWorkerWarm),
            workerRunning:Boolean(voiceStatus.workerRunning),
            workerWarm:Boolean(voiceStatus.workerWarm),
            lastWorkerError:voiceStatus.lastWorkerError||null,
            lastCaptureError:voiceStatus.lastCaptureError||null,
            lastAudioDiagnostics:this._lastAudioDiagnostics
          },
          lastAudioDiagnostics:this._lastAudioDiagnostics,
          antigravity:this._getAntigravityStatus(),
          pinnedConversationId:this._antigravityConversationId||null,
          events:this._pipelineEvents.slice(-120)
        },corsHeaders);return;
      }
      if (method === 'POST' && pathname === '/api/voice/warmup') {
        const warm=voiceEngine.warmupLocalWorker();
        sendJson(res,200,{...warm,engine:voiceEngine.getVoiceEngineStatus()},corsHeaders);return;
      }
      if (method === 'POST' && pathname === '/api/voice/native/finish') {
        this._nativeVoiceCapture?.finish();
        sendJson(res,200,{ok:true},corsHeaders);
        return;
      }
      if (method === 'POST' && pathname === '/api/voice/native/command') {
        const body = await readJsonBody(req);
        this._loadSafetyStateFromDisk();
        const correlationId = String(body.correlationId || body.commandId || ('vc_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex')));
        const tStart = Date.now();
        const trace = (event, data = {}) => this._recordPipelineEvent(correlationId, event, { durationMs: Date.now() - tStart, ...data });
        trace('MIC_ACTIVATION_REQUESTED', { component: 'hub', result: 'ok', provider: body.device || 'auto' });
        if (this._isDuplicateCommandId(body.commandId)) {
          trace('TASK_CANCELLED', { component: 'hub', result: 'duplicate_suppressed' });
          sendJson(res,200,{ok:false,duplicate:true,correlationId,summary:'Duplicate command suppressed.'},corsHeaders);return;
        }
        if (this._activeRunAbort || this.paused || this.killSwitchLatched) {
          trace('TASK_CANCELLED', { component: 'hub', result: 'blocked_or_busy' });
          sendJson(res,409,{ok:false,correlationId,error:'Voice blocked by safety state or active task.'},corsHeaders);return;
        }
        const runCtrl = new AbortController();
        this._activeRunAbort = runCtrl;
        const onClose=()=>{if(!res.writableEnded)runCtrl.abort(new Error('Voice client disconnected'));};
        res.on('close',onClose);
        let live=null;
        let firstFrameLogged=false;
        let firstPartialLogged=false;
        const effectiveVoiceInput =
          body.voiceInput && typeof body.voiceInput === 'object'
            ? { explicit: body.voiceInput.explicit !== false, source: body.voiceInput.source || 'hud_mic', ...body.voiceInput }
            : { explicit: true, source: 'hud_mic' };
        const hostDetail = this.hostRouter.resolveActiveHostDetail({ requestedHost: body.host || null });
        const activeLocalHost = hostDetail.host;
        const hasLocalHost = Boolean(activeLocalHost && activeLocalHost.ready);
        if (!hasLocalHost && hostDetail.targetHost && /unavailable|unsupported/i.test(String(hostDetail.routingSource || ''))) {
          const reasonText = hostDetail.unavailableReason || `Selected primary AI host "${hostDetail.targetHost}" is not ready.`;
          trace('TASK_FAILED', { component: 'host_router', provider: hostDetail.targetHost, result: hostDetail.routingSource, error: reasonText });
          res.removeListener('close', onClose);
          if (this._activeRunAbort === runCtrl) this._activeRunAbort = null;
          sendJson(res, 200, {
            ok: false,
            hostUnavailable: true,
            correlationId,
            activeHost: null,
            targetHost: hostDetail.targetHost,
            routingSource: hostDetail.routingSource,
            summary: reasonText,
            replyText: reasonText
          }, corsHeaders);
          return;
        }
        const key = hasLocalHost ? '' : String(body.apiKey||process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY||'').trim();
        const openAI = hasLocalHost ? '' : (process.env.DI_DIVE_STT_PROVIDER==='openai'&&process.env.OPENAI_API_KEY);
        const device=String(body.device??'auto');
        const emit=(stage,extra={})=>this.emitActivity({type:'native_voice',correlationId,stage,...extra});
        try {
          if(!/^(?:auto|[0-9]{1,4})$/.test(device))throw new Error('Invalid microphone device.');
          if(!hasLocalHost && !(key&&isGeminiApiAvailable()) && !openAI && !voiceEngine.localModelReady()){
            trace('TASK_FAILED', { component: 'hub', result: 'no_provider' });
            sendJson(res,200,{ok:false,correlationId,voiceUnavailable:true,summary:'No connected local AI Host Agent, local speech model, or opt-in speech provider.'},corsHeaders);return;
          }
          // NEVER open external paid API WebSockets when a local AI Host Agent is connected!
          if(!hasLocalHost && (openAI||(key&&isGeminiApiAvailable()))){
            try{
              const provider=openAI?createOpenAIRealtimeTranscriber:createLiveTranscriber;
              live=provider({apiKey:openAI||key,signal:runCtrl.signal,onEvent:e=>{
                if(e.type==='interim'&&!firstPartialLogged){firstPartialLogged=true;trace('PARTIAL_TRANSCRIPT_RECEIVED',{component:'stt',provider:openAI?'openai_realtime':'gemini_live',result:'ok'});}
                emit(e.type,{narration:e.type==='provider_ready'?(openAI?'OpenAI Realtime connected':'Gemini Live connected'):e.message||'',transcript:e.text||''});
              }});
            }catch(err){trace('TASK_FAILED',{component:'stt',provider:openAI?'openai_realtime':'gemini_live',result:'connect_failed',error:err?.message});emit('provider_error',{narration:'Realtime speech provider could not start'});}
          }
          const capture=voiceEngine.voiceProcess('capture',{device,streamRate:openAI?24000:16000,signal:runCtrl.signal,onEvent:e=>{
            if(e.type==='audio_chunk'){
              if(!firstFrameLogged){firstFrameLogged=true;trace('AUDIO_FRAME_RECEIVED',{component:'audio',result:'ok'});}
              live?.write(e.audioBase64);return;
            }
            if(e.type==='listening'){
              const startElapsed = Date.now() - tStart;
              trace('MIC_DEVICE_SELECTED',{component:'audio',provider:e.device,result:'ok',durationMs:startElapsed});
              trace('AUDIO_CAPTURE_STARTED',{component:'audio',provider:e.api,result:'ok',durationMs:startElapsed});
              this._lastAudioDiagnostics={device:e.device,selectedDevice:e.selectedDevice||e.device,actualDevice:e.actualDevice||e.device,deviceId:e.deviceId,api:e.api,sampleRate:e.sampleRate,captureStartLatencyMs:startElapsed,fallbackUsed:Boolean(e.fallbackUsed),updatedAt:new Date().toISOString()};
            }
            if(e.type==='speech'){trace('SPEECH_DETECTED',{component:'vad',result:'ok'});}
            if(e.type==='level'){
              this._lastAudioDiagnostics={...(this._lastAudioDiagnostics||{}),rms:e.rms,db:e.db,peak:e.peak,noiseFloor:e.noiseFloor,clippingPct:e.clippingPct,speechProb:e.speechProb,frames:e.frames,dropped:e.dropped,gain:e.gain,updatedAt:new Date().toISOString()};
              emit('level',{db:e.db,rms:e.rms,peak:e.peak,noiseFloor:e.noiseFloor,clippingPct:e.clippingPct,speechProb:e.speechProb,frames:e.frames,dropped:e.dropped,gain:e.gain});return;
            }
            emit(e.type,{narration:e.type==='speech'?'Speech detected':e.type==='listening'?'Listening: '+e.device+' ('+e.api+')':e.message||'',device:e.device});
          }});
          this._nativeVoiceCapture=capture;
          const clip=await capture.promise;
          this._nativeVoiceCapture=null;
          const tCaptureCompleted = Date.now();
          runCtrl.signal.throwIfAborted();
          if(clip.type==='incomplete_audio'){trace('TASK_FAILED',{component:'audio',result:'incomplete_audio',error:clip.message});sendJson(res,200,{ok:false,correlationId,ignored:true,summary:clip.message||'Incomplete audio. No command executed.'},corsHeaders);return;}
          if(clip.type==='no_speech'){
            trace('TASK_CANCELLED',{component:'vad',result:'no_speech',provider:clip.device});
            sendJson(res,200,{ok:false,correlationId,ignored:true,summary:'No speech detected. Check microphone selection and input meter.',device:clip.device,peak:clip.peak},corsHeaders);return;
          }
          trace('AUDIO_CAPTURE_COMPLETED',{component:'audio',provider:clip.device||'wasapi',result:'ok',durationMs:tCaptureCompleted - tStart});

          // ZERO-KEY HOST-FIRST EXECUTION: Route directly to connected Local AI Host Agent!
          if(hasLocalHost){
            voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.EXECUTING, { firstFrameReceived: true });
            emit('transcribing',{narration:`Routing directly to ${activeLocalHost.label}...`});
            const result=await runVoiceAudioCommand(this,{
              audioBase64:clip.audioBase64,
              mimeType:'audio/wav',
              voiceInput:effectiveVoiceInput,
              host:activeLocalHost.id,
              lang:body.languageHint||'auto',
              model:body.model,
              signal:runCtrl.signal,
              correlationId,
              captureCompletedAt:tCaptureCompleted,
              issuedAt:body.issuedAt,
              issuedAtMs:body.issuedAtMs,
              clientTimestampMs:body.clientTimestampMs,
              expiresAtMs:body.expiresAtMs,
              ttlMs:body.ttlMs,
              deadline:body.deadline
            });
            voiceEngine.setCaptureState?.(result?.ok ? voiceEngine.VOICE_STATES.COMPLETED : voiceEngine.VOICE_STATES.FAILED, { firstFrameReceived: true });
            sendJson(res,200,{...result,routingSource:hostDetail.routingSource,correlationId},corsHeaders);
            return;
          }

          // Last-resort fallback ONLY when zero local AI hosts are ready
          voiceEngine.setCaptureState?.(voiceEngine.VOICE_STATES.TRANSCRIBING, { firstFrameReceived: true });
          emit('transcribing',{narration:'Finalizing speech'});
          trace('TRANSCRIPTION_STARTED',{component:'stt',result:'ok'});
          let trans=null;
          let lastError='';
          if(live){
            try{trans=await live.finish();if(!String(trans?.transcript||'').trim())trans=null;}catch(e){lastError=e.message;}
          }
          runCtrl.signal.throwIfAborted();
          if(!trans&&voiceEngine.localModelReady()){
            try{
              const local=await voiceEngine.voiceProcess('transcribe',{audioBase64:clip.audioBase64,signal:runCtrl.signal,languageHint:body.languageHint||'auto'}).promise;
              if(local?.lowQuality){
                lastError='Local model rejected uncertain/repetitive output ('+(local.reason||'low_confidence')+')';
                recordProviderError('local_whisper',new Error(lastError));
              }else if(String(local?.transcript||'').trim()){
                recordProviderSuccess('local_whisper');
                trans={...local,engine:'local_whisper'};
              }
            }catch(e){lastError='Local transcription failed';recordProviderError('local_whisper',e);}
          }
          if(!trans&&openAI){
            try{trans=await transcribeOpenAI({audioBase64:clip.audioBase64,apiKey:openAI,signal:runCtrl.signal});if(!String(trans?.transcript||'').trim())trans=null;}
            catch(e){lastError='OpenAI transcription unavailable';}
          }
          if(!trans&&key&&!openAI&&isGeminiApiAvailable()){
            try{const result=await transcribeAudioAutoLang({audioBase64:clip.audioBase64,mimeType:'audio/wav',apiKey:key,signal:runCtrl.signal});trans={...result,engine:'gemini_audio_rest'};recordProviderSuccess('gemini_rest');}
            catch(e){lastError='Gemini streaming and REST transcription unavailable';recordProviderError('gemini_rest',e);}
          }
          runCtrl.signal.throwIfAborted();
          if(!trans){trace('TASK_FAILED',{component:'stt',result:'unavailable',error:lastError});sendJson(res,200,{ok:false,correlationId,voiceUnavailable:true,summary:lastError||'Speech provider unavailable.'},corsHeaders);return;}
          const transcript=String(trans.transcript||'').trim();
          if(!transcript){trace('TASK_CANCELLED',{component:'stt',result:'empty_transcript'});sendJson(res,200,{ok:false,correlationId,ignored:true,summary:'Speech provider returned no intelligible command.',voiceEngine:trans.engine},corsHeaders);return;}
          trace('FINAL_TRANSCRIPT_RECEIVED',{component:'stt',provider:trans.engine,result:'ok'});
          emit('command',{narration:'Command received',transcript});
          trace('COMMAND_DISPATCHED',{component:'agent_runner',provider:trans.engine,result:'ok'});
          const result=await runNaturalCommand(this,{prompt:transcript,voiceInput:effectiveVoiceInput,apiKey:body.apiKey,model:body.model,lang:trans.bcp47||'auto',signal:runCtrl.signal,correlationId,issuedAt:body.issuedAt,issuedAtMs:body.issuedAtMs,clientTimestampMs:body.clientTimestampMs,expiresAtMs:body.expiresAtMs,ttlMs:body.ttlMs,deadline:body.deadline});
          trace('INTENT_RESOLVED',{component:'agent_runner',result:result.intent||'agent'});
          trace(result.ok?'TASK_COMPLETED':'TASK_FAILED',{component:'hub',provider:trans.engine,result:result.ok?'ok':'failed',error:result.error||undefined});
          sendJson(res,200,{...result,correlationId,transcript,voiceEngine:trans.engine,bcp47:trans.bcp47},corsHeaders);
        } finally {
          live?.cancel();
          res.removeListener('close',onClose);
          this._nativeVoiceCapture=null;
          if(this._activeRunAbort===runCtrl)this._activeRunAbort=null;
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/voice/command') {
        const body = await readJsonBody(req);
        if (this._isDuplicateCommandId(body.commandId)) {
          sendJson(res, 200, { ok: false, duplicate: true, summary: 'Duplicate command suppressed.' }, corsHeaders);
          return;
        }
        const correlationId = String(body.correlationId || body.commandId || ('vc_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex')));
        const tCaptureDone = Date.now();
        if (body.clientCaptureTimings && typeof body.clientCaptureTimings === 'object') {
          const startMs = Math.max(0, Math.round(Number(body.clientCaptureTimings.activationToStartMs) || 0));
          const totalCapMs = Math.max(startMs, Math.round(Number(body.clientCaptureTimings.totalCaptureMs) || startMs));
          this._recordPipelineEvent(correlationId, 'MIC_ACTIVATION_REQUESTED', { component: 'hud_mic', provider: body.clientCaptureTimings.device || 'browser_fast_capture', result: 'ok', durationMs: 0 });
          this._recordPipelineEvent(correlationId, 'AUDIO_CAPTURE_STARTED', { component: 'hud_mic', provider: 'webaudio_mediarecorder', result: 'ok', durationMs: startMs });
          this._recordPipelineEvent(correlationId, 'AUDIO_CAPTURE_COMPLETED', { component: 'hud_mic', provider: 'webaudio_mediarecorder', result: 'ok', durationMs: totalCapMs });
        } else {
          this._recordPipelineEvent(correlationId, 'AUDIO_CAPTURE_COMPLETED', { component: 'hub', provider: 'direct_audio_clip', result: 'ok', durationMs: 0 });
        }
        const runCtrl = typeof AbortController === 'function' ? new AbortController() : null;
        if (this._activeRunAbort) {
          sendJson(res,409,{ok:false,error:'Task in progress / কাজ চলছে'},corsHeaders);
          return;
        }
        this._activeRunAbort = runCtrl;
        try {
          const result = await runVoiceAudioCommand(this, {
            audioBase64: body.audioBase64,
            voiceInput: body.voiceInput,
            mimeType: body.mimeType,
            host: body.host || null,
            apiKey: body.apiKey,
            model: body.model,
            lang: body.lang,
            correlationId,
            captureCompletedAt: tCaptureDone,
            issuedAt: body.issuedAt,
            issuedAtMs: body.issuedAtMs,
            clientTimestampMs: body.clientTimestampMs,
            expiresAtMs: body.expiresAtMs,
            ttlMs: body.ttlMs,
            deadline: body.deadline,
            signal: runCtrl ? runCtrl.signal : undefined
          });
          sendJson(res, 200, { ...result, correlationId }, corsHeaders);
        } finally {
          if (this._activeRunAbort === runCtrl) {
            this._activeRunAbort = null;
          }
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/swarm/run') {
        const body = await readJsonBody(req);
        const goal = String(body.goal || body.prompt || '').trim();
        const tasks = Array.isArray(body.tasks) ? body.tasks : null;
        if (!goal && (!tasks || tasks.length === 0)) {
          sendJson(res, 400, { ok: false, error: 'Missing "goal" or "tasks" array for Swarm run.' }, corsHeaders);
          return;
        }
        const runCtrl = typeof AbortController === 'function' ? new AbortController() : null;
        if (this._activeRunAbort) {
          sendJson(res,409,{ok:false,error:'Task in progress / কাজ চলছে'},corsHeaders);
          return;
        }
        this._activeRunAbort = runCtrl;
        try {
          const result = await runSwarmOrchestration(this, {
            goal,
            tasks,
            concurrency: body.concurrency,
            model: body.model,
            apiKey: body.apiKey,
            lang: body.lang,
            signal: runCtrl ? runCtrl.signal : undefined
          });
          sendJson(res, 200, result, corsHeaders);
        } finally {
          if (this._activeRunAbort === runCtrl) {
            this._activeRunAbort = null;
          }
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/agent/queue') {
        sendJson(res, 200, { ok: true, ...(this._taskPlanner ? this._taskPlanner.getSnapshot() : { busy: Boolean(this._activeRunAbort), queueDepth: 0, queuedTasks: [] }) }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/agent/enqueue') {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || '').trim();
        if (!prompt) {
          sendJson(res, 400, { ok: false, error: 'Missing "prompt" parameter.' }, corsHeaders);
          return;
        }
        if (this._isDuplicateCommandId(body.commandId)) {
          sendJson(res, 200, { ok: false, duplicate: true, summary: 'Duplicate command suppressed.' }, corsHeaders);
          return;
        }
        const correlationId = String(body.correlationId || body.commandId || ('cmd_' + Date.now().toString(36)));
        const awaitCompletion = body.awaitCompletion === true;
        const outcome = await this._taskPlanner.submit(
          { ...body, prompt, correlationId },
          { awaitCompletion }
        );
        sendJson(res, 200, { ...outcome, correlationId }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/agent/cancel') {
        const hadActive = this._abortActiveRun('Cancelled active task by user.', { notifyAntigravity: true });
        sendJson(res, 200, { ok: true, cancelled: hadActive }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/agent/run') {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || '').trim();
        if (!prompt) {
          sendJson(res, 400, { ok: false, error: 'Missing "prompt" parameter.' }, corsHeaders);
          return;
        }
        if (this._isDuplicateCommandId(body.commandId)) {
          sendJson(res, 200, { ok: false, duplicate: true, summary: 'Duplicate command suppressed.' }, corsHeaders);
          return;
        }
        const correlationId = String(body.correlationId || body.commandId || ('cmd_' + Date.now().toString(36)));
        this._recordPipelineEvent(correlationId, 'COMMAND_DISPATCHED', { component: 'hub', result: 'ok' });
        const runCtrl = typeof AbortController === 'function' ? new AbortController() : null;
        if (this._activeRunAbort) {
          if (body.queueIfBusy === true && this._taskPlanner) {
            const outcome = await this._taskPlanner.submit(
              { ...body, prompt, correlationId },
              { awaitCompletion: body.awaitCompletion !== false }
            );
            sendJson(res, 200, { ...outcome, correlationId }, corsHeaders);
            return;
          }
          sendJson(res,409,{ok:false,error:'Task in progress / কাজ চলছে'},corsHeaders);
          return;
        }
        if (body.queueIfBusy === true && this._taskPlanner) {
          const outcome = await this._taskPlanner.submit(
            { ...body, prompt, correlationId },
            { awaitCompletion: body.awaitCompletion !== false }
          );
          sendJson(res, 200, { ...outcome, correlationId }, corsHeaders);
          return;
        }
        const result = await this._executeSingleAgentRun({ ...body, prompt, correlationId, _runCtrl: runCtrl });
        sendJson(res, 200, { ...result, correlationId }, corsHeaders);
        return;
      }

      if (method === 'POST' && pathname === '/api/demo/run') {
        const body = await readJsonBody(req);
        const result = await runGuidedDemo(this, {
          openNotepad: body.openNotepad !== false,
          lang: body.lang
        });
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` }, corsHeaders);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: redactSecrets(err?.message || String(err)) }, corsHeaders);
    }
  }

  async _executeSingleAgentRun(body = {}) {
    const correlationId = String(body.correlationId || body.commandId || ('cmd_' + Date.now().toString(36)));
    const runCtrl = body._runCtrl || (typeof AbortController === 'function' ? new AbortController() : null);
    this._activeRunAbort = runCtrl;
    try {
      const result = await runNaturalCommand(this, {
        prompt: String(body.prompt || '').trim(),
        voiceInput: body.voiceInput,
        host: body.host || null,
        explicitApproval: body.explicitApproval === true,
        diagnosticEvidence: body.diagnosticEvidence || null,
        model: body.model,
        maxSteps: body.maxSteps,
        apiKey: body.apiKey,
        lang: body.lang,
        correlationId,
        issuedAt: body.issuedAt,
        issuedAtMs: body.issuedAtMs,
        clientTimestampMs: body.clientTimestampMs,
        expiresAtMs: body.expiresAtMs,
        ttlMs: body.ttlMs,
        deadline: body.deadline,
        signal: runCtrl ? runCtrl.signal : undefined
      });
      this._recordPipelineEvent(correlationId, result.ok ? 'TASK_COMPLETED' : 'TASK_FAILED', {
        component: 'hub',
        result: result.ok ? 'ok' : 'failed',
        durationMs: result.durationMs
      });
      return result;
    } finally {
      if (this._activeRunAbort === runCtrl) {
        this._activeRunAbort = null;
      }
    }
  }

  async start({ startHttp = true, startNative = true } = {}) {
    if (startHttp && !this._server) {
      this._server = http.createServer((req, res) => {
        this._handleHttpRequest(req, res).catch((err) => {
          if (!res.headersSent) {
            sendJson(res, 500, { ok: false, error: redactSecrets(err?.message || String(err)) });
          }
        });
      });

      await new Promise((resolve, reject) => {
        const onErr = (err) => {
          this._server?.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          this._server?.off('error', onErr);
          const addr = this._server.address();
          if (addr && typeof addr === 'object') {
            this.port = addr.port;
          }
          resolve();
        };
        this._server.once('error', onErr);
        this._server.once('listening', onListening);
        this._server.listen(this._requestedPort, this.host);
      });
    }

    if (startNative && (process.platform === 'win32' || process.platform === 'darwin') && this.native && typeof this.native.start === 'function') {
      await this.native.start();
    }

    // Real desktop hub boot: pre-warm WASAPI+VAD capture daemon, auto-attach Skydive companion dock, and check quota
    if (startHttp && startNative) {
      this._bootWarmupAndQuotaCheck();
      if (this._companionDockState && this._companionDockState.enabled && getDiDiveEnv('DOCK', { fallback: '1' }) !== '0') {
        this._syncCompanionDock('show', {
          host: this._companionDockState.host || 'auto',
          side: this._companionDockState.side || 'right'
        }).catch(() => {});
      }
    }

    return {
      host: this.host,
      port: this.port,
      url: this.url,
      hudUrl: this.hudUrl
    };
  }

  _bootWarmupAndQuotaCheck() {
    try { voiceEngine.warmupCaptureWorker(); } catch (_e) {}
    try { voiceEngine.warmupLocalWorker(); } catch (_e) {}
    // Refresh Chrome Federation cache asynchronously so single-pass host turns have 0ms browser context
    probeChromeHubs()
      .then((hubs) => { this._chromeProbeCache = { ts: Date.now(), hubs: Array.isArray(hubs) ? hubs : (hubs?.hubs || []) }; })
      .catch(() => {});

    const activeLocalHost = this.hostRouter ? this.hostRouter.resolveActiveHost() : null;
    if (activeLocalHost && activeLocalHost.ready) {
      // ZERO external API calls at boot when a local AI Host Agent is connected!
      return;
    }

    const key = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
    if (!key || !isGeminiApiAvailable() || typeof globalThis.fetch !== 'function') return;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    timer?.unref?.();
    globalThis.fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'ok' }] }], generationConfig: { maxOutputTokens: 1 } }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(async (r) => {
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        markGeminiApiQuotaBlocked(`${r.status} ${txt}`);
      } else {
        recordProviderSuccess('gemini_rest');
      }
    }).catch(() => {}).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  async stop() {
    voiceEngine.stopLocalWorker();
    for (const client of Array.from(this._eventClients)) {
      this._removeEventClient(client);
    }

    try {
      this.telemetry.flushSync();
    } catch (_e) {}

    if (this.native && typeof this.native.stop === 'function') {
      try {
        await this.native.stop();
      } catch (_e) {}
    }

    if (this._server) {
      const srv = this._server;
      this._server = null;
      await new Promise((resolve) => {
        srv.close(() => resolve());
        if (typeof srv.closeAllConnections === 'function') {
          srv.closeAllConnections();
        }
      });
    }
  }
}

module.exports = {
  DiDriveHub,
  DEFAULT_INSTRUCTIONS
};

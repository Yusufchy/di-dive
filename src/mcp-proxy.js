'use strict';

/**
 * DI Dive — Authenticated Loopback Shared-Hub MCP Proxy (`src/mcp-proxy.js`).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Prevents multi-client split-brain and duplicate `di-dive-native.exe` daemons when
 * multiple MCP clients (Claude Code, Antigravity, DeepSeek, Codex, VS Code, Windsurf)
 * connect simultaneously over stdio:
 *   - Discovers a compatible running local DI Dive Hub on `127.0.0.1:<port>` via `/health`.
 *   - Reads the existing Bearer token STRICTLY READ-ONLY (`readHubTokenReadOnly`) — NEVER generates new credentials.
 *   - Forwards `tools/call` and `resources/read` over Bearer-authenticated loopback `POST /mcp`.
 *   - Enforces any stricter client-side `DI_DIVE_AUTONOMY_MODE` (`read_only` / `ask`) BEFORE forwarding,
 *     so a restricted client can never escalate privileges through a shared `auto` hub.
 *   - Fails closed on HTTP 401/403 authentication errors (never silently bypasses auth).
 */

const {
  HUB_HOST,
  HUB_PORT,
  STATE_DIR,
  SERVICE_NAME,
  isKnownServiceName,
  getDiDiveEnv,
  readPackageVersion,
  readHubTokenReadOnly
} = require('./config');
const { normalizeParams, validateToolArgs } = require('./tools');
const {
  AUTONOMY_MODES,
  VALID_AUTONOMY_MODES,
  normalizeAutonomyModeFailClosed,
  checkActionRisk
} = require('./security');

const DEFAULT_PROBE_TIMEOUT_MS = 700;
const DEFAULT_FORWARD_TIMEOUT_MS = 120000;
const APPROVAL_GRANT_TTL_MS = 60000;

function normalizeClientAutonomyMode(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  // Fail closed when an explicit but unrecognized/malformed mode is provided (never drop to hub 'auto').
  return normalizeAutonomyModeFailClosed(raw, AUTONOMY_MODES.READ_ONLY);
}

async function probeCompatibleSharedHub({
  host = HUB_HOST,
  port = HUB_PORT,
  stateDir = STATE_DIR,
  expectedVersion = null,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
} = {}) {
  const resolvedHost = host || HUB_HOST;
  const resolvedPort = Number(port) || HUB_PORT;
  const localVersion = String(expectedVersion || readPackageVersion()).trim();

  if (typeof fetchImpl !== 'function') {
    return { eligible: false, reason: 'fetch_unavailable', running: false, compatible: false, tokenPresent: false };
  }

  const token = readHubTokenReadOnly(stateDir);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(150, Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS));
  timer.unref?.();

  try {
    const resp = await fetchImpl(`http://${resolvedHost}:${resolvedPort}/health`, {
      method: 'GET',
      signal: ctrl.signal,
      headers: { Accept: 'application/json', Connection: 'close' }
    });
    if (!resp || !resp.ok) {
      try { await resp?.body?.cancel?.(); } catch (_e) {}
      return { eligible: false, reason: 'hub_offline', running: false, compatible: false, tokenPresent: Boolean(token) };
    }
    const health = await resp.json();
    if (!health || !health.ok || !isKnownServiceName(health.service)) {
      return { eligible: false, reason: 'not_didive_service', running: false, compatible: false, tokenPresent: Boolean(token) };
    }
    const runningService = String(health.service || '').trim();
    const mixedServiceName = runningService !== SERVICE_NAME;
    const runningVersion = typeof health.version === 'string' ? health.version.trim() : null;
    const compatible = Boolean(
      !mixedServiceName &&
      runningVersion &&
      runningVersion === localVersion &&
      health.runtimeCompatible !== false &&
      health.restartRequired !== true
    );
    if (!compatible) {
      return {
        eligible: false,
        reason: 'version_mismatch',
        running: true,
        compatible: false,
        mixedServiceName,
        runningService,
        expectedService: SERVICE_NAME,
        runningVersion,
        expectedVersion: localVersion,
        tokenPresent: Boolean(token),
        health
      };
    }
    if (!token) {
      return {
        eligible: false,
        reason: 'missing_local_token',
        running: true,
        compatible: true,
        runningVersion,
        expectedVersion: localVersion,
        tokenPresent: false,
        health
      };
    }
    return {
      eligible: true,
      reason: 'ok',
      running: true,
      compatible: true,
      runningVersion,
      expectedVersion: localVersion,
      tokenPresent: true,
      url: `http://${resolvedHost}:${resolvedPort}`,
      health
    };
  } catch (_err) {
    return { eligible: false, reason: 'hub_unreachable', running: false, compatible: false, tokenPresent: Boolean(token) };
  } finally {
    clearTimeout(timer);
  }
}

function createSharedHubProxy({
  host = HUB_HOST,
  port = HUB_PORT,
  stateDir = STATE_DIR,
  expectedVersion = null,
  clientAutonomyMode = getDiDiveEnv('AUTONOMY_MODE', { fallback: null }),
  clientLabel = 'stdio-mcp',
  fetchImpl = globalThis.fetch
} = {}) {
  const resolvedHost = host || HUB_HOST;
  const resolvedPort = Number(port) || HUB_PORT;
  const strictMode = normalizeClientAutonomyMode(clientAutonomyMode);

  let attached = false;
  let hubUrl = `http://${resolvedHost}:${resolvedPort}`;
  let activeClientName = String(clientLabel || 'stdio-mcp').slice(0, 80);
  let lastProbe = null;
  // Private in-memory ledger of single-use genuine physical user approvals observed from hub desktop_request_confirm responses.
  // Never writable from model-supplied tool parameters.
  const verifiedApprovals = new Map();
  let approvalSeq = 0;

  function pruneExpiredApprovals(nowMs = Date.now()) {
    for (const [id, grant] of verifiedApprovals.entries()) {
      if (grant.consumed || nowMs > grant.expiresAtMs) {
        verifiedApprovals.delete(id);
      }
    }
  }

  function hasGenuineApproval(nowMs = Date.now()) {
    pruneExpiredApprovals(nowMs);
    return verifiedApprovals.size > 0;
  }

  function consumeGenuineApproval(nowMs = Date.now()) {
    pruneExpiredApprovals(nowMs);
    const firstKey = verifiedApprovals.keys().next().value;
    if (!firstKey) return null;
    const grant = verifiedApprovals.get(firstKey);
    verifiedApprovals.delete(firstKey);
    return grant;
  }

  function recordGenuineApprovalFromResponse(reqMsg, respPayload) {
    if (!reqMsg || reqMsg.method !== 'tools/call') return false;
    if (reqMsg.params?.name !== 'desktop_request_confirm') return false;
    if (reqMsg.params?.arguments?.dryRun === true) return false;
    const resObj = respPayload?.result;
    if (!resObj || resObj.isError === true) return false;

    let data = resObj.structuredContent;
    if (!data || typeof data !== 'object') {
      const txt = resObj.content?.[0]?.text;
      if (typeof txt === 'string' && txt.trim().startsWith('{')) {
        try { data = JSON.parse(txt); } catch (_e) { data = null; }
      }
    }
    if (!data || typeof data !== 'object') return false;
    // Require BOTH approved === true AND physicalInputVerified === true (synthetic clicks & denials never mint approval)
    if (data.ok === false || data.approved !== true || data.physicalInputVerified !== true) {
      return false;
    }

    const nowMs = Date.now();
    pruneExpiredApprovals(nowMs);
    approvalSeq += 1;
    const id = typeof data.approvalGrantId === 'string' && data.approvalGrantId
      ? data.approvalGrantId
      : `proxy_appr_${approvalSeq}_${nowMs}`;
    const parsedExp = typeof data.approvalExpiresAt === 'string' ? Date.parse(data.approvalExpiresAt) : NaN;
    const expiresAtMs = Number.isFinite(parsedExp) && parsedExp > nowMs
      ? Math.min(parsedExp, nowMs + APPROVAL_GRANT_TTL_MS)
      : nowMs + APPROVAL_GRANT_TTL_MS;
    verifiedApprovals.set(id, {
      id,
      issuedAtMs: nowMs,
      expiresAtMs,
      physicalInputVerified: true,
      consumed: false
    });
    return true;
  }

  function setClientInfo(info = {}) {
    const name = String(info?.name || '').trim();
    const ver = String(info?.version || '').trim();
    if (name) {
      activeClientName = ver ? `${name}/${ver}`.slice(0, 80) : name.slice(0, 80);
    }
  }

  async function probeAndAttach({ timeoutMs = DEFAULT_PROBE_TIMEOUT_MS } = {}) {
    const probe = await probeCompatibleSharedHub({
      host: resolvedHost,
      port: resolvedPort,
      stateDir,
      expectedVersion,
      timeoutMs,
      fetchImpl
    });
    lastProbe = probe;
    attached = Boolean(probe.eligible);
    if (probe.url) hubUrl = probe.url;
    return probe;
  }

  function detach() {
    attached = false;
  }

  function isAttached() {
    return attached;
  }

  function getStatus() {
    pruneExpiredApprovals();
    return {
      attached,
      hubUrl,
      clientName: activeClientName,
      strictClientAutonomyMode: strictMode,
      pendingGenuineApprovals: verifiedApprovals.size,
      lastProbe: lastProbe
        ? {
            eligible: lastProbe.eligible,
            reason: lastProbe.reason,
            running: lastProbe.running,
            compatible: lastProbe.compatible,
            runningVersion: lastProbe.runningVersion || null,
            tokenPresent: Boolean(lastProbe.tokenPresent)
          }
        : null
    };
  }

  /**
   * Enforces any stricter local client autonomy policy (read_only / ask) BEFORE
   * forwarding a `tools/call` request to a shared hub that may be in `auto` mode.
   *
   * Security invariant: In strict `ask` mode, model-supplied `confirmHighRisk: true`
   * is NEVER treated as user approval. Only a single-use genuine physical user approval
   * observed directly from the shared hub's `desktop_request_confirm` response
   * (`approved === true && physicalInputVerified === true && !dryRun`) unlocks one action.
   */
  function enforceLocalClientPolicy(msg, { consumeApproval = false } = {}) {
    if (!msg || msg.method !== 'tools/call') return null;
    const name = msg.params?.name;
    const rawArgs = msg.params?.arguments || {};
    if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Invalid arguments for "${name}": expected a JSON object.` }]
        }
      };
    }
    const prepared = normalizeParams(name, rawArgs);
    const validation = validateToolArgs(name, prepared);
    if (!validation.ok) {
      if (validation.unknownTool) {
        return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: validation.error } };
      }
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: 'text', text: validation.error }]
        }
      };
    }

    if (strictMode && strictMode !== 'auto') {
      // Never allow a restricted stdio client (read_only or ask) to escalate shared hub autonomy mode upward!
      if (name === 'desktop_safety') {
        const act = String(prepared.action || 'status').toLowerCase();
        const targetMode = String(prepared.mode || '').toLowerCase();
        if (strictMode === 'read_only' && act === 'set_mode' && targetMode !== 'read_only') {
          return {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: 'text', text: '[Safety Block] Client session is pinned to "read_only" mode and cannot escalate shared hub autonomy mode.' }]
            }
          };
        }
        if (strictMode === 'ask' && act === 'set_mode' && targetMode === 'auto') {
          return {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: 'text', text: '[Safety Block] Client session is pinned to "ask" mode and cannot escalate shared hub autonomy mode to "auto".' }]
            }
          };
        }
      }

      // First evaluate strictly WITHOUT trusting any model-supplied confirmHighRisk flag!
      const baseRisk = checkActionRisk(name, prepared, strictMode, {
        requireVerifiedApproval: true,
        verifiedUserApproval: false
      });

      if (!baseRisk.allowed) {
        // read_only blocks ALL writes unconditionally; hardBlocked sensitive paths can never be approved.
        if (strictMode === 'read_only' || baseRisk.hardBlocked) {
          return {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `[Safety Block] ${baseRisk.reason}` }]
            }
          };
        }

        // Strict ASK mode: require an unconsumed, unexpired genuine physical user approval observed via desktop_request_confirm!
        if (!hasGenuineApproval()) {
          return {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `[Safety Block] ${baseRisk.reason}` }]
            }
          };
        }

        const verifiedRisk = checkActionRisk(name, prepared, strictMode, {
          requireVerifiedApproval: true,
          verifiedUserApproval: true
        });
        if (!verifiedRisk.allowed) {
          return {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `[Safety Block] ${verifiedRisk.reason}` }]
            }
          };
        }

        if (consumeApproval) {
          consumeGenuineApproval();
        }
      }
    }
    return null;
  }

  /**
   * Forwards an MCP JSON-RPC request (`tools/call` or `resources/read`) over authenticated
   * loopback HTTP `POST /mcp` to the shared local hub.
   * Returns `{ forwarded: true, response }` or `{ forwarded: false, authFailed, reason, response }`.
   */
  async function forwardRequest(msg, { signal = null, timeoutMs = DEFAULT_FORWARD_TIMEOUT_MS } = {}) {
    if (!attached) {
      return { forwarded: false, authFailed: false, reason: 'not_attached' };
    }

    // Enforce stricter client-side autonomy policy locally (consuming single-use physical approval if used) before touching the shared hub
    const localBlock = enforceLocalClientPolicy(msg, { consumeApproval: true });
    if (localBlock) {
      return { forwarded: true, response: localBlock, blockedLocally: true };
    }

    const token = readHubTokenReadOnly(stateDir);
    if (!token) {
      attached = false;
      return {
        forwarded: false,
        authFailed: true,
        reason: 'missing_local_token',
        response: {
          jsonrpc: '2.0',
          id: msg?.id ?? null,
          error: {
            code: -32001,
            message: 'Shared DI Dive hub authentication failed: local Bearer token unavailable.'
          }
        }
      };
    }

    const reqTimeout = Math.max(
      2000,
      Math.min(180000, Number(msg?.params?.arguments?.timeoutMs) + 5000 || Number(timeoutMs) || DEFAULT_FORWARD_TIMEOUT_MS)
    );
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('Shared hub proxy request timed out')), reqTimeout);
    timer.unref?.();

    const onExternalAbort = () => ctrl.abort(signal?.reason || new Error('Cancelled by MCP client'));
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        return {
          forwarded: true,
          response: {
            jsonrpc: '2.0',
            id: msg?.id ?? null,
            result: { isError: true, content: [{ type: 'text', text: 'Request cancelled by MCP client.' }] }
          }
        };
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const resp = await fetchImpl(`${hubUrl}/mcp`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-DI-Dive-Client': activeClientName,
          Connection: 'close'
        },
        body: JSON.stringify(msg)
      });

      if (resp.status === 401 || resp.status === 403) {
        let errDetail = '';
        try {
          const errJson = await resp.json();
          errDetail = errJson?.error || '';
        } catch (_e) {}
        return {
          forwarded: false,
          authFailed: true,
          status: resp.status,
          reason: resp.status === 401 ? 'unauthorized' : 'forbidden',
          response: {
            jsonrpc: '2.0',
            id: msg?.id ?? null,
            error: {
              code: -32001,
              message: `Shared DI Dive hub rejected request (HTTP ${resp.status}): ${errDetail || 'Authentication/Origin guard failed.'}`
            }
          }
        };
      }

      if (!resp.ok) {
        let errText = '';
        try { errText = await resp.text(); } catch (_e) {}
        return {
          forwarded: true,
          response: {
            jsonrpc: '2.0',
            id: msg?.id ?? null,
            result: {
              isError: true,
              content: [{ type: 'text', text: `Shared DI Dive hub HTTP ${resp.status}: ${errText.slice(0, 300)}` }]
            }
          }
        };
      }

      const payload = await resp.json();
      recordGenuineApprovalFromResponse(msg, payload);
      return { forwarded: true, response: payload };
    } catch (err) {
      if (signal?.aborted) {
        return {
          forwarded: true,
          response: {
            jsonrpc: '2.0',
            id: msg?.id ?? null,
            result: { isError: true, content: [{ type: 'text', text: 'Request cancelled by MCP client.' }] }
          }
        };
      }
      // Shared hub became unreachable -> detach so caller can fall back cleanly
      attached = false;
      return {
        forwarded: false,
        authFailed: false,
        reason: err?.message || 'shared_hub_unreachable'
      };
    } finally {
      clearTimeout(timer);
      if (signal) {
        try { signal.removeEventListener('abort', onExternalAbort); } catch (_e) {}
      }
    }
  }

  return {
    probeAndAttach,
    detach,
    isAttached,
    setClientInfo,
    getStatus,
    enforceLocalClientPolicy,
    forwardRequest
  };
}

module.exports = {
  probeCompatibleSharedHub,
  createSharedHubProxy,
  normalizeClientAutonomyMode
};

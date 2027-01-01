'use strict';

const agHost = require('../antigravity-host');

const HOST_ID = 'antigravity';
const HOST_LABEL = 'Antigravity';
const CHROME_PORT = 17380;

function detect({ stateDir = null } = {}) {
  const info = agHost.detectAntigravity();
  const pinnedSessionId = stateDir ? agHost.loadPinnedConversationId(stateDir) : null;
  const ready = Boolean((info.running && info.languageServer) || info.agyExecutable);
  return {
    id: HOST_ID,
    label: HOST_LABEL,
    supportsAudioInput: true,
    zeroApiKey: true,
    chromePort: CHROME_PORT,
    installed: Boolean(info.installed),
    running: Boolean(info.running),
    ready,
    version: info.version || null,
    daemonPort: info.daemonPort || null,
    executable: info.languageServer || info.agyExecutable || null,
    agyExecutable: info.agyExecutable || null,
    pinnedSessionId
  };
}

async function dispatch({
  prompt,
  stateDir = null,
  conversationId = null,
  autonomyMode = null,
  allowDangerousSkipPermissions = false,
  model = null,
  onChunk = null,
  onDispatched = null,
  timeoutMs = 120000,
  signal = null,
  bridgeOverride = null
} = {}) {
  const bridge = bridgeOverride || agHost;
  const res = await bridge.sendToAntigravity({
    prompt,
    conversationId,
    stateDir,
    title: agHost.DEFAULT_ASSISTANT_TITLE,
    model,
    autonomyMode,
    allowDangerousSkipPermissions: allowDangerousSkipPermissions === true,
    onChunk,
    onDispatched,
    timeoutMs,
    signal
  });
  const rawOutput = typeof res?.output === 'string' ? res.output : '';
  const trimmedOutput = rawOutput.trim();
  const isVerified = Boolean(res?.ok && trimmedOutput.length > 0);
  const executionReceipt = res?.executionReceipt || {
    accepted: true,
    hostAcknowledged: Boolean(res),
    executionStarted: isVerified,
    actionCount: 0,
    verifiedActionCount: 0,
    status: isVerified ? 'verified' : 'unverified'
  };
  return {
    ok: isVerified,
    status: res?.status || (isVerified ? 'verified' : 'unverified'),
    outcome: res?.outcome || (isVerified ? 'verified' : 'unverified'),
    host: HOST_ID,
    hostLabel: HOST_LABEL,
    supportsAudioInput: true,
    output: rawOutput,
    ...(isVerified ? {} : { error: res?.error || 'Host exited without output or execution receipt.' }),
    conversationId: res?.conversationId || conversationId || null,
    executionReceipt
  };
}

function sendEmergencyStop({ stateDir = null, conversationId = null, reason = 'user_kill_switch', bridgeOverride = null } = {}) {
  const bridge = bridgeOverride || agHost;
  if (typeof bridge.sendEmergencyStopToAntigravity === 'function') {
    return bridge.sendEmergencyStopToAntigravity({ conversationId, stateDir, reason });
  }
  return false;
}

module.exports = {
  id: HOST_ID,
  label: HOST_LABEL,
  supportsAudioInput: true,
  chromePort: CHROME_PORT,
  detect,
  dispatch,
  sendEmergencyStop
};

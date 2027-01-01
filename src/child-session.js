/**
 * Windows Child Session (Picture-in-Picture) Prototype Manager for DI Dive.
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Architecture:
 *   Because a single interactive Windows desktop session owns exactly one hardware
 *   cursor and keyboard focus queue, true independent mouse & keyboard execution
 *   for arbitrary GUI apps uses Windows Child Sessions:
 *     - WTSIsChildSessionsEnabled / WTSEnableChildSessions / WTSGetChildSessionId (wtsapi32.dll)
 *     - RDP ActiveX host (`mstscax.dll` -> IMsRdpExtendedSettings["ConnectToChildSession"] = true)
 *       displayed inside a resizable Picture-in-Picture (PiP) WinForms window (the same
 *       OS mechanism used by UiPath PiP and Microsoft Power Automate).
 *
 * Documented Limits (explicit, never hidden):
 *   1. Cannot drive windows already open in the user's primary desktop session;
 *      agent apps must be launched inside the Child Session desktop.
 *   2. Requires Windows 10/11 Pro, Enterprise, or Education (not Home) with Remote
 *      Desktop Services (`TermService`) available and one-time Administrator activation
 *      of `WTSEnableChildSessions(true)`.
 *   3. Future native OS watch item: Microsoft Agent Workspace (Windows preview) once
 *      GA APIs become generally available.
 */

'use strict';

const CHILD_SESSION_LIMITS = Object.freeze([
  'Cannot control windows already open in the user primary desktop session; apps driven with an independent mouse/keyboard must run inside the Child Session.',
  'Requires Windows 10/11 Pro, Enterprise, or Education and one-time Administrator activation via WTSEnableChildSessions(true).',
  'Requires Remote Desktop Services (TermService) and mstscax.dll on the host.',
  'Future native alternative to monitor: Microsoft Agent Workspace (Windows preview).'
]);

async function getChildSessionStatus(nativeBridge, timeoutMs = 4000) {
  if (process.platform !== 'win32') {
    return {
      supported: false,
      platform: process.platform,
      enabled: false,
      pipActive: false,
      reason: 'Windows Child Sessions are only available on Windows 10/11 Pro/Enterprise.',
      limits: CHILD_SESSION_LIMITS
    };
  }
  if (!nativeBridge || typeof nativeBridge.call !== 'function' || !nativeBridge.isReady) {
    return {
      supported: true,
      platform: 'win32',
      nativeReady: false,
      enabled: null,
      pipActive: false,
      reason: 'Native Win64 engine is not running.',
      limits: CHILD_SESSION_LIMITS
    };
  }
  const res = await nativeBridge.call('child_session', { action: 'status' }, timeoutMs);
  return {
    ...res,
    platform: 'win32',
    limits: CHILD_SESSION_LIMITS,
    futureWatch: 'Microsoft Agent Workspace (preview)'
  };
}

async function launchChildSessionPip(nativeBridge, { width = 1280, height = 800, title = 'DI Dive · Child Session (PiP)' } = {}, timeoutMs = 8000) {
  if (!nativeBridge || !nativeBridge.isReady) {
    throw new Error('Native Win64 engine is required to launch Child-Session PiP.');
  }
  const res = await nativeBridge.call('child_session', { action: 'launch_pip', width, height, title }, timeoutMs);
  return {
    ...res,
    limits: CHILD_SESSION_LIMITS
  };
}

async function stopChildSessionPip(nativeBridge, timeoutMs = 4000) {
  if (!nativeBridge || !nativeBridge.isReady) {
    return { stopped: true, pipActive: false };
  }
  return nativeBridge.call('child_session', { action: 'stop_pip' }, timeoutMs);
}

module.exports = {
  CHILD_SESSION_LIMITS,
  getChildSessionStatus,
  launchChildSessionPip,
  stopChildSessionPip
};

'use strict';

/**
 * DI Dive Core Runtime Self-Healing & Recovery Engine (`src/self-healing.js`).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Implements the verified runtime healing loop for write actions:
 *   Perceive -> Resolve -> Hit-test -> Act -> Verify(postcondition)
 *     -> on failure: Classify -> Bounded Recover -> Verify again -> Record
 *
 * Grounded in:
 *   - VeriGUI (ACL 2026, 2026.acl-long.1335): action-effect verification (`verified: false` never succeeds)
 *   - VLAA-GUI (arXiv:2604.21375): explicit completeness verifier + (action, stateHash) loop breaker
 *   - CUA-Recovery (arXiv:2610.27645) & Learning from Failure (arXiv:2606.31270): structured failure taxonomy & local memory
 *   - CUA-Skill (arXiv:2601.21123) & Healenium/Playwright/Keysight: 8-attribute fingerprints with ambiguity rejection
 *
 * Hard Safety Limits (non-negotiable):
 *   1. ZERO retry, ZERO auto-resume on sensitive windows (password/payment/UAC), pause, kill switch, or safety blocks.
 *   2. ZERO duplicate execution of non-idempotent actions (send, submit, pay, delete, publish) if effect is uncertain.
 *   3. Strict retry budget (default maxAttempts=3, maxHealingMs=6000) and (action, stateHash) loop breaker.
 *   4. Healing NEVER weakens pre-click hit-testing or widens permissions/autonomy mode.
 *   5. Local healing memory stores ZERO typed text, clipboard contents, screenshots, or PII.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { checkWindowSafety } = require('./security');

const FAILURE_CLASSES = Object.freeze({
  TARGET_GONE: 'TARGET_GONE',
  TARGET_MISMATCH: 'TARGET_MISMATCH',
  CAPTURE_STALE: 'CAPTURE_STALE',
  NO_EFFECT: 'NO_EFFECT',
  WRONG_WINDOW: 'WRONG_WINDOW',
  NO_BACKGROUND_PATH: 'NO_BACKGROUND_PATH',
  APP_BUSY_OR_CRASHED: 'APP_BUSY_OR_CRASHED',
  ENGINE_OR_CDP_DEAD: 'ENGINE_OR_CDP_DEAD',
  VERSION_SKEW: 'VERSION_SKEW',
  HARD_SAFETY_BLOCK: 'HARD_SAFETY_BLOCK',
  UNKNOWN: 'UNKNOWN'
});

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_MAX_HEALING_MS = 6000;
const FINGERPRINT_MIN_SCORE = 0.52;
const FINGERPRINT_MIN_MARGIN = 0.12;
const MEMORY_PROMOTE_THRESHOLD = 2;
const MEMORY_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// Hard safety blocks: NEVER retry, NEVER auto-resume!
const HARD_SAFETY_PATTERNS = Object.freeze([
  /\[HARD KILL SWITCH OFF\]/i,
  /currently PAUSED/i,
  /\[Sensitive Window/i,
  /Sensitive Window Auto-Pause/i,
  /sensitive_window:/i,
  /payment_checkout|banking_payment|password_manager|windows_security/i,
  /\[Safety Block\]/i,
  /\[CaMeL Security Block\]/i,
  /\[CaMeL Taint Block\]/i,
  /desktop_request_confirm/i,
  /cannot escalate.*autonomy/i,
  /blocked.*read_only/i,
  /sensitive local path/i
]);

// Non-idempotent action labels & patterns: NEVER retry once input may have been delivered unless proven no-effect!
const NON_IDEMPOTENT_LABEL_RE =
  /\b(send|submit|pay|pay now|purchase|checkout|place order|buy now|delete|remove|erase|trash|publish|post|tweet|confirm payment|transfer|wire|deploy|merge|drop|truncate|format|send email|send message)\b/i;
const NON_IDEMPOTENT_HOTKEY_RE = /^(?:shift\+del|del\+shift|alt\+f4|ctrl\+enter|cmd\+enter)$/i;

// Harmless popup dismiss targets (ONLY used when caller explicitly opts in via allowDismissPopups: true)
const HARMLESS_POPUP_LABELS = Object.freeze([
  'dismiss',
  'not now',
  'close',
  'later',
  'remind me later',
  'got it',
  'skip',
  'no thanks',
  'accept cookies',
  'reject all'
]);

const WRITE_TOOLS_FOR_HEALING = Object.freeze(
  new Set([
    'desktop_click',
    'desktop_invoke',
    'desktop_set_value',
    'desktop_smart_paste',
    'desktop_type',
    'desktop_hotkey',
    'desktop_select_file',
    'desktop_drag',
    'desktop_scroll',
    'desktop_focus_window',
    'desktop_browser_handoff'
  ])
);

const VALID_HEALING_MODES = Object.freeze(['auto', 'recommend_only', 'off']);

const READ_ONLY_CHROME_TOOLS_RE =
  /^chrome_(?:status|list_tabs|deep_read|read|get_|find_elements|screenshot|inspect|health|telemetry|webmcp_list)/i;

function shouldHealTool(toolName, params = {}) {
  if (!WRITE_TOOLS_FOR_HEALING.has(toolName)) return false;
  if (toolName === 'desktop_browser_handoff') {
    const act = String(params?.action || 'advise').toLowerCase();
    if (act !== 'call') return false;
    const chromeTool = String(params?.toolName || '').trim();
    if (!chromeTool || READ_ONLY_CHROME_TOOLS_RE.test(chromeTool)) return false;
  }
  return true;
}

function suggestRecoveryStrategy(failureClass, memHint = null, params = {}) {
  if (memHint && memHint.fix) return String(memHint.fix);
  switch (failureClass) {
    case FAILURE_CLASSES.TARGET_GONE:
      return 'fingerprint_refind';
    case FAILURE_CLASSES.TARGET_MISMATCH:
      return params?.allowDismissPopups ? 'dismiss_allowed_popup' : 'refocus_occluded_target';
    case FAILURE_CLASSES.CAPTURE_STALE:
      return 'fresh_capture_resolve';
    case FAILURE_CLASSES.NO_EFFECT:
      return params?.postcondition ? 'wait_for_settle_verify' : 'alternate_uia_pattern';
    case FAILURE_CLASSES.WRONG_WINDOW:
      return 'refocus_window';
    case FAILURE_CLASSES.NO_BACKGROUND_PATH:
      return 'escalate_uia_invoke';
    case FAILURE_CLASSES.APP_BUSY_OR_CRASHED:
      return 'backoff_wait_app_ready';
    case FAILURE_CLASSES.ENGINE_OR_CDP_DEAD:
      return 'watchdog_native_restart';
    default:
      return 'none';
  }
}

function isHardSafetyBlock(errOrMsg) {
  const msg = typeof errOrMsg === 'string' ? errOrMsg : String(errOrMsg?.message || errOrMsg || '');
  const code = typeof errOrMsg === 'object' && errOrMsg ? String(errOrMsg.errorCode || '') : '';
  if (code === 'SENSITIVE_WINDOW_BLOCKED' || code === 'KILL_SWITCH' || code === 'PAUSED' || code === 'SAFETY_BLOCK') {
    return true;
  }
  return HARD_SAFETY_PATTERNS.some((re) => re.test(msg));
}

function isNonIdempotentAction(toolName, params = {}, fingerprint = null) {
  if (params && params.idempotent === false) return true;
  if (params && params.irreversible === true) return true;
  if (toolName === 'desktop_smart_paste' && params?.submit === true) return true;
  if (toolName === 'desktop_type' && params?.pressEnter === true && params?.submit === true) return true;
  if (toolName === 'desktop_hotkey' && NON_IDEMPOTENT_HOTKEY_RE.test(String(params?.keys || '').trim())) return true;
  if (toolName === 'desktop_select_file' && params?.confirm === true) return true;
  if (toolName === 'desktop_focus_window' && String(params?.action || '').toLowerCase() === 'close') return true;
  if (toolName === 'desktop_browser_handoff') {
    const chromeTool = String(params?.toolName || '').toLowerCase();
    const chromeArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    if (chromeArgs.submit === true || chromeArgs.idempotent === false) return true;
    if (/submit|send|delete|publish|purchase|checkout/i.test(chromeTool)) return true;
    const argHint = [chromeArgs.selector, chromeArgs.label, chromeArgs.name, chromeArgs.text].filter((x) => typeof x === 'string').join(' ');
    if (argHint && NON_IDEMPOTENT_LABEL_RE.test(argHint)) return true;
  }

  const labels = [
    params?.name,
    params?.query,
    params?.expect?.name,
    params?.expect?.nameContains,
    fingerprint?.name,
    fingerprint?.automationId
  ]
    .filter((x) => typeof x === 'string' && x.trim())
    .join(' ');
  if (labels && NON_IDEMPOTENT_LABEL_RE.test(labels)) {
    return true;
  }
  return false;
}

/**
 * Classifies an error or unverified result into one of the 9 canonical self-healing failure classes
 * (or HARD_SAFETY_BLOCK when recovery is strictly forbidden).
 */
function classifyFailure(errOrResult) {
  if (!errOrResult) return FAILURE_CLASSES.UNKNOWN;
  if (isHardSafetyBlock(errOrResult)) return FAILURE_CLASSES.HARD_SAFETY_BLOCK;

  const code = typeof errOrResult === 'object' ? String(errOrResult.errorCode || errOrResult.code || '').toUpperCase() : '';
  const msg =
    typeof errOrResult === 'string'
      ? errOrResult
      : String(errOrResult.message || errOrResult.mismatchReason || errOrResult.error || '');

  // 9. Version skew
  if (code === 'VERSION_SKEW' || /\[VERSION_SKEW\]|version_mismatch|mixed.*version/i.test(msg)) {
    return FAILURE_CLASSES.VERSION_SKEW;
  }
  // 8. Native engine or CDP hub died
  if (
    code === 'ENGINE_OR_CDP_DEAD' ||
    code === 'EPIPE' ||
    /native (?:bridge|daemon|engine).*(?:not ready|exited|closed|died|crashed|stopped)|epipe|broken pipe|cdp.*(?:closed|disconnected|econnrefused)/i.test(msg)
  ) {
    return FAILURE_CLASSES.ENGINE_OR_CDP_DEAD;
  }
  // 3. Stale screenshot / captureId
  if (code === 'CAPTURE_STALE' || /\[CAPTURE_STALE\]|captureId.*(?:stale|expired|not found|moved|resized)/i.test(msg)) {
    return FAILURE_CLASSES.CAPTURE_STALE;
  }
  // 6. No background path (never silently take physical mouse)
  if (
    code === 'NO_BACKGROUND_PATH' ||
    code === 'PHYSICAL_MOUSE_REQUIRED' ||
    code === 'VIRTUAL_POINTER_REQUIRED' ||
    /\[(?:NO_BACKGROUND_PATH|PHYSICAL_MOUSE_REQUIRED|VIRTUAL_POINTER_REQUIRED)\]/i.test(msg)
  ) {
    return FAILURE_CLASSES.NO_BACKGROUND_PATH;
  }
  // 5. Wrong window or focus lost
  if (
    code === 'WRONG_WINDOW' ||
    /foreground verification failed|window is not foreground|focus lost|wrong foreground window/i.test(msg)
  ) {
    return FAILURE_CLASSES.WRONG_WINDOW;
  }
  // 2. Covered / popup / modal
  if (
    code === 'TARGET_MISMATCH' ||
    code === 'TARGET_OCCLUDED' ||
    /\[TARGET_MISMATCH\]|\[TARGET_OCCLUDED\]|pre-click hit test failed|occluded by/i.test(msg)
  ) {
    return FAILURE_CLASSES.TARGET_MISMATCH;
  }
  // 1. Element moved, renamed, or rebuilt
  if (
    code === 'TARGET_GONE' ||
    /\[TARGET_GONE\]|ref .*not found|element (?:not found|vanished|stale|offscreen|detached|no longer valid)|unknown ref|no matching element/i.test(msg)
  ) {
    return FAILURE_CLASSES.TARGET_GONE;
  }
  // 7. App busy, not responding, or crashed
  if (
    code === 'APP_BUSY_OR_CRASHED' ||
    code === 'ETIMEDOUT' ||
    /timed out|not responding|hung|window handle .*(?:invalid|no longer open)|is no longer open|no target window resolved|target window .*closed|process exited/i.test(msg)
  ) {
    return FAILURE_CLASSES.APP_BUSY_OR_CRASHED;
  }
  // 4. No effect (action ran, verification/postcondition returned false)
  if (
    code === 'NO_EFFECT' ||
    code === 'PASTE_NOT_VERIFIED' ||
    code === 'POSTCONDITION_FAILED' ||
    /\[PASTE_NOT_VERIFIED\]|\[NO_EFFECT\]|postcondition failed|did not verify|verified:\s*false|no visible state change/i.test(msg) ||
    (typeof errOrResult === 'object' &&
      (errOrResult.verified === false ||
        errOrResult.pasteVerified === false ||
        errOrResult.pasted === false ||
        errOrResult.dialogClosed === false))
  ) {
    return FAILURE_CLASSES.NO_EFFECT;
  }
  return FAILURE_CLASSES.UNKNOWN;
}

/**
 * Determines whether input could have already been delivered to the OS/application
 * on a given failure (critical for the non-idempotent guard).
 */
function wasInputPotentiallySent(failureClass, errOrResult) {
  if (errOrResult && typeof errOrResult === 'object') {
    if (errOrResult.inputSent === false || errOrResult.clicked === false || errOrResult.pasteDispatched === false) {
      return false;
    }
    if (errOrResult.inputSent === true || errOrResult.clicked === true || errOrResult.pasteDispatched === true) {
      return true;
    }
  }
  // Pre-input gates refuse cleanly BEFORE sending any input:
  if (
    failureClass === FAILURE_CLASSES.TARGET_GONE ||
    failureClass === FAILURE_CLASSES.TARGET_MISMATCH ||
    failureClass === FAILURE_CLASSES.CAPTURE_STALE ||
    failureClass === FAILURE_CLASSES.WRONG_WINDOW ||
    failureClass === FAILURE_CLASSES.NO_BACKGROUND_PATH ||
    failureClass === FAILURE_CLASSES.VERSION_SKEW ||
    failureClass === FAILURE_CLASSES.HARD_SAFETY_BLOCK
  ) {
    return false;
  }
  // NO_EFFECT, APP_BUSY_OR_CRASHED, ENGINE_OR_CDP_DEAD, UNKNOWN may have fired after input dispatch
  return true;
}

// ============================================================================
// Multi-Attribute Element Fingerprint & Ambiguity-Rejecting Matcher
// ============================================================================

function normalizeTokenText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenJaccard(a, b) {
  const ta = new Set(normalizeTokenText(a).split(' ').filter(Boolean));
  const tb = new Set(normalizeTokenText(b).split(' ').filter(Boolean));
  if (ta.size === 0 && tb.size === 0) return 0;
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / (ta.size + tb.size - inter);
}

function isVolatileAutoId(id) {
  const s = String(id || '').trim();
  if (!s) return true;
  // Reject random UUIDs or purely ephemeral numeric handles that change on every rebuild
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^(?:react|ember|mui|radix|headlessui|id)[-_:]?\d{4,}$/i.test(s)) return true;
  return false;
}

function areRolesCompatible(roleA, roleB) {
  const a = String(roleA || '').trim().toLowerCase();
  const b = String(roleB || '').trim().toLowerCase();
  if (!a || !b) return true;
  if (a === b) return true;
  const editGroup = new Set(['edit', 'combobox', 'document', 'textbox']);
  if (editGroup.has(a) && editGroup.has(b)) return true;
  const clickGroup = new Set(['button', 'hyperlink', 'menuitem', 'tabitem', 'listitem', 'checkbox', 'radiobutton']);
  if (clickGroup.has(a) && clickGroup.has(b)) return true;
  return false;
}

/**
 * Builds a privacy-safe 8-attribute element fingerprint (NEVER includes typed text/value!).
 */
function buildElementFingerprint(el, windowBounds = null) {
  if (!el || typeof el !== 'object') return null;
  const role = String(el.role || el.controlType || '').trim();
  const name = String(el.name || '').trim().slice(0, 120);
  const automationId = String(el.automationId || '').trim().slice(0, 120);
  const className = String(el.className || '').trim().slice(0, 120);
  const ancestorPath = Array.isArray(el.ancestorPath)
    ? el.ancestorPath.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 8)
    : [];
  const neighbors = {
    prev: el.neighbors?.prev ? String(el.neighbors.prev).trim().slice(0, 80) : '',
    next: el.neighbors?.next ? String(el.neighbors.next).trim().slice(0, 80) : ''
  };
  let relativePos = null;
  if (el.relativePos && Number.isFinite(Number(el.relativePos.rx)) && Number.isFinite(Number(el.relativePos.ry))) {
    relativePos = {
      rx: Math.max(0, Math.min(1, Number(Number(el.relativePos.rx).toFixed(4)))),
      ry: Math.max(0, Math.min(1, Number(Number(el.relativePos.ry).toFixed(4))))
    };
  } else if (el.center && windowBounds && Number(windowBounds.width) > 0 && Number(windowBounds.height) > 0) {
    relativePos = {
      rx: Math.max(0, Math.min(1, Number(((el.center.x - windowBounds.x) / windowBounds.width).toFixed(4)))),
      ry: Math.max(0, Math.min(1, Number(((el.center.y - windowBounds.y) / windowBounds.height).toFixed(4))))
    };
  }
  const patterns = Array.isArray(el.patterns)
    ? [...new Set(el.patterns.map((p) => String(p || '').trim()).filter(Boolean))].sort()
    : [];

  return {
    role,
    name,
    automationId,
    className,
    ancestorPath,
    neighbors,
    relativePos,
    patterns
  };
}

function hashFingerprint(fp) {
  if (!fp || typeof fp !== 'object') return 'fp_empty';
  const stable = {
    role: String(fp.role || '').toLowerCase(),
    name: normalizeTokenText(fp.name),
    automationId: isVolatileAutoId(fp.automationId) ? '' : String(fp.automationId || ''),
    className: String(fp.className || ''),
    ancestorPath: Array.isArray(fp.ancestorPath) ? fp.ancestorPath.slice(0, 6) : [],
    patterns: Array.isArray(fp.patterns) ? [...fp.patterns].sort() : []
  };
  return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 16);
}

function scoreFingerprintPair(targetFp, candEl, windowBounds = null) {
  const candFp = buildElementFingerprint(candEl, windowBounds);
  if (!targetFp || !candFp) return { score: 0, breakdown: {} };
  if (!areRolesCompatible(targetFp.role, candFp.role)) {
    return { score: 0, breakdown: { roleMismatch: true } };
  }

  let weightSum = 0;
  let earned = 0;
  const breakdown = {};

  // 1. Role exact vs compatible (weight 0.12)
  weightSum += 0.12;
  const roleScore =
    String(targetFp.role || '').toLowerCase() === String(candFp.role || '').toLowerCase() ? 1.0 : 0.65;
  earned += 0.12 * roleScore;
  breakdown.role = roleScore;

  // 2. Stable AutomationId (weight 0.30 when target has a non-volatile automationId)
  if (targetFp.automationId && !isVolatileAutoId(targetFp.automationId)) {
    weightSum += 0.30;
    const idScore = targetFp.automationId === candFp.automationId ? 1.0 : 0.0;
    earned += 0.30 * idScore;
    breakdown.automationId = idScore;
  }

  // 3. Name exact / normalized / token Jaccard (weight 0.22 when target has name)
  if (targetFp.name) {
    weightSum += 0.22;
    let nameScore = 0;
    if (targetFp.name === candFp.name) nameScore = 1.0;
    else if (normalizeTokenText(targetFp.name) && normalizeTokenText(targetFp.name) === normalizeTokenText(candFp.name)) {
      nameScore = 0.92;
    } else {
      nameScore = tokenJaccard(targetFp.name, candFp.name);
    }
    earned += 0.22 * nameScore;
    breakdown.name = Number(nameScore.toFixed(3));
  }

  // 4. Ancestor path similarity (weight 0.14 when present)
  if (Array.isArray(targetFp.ancestorPath) && targetFp.ancestorPath.length > 0 && candFp.ancestorPath.length > 0) {
    weightSum += 0.14;
    const maxLen = Math.max(targetFp.ancestorPath.length, candFp.ancestorPath.length);
    let matches = 0;
    const minLen = Math.min(targetFp.ancestorPath.length, candFp.ancestorPath.length);
    for (let i = 0; i < minLen; i++) {
      if (targetFp.ancestorPath[i] === candFp.ancestorPath[i]) matches += 1;
    }
    const ancScore = maxLen > 0 ? matches / maxLen : 0;
    earned += 0.14 * ancScore;
    breakdown.ancestorPath = Number(ancScore.toFixed(3));
  }

  // 5. Neighbors (prev/next) similarity (weight 0.12 when present)
  const hasTargetNeighbors = Boolean(targetFp.neighbors?.prev || targetFp.neighbors?.next);
  if (hasTargetNeighbors) {
    weightSum += 0.12;
    let nParts = 0;
    let nEarned = 0;
    if (targetFp.neighbors.prev) {
      nParts += 1;
      nEarned += targetFp.neighbors.prev === candFp.neighbors.prev ? 1 : tokenJaccard(targetFp.neighbors.prev, candFp.neighbors.prev);
    }
    if (targetFp.neighbors.next) {
      nParts += 1;
      nEarned += targetFp.neighbors.next === candFp.neighbors.next ? 1 : tokenJaccard(targetFp.neighbors.next, candFp.neighbors.next);
    }
    const nScore = nParts > 0 ? nEarned / nParts : 0;
    earned += 0.12 * nScore;
    breakdown.neighbors = Number(nScore.toFixed(3));
  }

  // 6. Relative position closeness (weight 0.10 when both have relativePos)
  if (targetFp.relativePos && candFp.relativePos) {
    weightSum += 0.10;
    const dx = targetFp.relativePos.rx - candFp.relativePos.rx;
    const dy = targetFp.relativePos.ry - candFp.relativePos.ry;
    const dist = Math.hypot(dx, dy); // 0..1.414
    const posScore = Math.max(0, 1 - dist * 2.2);
    earned += 0.10 * posScore;
    breakdown.relativePos = Number(posScore.toFixed(3));
  }

  // 7. ClassName (weight 0.06 when present)
  if (targetFp.className) {
    weightSum += 0.06;
    const clsScore = targetFp.className === candFp.className ? 1.0 : 0.0;
    earned += 0.06 * clsScore;
    breakdown.className = clsScore;
  }

  // 8. Pattern set Jaccard (weight 0.06 when present)
  if (Array.isArray(targetFp.patterns) && targetFp.patterns.length > 0 && candFp.patterns.length > 0) {
    weightSum += 0.06;
    const sa = new Set(targetFp.patterns);
    const sb = new Set(candFp.patterns);
    let inter = 0;
    for (const p of sa) if (sb.has(p)) inter += 1;
    const patScore = inter / (sa.size + sb.size - inter);
    earned += 0.06 * patScore;
    breakdown.patterns = Number(patScore.toFixed(3));
  }

  const score = weightSum > 0 ? Number((earned / weightSum).toFixed(4)) : 0;
  return { score, breakdown };
}

/**
 * Matches a fingerprint against candidate UIA elements.
 * STRICTLY REJECTS ambiguous matches — NEVER picks "the first one".
 */
function matchFingerprintCandidates(targetFp, candidates, {
  windowBounds = null,
  minScore = FINGERPRINT_MIN_SCORE,
  minMargin = FINGERPRINT_MIN_MARGIN
} = {}) {
  if (!targetFp || !Array.isArray(candidates) || candidates.length === 0) {
    return { matched: false, ambiguous: false, reason: 'NO_CANDIDATES', candidate: null, score: 0, topCandidates: [] };
  }
  const scored = [];
  for (const c of candidates) {
    const { score, breakdown } = scoreFingerprintPair(targetFp, c, windowBounds);
    if (score > 0) {
      scored.push({ candidate: c, score, breakdown });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 3).map((s) => ({
    ref: s.candidate.ref || null,
    role: s.candidate.role || null,
    name: s.candidate.name || '',
    automationId: s.candidate.automationId || '',
    score: s.score
  }));

  if (scored.length === 0 || scored[0].score < minScore) {
    return {
      matched: false,
      ambiguous: false,
      reason: 'NO_CANDIDATE_ABOVE_THRESHOLD',
      candidate: null,
      score: scored[0]?.score || 0,
      topCandidates: top
    };
  }
  if (scored.length >= 2) {
    const margin = Number((scored[0].score - scored[1].score).toFixed(4));
    if (margin < minMargin) {
      return {
        matched: false,
        ambiguous: true,
        reason: `AMBIGUOUS_FINGERPRINT_MATCH (top=${scored[0].score}, second=${scored[1].score}, margin=${margin} < ${minMargin})`,
        candidate: null,
        score: scored[0].score,
        margin,
        topCandidates: top
      };
    }
  }
  return {
    matched: true,
    ambiguous: false,
    reason: 'matched',
    candidate: scored[0].candidate,
    score: scored[0].score,
    margin: scored.length >= 2 ? Number((scored[0].score - scored[1].score).toFixed(4)) : 1.0,
    breakdown: scored[0].breakdown,
    topCandidates: top
  };
}

// ============================================================================
// Privacy-Safe Local Healing Memory (`<stateDir>/healing-memory.json`)
// ============================================================================

function sanitizeWindowPattern(title) {
  return String(title || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<email>')
    .replace(/https?:\/\/\S+/gi, '<url>')
    .replace(/\b\d{4,}\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

class HealingMemoryStore {
  constructor(stateDir, { ttlMs = MEMORY_TTL_MS, promoteAfter = MEMORY_PROMOTE_THRESHOLD } = {}) {
    this.stateDir = stateDir ? path.resolve(stateDir) : null;
    this.filePath = this.stateDir ? path.join(this.stateDir, 'healing-memory.json') : null;
    this.ttlMs = Math.max(60000, Number(ttlMs) || MEMORY_TTL_MS);
    this.promoteAfter = Math.max(2, Number(promoteAfter) || MEMORY_PROMOTE_THRESHOLD);
    this._data = { version: 1, entries: {} };
    this._load();
  }

  _load() {
    if (!this.filePath) return;
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
          this._data = parsed;
        }
      }
    } catch (_e) {
      this._data = { version: 1, entries: {} };
    }
  }

  _save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(this._data, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (_e) {}
  }

  _makeKey({ appName, windowPattern, fingerprintHash, failureClass }) {
    const app = String(appName || 'unknown').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48) || 'unknown';
    const win = sanitizeWindowPattern(windowPattern).toLowerCase().slice(0, 48) || 'any';
    const fp = String(fingerprintHash || 'none').slice(0, 24);
    const cls = String(failureClass || 'ANY').toUpperCase().slice(0, 32);
    return `${app}::${win}::${fp}::${cls}`;
  }

  pruneExpired({ nowMs = Date.now(), appName = null, appVersion = null } = {}) {
    let removed = 0;
    const normApp = appName ? String(appName).toLowerCase().replace(/[^a-z0-9._-]/g, '') : null;
    for (const [k, entry] of Object.entries(this._data.entries)) {
      const updatedMs = Date.parse(entry?.lastVerifiedAt || entry?.updatedAt || 0) || 0;
      const expiredByTime = nowMs - updatedMs > this.ttlMs;
      const expiredByVersion =
        Boolean(normApp && appVersion && entry?.appName === normApp && entry?.appVersion && entry.appVersion !== String(appVersion));
      if (expiredByTime || expiredByVersion) {
        delete this._data.entries[k];
        removed += 1;
      }
    }
    if (removed > 0) this._save();
    return removed;
  }

  lookup({ appName, appVersion = null, windowPattern = '', fingerprintHash = 'none', failureClass = 'ANY', nowMs = Date.now() } = {}) {
    this.pruneExpired({ nowMs, appName, appVersion });
    const key = this._makeKey({ appName, windowPattern, fingerprintHash, failureClass });
    const entry = this._data.entries[key];
    if (!entry) return null;
    return { key, ...entry };
  }

  recordOutcome({
    appName,
    appVersion = null,
    windowPattern = '',
    fingerprint = null,
    failureClass,
    strategy,
    verifiedSuccess,
    nowMs = Date.now()
  }) {
    if (!failureClass || !strategy) return null;
    const fpHash = fingerprint ? hashFingerprint(fingerprint) : 'none';
    const normApp = String(appName || 'unknown').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48) || 'unknown';
    const safeWin = sanitizeWindowPattern(windowPattern);
    this.pruneExpired({ nowMs, appName: normApp, appVersion });

    const key = this._makeKey({ appName: normApp, windowPattern: safeWin, fingerprintHash: fpHash, failureClass });
    const prev = this._data.entries[key];
    const nowIso = new Date(nowMs).toISOString();

    // Privacy invariant: store ONLY structural metadata (role/automationId/strategy) — NEVER text/clipboard/screenshots/PII!
    const structuralSummary = fingerprint
      ? {
          role: String(fingerprint.role || '').slice(0, 32),
          hasStableAutoId: Boolean(fingerprint.automationId && !isVolatileAutoId(fingerprint.automationId)),
          patternCount: Array.isArray(fingerprint.patterns) ? fingerprint.patterns.length : 0
        }
      : null;

    const successes = (prev && prev.strategy === strategy ? prev.successes || 0 : 0) + (verifiedSuccess ? 1 : 0);
    const failures = (prev && prev.strategy === strategy ? prev.failures || 0 : 0) + (verifiedSuccess ? 0 : 1);
    const status = successes >= this.promoteAfter && successes > failures ? 'promoted' : 'suggested';

    const entry = {
      appName: normApp,
      appVersion: appVersion ? String(appVersion).slice(0, 40) : null,
      windowPattern: safeWin,
      fingerprintHash: fpHash,
      structuralSummary,
      failureClass: String(failureClass),
      strategy: String(strategy),
      status,
      successes,
      failures,
      lastVerifiedAt: verifiedSuccess ? nowIso : (prev?.lastVerifiedAt || nowIso),
      updatedAt: nowIso
    };

    // Demote/remove repeatedly failing strategies
    if (!verifiedSuccess && failures >= 3 && successes === 0) {
      delete this._data.entries[key];
      this._save();
      return null;
    }

    this._data.entries[key] = entry;
    this._save();
    return { key, ...entry };
  }

  inspect({ nowMs = Date.now() } = {}) {
    this.pruneExpired({ nowMs });
    const entries = Object.entries(this._data.entries).map(([key, v]) => ({ key, ...v }));
    const promoted = entries.filter((e) => e.status === 'promoted').length;
    const suggested = entries.filter((e) => e.status === 'suggested').length;
    return {
      version: 1,
      filePath: this.filePath,
      total: entries.length,
      promoted,
      suggested,
      entries
    };
  }

  clear() {
    const prevCount = Object.keys(this._data.entries).length;
    this._data = { version: 1, entries: {} };
    this._save();
    return { ok: true, cleared: prevCount };
  }
}

// ============================================================================
// Postcondition Verifier (VeriGUI Action-Effect Verification)
// ============================================================================

async function evaluatePostcondition(postcondition, { hub, hwnd = null, ref = null, result = null, timeoutMs = 3000 } = {}) {
  if (!postcondition || typeof postcondition !== 'object') {
    return { checked: false, verified: true, reason: 'no_postcondition' };
  }
  const checks = [];

  // 1. valueEquals / valueContains (check result.readBack or UIA element value)
  if (postcondition.valueEquals !== undefined || postcondition.valueContains !== undefined) {
    let observed = '';
    if (result && typeof result.readBack === 'string' && result.readBack.length > 0) {
      observed = result.readBack;
    } else if (result && typeof result.value === 'string' && result.value.length > 0) {
      observed = result.value;
    } else if (hub?.native && (ref || hwnd)) {
      try {
        const tree = await hub.native.call('ui_tree', { ...(hwnd ? { hwnd } : {}), maxDepth: 12, maxNodes: 200 }, timeoutMs);
        const hit = (tree?.elements || []).find((e) => (ref && e.ref === ref));
        if (hit && typeof hit.value === 'string') observed = hit.value;
      } catch (_e) {}
    }
    if (postcondition.valueEquals !== undefined) {
      const ok = String(observed) === String(postcondition.valueEquals);
      checks.push({ kind: 'valueEquals', ok, detail: ok ? 'matched' : 'value_mismatch' });
    }
    if (postcondition.valueContains !== undefined) {
      const ok = String(observed).includes(String(postcondition.valueContains));
      checks.push({ kind: 'valueContains', ok, detail: ok ? 'matched' : 'substring_absent' });
    }
  }

  // 2. elementAppears
  if (postcondition.elementAppears && typeof postcondition.elementAppears === 'object' && hub?.native) {
    const q = postcondition.elementAppears;
    let found = false;
    try {
      const res = await hub.native.call(
        'find_elements',
        {
          ...(hwnd ? { hwnd } : {}),
          ...(q.query ? { query: q.query } : {}),
          ...(q.role ? { role: q.role } : {}),
          ...(q.automationId ? { automationId: q.automationId } : {})
        },
        timeoutMs
      );
      found = Number(res?.count || (res?.matches || []).length) > 0;
    } catch (_e) {
      found = false;
    }
    checks.push({ kind: 'elementAppears', ok: found, detail: found ? 'appeared' : 'not_found' });
  }

  // 3. elementGone
  if (postcondition.elementGone && typeof postcondition.elementGone === 'object' && hub?.native) {
    const q = postcondition.elementGone;
    let stillPresent = false;
    try {
      const res = await hub.native.call(
        'find_elements',
        {
          ...(hwnd ? { hwnd } : {}),
          ...(q.query ? { query: q.query } : {}),
          ...(q.role ? { role: q.role } : {}),
          ...(q.automationId ? { automationId: q.automationId } : {})
        },
        timeoutMs
      );
      stillPresent = Number(res?.count || (res?.matches || []).length) > 0;
    } catch (_e) {
      stillPresent = false;
    }
    checks.push({ kind: 'elementGone', ok: !stillPresent, detail: !stillPresent ? 'gone' : 'still_present' });
  }

  // 4. windowOpens
  if (postcondition.windowOpens && typeof postcondition.windowOpens === 'object' && hub?.native) {
    const q = postcondition.windowOpens;
    let opened = false;
    try {
      const wl = await hub.native.call('list_windows', {}, timeoutMs);
      opened = (wl?.windows || []).some((w) => {
        const titleOk = !q.title || String(w.title || '').toLowerCase().includes(String(q.title).toLowerCase());
        const procOk = !q.processName || String(w.processName || '').toLowerCase().includes(String(q.processName).toLowerCase());
        return titleOk && procOk;
      });
    } catch (_e) {
      opened = false;
    }
    checks.push({ kind: 'windowOpens', ok: opened, detail: opened ? 'opened' : 'window_not_open' });
  }

  // 5. screenChanged / minChangedTiles (H7 unified verifyAfter/postcondition check)
  if (postcondition.screenChanged === true && hub?.native) {
    const minTiles = Math.max(1, Number(postcondition.minChangedTiles) || 1);
    let changed = false;
    try {
      const shot = await hub.native.call('screenshot', { maxWidth: 640, format: 'jpeg', quality: 60 }, timeoutMs);
      changed = Boolean(shot?.delta?.hadPreviousFrame && Number(shot.delta.changedTiles || 0) >= minTiles);
    } catch (_e) {
      changed = false;
    }
    checks.push({ kind: 'screenChanged', ok: changed, detail: changed ? 'changed' : 'no_visual_change' });
  }

  if (checks.length === 0) {
    return { checked: false, verified: true, reason: 'empty_postcondition' };
  }
  const allOk = checks.every((c) => c.ok);
  return {
    checked: true,
    verified: allOk,
    reason: allOk ? 'postcondition_verified' : `POSTCONDITION_FAILED: ${checks.filter((c) => !c.ok).map((c) => `${c.kind}:${c.detail}`).join(', ')}`,
    checks
  };
}

// ============================================================================
// Core Bounded Self-Healing Orchestrator Loop
// ============================================================================

function computeLoopStateHash(toolName, params = {}, failureClass = '', errMsg = '') {
  const key = JSON.stringify({
    tool: toolName,
    hwnd: params?.hwnd || null,
    ref: params?.ref || null,
    x: params?.x ?? null,
    y: params?.y ?? null,
    cls: failureClass,
    err: String(errMsg || '').slice(0, 80)
  });
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);
}

/**
 * Executes a write action through the bounded self-healing loop:
 *   Perceive -> Resolve -> Hit-test -> Act -> Verify -> Classify -> Recover -> Re-verify -> Record
 */
async function runWriteWithSelfHealing({
  hub,
  toolName,
  params = {},
  timeoutMs = 15000,
  dispatchOnce,
  healingOptions = {},
  memoryEngine = null,
  memoryStore = null,
  signal = null
}) {
  const opts = healingOptions && typeof healingOptions === 'object' ? healingOptions : {};
  const rawHealingMode = String(opts.healingMode || hub?.healingMode || 'auto').trim().toLowerCase();
  const healingMode = VALID_HEALING_MODES.includes(rawHealingMode) ? rawHealingMode : 'auto';
  const maxAttempts = healingMode === 'off' ? 1 : Math.max(1, Math.min(4, Number(opts.maxAttempts) || DEFAULT_MAX_ATTEMPTS));
  const maxHealingMs = Math.max(1000, Math.min(20000, Number(opts.maxHealingMs) || DEFAULT_MAX_HEALING_MS));
  const postcondition = params?.postcondition || opts.postcondition || null;
  const allowDismissPopups = Boolean(opts.allowDismissPopups === true || params?.allowDismissPopups === true);
  const allowRefocusOccluded = Boolean(opts.allowRefocusOccluded === true || params?.allowRefocusOccluded === true);
  const allowedPopupLabels = Array.isArray(opts.allowedPopupLabels || params?.allowedPopupLabels)
    ? (opts.allowedPopupLabels || params?.allowedPopupLabels).map((s) => String(s).toLowerCase())
    : HARMLESS_POPUP_LABELS;
  const allowRelaunch = Boolean(opts.allowRelaunch === true || params?.allowRelaunch === true);
  const relaunchTarget = opts.relaunchTarget || params?.relaunchTarget || null;
  const learningEngine = memoryEngine || hub?.memoryEngine || null;

  const startedAt = Date.now();
  let currentParams = { ...params };
  delete currentParams.postcondition;
  delete currentParams.healing;

  // Resolve cached fingerprint if caller supplied one OR hub cached it on last ui_tree/find_elements
  let targetFp = opts.fingerprint || params?.fingerprint || null;
  if (!targetFp && typeof hub?._lookupCachedFingerprint === 'function') {
    targetFp = hub._lookupCachedFingerprint(currentParams.ref, currentParams.hwnd, currentParams.name || currentParams.query || null);
  }
  let recommendedStrategy = null;
  const appMeta = typeof hub?._getTargetAppMeta === 'function'
    ? hub._getTargetAppMeta(currentParams)
    : { appName: currentParams.processName || 'unknown', appVersion: null, windowTitle: currentParams.titleContains || '' };

  const nonIdempotent = isNonIdempotentAction(toolName, params, targetFp);
  const evidence = [];
  const seenStateActions = new Set();
  let lastFailureClass = null;
  let lastStrategy = 'direct';
  let lastRawResult = null;
  let lastCaughtErr = null;
  let attempts = 0;

  const recordOutcomeUnified = ({ appName, appVersion, windowPattern, failureClass, strategy, verifiedSuccess }) => {
    if (!failureClass || !strategy) return;
    if (learningEngine && typeof learningEngine.recordRecoveryOutcome === 'function') {
      try {
        learningEngine.recordRecoveryOutcome({
          tool: toolName,
          appName: appName || appMeta.appName,
          appVersion: appVersion ?? appMeta.appVersion,
          windowPattern: windowPattern || appMeta.windowTitle,
          fingerprint: targetFp,
          failureClass,
          strategy,
          verifiedSuccess: Boolean(verifiedSuccess),
          source: 'VERIFIED_EXECUTION',
          tainted: false
        });
      } catch (_le) {}
    } else if (memoryStore && typeof memoryStore.recordOutcome === 'function') {
      try {
        memoryStore.recordOutcome({
          appName: appName || appMeta.appName,
          appVersion: appVersion ?? appMeta.appVersion,
          windowPattern: windowPattern || appMeta.windowTitle,
          fingerprint: targetFp,
          failureClass,
          strategy,
          verifiedSuccess: Boolean(verifiedSuccess)
        });
      } catch (_me) {}
    }
  };

  const writeErrorJournal = ({ appName, windowPattern, failureClass, recoveryTried, outcome, verified, errorCode, errorSummary, attemptCount }) => {
    if (!learningEngine || typeof learningEngine.recordErrorJournal !== 'function') return;
    try {
      learningEngine.recordErrorJournal({
        tool: toolName,
        appName: appName || appMeta.appName,
        appVersion: appMeta.appVersion,
        windowPattern: windowPattern || appMeta.windowTitle,
        fingerprint: targetFp,
        failureClass,
        recoveryTried,
        outcome,
        verified: Boolean(verified),
        errorCode: errorCode || null,
        errorSummary: errorSummary || '',
        attempts: attemptCount || attempts || 1
      });
    } catch (_je) {}
  };

  // Fast check: safety abort before starting (learning NEVER bypasses safety!)
  if (hub?.killSwitchLatched || hub?.paused) {
    throw new Error(
      hub.killSwitchLatched
        ? `[HARD KILL SWITCH OFF] DI Dive is turned OFF (${hub.pauseReason || 'user_kill_switch'}).`
        : `DI Dive is currently PAUSED (${hub.pauseReason || 'manual_pause'}). Only a human can resume.`
    );
  }

  // =========================================================================
  // PRE-ACTION RECALL (ReasoningBank / ExpeL): retrieve top-k verified lessons
  // BEFORE acting so learned fixes prevent repeat failures on Attempt 1.
  // NEVER weakens sensitive-window guard, pause, kill-switch, hit-test, or
  // non-idempotent protections.
  // =========================================================================
  const recalledLessons =
    healingMode === 'auto' &&
    learningEngine &&
    typeof learningEngine.recallBeforeAction === 'function' &&
    opts.useLearnedLessons !== false
      ? learningEngine.recallBeforeAction({
          toolName,
          appName: appMeta.appName,
          appVersion: appMeta.appVersion,
          windowPattern: appMeta.windowTitle,
          fingerprint: targetFp,
          topK: 3
        })
      : [];
  const appliedRecalls = [];
  let proactiveSettleMs = 0;

  if (recalledLessons.length > 0) {
    const fpHashNow = targetFp ? hashFingerprint(targetFp) : 'none';
    for (const lesson of recalledLessons) {
      if (!lesson || lesson.disabled === true || !lesson.verified) continue;
      if (lesson.fix === 'wait_for_settle_verify' && postcondition && proactiveSettleMs === 0) {
        proactiveSettleMs = 380;
        appliedRecalls.push({ lessonId: lesson.id, fix: lesson.fix, failureClass: lesson.failureClass });
      } else if (
        lesson.fix === 'refocus_window' &&
        (toolName === 'desktop_smart_paste' || toolName === 'desktop_type' || toolName === 'desktop_hotkey') &&
        (currentParams.hwnd || currentParams.titleContains || currentParams.processName) &&
        hub?.native
      ) {
        try {
          if (typeof hub._enforceSensitiveWindowGuard === 'function') {
            await hub._enforceSensitiveWindowGuard(toolName, currentParams, {});
          }
          const focusReq = { action: 'focus', showCursor: false };
          if (currentParams.hwnd) focusReq.hwnd = currentParams.hwnd;
          else if (currentParams.titleContains) focusReq.titleContains = currentParams.titleContains;
          else if (currentParams.processName) focusReq.processName = currentParams.processName;
          await hub.native.call('focus_window', focusReq, Math.min(3000, timeoutMs));
          await new Promise((r) => setTimeout(r, 50));
          appliedRecalls.push({ lessonId: lesson.id, fix: lesson.fix, failureClass: lesson.failureClass });
        } catch (_rfErr) {}
      } else if (
        lesson.fix === 'escalate_uia_invoke' &&
        toolName === 'desktop_click' &&
        (currentParams.ref || currentParams.name) &&
        !currentParams._triedUiaInvokeEscalation
      ) {
        currentParams = { ...currentParams, _triedUiaInvokeEscalation: true };
        appliedRecalls.push({ lessonId: lesson.id, fix: lesson.fix, failureClass: lesson.failureClass });
      } else if (
        lesson.fix === 'fingerprint_refind' &&
        targetFp &&
        fpHashNow !== 'none' &&
        lesson.fingerprintHash === fpHashNow &&
        (currentParams.ref || currentParams.name) &&
        hub?.native
      ) {
        try {
          const preTree = await hub.native.call(
            'ui_tree',
            { ...(currentParams.hwnd ? { hwnd: currentParams.hwnd } : {}), maxDepth: 16, maxElements: 350 },
            Math.min(4000, timeoutMs)
          );
          const preMatch = matchFingerprintCandidates(targetFp, preTree?.elements || [], {
            windowBounds: preTree?.window?.bounds || null
          });
          if (preMatch.matched && preMatch.candidate?.ref) {
            currentParams = { ...currentParams, ref: preMatch.candidate.ref };
            delete currentParams.name;
            delete currentParams.query;
            appliedRecalls.push({
              lessonId: lesson.id,
              fix: lesson.fix,
              failureClass: lesson.failureClass,
              reboundRef: preMatch.candidate.ref,
              score: preMatch.score
            });
          } else if (preMatch.ambiguous) {
            // Even proactive recall strictly refuses ambiguous matches — 0 wrong clicks!
            const ambErr = Object.assign(
              new Error(`[AMBIGUOUS_TARGET] Proactive fingerprint recall refused ambiguous match for ${toolName}: ${preMatch.reason}`),
              {
                errorCode: 'AMBIGUOUS_TARGET',
                healing: { attempts: 1, failureClass: FAILURE_CLASSES.TARGET_GONE, strategyUsed: 'proactive_recall_refused', healed: false, verified: false, ambiguous: true, evidence }
              }
            );
            throw ambErr;
          }
        } catch (pfErr) {
          if (pfErr?.errorCode === 'AMBIGUOUS_TARGET') throw pfErr;
        }
      }
    }
    if (appliedRecalls.length > 0) {
      evidence.push({ attempt: 1, phase: 'recall', appliedRecalls });
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    signal?.throwIfAborted?.();
    if (attempt > 1 && Date.now() - startedAt > maxHealingMs) {
      const budgetErr = new Error(
        `[HEALING_BUDGET_EXCEEDED] Stopped recovery for ${toolName} after ${attempts} attempt(s) (${Date.now() - startedAt}ms > ${maxHealingMs}ms). Last failure: ${lastFailureClass}`
      );
      budgetErr.errorCode = 'HEALING_BUDGET_EXCEEDED';
      budgetErr.healing = {
        attempts,
        failureClass: lastFailureClass,
        strategyUsed: lastStrategy,
        healed: false,
        verified: false,
        evidence
      };
      throw budgetErr;
    }

    attempts = attempt;
    let rawResult = null;
    let caughtErr = null;
    let failureClass = null;
    let verified = true;

    try {
      rawResult = await dispatchOnce(currentParams, attempt, lastStrategy);
      lastRawResult = rawResult;
      lastCaughtErr = null;

      // Special compatibility note: Chromium/Electron rich-text smart_paste explicitly reports
      // `{ ok: true, pasted: true, pasteVerified: false, verificationStatus: 'unverified' }` when
      // UIA/WM_GETTEXT cannot read back the editor. Unless the caller supplied a `postcondition`,
      // never blindly re-paste (which would duplicate text!).
      const isUnreadableChromiumPaste =
        toolName === 'desktop_smart_paste' &&
        !postcondition &&
        rawResult &&
        typeof rawResult === 'object' &&
        rawResult.ok === true &&
        rawResult.pasted === true &&
        rawResult.pasteVerified === false &&
        rawResult.verificationStatus === 'unverified';

      // VeriGUI rule: verified:false / ok:false / dialogClosed:false / pasted:false MUST NEVER pass as verified success!
      // Exception: when the caller supplied an explicit `postcondition` and the action dispatched (`clicked: true`),
      // evaluate the caller's authoritative `postcondition` (honoring any recalled `proactiveSettleMs`) to verify async effects.
      const deferToAuthoritativePostcondition =
        Boolean(postcondition) &&
        rawResult &&
        typeof rawResult === 'object' &&
        rawResult.clicked === true &&
        rawResult.verified === false &&
        rawResult.ok !== false;

      const explicitlyUnverified =
        !isUnreadableChromiumPaste &&
        !deferToAuthoritativePostcondition &&
        rawResult &&
        typeof rawResult === 'object' &&
        (rawResult.verified === false ||
          rawResult.pasteVerified === false ||
          rawResult.pasted === false ||
          rawResult.dialogClosed === false ||
          rawResult.ok === false);

      if (explicitlyUnverified) {
        verified = false;
        failureClass = classifyFailure(rawResult);
        if (failureClass === FAILURE_CLASSES.UNKNOWN) failureClass = FAILURE_CLASSES.NO_EFFECT;
      } else if (postcondition) {
        if (attempt === 1 && proactiveSettleMs > 0) {
          await new Promise((r) => setTimeout(r, proactiveSettleMs));
        }
        const post = await evaluatePostcondition(postcondition, {
          hub,
          hwnd: currentParams.hwnd || rawResult?.window?.hwnd || null,
          ref: currentParams.ref || null,
          result: rawResult,
          timeoutMs: Math.min(3500, timeoutMs)
        });
        if (post.checked && !post.verified) {
          verified = false;
          failureClass = FAILURE_CLASSES.NO_EFFECT;
          caughtErr = Object.assign(new Error(`[NO_EFFECT] ${post.reason}`), {
            errorCode: 'POSTCONDITION_FAILED',
            inputSent: true,
            postconditionResult: post
          });
          lastCaughtErr = caughtErr;
        } else if (post.checked) {
          if (rawResult && typeof rawResult === 'object') {
            rawResult = { ...rawResult, verified: true, verificationStatus: 'verified', verificationMethod: 'postcondition_verified' };
            lastRawResult = rawResult;
          }
          evidence.push({ attempt, phase: 'verify', strategy: lastStrategy, ok: true, postcondition: post.checks });
        }
      }
    } catch (err) {
      caughtErr = err;
      lastCaughtErr = err;
      lastRawResult = null;
      verified = false;
      failureClass = classifyFailure(err);
    }

    // SUCCESS PATH (zero unnecessary latency when attempt === 1!)
    if (verified && !caughtErr) {
      const healed = attempt > 1 || Boolean(rawResult?.focusRecovered === true);
      const effectiveFailureClass =
        attempt > 1 ? lastFailureClass : (rawResult?.focusRecovered === true ? FAILURE_CLASSES.WRONG_WINDOW : null);
      const effectiveStrategy =
        attempt > 1
          ? lastStrategy
          : (rawResult?.focusRecovered === true
              ? 'refocus_window'
              : (appliedRecalls.length > 0 ? `recalled:${appliedRecalls[0].fix}` : lastStrategy));
      evidence.push({ attempt, phase: 'act', strategy: effectiveStrategy, ok: true, verified: true });

      if (attempt === 1 && appliedRecalls.length > 0 && learningEngine) {
        try { learningEngine.recordRepeatFailurePrevented?.(); } catch (_pErr) {}
        for (const ar of appliedRecalls) {
          recordOutcomeUnified({
            appName: rawResult?.window?.processName || appMeta.appName,
            appVersion: appMeta.appVersion,
            windowPattern: rawResult?.window?.title || appMeta.windowTitle,
            failureClass: ar.failureClass,
            strategy: ar.fix,
            verifiedSuccess: true
          });
        }
      }

      if (healed && effectiveFailureClass && effectiveStrategy !== 'direct') {
        recordOutcomeUnified({
          appName: rawResult?.window?.processName || appMeta.appName,
          appVersion: appMeta.appVersion,
          windowPattern: rawResult?.window?.title || appMeta.windowTitle,
          failureClass: effectiveFailureClass,
          strategy: effectiveStrategy,
          verifiedSuccess: true
        });
        writeErrorJournal({
          appName: rawResult?.window?.processName || appMeta.appName,
          windowPattern: rawResult?.window?.title || appMeta.windowTitle,
          failureClass: effectiveFailureClass,
          recoveryTried: effectiveStrategy,
          outcome: 'recovered',
          verified: true,
          errorCode: effectiveFailureClass,
          errorSummary: `Recovered ${effectiveFailureClass} via ${effectiveStrategy} on attempt ${attempts}`,
          attemptCount: attempts
        });
      }
      if (rawResult && typeof rawResult === 'object') {
        const isChromiumUnv =
          toolName === 'desktop_smart_paste' &&
          !postcondition &&
          rawResult.pasteVerified === false &&
          rawResult.verificationStatus === 'unverified';
        return {
          ...rawResult,
          ...(isChromiumUnv
            ? {}
            : {
                ok: rawResult.ok !== undefined ? rawResult.ok : true,
                verified: rawResult.verified !== undefined ? rawResult.verified : true
              }),
          attempts,
          failureClass: effectiveFailureClass,
          strategyUsed: effectiveStrategy,
          healed,
          ...(appliedRecalls.length > 0 ? { recalledLessons: appliedRecalls } : {}),
          evidence
        };
      }
      return rawResult;
    }

    // FAILURE PATH — record evidence
    const errMsg = caughtErr?.message || rawResult?.mismatchReason || rawResult?.error || `${failureClass || 'NO_EFFECT'}`;
    lastFailureClass = failureClass || FAILURE_CLASSES.UNKNOWN;
    evidence.push({
      attempt,
      phase: 'failure',
      strategy: lastStrategy,
      failureClass: lastFailureClass,
      ok: false,
      detail: String(errMsg).slice(0, 180)
    });

    // HARD LIMIT 1: NEVER retry or auto-resume on hard safety blocks, pause, kill switch, or version skew!
    if (
      lastFailureClass === FAILURE_CLASSES.HARD_SAFETY_BLOCK ||
      lastFailureClass === FAILURE_CLASSES.VERSION_SKEW ||
      hub?.killSwitchLatched ||
      hub?.paused
    ) {
      const fatalErr = caughtErr || new Error(errMsg);
      fatalErr.healing = {
        attempts,
        failureClass: lastFailureClass,
        strategyUsed: lastStrategy,
        healed: false,
        verified: false,
        blockedBySafety: lastFailureClass === FAILURE_CLASSES.HARD_SAFETY_BLOCK,
        evidence
      };
      throw fatalErr;
    }

    // HARD LIMIT 2: NEVER repeat a non-idempotent action if input may already have been sent!
    const inputSent = wasInputPotentiallySent(lastFailureClass, caughtErr || rawResult);
    if (nonIdempotent && inputSent) {
      if (rawResult && typeof rawResult === 'object' && !caughtErr) {
        return {
          ...rawResult,
          ok: false,
          verified: false,
          errorCode: 'NON_IDEMPOTENT_UNCERTAIN',
          nonIdempotentStopped: true,
          attempts,
          failureClass: lastFailureClass,
          strategyUsed: lastStrategy,
          healed: false,
          evidence
        };
      }
      const stopErr = Object.assign(
        new Error(
          `[NON_IDEMPOTENT_UNCERTAIN] Stopped self-healing for non-idempotent action (${toolName}) after ${lastFailureClass}: input may already have been delivered and effect is unverified. Ask the user before retrying. Original: ${errMsg}`
        ),
        {
          errorCode: 'NON_IDEMPOTENT_UNCERTAIN',
          healing: {
            attempts,
            failureClass: lastFailureClass,
            strategyUsed: lastStrategy,
            healed: false,
            verified: false,
            nonIdempotentStopped: true,
            evidence
          }
        }
      );
      throw stopErr;
    }

    // Exhausted attempt budget?
    if (attempt >= maxAttempts) {
      break;
    }

    // HARD LIMIT 3: Loop breaker on repeated (action, stateHash)
    const stateHash = computeLoopStateHash(toolName, currentParams, lastFailureClass, errMsg);
    if (seenStateActions.has(stateHash) && lastFailureClass !== FAILURE_CLASSES.APP_BUSY_OR_CRASHED) {
      const loopErr = Object.assign(
        new Error(`[LOOP_BREAKER] Stopped healing ${toolName}: repeated identical state/failure (${lastFailureClass}). Original: ${errMsg}`),
        {
          errorCode: 'LOOP_BREAKER',
          healing: {
            attempts,
            failureClass: lastFailureClass,
            strategyUsed: lastStrategy,
            healed: false,
            verified: false,
            loopBreakerTripped: true,
            evidence
          }
        }
      );
      throw loopErr;
    }
    seenStateActions.add(stateHash);

    // Check unified CognitiveMemoryEngine (or legacy memoryStore) for best verified recovery strategy
    const memHint =
      learningEngine && typeof learningEngine.chooseRecoveryStrategy === 'function'
        ? learningEngine.chooseRecoveryStrategy({
            toolName,
            appName: appMeta.appName,
            appVersion: appMeta.appVersion,
            windowPattern: appMeta.windowTitle,
            fingerprint: targetFp,
            failureClass: lastFailureClass
          })
        : memoryStore && targetFp
          ? memoryStore.lookup({
              appName: appMeta.appName,
              appVersion: appMeta.appVersion,
              windowPattern: appMeta.windowTitle,
              fingerprintHash: hashFingerprint(targetFp),
              failureClass: lastFailureClass
            })
          : null;

    // U6: Dual-Mode Governance (`recommend_only`): classify & recommend fix strategy, perform 0 automatic recovery retries!
    if (healingMode === 'recommend_only') {
      recommendedStrategy = suggestRecoveryStrategy(lastFailureClass, memHint, {
        allowDismissPopups,
        postcondition
      });
      lastStrategy = `recommend_only:${recommendedStrategy}`;
      evidence.push({
        attempt,
        phase: 'recommend',
        failureClass: lastFailureClass,
        recommendedStrategy,
        autoRecoverySkipped: true
      });
      break;
    }

    // =========================================================================
    // BOUNDED RECOVERY LADDER (9 failure classes)
    // =========================================================================
    let recoveredPlan = false;

    // H5: Cold Semantic Intent Fingerprint fallback when RefCache has no prior ui_tree entry
    const effectiveTargetFp =
      targetFp ||
      (lastFailureClass === FAILURE_CLASSES.TARGET_GONE && (currentParams.name || currentParams.expect?.name || currentParams.query)
        ? buildElementFingerprint({
            role: currentParams.expect?.role || '',
            name: currentParams.name || currentParams.expect?.name || currentParams.query
          })
        : null);

    if (lastFailureClass === FAILURE_CLASSES.TARGET_GONE && effectiveTargetFp && hub?.native) {
      // Re-find element by 8-attribute (or cold semantic) fingerprint with strict ambiguity rejection!
      const tree = await hub.native.call(
        'ui_tree',
        { ...(currentParams.hwnd ? { hwnd: currentParams.hwnd } : {}), maxDepth: 16, maxElements: 350 },
        Math.min(5000, timeoutMs)
      );
      const match = matchFingerprintCandidates(effectiveTargetFp, tree?.elements || [], {
        windowBounds: tree?.window?.bounds || null
      });
      if (match.matched && match.candidate?.ref) {
        const nextParams = { ...currentParams, ref: match.candidate.ref };
        delete nextParams.name;
        delete nextParams.query;
        if (tree?.window?.hwnd && !nextParams.hwnd) nextParams.hwnd = tree.window.hwnd;
        currentParams = nextParams;
        if (!targetFp) targetFp = effectiveTargetFp;
        lastStrategy = 'fingerprint_refind';
        evidence.push({
          attempt,
          phase: 'recover',
          strategy: lastStrategy,
          coldSemanticFallback: !opts.fingerprint && !params?.fingerprint && effectiveTargetFp === targetFp,
          newRef: match.candidate.ref,
          newName: match.candidate.name || '',
          score: match.score,
          margin: match.margin
        });
        recoveredPlan = true;
      } else {
        const ambErr = Object.assign(
          new Error(
            match.ambiguous
              ? `[AMBIGUOUS_TARGET] Fingerprint recovery refused ambiguous match for ${toolName}: ${match.reason}`
              : `[TARGET_GONE] Fingerprint recovery could not uniquely re-locate target for ${toolName}: ${match.reason}`
          ),
          {
            errorCode: match.ambiguous ? 'AMBIGUOUS_TARGET' : 'TARGET_GONE',
            healing: {
              attempts,
              failureClass: lastFailureClass,
              strategyUsed: 'fingerprint_refind_refused',
              healed: false,
              verified: false,
              ambiguous: Boolean(match.ambiguous),
              topCandidates: match.topCandidates,
              evidence
            }
          }
        );
        throw ambErr;
      }
    } else if (lastFailureClass === FAILURE_CLASSES.WRONG_WINDOW && hub?.native) {
      // Re-focus intended non-sensitive window, verify foreground, retry safely!
      const focusReq = { action: 'focus', showCursor: false };
      if (currentParams.hwnd) focusReq.hwnd = currentParams.hwnd;
      else if (currentParams.titleContains) focusReq.titleContains = currentParams.titleContains;
      else if (currentParams.processName) focusReq.processName = currentParams.processName;
      if (focusReq.hwnd || focusReq.titleContains || focusReq.processName) {
        if (typeof hub._enforceSensitiveWindowGuard === 'function') {
          await hub._enforceSensitiveWindowGuard(toolName, currentParams, {});
        }
        await hub.native.call('focus_window', focusReq, Math.min(4000, timeoutMs));
        await new Promise((r) => setTimeout(r, 70));
        lastStrategy = 'refocus_window';
        evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, hwnd: focusReq.hwnd || null });
        recoveredPlan = true;
      }
    } else if (
      lastFailureClass === FAILURE_CLASSES.CAPTURE_STALE &&
      currentParams.captureId &&
      (currentParams.ref || currentParams.name || currentParams.expect || targetFp) &&
      hub?.native
    ) {
      // H8: Prefer semantic ref re-bind via targetFp when available (immune to window resize/move!)
      let reboundByFp = false;
      if (targetFp) {
        try {
          const staleTree = await hub.native.call(
            'ui_tree',
            { ...(currentParams.hwnd ? { hwnd: currentParams.hwnd } : {}), maxDepth: 16, maxElements: 350 },
            Math.min(4500, timeoutMs)
          );
          const staleMatch = matchFingerprintCandidates(targetFp, staleTree?.elements || [], {
            windowBounds: staleTree?.window?.bounds || null
          });
          if (staleMatch.matched && staleMatch.candidate?.ref) {
            const nextP = { ...currentParams, ref: staleMatch.candidate.ref };
            delete nextP.captureId;
            delete nextP.x;
            delete nextP.y;
            if (staleTree?.window?.hwnd && !nextP.hwnd) nextP.hwnd = staleTree.window.hwnd;
            currentParams = nextP;
            lastStrategy = 'fingerprint_refind';
            evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, fromStaleCapture: true, newRef: staleMatch.candidate.ref, score: staleMatch.score });
            recoveredPlan = true;
            reboundByFp = true;
          }
        } catch (_stFpErr) {}
      }
      if (!reboundByFp) {
        // Only auto-recapture when we have a semantic anchor to re-verify; raw pixel-only stale captures MUST refuse!
        const freshShot = await hub.executeTool(
          'desktop_screenshot',
          {
            ...(currentParams.hwnd ? { hwnd: currentParams.hwnd } : {}),
            backgroundCapture: true
          },
          Math.min(6000, timeoutMs),
          { _holdsDesktopMutex: true }
        );
        if (freshShot && freshShot.captureId) {
          currentParams = { ...currentParams, captureId: freshShot.captureId };
          if (freshShot.window?.hwnd && !currentParams.hwnd) currentParams.hwnd = freshShot.window.hwnd;
          lastStrategy = 'fresh_capture_resolve';
          evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, newCaptureId: freshShot.captureId });
          recoveredPlan = true;
        }
      }
    } else if (lastFailureClass === FAILURE_CLASSES.TARGET_MISMATCH && hub?.native) {
      // Report blocker details; ONLY dismiss known harmless popups if caller explicitly passed allowDismissPopups: true!
      let blockerWin = null;
      try {
        const activeWin = await hub.native.call('get_active_window', {}, 1500);
        if (activeWin && activeWin.hwnd && Number(activeWin.hwnd) !== Number(currentParams.hwnd || 0)) {
          blockerWin = activeWin;
        }
      } catch (_bErr) {}
      if (blockerWin) {
        evidence.push({
          attempt,
          phase: 'blocker_detected',
          blockerHwnd: blockerWin.hwnd,
          blockerTitle: String(blockerWin.title || '').slice(0, 80),
          blockerProcess: String(blockerWin.processName || '').slice(0, 48)
        });
      }
      // H5: Safe refocus when covered by an unrelated, non-TopMost, non-dialog, non-sensitive normal window
      const isPopupLikeBlocker = Boolean(
        blockerWin && (blockerWin.isTopMost !== false || /popup|dialog|modal|promo|tip|alert|cookie|banner|toast|consent/i.test(String(blockerWin.title || '')))
      );
      if (
        !allowDismissPopups &&
        blockerWin &&
        currentParams.hwnd &&
        (allowRefocusOccluded || !isPopupLikeBlocker) &&
        !checkWindowSafety(blockerWin).blocked
      ) {
        if (typeof hub._enforceSensitiveWindowGuard === 'function') {
          await hub._enforceSensitiveWindowGuard(toolName, currentParams, {});
        }
        await hub.native.call('focus_window', { hwnd: currentParams.hwnd, action: 'focus', showCursor: false }, Math.min(3500, timeoutMs));
        await new Promise((r) => setTimeout(r, 70));
        lastStrategy = 'refocus_occluded_target';
        evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, hwnd: currentParams.hwnd, blockerHwnd: blockerWin.hwnd });
        recoveredPlan = true;
      } else if (allowDismissPopups) {
        // Hard safety: NEVER touch or dismiss a sensitive window (password/payment/UAC)!
        if (blockerWin && checkWindowSafety(blockerWin).blocked) {
          const secErr = Object.assign(
            new Error(`[Sensitive Window Blocked] Refused to dismiss sensitive covering window "${blockerWin.title || ''}".`),
            {
              errorCode: 'SENSITIVE_WINDOW_BLOCKED',
              healing: {
                attempts,
                failureClass: FAILURE_CLASSES.HARD_SAFETY_BLOCK,
                strategyUsed: 'refuse_sensitive_blocker',
                healed: false,
                verified: false,
                blockedBySafety: true,
                evidence
              }
            }
          );
          throw secErr;
        }
        const scanHwnds = [];
        if (blockerWin && blockerWin.hwnd) scanHwnds.push(blockerWin.hwnd);
        if (currentParams.hwnd && !scanHwnds.includes(currentParams.hwnd)) scanHwnds.push(currentParams.hwnd);
        for (const scanHwnd of scanHwnds) {
          const tree = await hub.native.call(
            'ui_tree',
            { hwnd: scanHwnd, maxDepth: 12, maxElements: 200 },
            Math.min(4000, timeoutMs)
          );
          if (tree?.window && checkWindowSafety(tree.window).blocked) continue;
          const dismissBtn = (tree?.elements || []).find((e) => {
            const r = String(e.role || '').toLowerCase();
            const n = normalizeTokenText(e.name);
            return (r === 'button' || r === 'hyperlink') && allowedPopupLabels.some((lbl) => n === normalizeTokenText(lbl));
          });
          if (dismissBtn && dismissBtn.ref) {
            await hub.native.call(
              'invoke',
              { ref: dismissBtn.ref, hwnd: scanHwnd, movePointer: false, noPhysicalMouse: true, backgroundOnly: true },
              3000
            );
            await new Promise((r) => setTimeout(r, 110));
            // Scanning a separate popup window replaces native RefCache; immediately restore/rebind target window ref so next attempt succeeds in 1 step!
            if (currentParams.hwnd && scanHwnd !== currentParams.hwnd) {
              try {
                const refreshed = await hub.native.call(
                  'ui_tree',
                  { hwnd: currentParams.hwnd, maxDepth: 16, maxElements: 350 },
                  Math.min(4000, timeoutMs)
                );
                if (targetFp && refreshed?.elements) {
                  const rebound = matchFingerprintCandidates(targetFp, refreshed.elements, {
                    windowBounds: refreshed?.window?.bounds || null
                  });
                  if (rebound.matched && rebound.candidate?.ref) {
                    currentParams = { ...currentParams, ref: rebound.candidate.ref };
                  }
                }
              } catch (_rErr) {}
            }
            lastStrategy = 'dismiss_allowed_popup';
            evidence.push({
              attempt,
              phase: 'recover',
              strategy: lastStrategy,
              popupHwnd: scanHwnd,
              dismissedRef: dismissBtn.ref,
              label: dismissBtn.name
            });
            recoveredPlan = true;
            break;
          }
        }
      }
    } else if (lastFailureClass === FAILURE_CLASSES.NO_EFFECT) {
      // If a raw coordinate click without ref/name and without postcondition had no effect (e.g. static DeadPanel),
      // do NOT blindly re-click dead pixels — stop honestly on attempt 1!
      const isRawNoPostconditionClick =
        toolName === 'desktop_click' && !currentParams.ref && !currentParams.name && !postcondition;
      if (!isRawNoPostconditionClick) {
        if (postcondition) {
          // H6: Adaptive bounded settle checks [180, 320, 500] ms capped by remaining maxHealingMs budget
          const waitSteps = [180, 320, 500];
          for (const ms of waitSteps) {
            const remainingBudget = maxHealingMs - (Date.now() - startedAt);
            if (remainingBudget < 80) break;
            const actualWait = Math.min(ms, remainingBudget);
            await new Promise((r) => setTimeout(r, actualWait));
            const recheck = await evaluatePostcondition(postcondition, {
              hub,
              hwnd: currentParams.hwnd || rawResult?.window?.hwnd || null,
              ref: currentParams.ref || null,
              result: rawResult,
              timeoutMs: Math.min(3500, timeoutMs)
            });
            if (recheck.checked && recheck.verified) {
              lastStrategy = 'wait_for_settle_verify';
              evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, ok: true, waitedMs: actualWait, postcondition: recheck.checks });
              recordOutcomeUnified({
                appName: rawResult?.window?.processName || appMeta.appName,
                appVersion: appMeta.appVersion,
                windowPattern: rawResult?.window?.title || appMeta.windowTitle,
                failureClass: FAILURE_CLASSES.NO_EFFECT,
                strategy: lastStrategy,
                verifiedSuccess: true
              });
              writeErrorJournal({
                appName: rawResult?.window?.processName || appMeta.appName,
                windowPattern: rawResult?.window?.title || appMeta.windowTitle,
                failureClass: FAILURE_CLASSES.NO_EFFECT,
                recoveryTried: lastStrategy,
                outcome: 'recovered',
                verified: true,
                errorCode: 'NO_EFFECT',
                errorSummary: `Slow-load postcondition verified after ${ms}ms settle`,
                attemptCount: attempts
              });
              return {
                ...(rawResult && typeof rawResult === 'object' ? rawResult : { ok: true }),
                ok: true,
                verified: true,
                attempts,
                failureClass: FAILURE_CLASSES.NO_EFFECT,
                strategyUsed: lastStrategy,
                healed: true,
                evidence
              };
            }
          }
        }
        // If caller gave a ref on an idempotent click/set_value, try alternate safe UIA pattern (never physical mouse!)
        if ((currentParams.ref || currentParams.name) && (toolName === 'desktop_click' || toolName === 'desktop_set_value') && !currentParams._healingAlternatePattern) {
          lastStrategy = memHint?.status === 'promoted' ? memHint.strategy : 'alternate_uia_pattern';
          currentParams = { ...currentParams, _healingAlternatePattern: true };
          evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, promotedMemoryUsed: Boolean(memHint?.status === 'promoted') });
          recoveredPlan = true;
        }
      }
    } else if (lastFailureClass === FAILURE_CLASSES.NO_BACKGROUND_PATH && hub?.native) {
      // Escalate: UIA InvokePattern/ValuePattern -> Chrome CDP -> ask caller (NEVER take physical mouse silently!)
      // Skip redundant UIA invoke escalation if the error already proved Invoke patterns are missing on the control.
      const alreadyTriedInvoke = /does not expose invoke|uia_background_invoke|background uia invoke failed/i.test(errMsg);
      if (toolName === 'desktop_click' && (currentParams.ref || currentParams.name) && !currentParams._triedUiaInvokeEscalation && !alreadyTriedInvoke) {
        currentParams = { ...currentParams, _triedUiaInvokeEscalation: true };
        lastStrategy = 'escalate_uia_invoke';
        evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, ref: currentParams.ref || null, name: currentParams.name || null });
        recoveredPlan = true;
      }
    } else if (lastFailureClass === FAILURE_CLASSES.ENGINE_OR_CDP_DEAD) {
      // H4: CDP hub failover when a Chrome federation hub dies; otherwise native daemon watchdog restart + immediate targetFp re-bind!
      const isCdpDeath = toolName === 'desktop_browser_handoff' || /cdp.*(?:closed|disconnected|econnrefused)|chrome hub/i.test(errMsg);
      if (isCdpDeath && toolName === 'desktop_browser_handoff') {
        try {
          const { probeChromeHubs } = require('./chrome-federation');
          const probed = await probeChromeHubs({ timeoutMs: 800 });
          const onlineHubs = (probed?.hubs || []).filter((h) => h && h.online && Number(h.port) !== Number(currentParams.port || 0));
          if (onlineHubs.length > 0) {
            const alt = onlineHubs[0];
            currentParams = { ...currentParams, port: alt.port, preferredBrand: alt.brand || currentParams.preferredBrand };
            lastStrategy = 'cdp_hub_failover';
            evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, newPort: alt.port, brand: alt.brand || null });
            recoveredPlan = true;
          }
        } catch (_cdpFailErr) {}
      }
      if (!recoveredPlan && hub?.native) {
        // Watchdog restart native daemon, restore safety/session state, run ping self-test, AND re-bind targetFp immediately!
        try {
          await hub.native.stop();
        } catch (_sErr) {}
        await hub.native.start();
        if (typeof hub._loadSafetyStateFromDisk === 'function') {
          hub._loadSafetyStateFromDisk({ force: true });
        }
        const pingRes = await hub.native.call('ping', {}, 4000);
        if (pingRes && (pingRes.pid || pingRes.ok !== false)) {
          let reboundRef = null;
          if (targetFp && (currentParams.ref || currentParams.name)) {
            try {
              const postRestartTree = await hub.native.call(
                'ui_tree',
                { ...(currentParams.hwnd ? { hwnd: currentParams.hwnd } : {}), maxDepth: 16, maxElements: 350 },
                Math.min(4500, timeoutMs)
              );
              const postMatch = matchFingerprintCandidates(targetFp, postRestartTree?.elements || [], {
                windowBounds: postRestartTree?.window?.bounds || null
              });
              if (postMatch.matched && postMatch.candidate?.ref) {
                currentParams = { ...currentParams, ref: postMatch.candidate.ref };
                delete currentParams.name;
                delete currentParams.query;
                reboundRef = postMatch.candidate.ref;
              } else if (postMatch.ambiguous) {
                throw Object.assign(
                  new Error(`[AMBIGUOUS_TARGET] Post-restart fingerprint rebind refused ambiguous match for ${toolName}: ${postMatch.reason}`),
                  {
                    errorCode: 'AMBIGUOUS_TARGET',
                    healing: { attempts, failureClass: lastFailureClass, strategyUsed: 'watchdog_rebind_refused', healed: false, verified: false, ambiguous: true, evidence }
                  }
                );
              }
            } catch (rbErr) {
              if (rbErr?.errorCode === 'AMBIGUOUS_TARGET') throw rbErr;
            }
          }
          lastStrategy = 'watchdog_native_restart';
          evidence.push({
            attempt,
            phase: 'recover',
            strategy: lastStrategy,
            newPid: pingRes.pid || hub.native.pid || null,
            ...(reboundRef ? { reboundRef } : {})
          });
          recoveredPlan = true;
        }
      }
    } else if (lastFailureClass === FAILURE_CLASSES.APP_BUSY_OR_CRASHED && hub?.native) {
      const waitMs = attempt === 1 ? 220 : 450;
      await new Promise((r) => setTimeout(r, waitMs));
      let alive = false;
      if (currentParams.hwnd) {
        try {
          const info = await hub.native.call('get_window_info', { hwnd: currentParams.hwnd }, 2000);
          alive = Boolean(info && info.hwnd);
        } catch (_wErr) {
          alive = false;
        }
      }
      if (alive) {
        lastStrategy = 'backoff_wait_app_ready';
        evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, waitMs });
        recoveredPlan = true;
      } else if (allowRelaunch && relaunchTarget) {
        // Explicit opt-in relaunch only (still goes through hub's safety & launch check!)
        await hub.executeTool('desktop_launch_app', { target: relaunchTarget }, Math.min(8000, timeoutMs), { _holdsDesktopMutex: true });
        await new Promise((r) => setTimeout(r, 450));
        // If we had a titleContains/processName, re-bind new hwnd
        try {
          const list = await hub.native.call('list_windows', { filter: currentParams.titleContains || currentParams.processName || '' }, 3000);
          const reopened = (list?.windows || [])[0];
          if (reopened?.hwnd) {
            currentParams = { ...currentParams, hwnd: reopened.hwnd };
          }
        } catch (_lErr) {}
        lastStrategy = 'explicit_app_relaunch';
        evidence.push({ attempt, phase: 'recover', strategy: lastStrategy, relaunchTarget });
        recoveredPlan = true;
      }
    }

    if (!recoveredPlan) {
      break;
    }
  }

  // Final unrecovered failure: log redacted error journal record + decay strategy confidence; never report verified:true!
  const finalErrDetail = evidence[evidence.length - 1]?.detail || lastCaughtErr?.message || 'unverified outcome';
  if (lastFailureClass && lastStrategy !== 'direct') {
    recordOutcomeUnified({
      appName: appMeta.appName,
      appVersion: appMeta.appVersion,
      windowPattern: appMeta.windowTitle,
      failureClass: lastFailureClass,
      strategy: lastStrategy,
      verifiedSuccess: false
    });
  }
  writeErrorJournal({
    appName: appMeta.appName,
    windowPattern: appMeta.windowTitle,
    failureClass: lastFailureClass || FAILURE_CLASSES.UNKNOWN,
    recoveryTried: lastStrategy,
    outcome: 'failed',
    verified: false,
    errorCode: lastCaughtErr?.errorCode || lastFailureClass || 'UNVERIFIED',
    errorSummary: finalErrDetail,
    attemptCount: attempts
  });

  // If the underlying tool returned a structured unverified result (e.g. DeadPanel verified:false or
  // desktop_select_file dialogClosed:false), return it honestly with ok:false, verified:false and full healing metadata
  // (NEVER reporting verified:false as ok:true!).
  if (lastRawResult && typeof lastRawResult === 'object' && (!lastCaughtErr || lastCaughtErr.errorCode === 'POSTCONDITION_FAILED')) {
    return {
      ...lastRawResult,
      ok: false,
      verified: false,
      ...(lastCaughtErr?.errorCode === 'POSTCONDITION_FAILED'
        ? { error: lastCaughtErr.message, errorCode: 'POSTCONDITION_FAILED', postconditionResult: lastCaughtErr.postconditionResult }
        : {}),
      attempts,
      failureClass: lastFailureClass || FAILURE_CLASSES.NO_EFFECT,
      strategyUsed: lastStrategy,
      healingMode,
      ...(recommendedStrategy ? { recommendedStrategy } : {}),
      healed: false,
      evidence
    };
  }

  // Otherwise preserve the underlying Error (and its exact errorCode) while attaching the full .healing record!
  const finalErr =
    lastCaughtErr ||
    Object.assign(
      new Error(
        `[${lastFailureClass || 'UNVERIFIED'}] ${toolName} failed after ${attempts} attempt(s) (strategy=${lastStrategy}): ${evidence[evidence.length - 1]?.detail || 'unverified outcome'}`
      ),
      { errorCode: lastFailureClass || 'NO_EFFECT' }
    );
  if (!finalErr.healing) {
    finalErr.healing = {
      attempts,
      failureClass: lastFailureClass || FAILURE_CLASSES.UNKNOWN,
      strategyUsed: lastStrategy,
      healingMode,
      ...(recommendedStrategy ? { recommendedStrategy } : {}),
      healed: false,
      verified: false,
      evidence
    };
  }
  throw finalErr;
}

module.exports = {
  FAILURE_CLASSES,
  WRITE_TOOLS_FOR_HEALING,
  VALID_HEALING_MODES,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_HEALING_MS,
  FINGERPRINT_MIN_SCORE,
  FINGERPRINT_MIN_MARGIN,
  shouldHealTool,
  suggestRecoveryStrategy,
  isHardSafetyBlock,
  isNonIdempotentAction,
  classifyFailure,
  wasInputPotentiallySent,
  buildElementFingerprint,
  hashFingerprint,
  scoreFingerprintPair,
  matchFingerprintCandidates,
  sanitizeWindowPattern,
  HealingMemoryStore,
  evaluatePostcondition,
  runWriteWithSelfHealing
};

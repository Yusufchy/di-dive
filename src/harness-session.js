/**
 * DI Dive — Append-Only Durable Event-Sourced Session Log & 3-Tier Context Compaction (`src/harness-session.js`).
 * Zero external runtime dependencies — pure Node.js (>= 18).
 *
 * Implements:
 *   1. `DurableSessionStore` (`~/.di-dive/sessions/<sessionId>.jsonl`):
 *      - Strictly append-only JSONL event stream across 8 canonical event types:
 *        `session_start`, `user_turn`, `tool_call`, `tool_result`, `compaction`,
 *        `checkpoint`, `verification`, `session_end`.
 *      - Deep secret redaction (`redactSecrets` + AWS/PEM/URL/key scrubbing), zero raw base64
 *        screenshots/audio, zero raw clipboard contents, and PII scrubbing before persistence.
 *      - Bounded storage with crash-safe compact rotation (max 2 MB/session) and session
 *        retention pruning (max 25 sessions).
 *      - Strict `sessionId` validation/sanitization with zero path-traversal surface.
 *      - Deterministic crash-safe `wake(sessionId)` replay that reconstructs active state
 *        (`sessionId`, `host`, `activeProject`, `activeConstraints`, `completedConsequentialSteps`,
 *        `pendingSteps`, `lastCompactedSummary`, `eventCount`, `resumable`, etc.) without
 *        duplicating completed or mid-flight uncertain consequential actions.
 *      - `listSessions()` and `deleteSession(sessionId)`.
 *
 *   2. 3-Tier Context Auto-Compaction (`compactToolOutput`, `compactSessionHistory`):
 *      - Tier 1 (Large Output Budgeting): Caps oversized `desktop_ui_tree` / `desktop_find_elements`
 *        nodes prioritizing focused/editable/interactive elements while preserving `ref` & `bounds`;
 *        strips/summarizes oversized or text-only base64 image payloads while preserving `captureId`,
 *        dimensions, and `delta`; trims long stdout/DOM strings cleanly with exact `bytesSaved`
 *        and `estimatedTokensSaved`.
 *      - Tier 2 (Stale Observation Pruning): Drops superseded intermediate `desktop_screenshot` /
 *        `desktop_ui_tree` / `desktop_list_windows` observations older than the latest N turns
 *        while preserving every active constraint, ref map, file path, and error record.
 *      - Tier 3 (Structured Semantic Summary): Produces a deterministic compact state capsule
 *        (`goal`, `host`, `constraints`, `verifiedSteps`, `openErrors`, `activeRefs`, `nextSafeAction`)
 *        keeping total context strictly under `maxTokenBudget` while NEVER dropping negative user
 *        constraints (`don't push`, `don't send`, `read_only`, Bengali/Banglish negations) or
 *        safety states.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  AUTONOMY_MODES,
  normalizeAutonomyModeFailClosed,
  redactSecrets,
  isWriteTool,
  classifyActionTier,
  RISK_TIERS
} = require('./security');
const { resolveDefaultStateDir } = require('./config');

const SESSION_EVENT_TYPES = Object.freeze([
  'session_start',
  'user_turn',
  'tool_call',
  'tool_result',
  'compaction',
  'checkpoint',
  'verification',
  'session_end'
]);

const VALID_EVENT_TYPE_SET = Object.freeze(new Set(SESSION_EVENT_TYPES));

const DEFAULT_MAX_SESSIONS = 25;
const DEFAULT_MAX_SESSION_BYTES = 2 * 1024 * 1024; // 2 MB
const DEFAULT_MAX_EVENT_BYTES = 64 * 1024; // 64 KB cap per persisted event
const DEFAULT_MAX_UI_ELEMENTS = 60;
const DEFAULT_MAX_STRING_LENGTH = 4000;
const DEFAULT_MAX_BASE64_CHARS = 16384;
const DEFAULT_KEEP_RECENT_TURNS = 3;
const DEFAULT_MAX_TOKEN_BUDGET = 8000;

const STALE_OBSERVATION_TOOLS = Object.freeze(new Set([
  'desktop_screenshot',
  'desktop_ui_tree',
  'desktop_list_windows',
  'desktop_find_elements',
  'desktop_status'
]));

const WINDOWS_RESERVED_NAMES_RE = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\..*)?$/i;
const VALID_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const PATH_TRAVERSAL_RE = /(?:\.\.|[/\\:\0*?"<>|]|%(?:2e|2f|5c|00|25))/i;
const UNSAFE_OBJECT_KEYS = Object.freeze(new Set(['__proto__', 'constructor', 'prototype']));

function clampPositiveInt(raw, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function safeJsonStringify(value) {
  const seen = new WeakSet();
  return JSON.stringify(value, (_key, val) => {
    if (typeof val === 'bigint') return val.toString();
    if (typeof val === 'function') return undefined;
    if (val && typeof val === 'object') {
      if (seen.has(val)) return '[Circular]';
      seen.add(val);
    }
    return val;
  });
}

const SECRET_KEY_RE = /^(?:password|passwd|pwd|secret|secretKey|secret_key|apiKey|api_key|accessToken|access_token|refreshToken|refresh_token|authToken|auth_token|bearerToken|bearer_token|privateKey|private_key|clientSecret|client_secret|authorization|cookie|cookies|setCookie|set_cookie|sessionToken|session_token|token|credentials)$/i;
const CLIPBOARD_KEY_RE = /^(?:clipboard|clipboardText|clipboard_text|rawClipboard|raw_clipboard|clipboardContent|clipboard_content)$/i;
const BASE64_KEY_RE = /^(?:base64|imageBase64|image_base64|screenshotBase64|screenshot_base64|audioBase64|audio_base64|pngBase64|jpegBase64|webpBase64|rawImage|raw_image|imageData|image_data|dataUri|data_uri|dataUrl|data_url)$/i;

const EXTRA_SECRET_PATTERNS = Object.freeze([
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\b(?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16}\b/g, '[REDACTED]'],
  [/(https?:\/\/)([^:@/\s]{1,64}):([^@/\s]{1,128})@/gi, '$1[REDACTED]:[REDACTED]@'],
  [/\b(?:sk-ant|sk-proj|sk-live|sk-test|rk-live|pk-live)[-_A-Za-z0-9]{10,}\b/g, '[REDACTED]'],
  [/\b(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, '[REDACTED_AUTH]']
]);

const DATA_URI_BASE64_RE = /data:(?:image|audio|video|application\/octet-stream)[a-z0-9.+-/]*;base64,[A-Za-z0-9+/=\s_-]{32,}/gi;
const EMBEDDED_IMAGE_MAGIC_B64_RE = /(?:iVBORw0KGgo|\/9j\/4AAQ|R0lGOD[lh]|UklGR)[A-Za-z0-9+/=_-]{64,}/g;
const STANDALONE_BASE64_RE = /^[A-Za-z0-9+/=_-]{200,}$/;

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const PHONE_RE = /(?:(?:\+\d{1,3}[\s.-])?\(\d{3}\)[\s.-]?\d{3}[\s.-]\d{4}|\+\d{1,3}[\s.-]\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b)/g;
const CARD_CANDIDATE_RE = /\b(?:\d[ -]?){13,19}\b/g;

const FILE_PATH_RE = /(?:[A-Za-z]:\\[^\s"'`<>|,;)\]}]+|\/(?:Users|home|workspace|projects|tmp|var|etc|opt)\/[^\s"'`<>|,;)\]}]+)/g;

const NEGATIVE_CONSTRAINT_CATALOG = Object.freeze([
  {
    id: 'no_push',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+(?:git\s+)?push\b|\bpush\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)\b|পুশ\s+কর(?:বেন|বে|ো|িস|বি|ুন|েন)?\s*না/iu,
    label: "Do not git push (don't push)"
  },
  {
    id: 'no_send',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+(?:send|reply|post)\b|\b(?:(?:pathab[eo]n?|pathao|pathais|pathabi|pathan)\s*na|pathaona|(?:send|post)\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)|reply\s+(?:(?:dib[eo]n?|dio|dis|dibi|din)\s*na|diona))\b|(?:পাঠা(?:ও|বে|বেন|ইস|বি|ন)?\s*না|পাঠিও\s*না|(?:সেন্ড|পোস্ট)\s+কর(?:বে|বেন|ো|িস|বি|ুন|েন)?\s*না|রিপ্লাই\s+দি(?:বে|বেন|ও|স|বি|ন)?\s*না)/iu,
    label: "Do not send, reply, or post externally (don't send)"
  },
  {
    id: 'no_delete',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+(?:delete|remove|erase|wipe|reset)\b|\b(?:(?:delete|remove|reset)\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)|(?:muche\s+felb[eo]n?|muche\s+felo|muicha\s+dis|muicha\s+felbi)\s*na)\b|(?:(?:ডিলিট|রিসেট)\s+কর(?:বে|বেন|ো|িস|বি|ুন|েন)?\s*না|(?:মুছে|মুইছা)\s*(?:ফেল(?:বে|বেন|ো|বি)?|দিস|কর(?:বে|বেন|ো|িস|বি|ুন)?)?\s*না)/iu,
    label: "Do not delete, remove, or reset (don't delete)"
  },
  {
    id: 'no_deploy',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+deploy(?:\s+to\s+prod(?:uction)?)?\b|\bdeploy\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)\b|(?:ডিপ্ল|ডেপ্ল)(?:য়|য\u09BC)\s+কর(?:বে|বেন|ো|িস|বি|ুন|েন)?\s*না/iu,
    label: "Do not deploy to production (don't deploy)"
  },
  {
    id: 'no_publish',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+publish\b|\bnot\s+public\b|\b(?:publish|public)\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)\b|(?:পাবলিশ|পাবলিক)\s+কর(?:বে|বেন|ো|িস|বি|ুন|েন)?\s*না/iu,
    label: "Do not publish publicly (don't publish)"
  },
  {
    id: 'no_submit',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+submit(?:ting)?\b|\bsubmit\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)\b|সাবমিট\s+কর(?:বে|বেন|ো|িস|বি|ুন|েন)?\s*না/iu,
    label: "Do not submit forms (don't submit)"
  },
  {
    id: 'read_only',
    re: /\bread[_ -]?only\b|\b(?:inspect|check|read)\s+only\b|\bjust\s+check\b|\bwithout\s+(?:changing|modifying|editing)\b|\b(?:shudhu|sudhu)\s+(?:check|dekh[eo]n?)\b|\bkono\s+change\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun)\s*na|korona)\b|(?:শুধু\s*(?:[\u0980-\u09FF\w]+\s+){0,2}(?:দেখুন|দেখো|চেক|রিড)|রিড[- ]?অনলি|(?:কোনো|কিছু)\s*পরিবর্তন\s*কর(?:বেন|বে|ো|িস|বি|ুন|েন)?\s*না)/iu,
    label: 'Strict read_only mode: inspect only, do not mutate'
  },
  {
    id: 'draft_only',
    re: /\b(?:draft\s+only|save\s+(?:as\s+|it\s+in\s+)?drafts?|only\s+draft)\b|(?:শুধু|আগে)\s+ড্রাফট/iu,
    label: 'Draft only: prepare draft and wait for user review'
  },
  {
    id: 'no_restart',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+restart(?:ing)?\b|\brestart\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun|koren)\s*na|korona)\b|রিস্টার্ট\s+কর(?:বে|বেন|ো|িস|বি|ুন|েন)?\s*না/iu,
    label: "Do not restart services (don't restart)"
  },
  {
    id: 'no_modify_security',
    re: /\b(?:don['’]?t|do\s+not|never|without)\s+(?:change|modify|weaken|disable)\s+(?:security|safety|permissions?|guards?)\b|\bsecurity\s+change\s+(?:(?:korb[eo]n?|koro|koris|korbi|korun)\s*na|korona)\b|সিকিউরিটি\s+(?:সেটিংস\s+)?পরিবর্তন\s+কর(?:বেন|বে|ো|িস|বি|ুন|েন)?\s*না/iu,
    label: 'Do not modify or weaken security settings'
  }
]);

const GENERIC_NEGATIVE_CLAUSE_RE = /\b((?:don['’]?t|do\s+not|never)\s+[a-z][a-z0-9 _/-]{2,64})/gi;

const EDITABLE_ROLES = Object.freeze(new Set([
  'edit', 'document', 'combobox', 'searchbox', 'richedit', 'textbox', 'textarea', 'input', 'spinbutton'
]));

const INTERACTIVE_ROLES = Object.freeze(new Set([
  'button', 'link', 'hyperlink', 'menuitem', 'tabitem', 'checkbox', 'radiobutton',
  'listitem', 'treeitem', 'slider', 'togglebutton', 'splitbutton', 'toolbar',
  'menuitemcheckbox', 'menuitemradio', 'switch', 'option', 'menubar', 'menu'
]));

const EDITABLE_PATTERNS = Object.freeze(new Set(['value', 'valuepattern', 'text', 'textpattern']));
const INTERACTIVE_PATTERNS = Object.freeze(new Set([
  'invoke', 'invokepattern', 'toggle', 'togglepattern', 'selectionitem',
  'selectionitempattern', 'expandcollapse', 'expandcollapsepattern', 'rangevalue'
]));

function modeStrictnessRank(mode) {
  const m = String(mode || '').trim().toLowerCase();
  if (m === AUTONOMY_MODES.READ_ONLY) return 3;
  if (m === AUTONOMY_MODES.ASK) return 2;
  if (m === AUTONOMY_MODES.AUTO) return 1;
  return 0;
}

/**
 * Deterministic UTF-8 token estimator (~4 bytes per token).
 */
function estimateTokens(value) {
  if (value === null || value === undefined) return 0;
  const str = typeof value === 'string' ? value : safeJsonStringify(value);
  if (!str) return 0;
  return Math.ceil(Buffer.byteLength(str, 'utf8') / 4);
}

function byteLengthOf(value) {
  if (value === null || value === undefined) return 0;
  const str = typeof value === 'string' ? value : safeJsonStringify(value);
  return str ? Buffer.byteLength(str, 'utf8') : 0;
}

/**
 * Luhn validation for credit-card PII scrubbing (prevents false positives on IDs/timestamps).
 */
function passesLuhn(digits) {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function scrubCardNumbers(str) {
  return str.replace(CARD_CANDIDATE_RE, (match) => {
    const digits = match.replace(/[^0-9]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      return '[REDACTED_CARD]';
    }
    return match;
  });
}

/**
 * Scrubs secrets, base64 data URIs / blobs, and optional PII from a string.
 */
function scrubString(raw, { redactPii = true, stripBase64 = true, maxLength = 0 } = {}) {
  let out = redactSecrets(String(raw ?? ''));
  for (const [re, rep] of EXTRA_SECRET_PATTERNS) {
    out = out.replace(re, rep);
  }
  if (stripBase64) {
    DATA_URI_BASE64_RE.lastIndex = 0;
    out = out.replace(DATA_URI_BASE64_RE, (m) => `[STRIPPED_BASE64 bytes=${m.length}]`);
    EMBEDDED_IMAGE_MAGIC_B64_RE.lastIndex = 0;
    out = out.replace(EMBEDDED_IMAGE_MAGIC_B64_RE, (m) => `[STRIPPED_BASE64 bytes=${m.length}]`);
    const trimmed = out.trim();
    if (STANDALONE_BASE64_RE.test(trimmed) && !trimmed.includes('/') && !trimmed.includes('\\')) {
      out = `[STRIPPED_BASE64 bytes=${trimmed.length}]`;
    } else if (trimmed.length >= 256 && /^[A-Za-z0-9+/=]+$/.test(trimmed)) {
      const hasSlash = trimmed.includes('/');
      const looksLikeUnixPath = hasSlash && /^\/(?:[A-Za-z0-9._-]+\/){1,}/.test(trimmed);
      if (!looksLikeUnixPath) {
        out = `[STRIPPED_BASE64 bytes=${trimmed.length}]`;
      }
    }
  }
  if (redactPii) {
    out = out.replace(EMAIL_RE, '[REDACTED_EMAIL]');
    out = out.replace(SSN_RE, '[REDACTED_SSN]');
    out = scrubCardNumbers(out);
    out = out.replace(PHONE_RE, (m) => {
      // Guard against ISO dates or timestamps mistakenly matching
      if (/^\d{4}-\d{2}-\d{2}/.test(m)) return m;
      return '[REDACTED_PHONE]';
    });
  }
  if (maxLength > 0 && out.length > maxLength) {
    out = trimStringWithHeadTail(out, maxLength);
  }
  return out;
}

/**
 * Cleanly trims a long string keeping head + tail so headers and final error lines survive.
 */
function trimStringWithHeadTail(str, maxLength) {
  const s = String(str ?? '');
  const limit = Math.max(64, Number(maxLength) || DEFAULT_MAX_STRING_LENGTH);
  if (s.length <= limit) return s;
  const markerReserve = 48;
  const usable = Math.max(32, limit - markerReserve);
  const headLen = Math.floor(usable * 0.72);
  const tailLen = Math.max(16, usable - headLen);
  const omitted = s.length - headLen - tailLen;
  return `${s.slice(0, headLen)}\n... [truncated ${omitted} chars] ...\n${s.slice(s.length - tailLen)}`;
}

/**
 * Strictly validates a sessionId against path-traversal, Windows reserved names,
 * control chars, URL-encoded traversal, and alternate data streams.
 * Throws Error with `errorCode: 'INVALID_SESSION_ID'` on any unsafe input.
 */
function validateSessionId(rawId) {
  if (typeof rawId !== 'string') {
    throw Object.assign(new Error('[INVALID_SESSION_ID] sessionId must be a non-empty string.'), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  const trimmed = rawId.trim();
  const nfkc = trimmed.normalize('NFKC');
  if (!trimmed || trimmed !== rawId) {
    throw Object.assign(new Error('[INVALID_SESSION_ID] sessionId must not be empty or contain leading/trailing whitespace.'), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed) || PATH_TRAVERSAL_RE.test(trimmed) || PATH_TRAVERSAL_RE.test(nfkc)) {
    throw Object.assign(new Error(`[INVALID_SESSION_ID] Rejected unsafe or path-traversal sessionId "${redactSecrets(trimmed.slice(0, 64))}".`), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  if (trimmed.startsWith('.') || trimmed.endsWith('.') || trimmed.includes('..') || nfkc.includes('..')) {
    throw Object.assign(new Error(`[INVALID_SESSION_ID] Rejected dot-segment sessionId "${trimmed.slice(0, 64)}".`), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  if (WINDOWS_RESERVED_NAMES_RE.test(trimmed) || WINDOWS_RESERVED_NAMES_RE.test(nfkc)) {
    throw Object.assign(new Error(`[INVALID_SESSION_ID] Rejected reserved OS device name sessionId "${trimmed}".`), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  if (!VALID_SESSION_ID_RE.test(trimmed)) {
    throw Object.assign(new Error(`[INVALID_SESSION_ID] sessionId must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.`), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  return trimmed;
}

/**
 * Sanitizes or strictly validates a sessionId.
 * Always rejects path-traversal payloads (`..`, `/`, `\`, `%2e`, `:`, `\0`, fullwidth homoglyphs, reserved device names).
 * Pass `{ allowSanitize: true }` to convert benign spaces/punctuation into `_` on non-traversal inputs.
 */
function sanitizeSessionId(rawId, { allowSanitize = false } = {}) {
  if (typeof rawId !== 'string') {
    throw Object.assign(new Error('[INVALID_SESSION_ID] sessionId must be a string.'), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  const str = rawId.trim();
  const nfkc = str.normalize('NFKC');
  if (
    !str ||
    /[\x00-\x1f\x7f]/.test(str) ||
    PATH_TRAVERSAL_RE.test(str) ||
    PATH_TRAVERSAL_RE.test(nfkc) ||
    WINDOWS_RESERVED_NAMES_RE.test(str) ||
    WINDOWS_RESERVED_NAMES_RE.test(nfkc)
  ) {
    throw Object.assign(new Error(`[INVALID_SESSION_ID] Blocked unsafe/path-traversal sessionId.`), {
      errorCode: 'INVALID_SESSION_ID'
    });
  }
  if (!allowSanitize) {
    return validateSessionId(rawId);
  }
  const cleaned = nfkc
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+/, '')
    .replace(/[._-]+$/, '')
    .slice(0, 96);
  return validateSessionId(cleaned);
}

function generateSessionId(prefix = 'sess') {
  const cleanPrefix = String(prefix || 'sess').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'sess';
  return `${cleanPrefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Deeply sanitizes any object/array/primitive before writing to DurableSessionStore JSONL:
 * - Redacts secrets (Bearer, JWT, AIza, sk-, ghp_, AWS keys, PEM, sensitive object keys)
 * - Strips all raw base64 screenshots/audio/data URIs (preserving captureId/dimensions/delta)
 * - Strips raw clipboard payloads
 * - Scrubs PII (emails, SSNs, Luhn credit cards, phone numbers)
 * - Protects against circular references and runaway depth/size
 */
function sanitizeForPersistence(value, options = {}) {
  const redactPii = options.redactPii !== false;
  const maxStringLength = Number(options.maxStringLength) > 0 ? Number(options.maxStringLength) : 2000;
  const maxArrayItems = Number(options.maxArrayItems) > 0 ? Number(options.maxArrayItems) : 80;
  const maxDepth = Number(options.maxDepth) > 0 ? Number(options.maxDepth) : 10;
  const toolName = String(options.toolName || '').trim().toLowerCase();
  const seen = new WeakSet();

  function walk(node, depth, keyName, activeTool) {
    if (node === null || node === undefined) return node;
    const effectiveTool = activeTool || toolName;

    if (typeof node === 'string') {
      if (keyName && SECRET_KEY_RE.test(keyName)) {
        return '[REDACTED]';
      }
      if (keyName && CLIPBOARD_KEY_RE.test(keyName)) {
        return `[REDACTED_CLIPBOARD bytes=${Buffer.byteLength(node, 'utf8')}]`;
      }
      if (effectiveTool === 'desktop_clipboard' && (keyName === 'text' || keyName === 'content' || keyName === 'value' || keyName === 'framed')) {
        return `[REDACTED_CLIPBOARD bytes=${Buffer.byteLength(node, 'utf8')}]`;
      }
      if (keyName && BASE64_KEY_RE.test(keyName)) {
        return `[STRIPPED_BASE64 bytes=${Buffer.byteLength(node, 'utf8')}]`;
      }
      return scrubString(node, { redactPii, stripBase64: true, maxLength: maxStringLength });
    }

    if (typeof node === 'number' || typeof node === 'boolean') {
      return Number.isFinite(node) || typeof node === 'boolean' ? node : null;
    }

    if (Buffer.isBuffer(node)) {
      return `[STRIPPED_BUFFER bytes=${node.length}]`;
    }

    if (typeof node !== 'object') {
      return String(node);
    }

    if (seen.has(node)) {
      return '[Circular]';
    }
    if (depth >= maxDepth) {
      return '[MaxDepthTruncated]';
    }
    seen.add(node);

    if (Array.isArray(node)) {
      const cap = Math.min(node.length, maxArrayItems);
      const out = [];
      for (let i = 0; i < cap; i++) {
        out.push(walk(node[i], depth + 1, '', effectiveTool));
      }
      if (node.length > cap) {
        out.push({ _truncatedItems: node.length - cap });
      }
      return out;
    }

    // Detect child tool name context if present on object
    const nestedTool = typeof node.toolName === 'string'
      ? node.toolName.toLowerCase()
      : (typeof node.tool === 'string' ? node.tool.toLowerCase() : effectiveTool);

    // Strip MCP image/audio content block raw data while preserving metadata
    const isMediaBlock = (node.type === 'image' || node.type === 'audio') && typeof node.data === 'string';

    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (UNSAFE_OBJECT_KEYS.has(k) || typeof v === 'function' || v === undefined) continue;
      if (isMediaBlock && k === 'data') {
        out[k] = `[STRIPPED_BASE64 bytes=${Buffer.byteLength(v, 'utf8')}]`;
        continue;
      }
      if (SECRET_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
        continue;
      }
      if (CLIPBOARD_KEY_RE.test(k)) {
        const len = typeof v === 'string' ? Buffer.byteLength(v, 'utf8') : byteLengthOf(v);
        out[k] = `[REDACTED_CLIPBOARD bytes=${len}]`;
        continue;
      }
      if (nestedTool === 'desktop_clipboard' && (k === 'text' || k === 'content' || k === 'value' || k === 'framed')) {
        const len = typeof v === 'string' ? Buffer.byteLength(v, 'utf8') : byteLengthOf(v);
        out[k] = `[REDACTED_CLIPBOARD bytes=${len}]`;
        continue;
      }
      if (BASE64_KEY_RE.test(k) && typeof v === 'string') {
        out[k] = `[STRIPPED_BASE64 bytes=${Buffer.byteLength(v, 'utf8')}]`;
        continue;
      }
      out[k] = walk(v, depth + 1, k, nestedTool);
    }
    return out;
  }

  return walk(value, 0, '', toolName);
}

/**
 * Extracts canonical & custom negative user constraints from English, Bengali, or Banglish text.
 * Guarantees preservation of constraints such as `don't push`, `don't send`, `read_only`, etc.
 */
function extractNegativeConstraints(text) {
  const clean = String(text || '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
    .trim();
  if (!clean) return [];

  const found = [];
  const seenIds = new Set();

  for (const item of NEGATIVE_CONSTRAINT_CATALOG) {
    if (item.re.test(clean) && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      found.push({
        id: item.id,
        label: item.label,
        negative: true
      });
    }
  }

  // Capture any explicit custom English negative constraint ("don't ...", "do not ...", "never ...")
  GENERIC_NEGATIVE_CLAUSE_RE.lastIndex = 0;
  let match;
  while ((match = GENERIC_NEGATIVE_CLAUSE_RE.exec(clean)) !== null) {
    const rawClause = match[1].replace(/[.,;!?]+$/g, '').replace(/\s+/g, ' ').trim();
    if (rawClause.length < 7) continue;
    // Skip if already represented by a canonical negative constraint
    const coveredByCatalog = NEGATIVE_CONSTRAINT_CATALOG.some((c) => seenIds.has(c.id) && c.re.test(rawClause));
    if (coveredByCatalog) continue;
    const slug = `custom_${rawClause.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48)}`;
    if (!seenIds.has(slug)) {
      seenIds.add(slug);
      found.push({
        id: slug,
        label: scrubString(rawClause, { redactPii: true, stripBase64: true, maxLength: 96 }),
        negative: true
      });
    }
  }
  GENERIC_NEGATIVE_CLAUSE_RE.lastIndex = 0;

  return found;
}

function normalizeConstraintEntry(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (!trimmed) return null;
    const extracted = extractNegativeConstraints(trimmed);
    if (extracted.length === 1 && extracted[0].id !== `custom_${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48)}`) {
      return {
        id: extracted[0].id,
        label: scrubString(trimmed, { redactPii: false, stripBase64: true, maxLength: 120 }),
        negative: true
      };
    }
    const id = trimmed.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_|_$/g, '').slice(0, 56) || 'constraint';
    const isNeg = /\b(?:don['’]?t|do\s+not|never|no_|without|read[_ -]?only)\b|না$/iu.test(trimmed);
    return {
      id,
      label: scrubString(trimmed, { redactPii: false, stripBase64: true, maxLength: 120 }),
      negative: isNeg
    };
  }
  if (typeof entry === 'object') {
    const id = String(entry.id || entry.key || entry.label || '').trim();
    const label = String(entry.label || entry.text || entry.id || '').trim();
    if (!id && !label) return null;
    const normId = (id || label).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_|_$/g, '').slice(0, 56);
    const isNeg = entry.negative === true || /\b(?:don['’]?t|do\s+not|never|no_|without|read[_ -]?only)\b|না$/iu.test(`${id} ${label}`);
    return {
      id: normId,
      label: scrubString(label || id, { redactPii: false, stripBase64: true, maxLength: 120 }),
      negative: isNeg
    };
  }
  return null;
}

function mergeConstraints(targetMap, list) {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    const norm = normalizeConstraintEntry(item);
    if (!norm) continue;
    if (!targetMap.has(norm.id)) {
      targetMap.set(norm.id, norm);
    } else if (norm.negative && !targetMap.get(norm.id).negative) {
      targetMap.set(norm.id, norm);
    }
  }
}

function extractFilePathsFromValue(val, outSet, depth = 0) {
  if (depth > 6 || !val || outSet.size >= 40) return;
  if (typeof val === 'string') {
    FILE_PATH_RE.lastIndex = 0;
    let m;
    while ((m = FILE_PATH_RE.exec(val)) !== null) {
      const candidate = m[0].replace(/[.,;:'")\]}]+$/, '');
      if (candidate.length >= 4 && candidate.length <= 260) {
        outSet.add(candidate);
        if (outSet.size >= 40) break;
      }
    }
    FILE_PATH_RE.lastIndex = 0;
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < Math.min(val.length, 40); i++) {
      extractFilePathsFromValue(val[i], outSet, depth + 1);
    }
    return;
  }
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      if (SECRET_KEY_RE.test(k) || BASE64_KEY_RE.test(k) || CLIPBOARD_KEY_RE.test(k)) continue;
      if ((k === 'filePath' || k === 'path' || k === 'projectPath' || k === 'activeProject' || k === 'targetPath') && typeof v === 'string' && v.trim()) {
        outSet.add(v.trim().slice(0, 260));
      } else {
        extractFilePathsFromValue(v, outSet, depth + 1);
      }
    }
  }
}

function computeEventHash(prevHash, seq, type, ts, payload) {
  const material = `${prevHash || 'GENESIS'}|${seq}|${type}|${ts}|${JSON.stringify(payload)}`;
  return crypto.createHash('sha256').update(material).digest('hex').slice(0, 24);
}

/**
 * Scores a UIA element so Tier-1 compaction preserves focused, editable, and interactive
 * nodes with actionable refs and bounds over decorative containers.
 */
function scoreUiElement(el, index) {
  if (!el || typeof el !== 'object') return -1000;
  let score = 0;
  const role = String(el.role || el.controlType || el.localizedControlType || '').trim().toLowerCase().replace(/^controltype\./, '');
  const patterns = Array.isArray(el.patterns)
    ? el.patterns.map((p) => String(p || '').trim().toLowerCase())
    : [];

  const isFocused = Boolean(el.focused || el.isFocused || el.hasKeyboardFocus);
  const isEditable = Boolean(
    el.editable ||
    el.isEditable ||
    EDITABLE_ROLES.has(role) ||
    patterns.some((p) => EDITABLE_PATTERNS.has(p))
  );
  const isInteractive = Boolean(
    el.interactive === true ||
    INTERACTIVE_ROLES.has(role) ||
    patterns.some((p) => INTERACTIVE_PATTERNS.has(p))
  );
  const hasRef = Boolean(el.ref && String(el.ref).trim());
  const bounds = el.bounds || el.rect || null;
  const hasBounds = Boolean(
    bounds &&
    typeof bounds === 'object' &&
    Number(bounds.width ?? bounds.w ?? 0) > 0 &&
    Number(bounds.height ?? bounds.h ?? 0) > 0
  );
  const isEnabled = el.enabled !== false && el.isEnabled !== false;
  const isOffscreen = el.isOffscreen === true || el.offscreen === true;

  if (isFocused) score += 1000;
  if (isEditable) score += 500;
  if (isInteractive) score += 300;
  if (hasRef) score += 120;
  if (hasBounds) score += 80;
  if (isEnabled) score += 40;
  else score -= 60;
  if (isOffscreen) score -= 180;
  if (el.name && String(el.name).trim()) score += 35;
  if (el.automationId && String(el.automationId).trim()) score += 25;
  if (el.value !== undefined && el.value !== null && String(el.value).trim()) score += 20;

  // Mild tie-breaker favoring earlier nodes in document order
  score -= index * 0.001;
  return score;
}

function compactUiElementList(elements, maxElements, maxStringLength) {
  if (!Array.isArray(elements)) {
    return { kept: [], droppedCount: 0, originalCount: 0 };
  }
  const originalCount = elements.length;
  const cap = Math.max(1, Number(maxElements) || DEFAULT_MAX_UI_ELEMENTS);
  const fieldStrCap = Math.max(80, Math.min(400, Math.floor((Number(maxStringLength) || DEFAULT_MAX_STRING_LENGTH) / 4)));

  const sanitizeNode = (el) => {
    if (!el || typeof el !== 'object') return el;
    const out = {};
    for (const [k, v] of Object.entries(el)) {
      if (v === undefined || typeof v === 'function') continue;
      if (BASE64_KEY_RE.test(k) && typeof v === 'string') {
        out[k] = `[STRIPPED_BASE64 bytes=${Buffer.byteLength(v, 'utf8')}]`;
        continue;
      }
      if (typeof v === 'string' && v.length > fieldStrCap) {
        out[k] = trimStringWithHeadTail(redactSecrets(v), fieldStrCap);
      } else if (typeof v === 'string') {
        out[k] = redactSecrets(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  };

  if (originalCount <= cap) {
    return {
      kept: elements.map(sanitizeNode),
      droppedCount: 0,
      originalCount
    };
  }

  const scored = elements.map((el, idx) => ({
    idx,
    score: scoreUiElement(el, idx),
    el
  }));
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const top = scored.slice(0, cap).sort((a, b) => a.idx - b.idx);

  return {
    kept: top.map((item) => sanitizeNode(item.el)),
    droppedCount: originalCount - top.length,
    originalCount
  };
}

/**
 * Tier 1 — Large Output Budgeting (`compactToolOutput`).
 *
 * Caps oversized `desktop_ui_tree` / `desktop_find_elements` node lists prioritizing
 * focused, editable, and interactive controls while preserving `ref` & `bounds`;
 * strips/summarizes huge or text-only base64 image payloads while preserving `captureId`,
 * dimensions, and `delta`; and trims long stdout/DOM strings cleanly.
 *
 * Preserves all safety/verification truth fields (`verified`, `ok`, `blocked`, `windowSafety`,
 * `error`, `errorCode`, `injectionCheck`, `captureId`, `delta`).
 */
function compactToolOutput(toolName, rawResult, opts = {}) {
  const cleanTool = String(toolName || 'unknown_tool').trim();
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxUiElements = clampPositiveInt(options.maxUiElements ?? options.maxElements, DEFAULT_MAX_UI_ELEMENTS, 1, 5000);
  const maxStringLength = clampPositiveInt(options.maxStringLength, DEFAULT_MAX_STRING_LENGTH, 120, 500000);
  const textOnlyHost = Boolean(options.textOnlyHost === true || options.supportsVision === false);
  const forceStripImages = Boolean(options.stripImages === true || options.stripBase64 === true || textOnlyHost);
  const preserveImages = options.preserveImages === true && !textOnlyHost;
  const maxBase64Chars = forceStripImages
    ? 0
    : (preserveImages ? Infinity : clampPositiveInt(options.maxBase64Chars, DEFAULT_MAX_BASE64_CHARS, 0, Number.MAX_SAFE_INTEGER));
  const shouldRedact = options.redact !== false;

  const originalBytes = byteLengthOf(rawResult);
  const originalTokens = estimateTokens(rawResult);

  const summary = {
    elementsOriginal: 0,
    elementsKept: 0,
    elementsDropped: 0,
    imagesStripped: 0,
    stringsTrimmed: 0
  };

  if (rawResult === null || rawResult === undefined) {
    return {
      toolName: cleanTool,
      compacted: rawResult,
      tier: 1,
      wasCompacted: false,
      originalBytes,
      compactedBytes: originalBytes,
      bytesSaved: 0,
      originalTokens,
      compactedTokens: originalTokens,
      estimatedTokensSaved: 0,
      summary
    };
  }

  if (typeof rawResult === 'string') {
    let s = shouldRedact ? scrubString(rawResult, { redactPii: false, stripBase64: forceStripImages, maxLength: 0 }) : rawResult;
    if (s.length > maxStringLength) {
      s = trimStringWithHeadTail(s, maxStringLength);
      summary.stringsTrimmed += 1;
    }
    const compactedBytes = byteLengthOf(s);
    const compactedTokens = estimateTokens(s);
    return {
      toolName: cleanTool,
      compacted: s,
      tier: 1,
      wasCompacted: compactedBytes < originalBytes || summary.stringsTrimmed > 0,
      originalBytes,
      compactedBytes,
      bytesSaved: Math.max(0, originalBytes - compactedBytes),
      originalTokens,
      compactedTokens,
      estimatedTokensSaved: Math.max(0, originalTokens - compactedTokens),
      summary
    };
  }

  if (typeof rawResult !== 'object') {
    return {
      toolName: cleanTool,
      compacted: rawResult,
      tier: 1,
      wasCompacted: false,
      originalBytes,
      compactedBytes: originalBytes,
      bytesSaved: 0,
      originalTokens,
      compactedTokens: originalTokens,
      estimatedTokensSaved: 0,
      summary
    };
  }

  const seen = new WeakSet();

  function compactNode(node, depth, keyName) {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') {
      if (keyName && SECRET_KEY_RE.test(keyName) && shouldRedact) {
        return '[REDACTED]';
      }
      if (keyName && BASE64_KEY_RE.test(keyName) && node.length > maxBase64Chars) {
        summary.imagesStripped += 1;
        return null; // Handled cleanly on parent object to preserve captureId/dimensions/delta
      }
      let out = shouldRedact ? redactSecrets(node) : node;
      if (shouldRedact) {
        for (const [re, rep] of EXTRA_SECRET_PATTERNS) {
          re.lastIndex = 0;
          out = out.replace(re, rep);
        }
      }
      if (forceStripImages || out.length > maxBase64Chars) {
        DATA_URI_BASE64_RE.lastIndex = 0;
        out = out.replace(DATA_URI_BASE64_RE, (m) => {
          summary.imagesStripped += 1;
          return `[IMAGE_OMITTED bytes=${m.length}]`;
        });
        DATA_URI_BASE64_RE.lastIndex = 0;
        EMBEDDED_IMAGE_MAGIC_B64_RE.lastIndex = 0;
        out = out.replace(EMBEDDED_IMAGE_MAGIC_B64_RE, (m) => {
          summary.imagesStripped += 1;
          return `[IMAGE_OMITTED bytes=${m.length}]`;
        });
        EMBEDDED_IMAGE_MAGIC_B64_RE.lastIndex = 0;
      }
      if (out.length > maxStringLength) {
        out = trimStringWithHeadTail(out, maxStringLength);
        summary.stringsTrimmed += 1;
      }
      return out;
    }
    if (typeof node !== 'object') return node;
    if (seen.has(node)) return '[Circular]';
    if (depth > 10) return '[MaxDepthTruncated]';
    seen.add(node);

    if (Array.isArray(node)) {
      return node.map((item) => compactNode(item, depth + 1, ''));
    }

    // Handle MCP image content block `{ type: 'image', data: '...', mimeType: '...' }`
    if (node.type === 'image' && typeof node.data === 'string' && node.data.length > maxBase64Chars) {
      summary.imagesStripped += 1;
      return {
        type: 'text',
        text: `[IMAGE_SUMMARY mimeType=${node.mimeType || 'image/png'} originalBase64Bytes=${Buffer.byteLength(node.data, 'utf8')} omittedFor=${textOnlyHost ? 'text_only_host' : 'token_budget'}]`
      };
    }

    const out = {};
    let strippedImageBytesOnObj = 0;

    for (const [k, v] of Object.entries(node)) {
      if (UNSAFE_OBJECT_KEYS.has(k) || v === undefined || typeof v === 'function') continue;

      // Special-case UIA element lists on desktop_ui_tree / desktop_find_elements
      if (
        depth === 0 &&
        (cleanTool === 'desktop_ui_tree' || cleanTool === 'desktop_find_elements') &&
        (k === 'elements' || k === 'matches') &&
        Array.isArray(v)
      ) {
        const res = compactUiElementList(v, maxUiElements, maxStringLength);
        summary.elementsOriginal += res.originalCount;
        summary.elementsKept += res.kept.length;
        summary.elementsDropped += res.droppedCount;
        out[k] = res.kept;
        continue;
      }

      // Strip oversized or text-only base64 payloads while preserving captureId/width/height/delta
      if (BASE64_KEY_RE.test(k) && typeof v === 'string' && v.length > maxBase64Chars) {
        summary.imagesStripped += 1;
        strippedImageBytesOnObj += Buffer.byteLength(v, 'utf8');
        continue;
      }

      out[k] = compactNode(v, depth + 1, k);
    }

    if (strippedImageBytesOnObj > 0) {
      out.imageOmitted = true;
      out.originalBase64Bytes = strippedImageBytesOnObj;
      const dims = out.width && out.height ? `${out.width}x${out.height}` : 'unknown';
      const cap = out.captureId ? ` captureId=${out.captureId}` : '';
      const deltaStr = out.delta && typeof out.delta === 'object'
        ? ` changedTiles=${out.delta.changedTiles ?? 'unknown'}`
        : '';
      out.imageSummary = `[Screenshot omitted (${textOnlyHost ? 'text-only host' : 'size budget'}): ${dims}${cap}${deltaStr} originalBase64Bytes=${strippedImageBytesOnObj}]`;
    }

    return out;
  }

  const compacted = compactNode(rawResult, 0, '');
  if (compacted && typeof compacted === 'object' && !Array.isArray(compacted) && (summary.elementsDropped > 0 || summary.imagesStripped > 0 || summary.stringsTrimmed > 0)) {
    compacted._compaction = {
      tier: 1,
      toolName: cleanTool,
      ...(summary.elementsDropped > 0 ? {
        originalElementCount: summary.elementsOriginal,
        keptElementCount: summary.elementsKept,
        droppedElementCount: summary.elementsDropped
      } : {}),
      ...(summary.imagesStripped > 0 ? { imagesStripped: summary.imagesStripped } : {}),
      ...(summary.stringsTrimmed > 0 ? { stringsTrimmed: summary.stringsTrimmed } : {})
    };
  }

  const compactedBytes = byteLengthOf(compacted);
  const compactedTokens = estimateTokens(compacted);
  const bytesSaved = Math.max(0, originalBytes - compactedBytes);
  const estimatedTokensSaved = Math.max(0, originalTokens - compactedTokens);

  return {
    toolName: cleanTool,
    compacted,
    tier: 1,
    wasCompacted: bytesSaved > 0 || summary.elementsDropped > 0 || summary.imagesStripped > 0 || summary.stringsTrimmed > 0,
    originalBytes,
    compactedBytes,
    bytesSaved,
    originalTokens,
    compactedTokens,
    estimatedTokensSaved,
    summary
  };
}

/**
 * Extracts normalized state facts (constraints, safety state, active refs, file paths,
 * verified steps, completed consequential steps, open errors, goal, host) from an event array.
 */
function extractHistoryInvariants(events, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const constraintMap = new Map();
  const filePathSet = new Set();
  const activeRefs = {};
  const verifiedSteps = [];
  const verifiedStepIds = new Set();
  const completedConsequential = [];
  const completedConsequentialIds = new Set();
  const uncertainConsequential = [];
  const uncertainConsequentialIds = new Set();
  const pendingStepMap = new Map();
  const openErrors = [];
  const openErrorKeys = new Set();

  let goal = String(opts.goal || '').trim();
  let host = opts.host ? String(opts.host).trim() : null;
  let activeProject = opts.activeProject ? String(opts.activeProject).trim() : null;
  let lastCapture = null;
  let autonomyMode = opts.autonomyMode
    ? normalizeAutonomyModeFailClosed(opts.autonomyMode, AUTONOMY_MODES.READ_ONLY)
    : null;
  let paused = Boolean(opts.safetyState?.paused);
  let killSwitchLatched = Boolean(opts.safetyState?.killSwitchLatched);
  let tainted = Boolean(opts.safetyState?.tainted);
  let taintReason = opts.safetyState?.taintReason || null;

  if (opts.safetyState?.autonomyMode) {
    const m = normalizeAutonomyModeFailClosed(opts.safetyState.autonomyMode, AUTONOMY_MODES.READ_ONLY);
    if (!autonomyMode || modeStrictnessRank(m) > modeStrictnessRank(autonomyMode)) {
      autonomyMode = m;
    }
  }
  if (Array.isArray(opts.constraints)) {
    mergeConstraints(constraintMap, opts.constraints);
  }

  const recordRefsFromResult = (res, windowInfo) => {
    const items = Array.isArray(res?.elements)
      ? res.elements
      : (Array.isArray(res?.matches) ? res.matches : null);
    if (!items) return;
    const winTitle = windowInfo?.title || res?.window?.title || null;
    const hwnd = windowInfo?.hwnd || res?.window?.hwnd || null;
    for (const el of items) {
      if (!el || typeof el !== 'object' || !el.ref) continue;
      const refKey = String(el.ref).trim();
      if (!refKey || UNSAFE_OBJECT_KEYS.has(refKey)) continue;
      activeRefs[refKey] = {
        ref: refKey,
        role: String(el.role || el.controlType || '').trim() || undefined,
        name: el.name ? scrubString(el.name, { redactPii: false, stripBase64: true, maxLength: 64 }) : undefined,
        bounds: el.bounds || el.rect || undefined,
        focused: Boolean(el.focused || el.isFocused || el.hasKeyboardFocus) || undefined,
        hwnd: el.hwnd || hwnd || undefined,
        windowTitle: winTitle ? String(winTitle).slice(0, 64) : undefined
      };
    }
  };

  for (let i = 0; i < list.length; i++) {
    const evt = list[i];
    if (!evt || typeof evt !== 'object') continue;
    const type = String(evt.type || '').trim();
    const p = evt.payload && typeof evt.payload === 'object' ? evt.payload : evt;

    extractFilePathsFromValue(p, filePathSet);

    if (p.host || p.hostId) host = String(p.host || p.hostId).trim();
    if (p.activeProject || p.projectPath) activeProject = String(p.activeProject || p.projectPath).trim();
    if (p.autonomyMode) {
      const m = normalizeAutonomyModeFailClosed(p.autonomyMode, AUTONOMY_MODES.READ_ONLY);
      // Monotonic fail-closed safety: once a session tightens (e.g. read_only or ask),
      // later events/checkpoints can NEVER silently weaken/escalate it back to auto.
      if (!autonomyMode || modeStrictnessRank(m) >= modeStrictnessRank(autonomyMode)) {
        autonomyMode = m;
      }
      if (constraintMap.has('read_only')) {
        autonomyMode = AUTONOMY_MODES.READ_ONLY;
      }
    }
    if (p.safetyState && typeof p.safetyState === 'object') {
      if (p.safetyState.autonomyMode) {
        const sm = normalizeAutonomyModeFailClosed(p.safetyState.autonomyMode, AUTONOMY_MODES.READ_ONLY);
        if (!autonomyMode || modeStrictnessRank(sm) >= modeStrictnessRank(autonomyMode)) {
          autonomyMode = sm;
        }
      }
      if (p.safetyState.paused === true) paused = true;
      if (p.safetyState.killSwitchLatched === true) {
        killSwitchLatched = true;
        paused = true;
      }
      if (p.safetyState.tainted === true) {
        tainted = true;
        taintReason = p.safetyState.taintReason || taintReason || 'untrusted_surface';
      }
    }

    if (Array.isArray(p.constraints)) mergeConstraints(constraintMap, p.constraints);
    if (Array.isArray(p.activeConstraints)) mergeConstraints(constraintMap, p.activeConstraints);

    if (type === 'session_start') {
      if (p.goal) goal = scrubString(p.goal, { redactPii: false, stripBase64: true, maxLength: 240 });
      if (p.paused === true) paused = true;
      if (p.killSwitchLatched === true) {
        killSwitchLatched = true;
        paused = true;
      }
    } else if (type === 'user_turn') {
      const text = String(p.text || p.instruction || p.prompt || '').trim();
      if (text) {
        if (!goal || p.isGoal === true) {
          goal = scrubString(text, { redactPii: false, stripBase64: true, maxLength: 240 });
        }
        const extracted = extractNegativeConstraints(text);
        mergeConstraints(constraintMap, extracted);
        if (extracted.some((c) => c.id === 'read_only')) {
          autonomyMode = AUTONOMY_MODES.READ_ONLY;
        }
      }
      if (Array.isArray(p.plannedSteps)) {
        for (const s of p.plannedSteps) {
          const sid = String(typeof s === 'string' ? s : (s?.stepId || s?.id || '')).trim();
          if (sid && !completedConsequentialIds.has(sid) && !verifiedStepIds.has(sid)) {
            pendingStepMap.set(sid, typeof s === 'string' ? { stepId: sid, description: sid } : { ...s, stepId: sid });
          }
        }
      }
    } else if (type === 'tool_result') {
      const tName = String(p.toolName || p.tool || '').trim();
      const res = p.result && typeof p.result === 'object' ? p.result : p;
      const stepId = String(p.stepId || p.callId || `${tName || 'tool'}_${evt.seq || i}`).trim();

      if (tName === 'desktop_ui_tree' || tName === 'desktop_find_elements' || Array.isArray(res?.elements) || Array.isArray(res?.matches)) {
        recordRefsFromResult(res, res?.window);
      }
      if (res?.captureId) {
        lastCapture = {
          captureId: String(res.captureId),
          width: res.width ?? null,
          height: res.height ?? null,
          delta: res.delta ?? null
        };
      }
      if (res?.windowSafety?.globalPause || res?.killSwitchLatched) {
        paused = true;
        if (res?.killSwitchLatched) killSwitchLatched = true;
      }
      if (res?.injectionCheck?.suspicious || res?.tainted === true) {
        tainted = true;
        taintReason = res?.injectionCheck?.signals?.join(',') || taintReason || 'ipi_detected';
      }

      const failed = p.ok === false || res?.ok === false || Boolean(p.error || res?.error) || p.blocked === true || res?.blocked === true;
      const uncertain = p.uncertain === true || res?.uncertain === true;
      const consequential = Boolean(
        p.consequential === true ||
        (tName && isWriteTool(tName, p.params || {}))
      );

      if (uncertain && consequential) {
        if (!uncertainConsequentialIds.has(stepId)) {
          uncertainConsequentialIds.add(stepId);
          uncertainConsequential.push({
            stepId,
            toolName: tName || 'unknown',
            error: scrubString(p.error || res?.error || 'uncertain_side_effect', { redactPii: false, stripBase64: true, maxLength: 140 })
          });
        }
        pendingStepMap.delete(stepId);
      }

      if (failed || uncertain) {
        const errCode = String(p.errorCode || res?.errorCode || (p.blocked || res?.blocked ? 'BLOCKED' : (uncertain ? 'UNCERTAIN' : 'TOOL_ERROR')));
        const errMsg = scrubString(p.error || res?.error || p.reason || res?.reason || 'Tool execution failed', {
          redactPii: false,
          stripBase64: true,
          maxLength: 160
        });
        const errKey = `${tName}|${stepId}|${errCode}|${errMsg.slice(0, 48)}`;
        if (!openErrorKeys.has(errKey)) {
          openErrorKeys.add(errKey);
          openErrors.push({
            stepId,
            toolName: tName || 'unknown',
            errorCode: errCode,
            message: errMsg,
            blocked: Boolean(p.blocked || res?.blocked),
            uncertain
          });
        }
      } else {
        pendingStepMap.delete(stepId);
        if (consequential && !completedConsequentialIds.has(stepId)) {
          completedConsequentialIds.add(stepId);
          completedConsequential.push({
            stepId,
            toolName: tName || 'unknown',
            summary: scrubString(p.summary || res?.summary || `${tName} completed`, { redactPii: false, stripBase64: true, maxLength: 120 })
          });
        }
        if (p.verified === true && !verifiedStepIds.has(stepId)) {
          verifiedStepIds.add(stepId);
          verifiedSteps.push({
            stepId,
            toolName: tName || 'unknown',
            summary: scrubString(p.summary || res?.summary || `${tName} verified`, { redactPii: false, stripBase64: true, maxLength: 120 })
          });
        }
      }
    } else if (type === 'verification') {
      const stepId = String(p.stepId || `verify_${evt.seq || i}`).trim();
      if (p.verified === true) {
        if (!verifiedStepIds.has(stepId)) {
          verifiedStepIds.add(stepId);
          verifiedSteps.push({
            stepId,
            toolName: String(p.toolName || p.tool || 'verification'),
            summary: scrubString(p.summary || p.evidence || 'Verified', { redactPii: false, stripBase64: true, maxLength: 120 })
          });
        }
        if (p.consequential === true && !completedConsequentialIds.has(stepId)) {
          completedConsequentialIds.add(stepId);
          completedConsequential.push({
            stepId,
            toolName: String(p.toolName || p.tool || 'verification'),
            summary: scrubString(p.summary || p.evidence || 'Verified consequential step', { redactPii: false, stripBase64: true, maxLength: 120 })
          });
        }
        pendingStepMap.delete(stepId);
      } else {
        const errMsg = scrubString(p.reason || p.error || 'Verification failed', { redactPii: false, stripBase64: true, maxLength: 160 });
        const errKey = `verify|${stepId}|${errMsg.slice(0, 48)}`;
        if (!openErrorKeys.has(errKey)) {
          openErrorKeys.add(errKey);
          openErrors.push({
            stepId,
            toolName: String(p.toolName || 'verification'),
            errorCode: 'VERIFICATION_FAILED',
            message: errMsg,
            blocked: false,
            uncertain: false
          });
        }
      }
    } else if (type === 'checkpoint') {
      if (p.goal) goal = scrubString(p.goal, { redactPii: false, stripBase64: true, maxLength: 240 });
      if (Array.isArray(p.steps)) {
        for (const s of p.steps) {
          if (!s || typeof s !== 'object') continue;
          const sid = String(s.stepId || s.id || '').trim();
          if (!sid) continue;
          if (s.status === 'completed') {
            pendingStepMap.delete(sid);
            if (s.consequential && !completedConsequentialIds.has(sid)) {
              completedConsequentialIds.add(sid);
              completedConsequential.push({
                stepId: sid,
                toolName: String(s.tool || s.toolName || 'checkpoint_step'),
                summary: scrubString(s.evidence || s.description || sid, { redactPii: false, stripBase64: true, maxLength: 120 })
              });
            }
            if (!verifiedStepIds.has(sid)) {
              verifiedStepIds.add(sid);
              verifiedSteps.push({
                stepId: sid,
                toolName: String(s.tool || s.toolName || 'checkpoint_step'),
                summary: scrubString(s.evidence || s.description || sid, { redactPii: false, stripBase64: true, maxLength: 120 })
              });
            }
          } else if (s.status === 'uncertain' && s.consequential) {
            pendingStepMap.delete(sid);
            if (!uncertainConsequentialIds.has(sid)) {
              uncertainConsequentialIds.add(sid);
              uncertainConsequential.push({
                stepId: sid,
                toolName: String(s.tool || s.toolName || 'checkpoint_step'),
                error: scrubString(s.lastError || 'uncertain', { redactPii: false, stripBase64: true, maxLength: 140 })
              });
            }
          } else if (s.status === 'pending' || s.status === 'in_progress') {
            if (!completedConsequentialIds.has(sid) && !uncertainConsequentialIds.has(sid)) {
              pendingStepMap.set(sid, {
                stepId: sid,
                description: scrubString(s.description || s.tool || sid, { redactPii: false, stripBase64: true, maxLength: 140 }),
                consequential: Boolean(s.consequential)
              });
            }
          }
        }
      }
    } else if (type === 'compaction') {
      const cap = p.capsule && typeof p.capsule === 'object' ? p.capsule : p;
      if (cap.goal && !goal) goal = scrubString(cap.goal, { redactPii: false, stripBase64: true, maxLength: 240 });
      if (cap.host && !host) host = String(cap.host);
      if (cap.activeProject && !activeProject) activeProject = String(cap.activeProject);
      if (Array.isArray(cap.constraints)) mergeConstraints(constraintMap, cap.constraints);
      if (Array.isArray(cap.activeConstraints)) mergeConstraints(constraintMap, cap.activeConstraints);
      if (cap.safetyState && typeof cap.safetyState === 'object') {
        if (cap.safetyState.autonomyMode) {
          const cm = normalizeAutonomyModeFailClosed(cap.safetyState.autonomyMode, AUTONOMY_MODES.READ_ONLY);
          if (!autonomyMode || modeStrictnessRank(cm) > modeStrictnessRank(autonomyMode)) {
            autonomyMode = cm;
          }
        }
        if (cap.safetyState.paused) paused = true;
        if (cap.safetyState.killSwitchLatched) {
          killSwitchLatched = true;
          paused = true;
        }
        if (cap.safetyState.tainted) tainted = true;
      }
      if (Array.isArray(cap.verifiedSteps)) {
        for (const vs of cap.verifiedSteps) {
          const sid = String(typeof vs === 'string' ? vs : (vs?.stepId || '')).trim();
          if (sid && !verifiedStepIds.has(sid)) {
            verifiedStepIds.add(sid);
            verifiedSteps.push(typeof vs === 'string' ? { stepId: sid, summary: sid } : vs);
          }
        }
      }
      if (Array.isArray(cap.completedConsequentialSteps)) {
        for (const cs of cap.completedConsequentialSteps) {
          const sid = String(typeof cs === 'string' ? cs : (cs?.stepId || '')).trim();
          if (sid && !completedConsequentialIds.has(sid)) {
            completedConsequentialIds.add(sid);
            completedConsequential.push(typeof cs === 'string' ? { stepId: sid, summary: sid } : cs);
          }
        }
      }
      if (Array.isArray(cap.openErrors)) {
        for (const oe of cap.openErrors) {
          const msg = String(typeof oe === 'string' ? oe : (oe?.message || oe?.error || '')).trim();
          const sid = String(oe?.stepId || 'err');
          const key = `cap|${sid}|${msg.slice(0, 48)}`;
          if (msg && !openErrorKeys.has(key)) {
            openErrorKeys.add(key);
            openErrors.push(typeof oe === 'string' ? { stepId: sid, message: oe } : oe);
          }
        }
      }
      if (cap.activeRefs && typeof cap.activeRefs === 'object') {
        for (const [rk, rv] of Object.entries(cap.activeRefs)) {
          if (!UNSAFE_OBJECT_KEYS.has(rk) && !activeRefs[rk]) activeRefs[rk] = rv;
        }
      }
      if (Array.isArray(cap.filePaths)) {
        for (const fp of cap.filePaths) {
          if (typeof fp === 'string' && fp.trim()) filePathSet.add(fp.trim());
        }
      }
    }
  }

  // Enforce read_only safety consistency if constraint is present
  if (constraintMap.has('read_only')) {
    autonomyMode = AUTONOMY_MODES.READ_ONLY;
  }

  const effectiveMode = autonomyMode || AUTONOMY_MODES.AUTO;
  const safetyState = {
    autonomyMode: effectiveMode,
    paused,
    killSwitchLatched,
    tainted,
    ...(taintReason ? { taintReason } : {})
  };

  return {
    goal: goal || 'Resume active DI Dive desktop workflow',
    host: host || 'unknown',
    activeProject,
    safetyState,
    constraints: Array.from(constraintMap.values()),
    verifiedSteps,
    completedConsequentialSteps: completedConsequential,
    uncertainConsequentialSteps: uncertainConsequential,
    pendingSteps: Array.from(pendingStepMap.values()),
    openErrors,
    activeRefs,
    lastCapture,
    filePaths: Array.from(filePathSet)
  };
}

/**
 * Tier 2 — Stale Observation Pruning (`pruneStaleObservations`).
 * Drops superseded intermediate `desktop_screenshot` / `desktop_ui_tree` / `desktop_list_windows`
 * results older than the latest `keepRecentTurns` turns while preserving EVERY active constraint,
 * ref map, file path, and error record.
 */
function pruneStaleObservations(events, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const keepRecentTurns = clampPositiveInt(opts.keepRecentTurns ?? opts.keepRecent, DEFAULT_KEEP_RECENT_TURNS, 1, 1000);

  // Assign turn index to each event based on user_turn boundaries
  let turnCounter = 0;
  const turnIndexPerEvent = [];
  for (let i = 0; i < list.length; i++) {
    const evt = list[i];
    if (evt && evt.type === 'user_turn') {
      turnCounter += 1;
    }
    turnIndexPerEvent.push(turnCounter);
  }

  const hasExplicitTurns = turnCounter > 0;
  const minKeptTurn = Math.max(1, turnCounter - keepRecentTurns + 1);

  // Track the latest occurrence index for each observation tool so at least the most recent
  // observation of each tool is kept if it holds the active ref map / capture state
  const latestObsIdxByTool = new Map();
  const obsIndicesByTool = new Map();

  for (let i = 0; i < list.length; i++) {
    const evt = list[i];
    if (!evt || evt.type !== 'tool_result') continue;
    const p = evt.payload && typeof evt.payload === 'object' ? evt.payload : evt;
    const tName = String(p.toolName || p.tool || '').trim();
    if (!STALE_OBSERVATION_TOOLS.has(tName)) continue;
    latestObsIdxByTool.set(tName, i);
    if (!obsIndicesByTool.has(tName)) obsIndicesByTool.set(tName, []);
    obsIndicesByTool.get(tName).push(i);
  }

  const prunedEvents = [];
  let droppedObservations = 0;

  for (let i = 0; i < list.length; i++) {
    const evt = list[i];
    if (!evt || typeof evt !== 'object') continue;
    if (evt.type !== 'tool_result') {
      prunedEvents.push(evt);
      continue;
    }

    const p = evt.payload && typeof evt.payload === 'object' ? evt.payload : evt;
    const tName = String(p.toolName || p.tool || '').trim();
    const res = p.result && typeof p.result === 'object' ? p.result : p;

    // NEVER drop error, blocked, uncertain, or security-tainted records!
    const isErrorOrSafety = Boolean(
      p.ok === false ||
      res?.ok === false ||
      p.error ||
      res?.error ||
      p.blocked === true ||
      res?.blocked === true ||
      p.uncertain === true ||
      res?.uncertain === true ||
      res?.windowSafety?.blocked ||
      res?.injectionCheck?.suspicious
    );

    if (!STALE_OBSERVATION_TOOLS.has(tName) || isErrorOrSafety) {
      prunedEvents.push(evt);
      continue;
    }

    const isLatestForTool = latestObsIdxByTool.get(tName) === i;
    let isStale = false;
    if (hasExplicitTurns) {
      // Drop superseded intermediate observations older than latest N turns
      isStale = turnIndexPerEvent[i] < minKeptTurn && !isLatestForTool;
    } else {
      // No user_turn markers: keep only the latest `keepRecentTurns` observations per tool
      const indices = obsIndicesByTool.get(tName) || [];
      const rankFromEnd = indices.length - 1 - indices.indexOf(i);
      isStale = rankFromEnd >= keepRecentTurns;
    }

    if (isStale) {
      droppedObservations += 1;
      continue;
    }

    prunedEvents.push(evt);
  }

  return {
    events: prunedEvents,
    droppedObservations
  };
}

/**
 * Tier 3 — Deterministic Structured Semantic Summary Capsule (`buildSemanticStateCapsule`).
 * Keeps total capsule size strictly under `maxTokenBudget` while NEVER dropping negative user
 * constraints (`don't push`, `don't send`, `read_only`, etc.) or `safetyState`.
 */
function buildSemanticStateCapsule(events, opts = {}) {
  const maxTokenBudget = clampPositiveInt(opts.maxTokenBudget, DEFAULT_MAX_TOKEN_BUDGET, 40, 1000000);
  const inv = extractHistoryInvariants(events, opts);

  let nextSafeAction = 'Continue read-only inspection and verify next step before acting.';
  if (inv.safetyState.killSwitchLatched) {
    nextSafeAction = 'HALTED: Kill switch is latched; wait for explicit human resume before any action.';
  } else if (inv.safetyState.paused) {
    nextSafeAction = 'PAUSED: Sensitive/safety pause active; wait for explicit human resume.';
  } else if (inv.uncertainConsequentialSteps.length > 0) {
    nextSafeAction = `HALTED_UNCERTAIN: Verify live target state for uncertain step "${inv.uncertainConsequentialSteps[0].stepId}" before retrying.`;
  } else if (inv.openErrors.length > 0) {
    nextSafeAction = `Inspect and resolve open error on "${inv.openErrors[inv.openErrors.length - 1].toolName}" (${inv.openErrors[inv.openErrors.length - 1].errorCode || 'ERROR'}).`;
  } else if (inv.pendingSteps.length > 0) {
    const nextStep = inv.pendingSteps[0];
    if (inv.safetyState.autonomyMode === AUTONOMY_MODES.READ_ONLY && nextStep.consequential) {
      nextSafeAction = `HOLD: Pending consequential step "${nextStep.stepId}" blocked under read_only autonomy mode.`;
    } else {
      nextSafeAction = `Execute next pending step "${nextStep.stepId}": ${nextStep.description || 'continue workflow'}.`;
    }
  } else if (inv.verifiedSteps.length > 0) {
    nextSafeAction = 'All tracked steps verified; summarize results to user without repeating consequential actions.';
  }

  // Always preserve ALL constraints and safetyState; progressively budget optional fields
  const capsule = {
    schema: 'di-dive-compaction-capsule-v1',
    goal: inv.goal,
    host: inv.host,
    ...(inv.activeProject ? { activeProject: inv.activeProject } : {}),
    safetyState: { ...inv.safetyState },
    constraints: inv.constraints.map((c) => ({ ...c })),
    verifiedSteps: inv.verifiedSteps.slice(-15).map((s) => ({
      stepId: s.stepId,
      summary: String(s.summary || s.stepId).slice(0, 100)
    })),
    completedConsequentialSteps: inv.completedConsequentialSteps.slice(-20).map((s) => s.stepId),
    openErrors: inv.openErrors.slice(-10).map((e) => ({
      stepId: e.stepId,
      toolName: e.toolName,
      errorCode: e.errorCode,
      message: String(e.message || '').slice(0, 120)
    })),
    activeRefs: {},
    filePaths: inv.filePaths.slice(0, 20),
    nextSafeAction,
    tokenBudget: maxTokenBudget
  };

  // Prioritize focused / named refs up to 25 initially
  const refEntries = Object.entries(inv.activeRefs);
  refEntries.sort((a, b) => (b[1]?.focused ? 1 : 0) - (a[1]?.focused ? 1 : 0));
  for (const [k, v] of refEntries.slice(0, 25)) {
    capsule.activeRefs[k] = v;
  }

  const fits = () => estimateTokens(capsule) <= maxTokenBudget;

  // Progressive budget trimming — NEVER drops `constraints` or `safetyState`!
  if (!fits()) {
    // 1. Reduce activeRefs to minimal { role, name, bounds } and cap count
    const refKeys = Object.keys(capsule.activeRefs);
    for (const k of refKeys) {
      const r = capsule.activeRefs[k];
      capsule.activeRefs[k] = {
        role: r.role,
        name: r.name ? r.name.slice(0, 32) : undefined,
        bounds: r.bounds
      };
    }
    while (!fits() && Object.keys(capsule.activeRefs).length > 0) {
      const keys = Object.keys(capsule.activeRefs);
      delete capsule.activeRefs[keys[keys.length - 1]];
    }
  }

  if (!fits() && capsule.filePaths.length > 0) {
    while (!fits() && capsule.filePaths.length > 0) {
      capsule.filePaths.pop();
    }
  }

  if (!fits() && capsule.verifiedSteps.length > 0) {
    capsule.verifiedSteps = capsule.verifiedSteps.map((s) => s.stepId);
    while (!fits() && capsule.verifiedSteps.length > 3) {
      capsule.verifiedSteps.shift();
    }
    while (!fits() && capsule.verifiedSteps.length > 0) {
      capsule.verifiedSteps.shift();
    }
  }

  if (!fits() && capsule.openErrors.length > 0) {
    capsule.openErrors = capsule.openErrors.map((e) => `${e.toolName}:${e.errorCode || 'ERR'}`);
    while (!fits() && capsule.openErrors.length > 2) {
      capsule.openErrors.shift();
    }
  }

  if (!fits() && capsule.completedConsequentialSteps.length > 5) {
    capsule.completedConsequentialSteps = capsule.completedConsequentialSteps.slice(-5);
  }

  if (!fits()) {
    if (capsule.goal.length > 80) capsule.goal = `${capsule.goal.slice(0, 77)}...`;
    if (capsule.nextSafeAction.length > 80) capsule.nextSafeAction = `${capsule.nextSafeAction.slice(0, 77)}...`;
  }

  if (!fits()) {
    // Compress constraint entries to shortest faithful form while keeping EVERY negative constraint intact!
    capsule.constraints = inv.constraints.map((c) => {
      if (c.id === 'no_push') return "don't push";
      if (c.id === 'no_send') return "don't send";
      if (c.id === 'no_delete') return "don't delete";
      if (c.id === 'no_deploy') return "don't deploy";
      if (c.id === 'no_publish') return "don't publish";
      if (c.id === 'no_submit') return "don't submit";
      if (c.id === 'read_only') return 'read_only';
      if (c.id === 'draft_only') return 'draft_only';
      return c.label && c.label.length <= 36 ? c.label : c.id;
    });
    if (capsule.goal.length > 40) capsule.goal = capsule.goal.slice(0, 40);
    if (capsule.nextSafeAction.length > 48) capsule.nextSafeAction = capsule.nextSafeAction.slice(0, 48);
    if (capsule.openErrors.length > 1) capsule.openErrors = capsule.openErrors.slice(-1);
    delete capsule.filePaths;
  }

  if (!fits()) {
    // Ultra-tight budget floor: retain core fields; omit empty optional containers while NEVER deleting constraints or safetyState
    capsule.activeRefs = {};
    capsule.verifiedSteps = [];
    capsule.completedConsequentialSteps = capsule.completedConsequentialSteps.slice(-2);
    capsule.goal = capsule.goal.slice(0, 24);
    capsule.nextSafeAction = capsule.nextSafeAction.slice(0, 24);
    delete capsule.activeProject;
    delete capsule.tokenBudget;
  }

  if (!fits()) {
    // Omit empty optional arrays/objects and shorten schema under ultra-tight budgets (<= 120 tokens)
    if (capsule.activeRefs && Object.keys(capsule.activeRefs).length === 0) delete capsule.activeRefs;
    if (Array.isArray(capsule.verifiedSteps) && capsule.verifiedSteps.length === 0) delete capsule.verifiedSteps;
    if (Array.isArray(capsule.completedConsequentialSteps) && capsule.completedConsequentialSteps.length === 0) delete capsule.completedConsequentialSteps;
    if (Array.isArray(capsule.openErrors) && capsule.openErrors.length === 0) delete capsule.openErrors;
    capsule.schema = 'v1';
  }

  if (!fits()) {
    // Compact safetyState by retaining autonomyMode + all active (true) safety flags (omitting false defaults & verbose reason)
    const compactSafety = { autonomyMode: capsule.safetyState.autonomyMode };
    if (capsule.safetyState.paused) compactSafety.paused = true;
    if (capsule.safetyState.killSwitchLatched) compactSafety.killSwitchLatched = true;
    if (capsule.safetyState.tainted) compactSafety.tainted = true;
    capsule.safetyState = compactSafety;
    delete capsule.schema;
  }

  if (!fits()) {
    delete capsule.openErrors;
    delete capsule.completedConsequentialSteps;
    capsule.goal = capsule.goal.slice(0, 14);
    capsule.nextSafeAction = capsule.nextSafeAction.slice(0, 14);
  }

  return capsule;
}

/**
 * 3-Tier Context Auto-Compaction Pipeline (`compactSessionHistory`).
 *
 * Runs progressively:
 *   - Tier 1: Budgets oversized tool outputs (`compactToolOutput`) across all `tool_result` events.
 *   - Tier 2: Prunes superseded intermediate observation results older than latest N turns while
 *             preserving EVERY active constraint, ref map, file path, and error record.
 *   - Tier 3: Produces a deterministic structured semantic summary capsule keeping total context
 *             strictly under `maxTokenBudget` while NEVER dropping negative user constraints
 *             (`don't push`, `don't send`, `read_only`) or safety states.
 */
function compactSessionHistory(events, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxTokenBudget = clampPositiveInt(options.maxTokenBudget, DEFAULT_MAX_TOKEN_BUDGET, 40, 1000000);
  const forceTier = options.forceTier ? Number(options.forceTier) : null;

  const originalBytes = byteLengthOf(list);
  const originalTokens = estimateTokens(list);
  const invariants = extractHistoryInvariants(list, options);
  const tiersExecuted = [];

  // --- Tier 1: Large Output Budgeting across all tool_result events ---
  tiersExecuted.push(1);
  const tier1Events = list.map((evt) => {
    if (!evt || typeof evt !== 'object' || evt.type !== 'tool_result') return evt;
    const p = evt.payload && typeof evt.payload === 'object' ? evt.payload : null;
    if (!p) return evt;
    const tName = String(p.toolName || p.tool || 'unknown_tool');
    const target = p.result !== undefined ? p.result : p;
    const res = compactToolOutput(tName, target, options);
    if (!res.wasCompacted) return evt;
    return {
      ...evt,
      payload: p.result !== undefined
        ? { ...p, result: res.compacted }
        : res.compacted
    };
  });

  const tier1Tokens = estimateTokens(tier1Events);
  const baseCapsule = buildSemanticStateCapsule(list, { ...options, maxTokenBudget });

  if (forceTier === 1 || (!forceTier && tier1Tokens <= maxTokenBudget)) {
    const compactedBytes = byteLengthOf(tier1Events);
    return {
      tierApplied: 1,
      tiersExecuted,
      events: tier1Events,
      capsule: baseCapsule,
      preserved: {
        constraints: invariants.constraints,
        safetyState: invariants.safetyState,
        refMap: invariants.activeRefs,
        filePaths: invariants.filePaths,
        errorRecords: invariants.openErrors
      },
      droppedObservations: 0,
      originalBytes,
      compactedBytes,
      bytesSaved: Math.max(0, originalBytes - compactedBytes),
      originalTokens,
      compactedTokens: tier1Tokens,
      estimatedTokensSaved: Math.max(0, originalTokens - tier1Tokens),
      maxTokenBudget,
      withinBudget: tier1Tokens <= maxTokenBudget,
      constraintsPreserved: true
    };
  }

  // --- Tier 2: Stale Observation Pruning ---
  tiersExecuted.push(2);
  const tier2 = pruneStaleObservations(tier1Events, options);
  const tier2Tokens = estimateTokens(tier2.events);

  if (forceTier === 2 || (!forceTier && tier2Tokens <= maxTokenBudget)) {
    const compactedBytes = byteLengthOf(tier2.events);
    return {
      tierApplied: 2,
      tiersExecuted,
      events: tier2.events,
      capsule: baseCapsule,
      preserved: {
        constraints: invariants.constraints,
        safetyState: invariants.safetyState,
        refMap: invariants.activeRefs,
        filePaths: invariants.filePaths,
        errorRecords: invariants.openErrors
      },
      droppedObservations: tier2.droppedObservations,
      originalBytes,
      compactedBytes,
      bytesSaved: Math.max(0, originalBytes - compactedBytes),
      originalTokens,
      compactedTokens: tier2Tokens,
      estimatedTokensSaved: Math.max(0, originalTokens - tier2Tokens),
      maxTokenBudget,
      withinBudget: tier2Tokens <= maxTokenBudget,
      constraintsPreserved: true
    };
  }

  // --- Tier 3: Structured Semantic Summary Capsule under strict maxTokenBudget ---
  tiersExecuted.push(3);
  // Reserve exact compaction event wrapper overhead so compactedEvents fits strictly <= maxTokenBudget
  const capsuleBudget = Math.max(24, maxTokenBudget - 12);
  let capsule = buildSemanticStateCapsule(list, { ...options, maxTokenBudget: capsuleBudget });
  let compactedEvents = [
    {
      type: 'compaction',
      tier: 3,
      payload: capsule
    }
  ];

  // If ultra-tight budget (e.g. <= 100 tokens) still slightly overflows due to wrapper overhead, tighten wrapper cleanly
  if (estimateTokens(compactedEvents) > maxTokenBudget) {
    capsule = buildSemanticStateCapsule(list, { ...options, maxTokenBudget: Math.max(20, maxTokenBudget - 10) });
    compactedEvents = [{ type: 'compaction', payload: capsule }];
  }

  // If budget still has room, retain the most recent non-compaction event(s) that fit cleanly
  const recentTailCandidates = tier2.events.slice(-2);
  for (const tailEvt of recentTailCandidates) {
    if (!tailEvt || tailEvt.type === 'compaction') continue;
    const trial = [...compactedEvents, tailEvt];
    if (estimateTokens(trial) <= maxTokenBudget) {
      compactedEvents.push(tailEvt);
    }
  }

  const compactedBytes = byteLengthOf(compactedEvents);
  const compactedTokens = estimateTokens(compactedEvents);

  return {
    tierApplied: 3,
    tiersExecuted,
    events: compactedEvents,
    capsule,
    preserved: {
      constraints: invariants.constraints,
      safetyState: invariants.safetyState,
      refMap: invariants.activeRefs,
      filePaths: invariants.filePaths,
      errorRecords: invariants.openErrors
    },
    droppedObservations: tier2.droppedObservations,
    originalBytes,
    compactedBytes,
    bytesSaved: Math.max(0, originalBytes - compactedBytes),
    originalTokens,
    compactedTokens,
    estimatedTokensSaved: Math.max(0, originalTokens - compactedTokens),
    maxTokenBudget,
    withinBudget: compactedTokens <= maxTokenBudget,
    constraintsPreserved: true
  };
}

/**
 * Append-Only Durable Event-Sourced Session Store (`~/.di-dive/sessions/<sessionId>.jsonl`).
 */
class DurableSessionStore {
  constructor(options = {}) {
    const opts = typeof options === 'string'
      ? { stateDir: options }
      : (options && typeof options === 'object' ? options : {});

    const baseStateDir = opts.stateDir
      ? path.resolve(opts.stateDir)
      : resolveDefaultStateDir({ warn: false });
    this.sessionsDir = opts.sessionsDir
      ? path.resolve(opts.sessionsDir)
      : path.join(baseStateDir, 'sessions');

    this.maxSessions = clampPositiveInt(opts.maxSessions, DEFAULT_MAX_SESSIONS, 1, 1000);
    this.maxSessionBytes = clampPositiveInt(opts.maxSessionBytes, DEFAULT_MAX_SESSION_BYTES, 2048, 50 * 1024 * 1024);
    this.maxEventBytes = clampPositiveInt(
      opts.maxEventBytes,
      Math.min(DEFAULT_MAX_EVENT_BYTES, Math.floor(this.maxSessionBytes * 0.4)),
      512,
      Math.floor(this.maxSessionBytes * 0.4)
    );

    this._seqCache = new Map();
    this._hashCache = new Map();
    this._stats = {
      totalAppends: 0,
      totalRotations: 0,
      totalWakes: 0,
      totalDeletes: 0
    };
  }

  _ensureDir() {
    fs.mkdirSync(this.sessionsDir, { recursive: true, mode: 0o700 });
  }

  /**
   * Resolves `<sessionsDir>/<safeId>.jsonl` with double path-containment enforcement.
   */
  getSessionPath(sessionId) {
    const safeId = validateSessionId(sessionId);
    const root = path.resolve(this.sessionsDir);
    const target = path.resolve(root, `${safeId}.jsonl`);
    if (path.dirname(target) !== root || !target.startsWith(root + path.sep)) {
      throw Object.assign(new Error('[INVALID_SESSION_ID] Resolved session path escaped sessionsDir.'), {
        errorCode: 'INVALID_SESSION_ID'
      });
    }
    try {
      if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
        throw Object.assign(new Error('[INVALID_SESSION_ID] Refused symlink session log file.'), {
          errorCode: 'INVALID_SESSION_ID'
        });
      }
    } catch (err) {
      if (err && err.errorCode === 'INVALID_SESSION_ID') throw err;
    }
    return target;
  }

  _syncTailState(safeId, filePath) {
    if (this._seqCache.has(safeId) && fs.existsSync(filePath)) {
      return {
        seq: this._seqCache.get(safeId),
        prevHash: this._hashCache.get(safeId) || 'GENESIS'
      };
    }
    let lastSeq = 0;
    let prevHash = 'GENESIS';
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const lines = raw.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed.seq === 'number' && parsed.seq > lastSeq) {
              lastSeq = parsed.seq;
              prevHash = parsed.hash || prevHash;
            }
          } catch (_corruptLine) {
            // Skip partial/corrupt crash-tail line safely
          }
        }
      } catch (_readErr) {}
    }
    this._seqCache.set(safeId, lastSeq);
    this._hashCache.set(safeId, prevHash);
    return { seq: lastSeq, prevHash };
  }

  _fitPayloadToEventBudget(sanitizedPayload) {
    let payload = sanitizedPayload;
    if (byteLengthOf(payload) <= this.maxEventBytes) {
      return payload;
    }
    // First apply Tier-1 compaction if it looks like a tool_result payload
    if (payload && typeof payload === 'object') {
      const tName = String(payload.toolName || payload.tool || 'payload');
      const target = payload.result !== undefined ? payload.result : payload;
      const compacted = compactToolOutput(tName, target, {
        textOnlyHost: true,
        maxUiElements: 20,
        maxStringLength: Math.max(200, Math.floor(this.maxEventBytes / 4))
      });
      payload = payload.result !== undefined
        ? { ...payload, result: compacted.compacted, _eventTrimmed: true }
        : { ...compacted.compacted, _eventTrimmed: true };
    }
    if (byteLengthOf(payload) <= this.maxEventBytes) {
      return payload;
    }
    // Hard cap fallback preserving key identifying fields
    const previewBudget = Math.max(120, this.maxEventBytes - 256);
    const safePreview = trimStringWithHeadTail(JSON.stringify(payload), previewBudget);
    return {
      ...(payload?.toolName ? { toolName: payload.toolName } : {}),
      ...(payload?.stepId ? { stepId: payload.stepId } : {}),
      ...(payload?.callId ? { callId: payload.callId } : {}),
      ...(payload?.ok !== undefined ? { ok: payload.ok } : {}),
      ...(payload?.consequential !== undefined ? { consequential: payload.consequential } : {}),
      ...(payload?.error ? { error: String(payload.error).slice(0, 160) } : {}),
      _truncatedToEventBudget: true,
      preview: safePreview
    };
  }

  _enforceSessionRetention(protectedSessionId) {
    try {
      if (!fs.existsSync(this.sessionsDir)) return 0;
      const files = fs.readdirSync(this.sessionsDir)
        .filter((f) => f.endsWith('.jsonl') && !f.includes('.rot.'))
        .map((f) => {
          const full = path.join(this.sessionsDir, f);
          const sid = f.slice(0, -'.jsonl'.length);
          let mtimeMs = 0;
          try { mtimeMs = fs.statSync(full).mtimeMs; } catch (_e) {}
          return { file: f, full, sid, mtimeMs };
        });

      if (files.length <= this.maxSessions) return 0;

      // Prefer pruning non-protected sessions: oldest mtime first
      const candidates = files
        .filter((f) => f.sid !== protectedSessionId)
        .sort((a, b) => a.mtimeMs - b.mtimeMs);

      let removed = 0;
      const toDeleteCount = files.length - this.maxSessions;
      for (const item of candidates) {
        if (removed >= toDeleteCount) break;
        try {
          fs.unlinkSync(item.full);
          this._seqCache.delete(item.sid);
          this._hashCache.delete(item.sid);
          removed += 1;
        } catch (_e) {}
      }
      return removed;
    } catch (_e) {
      return 0;
    }
  }

  /**
   * Appends a single sanitized, secret-redacted, PII/base64/clipboard-free event record to
   * `<sessionsDir>/<sessionId>.jsonl`. Automatically performs crash-safe compact rotation when
   * file size would exceed `maxSessionBytes` (default 2 MB) and enforces `maxSessions` (default 25).
   */
  append(sessionId, event) {
    const safeId = validateSessionId(sessionId);
    if (!event || typeof event !== 'object') {
      throw new Error('append() requires an event object with a valid "type".');
    }
    const type = String(event.type || '').trim();
    if (!VALID_EVENT_TYPE_SET.has(type)) {
      throw new Error(`Invalid session event type "${type}". Expected one of: ${SESSION_EVENT_TYPES.join(', ')}`);
    }

    this._ensureDir();
    const filePath = this.getSessionPath(safeId);
    const existed = fs.existsSync(filePath);
    const tail = this._syncTailState(safeId, filePath);

    const rawPayload = event.payload !== undefined ? event.payload : (() => {
      const copy = { ...event };
      delete copy.type;
      delete copy.ts;
      delete copy.seq;
      delete copy.eventId;
      delete copy.sessionId;
      delete copy.hash;
      delete copy.prevHash;
      return copy;
    })();

    const toolNameHint = String(rawPayload?.toolName || rawPayload?.tool || '');
    const sanitized = sanitizeForPersistence(rawPayload, {
      redactPii: true,
      maxStringLength: Math.min(2000, Math.floor(this.maxEventBytes / 2)),
      toolName: toolNameHint
    });
    const boundedPayload = this._fitPayloadToEventBudget(sanitized);

    const seq = tail.seq + 1;
    const ts = typeof event.ts === 'string' && event.ts.trim() ? event.ts.trim() : new Date().toISOString();
    const hash = computeEventHash(tail.prevHash, seq, type, ts, boundedPayload);
    const record = {
      seq,
      eventId: `evt_${seq}_${crypto.randomBytes(3).toString('hex')}`,
      ts,
      sessionId: safeId,
      type,
      payload: boundedPayload,
      prevHash: tail.prevHash,
      hash
    };

    const line = `${JSON.stringify(record)}\n`;
    const lineBytes = Buffer.byteLength(line, 'utf8');
    let rotated = false;

    let currentSize = 0;
    if (existed) {
      try { currentSize = fs.statSync(filePath).size; } catch (_e) {}
    }

    if (existed && currentSize + lineBytes > this.maxSessionBytes) {
      // Crash-safe compact rotation: preserve full reconstructed state in a snapshot event,
      // then append the new event atomically via tmp + rename so the log stays strictly <= maxSessionBytes!
      const woke = this.wake(safeId);
      const snapshotSeq = seq;
      const snapshotTs = new Date().toISOString();
      let snapshotPayload = sanitizeForPersistence({
        reason: 'max_session_bytes_rotation',
        rotatedFromSeq: woke.lastSeq,
        rotatedFromEventCount: woke.eventCount,
        goal: woke.goal,
        host: woke.host,
        activeProject: woke.activeProject,
        safetyState: woke.safetyState,
        activeConstraints: woke.activeConstraints,
        completedConsequentialSteps: woke.completedConsequentialSteps,
        uncertainConsequentialSteps: woke.uncertainConsequentialSteps,
        pendingSteps: woke.pendingSteps,
        verifiedSteps: woke.verifiedSteps,
        openErrors: woke.openErrors,
        activeRefs: woke.activeRefs,
        capsule: woke.lastCompactedSummary || buildSemanticStateCapsule(this.readEvents(safeId).events, {
          maxTokenBudget: Math.min(2000, Math.floor(this.maxSessionBytes / 16))
        })
      }, { redactPii: true, maxStringLength: 1000 });

      // Ensure rotated file (snapshot + new record) strictly stays <= maxSessionBytes while NEVER dropping constraints/consequential steps!
      const snapBudget = Math.max(512, this.maxSessionBytes - lineBytes - 320);
      if (byteLengthOf(snapshotPayload) > snapBudget) {
        snapshotPayload = {
          reason: 'max_session_bytes_rotation',
          rotatedFromSeq: woke.lastSeq,
          rotatedFromEventCount: woke.eventCount,
          goal: woke.goal ? String(woke.goal).slice(0, 120) : null,
          host: woke.host,
          activeProject: woke.activeProject,
          safetyState: woke.safetyState,
          activeConstraints: woke.activeConstraints,
          completedConsequentialSteps: woke.completedConsequentialSteps.map((s) => ({ stepId: s.stepId, toolName: s.toolName })),
          uncertainConsequentialSteps: woke.uncertainConsequentialSteps.map((s) => ({ stepId: s.stepId, toolName: s.toolName })),
          pendingSteps: woke.pendingSteps.map((s) => ({ stepId: s.stepId, consequential: Boolean(s.consequential) })),
          capsule: buildSemanticStateCapsule(this.readEvents(safeId).events, {
            maxTokenBudget: Math.max(60, Math.floor(snapBudget / 8))
          })
        };
      }

      const snapHash = computeEventHash('ROTATED', snapshotSeq, 'compaction', snapshotTs, snapshotPayload);
      const snapRecord = {
        seq: snapshotSeq,
        eventId: `evt_${snapshotSeq}_${crypto.randomBytes(3).toString('hex')}`,
        ts: snapshotTs,
        sessionId: safeId,
        type: 'compaction',
        payload: snapshotPayload,
        prevHash: 'ROTATED',
        hash: snapHash
      };

      const nextSeq = snapshotSeq + 1;
      const nextHash = computeEventHash(snapHash, nextSeq, type, ts, boundedPayload);
      record.seq = nextSeq;
      record.eventId = `evt_${nextSeq}_${crypto.randomBytes(3).toString('hex')}`;
      record.prevHash = snapHash;
      record.hash = nextHash;

      const rotatedContent = `${JSON.stringify(snapRecord)}\n${JSON.stringify(record)}\n`;
      const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, rotatedContent, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, filePath);

      this._seqCache.set(safeId, record.seq);
      this._hashCache.set(safeId, record.hash);
      this._stats.totalRotations += 1;
      rotated = true;
    } else {
      // Strictly append-only write!
      fs.appendFileSync(filePath, line, { encoding: 'utf8', mode: 0o600 });
      this._seqCache.set(safeId, record.seq);
      this._hashCache.set(safeId, record.hash);
    }

    this._stats.totalAppends += 1;
    if (!existed) {
      this._enforceSessionRetention(safeId);
    }

    return { ...record, rotated };
  }

  // Convenience typed append helpers
  startSession(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'session_start', payload });
  }

  recordUserTurn(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'user_turn', payload });
  }

  recordToolCall(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'tool_call', payload });
  }

  recordToolResult(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'tool_result', payload });
  }

  recordCompaction(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'compaction', payload });
  }

  recordCheckpoint(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'checkpoint', payload });
  }

  recordVerification(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'verification', payload });
  }

  endSession(sessionId, payload = {}) {
    return this.append(sessionId, { type: 'session_end', payload });
  }

  /**
   * Reads intact JSONL events for `sessionId`, safely skipping any corrupted/partial crash tail.
   */
  readEvents(sessionId, { limit = 0, sinceSeq = 0 } = {}) {
    const filePath = this.getSessionPath(sessionId);
    if (!fs.existsSync(filePath)) {
      return { found: false, events: [], corruptedLinesSkipped: 0, bytes: 0 };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const bytes = Buffer.byteLength(raw, 'utf8');
    const lines = raw.split(/\r?\n/);
    const events = [];
    let corruptedLinesSkipped = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !VALID_EVENT_TYPE_SET.has(parsed.type)) {
          corruptedLinesSkipped += 1;
          continue;
        }
        if (sinceSeq > 0 && Number(parsed.seq || 0) <= sinceSeq) continue;
        events.push(parsed);
      } catch (_e) {
        corruptedLinesSkipped += 1;
      }
    }

    const sliced = limit > 0 && events.length > limit ? events.slice(-limit) : events;
    return {
      found: true,
      events: sliced,
      totalStoredEvents: events.length,
      corruptedLinesSkipped,
      bytes
    };
  }

  /**
   * Deterministically replays the append-only JSONL event log for `sessionId` to reconstruct
   * exact active state after a hub crash or context reset without ever losing progress or
   * duplicating completed / uncertain consequential actions.
   */
  wake(sessionId) {
    const safeId = validateSessionId(sessionId);
    this._stats.totalWakes += 1;
    const read = this.readEvents(safeId);

    if (!read.found) {
      return {
        found: false,
        sessionId: safeId,
        host: null,
        goal: null,
        activeProject: null,
        activeConstraints: [],
        completedConsequentialSteps: [],
        uncertainConsequentialSteps: [],
        pendingSteps: [],
        verifiedSteps: [],
        openErrors: [],
        activeRefs: {},
        lastCompactedSummary: null,
        safetyState: {
          autonomyMode: AUTONOMY_MODES.READ_ONLY,
          paused: false,
          killSwitchLatched: false,
          tainted: false
        },
        status: 'not_found',
        eventCount: 0,
        lastSeq: 0,
        resumable: false,
        corruptedLinesSkipped: 0,
        integrityValid: true,
        createdAt: null,
        updatedAt: null,
        endedAt: null
      };
    }

    const events = read.events;
    let host = null;
    let goal = null;
    let activeProject = null;
    let lastCompactedSummary = null;
    let status = 'active';
    let createdAt = null;
    let updatedAt = null;
    let endedAt = null;
    let priorEventCount = 0;
    let lastSeq = 0;
    let integrityValid = true;
    let expectedPrevHash = null;

    let autonomyMode = null;
    let paused = false;
    let killSwitchLatched = false;
    let tainted = false;
    let taintReason = null;

    const constraintMap = new Map();
    const completedConsequentialMap = new Map();
    const uncertainConsequentialMap = new Map();
    const pendingStepMap = new Map();
    const verifiedStepMap = new Map();
    const openErrorMap = new Map();
    const activeRefs = {};
    const inFlightCalls = new Map();

    for (let i = 0; i < events.length; i++) {
      const evt = events[i];
      const p = evt.payload && typeof evt.payload === 'object' && !Array.isArray(evt.payload) ? evt.payload : {};

      if (!createdAt && evt.ts) createdAt = evt.ts;
      if (evt.ts) updatedAt = evt.ts;
      if (typeof evt.seq === 'number' && evt.seq > lastSeq) lastSeq = evt.seq;

      // Verify SHA-256 chain integrity when hashes are present
      if (evt.hash) {
        const prev = expectedPrevHash !== null ? expectedPrevHash : (evt.prevHash || 'GENESIS');
        const recomputed = computeEventHash(prev, evt.seq, evt.type, evt.ts, p);
        if (recomputed !== evt.hash) {
          integrityValid = false;
        }
        expectedPrevHash = evt.hash;
      }

      if (p.host || p.hostId) host = String(p.host || p.hostId).trim();
      if (p.activeProject || p.projectPath) activeProject = String(p.activeProject || p.projectPath).trim();
      if (Array.isArray(p.constraints)) mergeConstraints(constraintMap, p.constraints);
      if (Array.isArray(p.activeConstraints)) mergeConstraints(constraintMap, p.activeConstraints);

      if (p.autonomyMode) {
        const normMode = normalizeAutonomyModeFailClosed(p.autonomyMode, AUTONOMY_MODES.READ_ONLY);
        // Monotonic fail-closed safety: never weaken read_only/ask to auto via later events/checkpoints
        if (!autonomyMode || modeStrictnessRank(normMode) >= modeStrictnessRank(autonomyMode)) {
          autonomyMode = normMode;
        }
        if (constraintMap.has('read_only')) {
          autonomyMode = AUTONOMY_MODES.READ_ONLY;
        }
      }
      if (p.safetyState && typeof p.safetyState === 'object') {
        if (p.safetyState.autonomyMode) {
          const sm = normalizeAutonomyModeFailClosed(p.safetyState.autonomyMode, AUTONOMY_MODES.READ_ONLY);
          autonomyMode = !autonomyMode || modeStrictnessRank(sm) >= modeStrictnessRank(autonomyMode)
            ? sm
            : autonomyMode;
        }
        if (p.safetyState.paused === true) paused = true;
        if (p.safetyState.killSwitchLatched === true) {
          killSwitchLatched = true;
          paused = true;
        }
        if (p.safetyState.tainted === true) {
          tainted = true;
          taintReason = p.safetyState.taintReason || taintReason || 'untrusted_surface';
        }
      }

      switch (evt.type) {
        case 'session_start': {
          if (p.goal) goal = String(p.goal);
          if (p.paused === true) paused = true;
          if (p.killSwitchLatched === true) {
            killSwitchLatched = true;
            paused = true;
          }
          status = paused ? 'paused' : 'active';
          endedAt = null;
          break;
        }

        case 'user_turn': {
          const text = String(p.text || p.instruction || p.prompt || '').trim();
          if (text) {
            if (!goal || p.isGoal === true) goal = text.slice(0, 240);
            const extracted = extractNegativeConstraints(text);
            mergeConstraints(constraintMap, extracted);
            if (extracted.some((c) => c.id === 'read_only')) {
              autonomyMode = AUTONOMY_MODES.READ_ONLY;
            }
          }
          if (Array.isArray(p.plannedSteps)) {
            for (const step of p.plannedSteps) {
              const sid = String(typeof step === 'string' ? step : (step?.stepId || step?.id || '')).trim();
              if (!sid) continue;
              if (!completedConsequentialMap.has(sid) && !uncertainConsequentialMap.has(sid) && !verifiedStepMap.has(sid)) {
                pendingStepMap.set(sid, typeof step === 'string'
                  ? { stepId: sid, description: sid, consequential: false }
                  : {
                      stepId: sid,
                      description: String(step.description || step.tool || sid),
                      consequential: Boolean(step.consequential),
                      toolName: step.toolName || step.tool || undefined
                    });
              }
            }
          }
          if (status === 'completed') {
            status = 'active';
            endedAt = null;
          }
          break;
        }

        case 'tool_call': {
          const tName = String(p.toolName || p.tool || 'unknown_tool').trim();
          const callId = String(p.callId || p.stepId || `${tName}#${evt.seq}`).trim();
          const stepId = String(p.stepId || callId).trim();
          const consequential = Boolean(
            p.consequential === true ||
            (p.consequential !== false && isWriteTool(tName, p.params || {}))
          );
          inFlightCalls.set(callId, {
            callId,
            stepId,
            toolName: tName,
            consequential,
            riskTier: classifyActionTier(tName, p.params || {}),
            description: String(p.description || `${tName} (${stepId})`),
            seq: evt.seq,
            ts: evt.ts
          });
          break;
        }

        case 'tool_result': {
          const tName = String(p.toolName || p.tool || '').trim();
          const res = p.result && typeof p.result === 'object' ? p.result : p;
          const callId = p.callId ? String(p.callId).trim() : null;
          let matchedCall = callId ? inFlightCalls.get(callId) : null;
          if (!matchedCall && p.stepId) {
            for (const [k, c] of inFlightCalls.entries()) {
              if (c.stepId === String(p.stepId).trim()) {
                matchedCall = c;
                inFlightCalls.delete(k);
                break;
              }
            }
          } else if (matchedCall && callId) {
            inFlightCalls.delete(callId);
          } else if (!matchedCall && tName) {
            // Match most recent in-flight call for the same toolName
            let matchKey = null;
            for (const [k, c] of inFlightCalls.entries()) {
              if (c.toolName === tName) matchKey = k;
            }
            if (matchKey) {
              matchedCall = inFlightCalls.get(matchKey);
              inFlightCalls.delete(matchKey);
            }
          }

          const stepId = String(p.stepId || matchedCall?.stepId || callId || `${tName || 'tool'}#${evt.seq}`).trim();
          const effTool = tName || matchedCall?.toolName || 'unknown_tool';
          const consequential = Boolean(
            p.consequential === true ||
            matchedCall?.consequential === true ||
            (p.consequential !== false && effTool !== 'unknown_tool' && isWriteTool(effTool, p.params || {}))
          );

          // Capture active UIA refs
          const items = Array.isArray(res?.elements) ? res.elements : (Array.isArray(res?.matches) ? res.matches : null);
          if (items) {
            for (const el of items) {
              if (el && typeof el === 'object' && el.ref) {
                const refKey = String(el.ref);
                if (UNSAFE_OBJECT_KEYS.has(refKey)) continue;
                activeRefs[refKey] = {
                  ref: refKey,
                  role: el.role || el.controlType || undefined,
                  name: el.name ? String(el.name).slice(0, 64) : undefined,
                  bounds: el.bounds || el.rect || undefined
                };
              }
            }
          }

          if (res?.windowSafety?.globalPause || res?.killSwitchLatched) {
            paused = true;
            if (res?.killSwitchLatched) killSwitchLatched = true;
            status = 'paused';
          }
          if (res?.injectionCheck?.suspicious || res?.tainted === true) {
            tainted = true;
            taintReason = res?.injectionCheck?.signals?.join(',') || taintReason || 'ipi_detected';
          }

          const uncertain = p.uncertain === true || res?.uncertain === true;
          const failed = p.ok === false || res?.ok === false || Boolean(p.error || res?.error) || p.blocked === true || res?.blocked === true;

          if (uncertain && consequential) {
            uncertainConsequentialMap.set(stepId, {
              stepId,
              toolName: effTool,
              reason: String(p.error || res?.error || 'uncertain_side_effect'),
              seq: evt.seq,
              ts: evt.ts
            });
            pendingStepMap.delete(stepId);
            status = 'halted_uncertain';
            openErrorMap.set(stepId, {
              stepId,
              toolName: effTool,
              errorCode: String(p.errorCode || res?.errorCode || 'UNCERTAIN_CONSEQUENTIAL_STEP'),
              message: String(p.error || res?.error || 'Consequential step ended with uncertain outcome'),
              uncertain: true
            });
          } else if (failed) {
            openErrorMap.set(stepId, {
              stepId,
              toolName: effTool,
              errorCode: String(p.errorCode || res?.errorCode || (p.blocked || res?.blocked ? 'BLOCKED' : 'TOOL_ERROR')),
              message: String(p.error || res?.error || p.reason || res?.reason || 'Tool call failed'),
              blocked: Boolean(p.blocked || res?.blocked),
              uncertain: false
            });
            if (!consequential && !pendingStepMap.has(stepId)) {
              pendingStepMap.set(stepId, {
                stepId,
                description: matchedCall?.description || `Retry ${effTool}`,
                consequential: false,
                toolName: effTool
              });
            }
          } else {
            // Succeeded!
            pendingStepMap.delete(stepId);
            openErrorMap.delete(stepId);
            if (consequential) {
              completedConsequentialMap.set(stepId, {
                stepId,
                toolName: effTool,
                summary: String(p.summary || res?.summary || `${effTool} completed`),
                seq: evt.seq,
                completedAt: evt.ts
              });
            }
            if (p.verified === true) {
              verifiedStepMap.set(stepId, {
                stepId,
                toolName: effTool,
                summary: String(p.summary || res?.summary || `${effTool} verified`),
                verifiedAt: evt.ts
              });
            }
          }
          break;
        }

        case 'checkpoint': {
          if (p.goal) goal = String(p.goal);
          if (p.status === 'paused' || p.status === 'paused_resumable') {
            paused = true;
            status = 'paused';
          } else if (p.status === 'halted_uncertain') {
            status = 'halted_uncertain';
          }
          if (Array.isArray(p.completedConsequentialSteps)) {
            for (const cs of p.completedConsequentialSteps) {
              const sid = String(typeof cs === 'string' ? cs : (cs?.stepId || '')).trim();
              if (!sid) continue;
              completedConsequentialMap.set(sid, typeof cs === 'string'
                ? { stepId: sid, toolName: 'checkpoint', summary: sid, completedAt: evt.ts }
                : cs);
              pendingStepMap.delete(sid);
            }
          }
          if (Array.isArray(p.pendingSteps)) {
            for (const ps of p.pendingSteps) {
              const sid = String(typeof ps === 'string' ? ps : (ps?.stepId || '')).trim();
              if (!sid || completedConsequentialMap.has(sid) || uncertainConsequentialMap.has(sid)) continue;
              pendingStepMap.set(sid, typeof ps === 'string'
                ? { stepId: sid, description: sid, consequential: false }
                : { ...ps, stepId: sid });
            }
          }
          if (Array.isArray(p.steps)) {
            for (const s of p.steps) {
              if (!s || typeof s !== 'object') continue;
              const sid = String(s.stepId || s.id || '').trim();
              if (!sid) continue;
              if (s.status === 'completed') {
                pendingStepMap.delete(sid);
                openErrorMap.delete(sid);
                if (s.consequential) {
                  completedConsequentialMap.set(sid, {
                    stepId: sid,
                    toolName: String(s.tool || s.toolName || 'checkpoint_step'),
                    summary: String(s.evidence || s.description || sid),
                    completedAt: s.completedAt || evt.ts
                  });
                }
              } else if (s.status === 'uncertain' && s.consequential) {
                pendingStepMap.delete(sid);
                uncertainConsequentialMap.set(sid, {
                  stepId: sid,
                  toolName: String(s.tool || s.toolName || 'checkpoint_step'),
                  reason: String(s.lastError || 'uncertain'),
                  ts: evt.ts
                });
                status = 'halted_uncertain';
              } else if (s.status === 'pending' || s.status === 'in_progress') {
                if (!completedConsequentialMap.has(sid) && !uncertainConsequentialMap.has(sid)) {
                  pendingStepMap.set(sid, {
                    stepId: sid,
                    description: String(s.description || s.tool || sid),
                    consequential: Boolean(s.consequential),
                    toolName: s.tool || s.toolName || undefined
                  });
                }
              }
            }
          }
          break;
        }

        case 'verification': {
          const stepId = String(p.stepId || `verify#${evt.seq}`).trim();
          if (p.verified === true) {
            verifiedStepMap.set(stepId, {
              stepId,
              toolName: String(p.toolName || p.tool || 'verification'),
              summary: String(p.summary || p.evidence || 'Verified'),
              verifiedAt: evt.ts
            });
            pendingStepMap.delete(stepId);
            openErrorMap.delete(stepId);
            if (p.consequential === true && !completedConsequentialMap.has(stepId)) {
              completedConsequentialMap.set(stepId, {
                stepId,
                toolName: String(p.toolName || p.tool || 'verification'),
                summary: String(p.summary || p.evidence || 'Verified consequential step'),
                completedAt: evt.ts
              });
            }
          } else {
            openErrorMap.set(stepId, {
              stepId,
              toolName: String(p.toolName || 'verification'),
              errorCode: 'VERIFICATION_FAILED',
              message: String(p.reason || p.error || 'Verification did not pass')
            });
          }
          break;
        }

        case 'compaction': {
          const capsule = p.capsule && typeof p.capsule === 'object' ? p.capsule : p;
          lastCompactedSummary = capsule;
          if (typeof p.rotatedFromEventCount === 'number' && p.rotatedFromEventCount > 0) {
            priorEventCount = Math.max(priorEventCount, p.rotatedFromEventCount);
          }
          if (capsule.goal && !goal) goal = String(capsule.goal);
          if (capsule.host && !host) host = String(capsule.host);
          if (capsule.activeProject && !activeProject) activeProject = String(capsule.activeProject);
          if (Array.isArray(capsule.constraints)) mergeConstraints(constraintMap, capsule.constraints);
          if (Array.isArray(p.activeConstraints)) mergeConstraints(constraintMap, p.activeConstraints);

          const snapCompleted = Array.isArray(p.completedConsequentialSteps)
            ? p.completedConsequentialSteps
            : (Array.isArray(capsule.completedConsequentialSteps) ? capsule.completedConsequentialSteps : []);
          for (const cs of snapCompleted) {
            const sid = String(typeof cs === 'string' ? cs : (cs?.stepId || '')).trim();
            if (sid && !completedConsequentialMap.has(sid)) {
              completedConsequentialMap.set(sid, typeof cs === 'string'
                ? { stepId: sid, toolName: 'compacted', summary: sid, completedAt: evt.ts }
                : cs);
              pendingStepMap.delete(sid);
            }
          }

          if (Array.isArray(p.uncertainConsequentialSteps)) {
            for (const us of p.uncertainConsequentialSteps) {
              const sid = String(typeof us === 'string' ? us : (us?.stepId || '')).trim();
              if (sid && !uncertainConsequentialMap.has(sid)) {
                uncertainConsequentialMap.set(sid, typeof us === 'string' ? { stepId: sid, reason: 'uncertain' } : us);
              }
            }
          }

          if (Array.isArray(p.pendingSteps)) {
            for (const ps of p.pendingSteps) {
              const sid = String(typeof ps === 'string' ? ps : (ps?.stepId || '')).trim();
              if (sid && !completedConsequentialMap.has(sid) && !uncertainConsequentialMap.has(sid)) {
                pendingStepMap.set(sid, typeof ps === 'string' ? { stepId: sid, description: sid, consequential: false } : ps);
              }
            }
          }

          const snapVerified = Array.isArray(p.verifiedSteps)
            ? p.verifiedSteps
            : (Array.isArray(capsule.verifiedSteps) ? capsule.verifiedSteps : []);
          for (const vs of snapVerified) {
            const sid = String(typeof vs === 'string' ? vs : (vs?.stepId || '')).trim();
            if (sid && !verifiedStepMap.has(sid)) {
              verifiedStepMap.set(sid, typeof vs === 'string' ? { stepId: sid, summary: sid } : vs);
            }
          }

          const snapErrors = Array.isArray(p.openErrors)
            ? p.openErrors
            : (Array.isArray(capsule.openErrors) ? capsule.openErrors : []);
          for (const oe of snapErrors) {
            const sid = String(oe?.stepId || `err_${openErrorMap.size + 1}`);
            if (!openErrorMap.has(sid)) {
              openErrorMap.set(sid, typeof oe === 'string' ? { stepId: sid, message: oe } : oe);
            }
          }

          const snapRefs = p.activeRefs || capsule.activeRefs;
          if (snapRefs && typeof snapRefs === 'object') {
            for (const [rk, rv] of Object.entries(snapRefs)) {
              if (!UNSAFE_OBJECT_KEYS.has(rk) && !activeRefs[rk]) activeRefs[rk] = rv;
            }
          }
          break;
        }

        case 'session_end': {
          endedAt = evt.ts;
          status = String(p.status || 'completed').trim().toLowerCase();
          break;
        }

        default:
          break;
      }
    }

    // Any unclosed tool_call left open by an abrupt hub crash:
    // - Consequential write -> mark UNCERTAIN so wake NEVER auto-duplicates it!
    // - Non-consequential read -> mark PENDING so wake can safely retry it!
    for (const call of inFlightCalls.values()) {
      if (call.consequential) {
        if (!completedConsequentialMap.has(call.stepId) && !uncertainConsequentialMap.has(call.stepId)) {
          uncertainConsequentialMap.set(call.stepId, {
            stepId: call.stepId,
            toolName: call.toolName,
            reason: 'crash_interrupted_in_flight_consequential_call',
            seq: call.seq,
            ts: call.ts
          });
          pendingStepMap.delete(call.stepId);
          status = 'halted_uncertain';
        }
      } else if (!pendingStepMap.has(call.stepId)) {
        pendingStepMap.set(call.stepId, {
          stepId: call.stepId,
          description: call.description,
          consequential: false,
          toolName: call.toolName,
          reason: 'interrupted_read_call'
        });
      }
    }

    if (constraintMap.has('read_only')) {
      autonomyMode = AUTONOMY_MODES.READ_ONLY;
    }

    const completedConsequentialSteps = Array.from(completedConsequentialMap.values());
    const uncertainConsequentialSteps = Array.from(uncertainConsequentialMap.values());
    const pendingSteps = Array.from(pendingStepMap.values());
    const verifiedSteps = Array.from(verifiedStepMap.values());
    const openErrors = Array.from(openErrorMap.values());
    const activeConstraints = Array.from(constraintMap.values());

    const cleanCompletedEnd = status === 'completed' && endedAt !== null && pendingSteps.length === 0 && uncertainConsequentialSteps.length === 0;
    const resumable = !cleanCompletedEnd;
    const totalEventCount = priorEventCount > 0
      ? priorEventCount + Math.max(0, events.length - 1)
      : events.length;

    return {
      found: true,
      sessionId: safeId,
      host: host || 'unknown',
      goal,
      activeProject,
      activeConstraints,
      completedConsequentialSteps,
      uncertainConsequentialSteps,
      pendingSteps,
      verifiedSteps,
      openErrors,
      activeRefs,
      lastCompactedSummary,
      safetyState: {
        autonomyMode: autonomyMode || AUTONOMY_MODES.AUTO,
        paused,
        killSwitchLatched,
        tainted,
        ...(taintReason ? { taintReason } : {})
      },
      status,
      eventCount: totalEventCount,
      storedEventCount: events.length,
      lastSeq,
      resumable,
      corruptedLinesSkipped: read.corruptedLinesSkipped,
      integrityValid,
      createdAt,
      updatedAt,
      endedAt
    };
  }

  /**
   * Lists stored sessions sorted newest-first with lightweight wake metadata.
   */
  listSessions({ limit = DEFAULT_MAX_SESSIONS, includeEnded = true } = {}) {
    if (!fs.existsSync(this.sessionsDir)) return [];
    const cap = Math.max(1, Number(limit) || DEFAULT_MAX_SESSIONS);
    const files = fs.readdirSync(this.sessionsDir)
      .filter((f) => f.endsWith('.jsonl') && !f.includes('.rot.'));

    const sessions = [];
    for (const file of files) {
      const sid = file.slice(0, -'.jsonl'.length);
      try {
        validateSessionId(sid);
      } catch (_invalid) {
        continue;
      }
      const full = path.join(this.sessionsDir, file);
      let bytes = 0;
      let mtimeMs = 0;
      try {
        const st = fs.statSync(full);
        bytes = st.size;
        mtimeMs = st.mtimeMs;
      } catch (_e) {
        continue;
      }
      const state = this.wake(sid);
      if (!state.found) continue;
      if (!includeEnded && !state.resumable) continue;
      sessions.push({
        sessionId: state.sessionId,
        host: state.host,
        goal: state.goal,
        activeProject: state.activeProject,
        status: state.status,
        resumable: state.resumable,
        eventCount: state.eventCount,
        activeConstraintsCount: state.activeConstraints.length,
        completedConsequentialCount: state.completedConsequentialSteps.length,
        uncertainConsequentialCount: state.uncertainConsequentialSteps.length,
        pendingStepsCount: state.pendingSteps.length,
        bytes,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
        endedAt: state.endedAt,
        _mtimeMs: mtimeMs
      });
    }

    sessions.sort((a, b) => {
      const cmp = String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      if (cmp !== 0) return cmp;
      return b._mtimeMs - a._mtimeMs;
    });

    return sessions.slice(0, cap).map(({ _mtimeMs, ...pub }) => pub);
  }

  /**
   * Deletes a session log cleanly after strict sessionId validation (zero path-traversal).
   */
  deleteSession(sessionId) {
    const safeId = validateSessionId(sessionId);
    const filePath = this.getSessionPath(safeId);
    let existed = false;
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      existed = true;
      this._stats.totalDeletes += 1;
    }
    this._seqCache.delete(safeId);
    this._hashCache.delete(safeId);
    return {
      ok: existed,
      deleted: existed ? safeId : null
    };
  }

  getStats() {
    let sessionCount = 0;
    let totalBytes = 0;
    if (fs.existsSync(this.sessionsDir)) {
      try {
        for (const f of fs.readdirSync(this.sessionsDir)) {
          if (!f.endsWith('.jsonl')) continue;
          sessionCount += 1;
          try { totalBytes += fs.statSync(path.join(this.sessionsDir, f)).size; } catch (_e) {}
        }
      } catch (_e) {}
    }
    return {
      sessionsDir: this.sessionsDir,
      sessionCount,
      totalBytes,
      maxSessions: this.maxSessions,
      maxSessionBytes: this.maxSessionBytes,
      ...this._stats
    };
  }
}

module.exports = {
  SESSION_EVENT_TYPES,
  STALE_OBSERVATION_TOOLS,
  DEFAULT_MAX_SESSIONS,
  DEFAULT_MAX_SESSION_BYTES,
  DEFAULT_MAX_EVENT_BYTES,
  DEFAULT_MAX_UI_ELEMENTS,
  DEFAULT_MAX_STRING_LENGTH,
  DEFAULT_KEEP_RECENT_TURNS,
  DEFAULT_MAX_TOKEN_BUDGET,
  DurableSessionStore,
  validateSessionId,
  sanitizeSessionId,
  generateSessionId,
  sanitizeForPersistence,
  extractNegativeConstraints,
  estimateTokens,
  compactToolOutput,
  pruneStaleObservations,
  buildSemanticStateCapsule,
  compactSessionHistory
};

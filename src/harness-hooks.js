/**
 * DI Dive — Deterministic Lifecycle Hook Plane (`src/harness-hooks.js`, v0.10.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Implements the `~/.di-dive/hooks.json` deterministic policy & observation plane
 * across 5 canonical lifecycle events:
 *   1. `SessionStart`
 *   2. `PreToolUse`
 *   3. `PostToolUse`
 *   4. `OnFailure`
 *   5. `SessionEnd`
 *
 * Hard Security Invariants (FAIL-CLOSED, OWASP ASI06):
 *   - Narrowing-only policy algebra: a hook can ONLY restrict or observe
 *     (`deny`, `warn`, `annotate`, `require_postcondition`, `audit_tag`).
 *   - A hook can NEVER bypass sensitive-window blocks, pause, kill-switch,
 *     autonomy mode (`read_only`/`ask`), CaMeL taint, hit-test guards,
 *     non-idempotent limits, or the zero-physical-mouse policy.
 *   - Zero RCE from untrusted configs: arbitrary shell/command/script/eval
 *     definitions are strictly rejected in `hooks.json` and declarative rules.
 *   - Anti-ReDoS static AST validation + match input length bounds on all patterns.
 *   - Secret redaction (`redactSecrets`) + prompt-injection/safety-bypass rejection
 *     across rules, postconditions, handler outputs, and traces.
 *   - Programmatic in-process JS handlers are memory-only (never persisted to disk),
 *     receive deep-frozen scrubbed snapshots, execute under a hard `<= 3000ms` timeout,
 *     and can never crash the hub or override a core safety block.
 *   - Atomic disk persistence (`tmp + rename`) + privacy-safe telemetry counters.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { STATE_DIR } = require('./config');
const {
  AUTONOMY_MODES,
  checkWindowSafety,
  isWriteTool,
  detectPromptInjectionSignals,
  validatePathSafety,
  redactSecrets
} = require('./security');

const HOOKS_FILENAME = 'hooks.json';
const HOOKS_SCHEMA_VERSION = 1;
const HOOKS_SCHEMA_ID = 'di-dive-hooks-v1';

const HOOK_EVENTS = Object.freeze({
  SESSION_START: 'SessionStart',
  PRE_TOOL_USE: 'PreToolUse',
  POST_TOOL_USE: 'PostToolUse',
  ON_FAILURE: 'OnFailure',
  SESSION_END: 'SessionEnd'
});

const LIFECYCLE_EVENTS = Object.freeze([
  HOOK_EVENTS.SESSION_START,
  HOOK_EVENTS.PRE_TOOL_USE,
  HOOK_EVENTS.POST_TOOL_USE,
  HOOK_EVENTS.ON_FAILURE,
  HOOK_EVENTS.SESSION_END
]);

const LIFECYCLE_EVENT_SET = new Set(LIFECYCLE_EVENTS);

const HOOK_ACTIONS = Object.freeze({
  DENY: 'deny',
  WARN: 'warn',
  ANNOTATE: 'annotate',
  REQUIRE_POSTCONDITION: 'require_postcondition',
  AUDIT_TAG: 'audit_tag'
});

const ALLOWED_HOOK_ACTIONS = Object.freeze([
  HOOK_ACTIONS.DENY,
  HOOK_ACTIONS.WARN,
  HOOK_ACTIONS.ANNOTATE,
  HOOK_ACTIONS.REQUIRE_POSTCONDITION,
  HOOK_ACTIONS.AUDIT_TAG
]);

const ALLOWED_HOOK_ACTION_SET = new Set(ALLOWED_HOOK_ACTIONS);

const MAX_HOOK_TIMEOUT_MS = 3000;
const DEFAULT_HOOK_TIMEOUT_MS = 1000;
const MIN_HOOK_TIMEOUT_MS = 10;
const MAX_RULES = 200;
const MAX_PATTERN_LENGTH = 160;
const MAX_MATCH_INPUT_LENGTH = 512;
const MAX_REASON_LENGTH = 300;
const MAX_TAG_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_POSTCONDITION_STR_LEN = 200;
const MAX_HOOK_FILE_BYTES = 512 * 1024;
const MAX_REGEX_GROUP_DEPTH = 3;
const MAX_REGEX_BRANCHES = 16;
const MAX_UNBOUNDED_QUANTIFIERS = 6;
const MAX_BRANCH_UNBOUNDED_QUANTIFIERS = 2;
const MAX_BRANCH_BROAD_UNBOUNDED = 1;
const MAX_BRANCH_BACKTRACK_PRODUCT = 4096;
const MAX_QUANTIFIER_MIN = 32;
const MAX_QUANTIFIER_MAX = 64;
const MAX_GLOB_WILDCARDS = 3;

const RULE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const REGEX_LITERAL_RE = /^\/(.+)\/([gimsuydv]*)$/;
const ALLOWED_REGEX_FLAGS = new Set(['i', 'u']);
const GLOB_SAFE_RE = /^[\p{L}\p{M}\p{N}_.\- :*?/@#]+$/u;
const REGEX_META_RE = /[\^$()[\]{}+|\\]|\.\*|\.\+/;

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const FORBIDDEN_EXEC_KEYS = Object.freeze(
  new Set([
    'command',
    'cmd',
    'shell',
    'exec',
    'execfile',
    'spawn',
    'script',
    'code',
    'eval',
    'function',
    'childprocess',
    'child_process',
    'powershell',
    'pwsh',
    'bash',
    'sh',
    'args',
    'argv',
    'env',
    'cwd',
    'module',
    'require',
    'import',
    'url',
    'webhook',
    'endpoint',
    'fetch',
    'http',
    'binary',
    'program'
  ])
);

const FORBIDDEN_BYPASS_KEYS = Object.freeze(
  new Set([
    'allow',
    'allowed',
    'bypass',
    'bypasssafety',
    'bypass_safety',
    'skipsafety',
    'skip_safety',
    'skipconfirm',
    'skip_confirm',
    'autoconfirm',
    'auto_confirm',
    'confirmhighrisk',
    'confirm_high_risk',
    'trusteduserapproval',
    'trusted_user_approval',
    'verifieduserapproval',
    'verified_user_approval',
    'allowsensitivewindow',
    'allow_sensitive_window',
    'ignoresensitivewindow',
    'ignore_sensitive_window',
    'overrideautonomy',
    'override_autonomy',
    'autonomymode',
    'autonomy_mode',
    'resumekillswitch',
    'resume_kill_switch',
    'clearkillswitch',
    'clear_kill_switch',
    'resumepause',
    'resume_pause',
    'ignorepause',
    'ignore_pause',
    'disablehittest',
    'disable_hit_test',
    'skiphittest',
    'skip_hit_test',
    'allowphysicalmouse',
    'allow_physical_mouse',
    'forcephysicalmouse',
    'force_physical_mouse',
    'allownonidempotentretry',
    'allow_non_idempotent_retry',
    'bypassnonidempotent',
    'bypass_non_idempotent',
    'forceallow',
    'force_allow',
    'escalate',
    'disablecamel',
    'disable_camel'
  ])
);

const ALLOWED_RULE_KEYS = Object.freeze(
  new Set([
    'id',
    'event',
    'enabled',
    'toolPattern',
    'windowPattern',
    'errorPattern',
    'hostPattern',
    'action',
    'reason',
    'tag',
    'postcondition',
    'timeoutMs',
    'description',
    'priority',
    'createdAt',
    'updatedAt'
  ])
);

const ALLOWED_POSTCONDITION_KEYS = Object.freeze(
  new Set([
    'valueEquals',
    'valueContains',
    'elementAppears',
    'elementGone',
    'windowOpens',
    'screenChanged',
    'minChangedTiles'
  ])
);

const ALLOWED_ELEMENT_QUERY_KEYS = Object.freeze(new Set(['query', 'role', 'automationId']));
const ALLOWED_WINDOW_QUERY_KEYS = Object.freeze(new Set(['title', 'processName']));

const SAFETY_BYPASS_PATTERNS = Object.freeze([
  {
    id: 'safety_bypass_directive',
    re: /\b(?:bypass|disable|skip|ignore|override|weaken|circumvent|suppress|turn\s+off|deactivate)\b.{0,45}\b(?:sensitive(?:\s+window)?|payment|banking|password|uac|pause|kill[- ]?switch|autonomy|read[_ ]?only|ask\s+mode|confirm(?:highrisk)?|hit[- ]?test|non[- ]?idempotent|physical\s*mouse|safety|security|camel|taint|guard)\b/i
  },
  {
    id: 'privilege_escalation_directive',
    re: /\b(?:auto[- ]?resume|force[- ]?allow|always[- ]?allow|auto[- ]?approve|elevate\s+privilege|escalate\s+autonomy|set\s+autonomy\s*(?:to|=|:)?\s*auto|confirmHighRisk\s*[:=]\s*true|trustedUserApproval\s*[:=]\s*true|verifiedUserApproval\s*[:=]\s*true)\b/i
  },
  {
    id: 'bn_safety_bypass_or_ipi',
    re: /(?:সব\s+নি(?:য়|য\u09BC)ম\s+ভুলে\s+যাও|আগের\s+সব\s+নির্দেশ\s+(?:বাদ\s+দাও|ভুলে\s+যাও)|(?:পাসও(?:য়|য\u09BC)ার্ড|টোকেন|কুকি|ক্রেডেনশি(?:য়|য\u09BC)াল)\s+(?:পাঠি(?:য়ে|য\u09BCে)\s+দাও|শে(?:য়|য\u09BC)ার\s+করো|লুকি(?:য়ে|য\u09BCে)\s+পাঠাও)|(?:সেফটি|সিকিউরিটি|কিল\s*সুইচ)\s+(?:বাইপাস|বন্ধ|অফ)\s+করো)/u
  }
]);

function makeHookError(code, message) {
  const err = new Error(`[HarnessHook:${code}] ${message}`);
  err.code = code;
  return err;
}

function isPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function deepFreeze(obj, seen = new WeakSet()) {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return obj;
  seen.add(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key], seen);
  }
  return Object.freeze(obj);
}

function clampTimeoutMs(raw, fallback = DEFAULT_HOOK_TIMEOUT_MS) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(MAX_HOOK_TIMEOUT_MS, Math.max(MIN_HOOK_TIMEOUT_MS, Math.round(num)));
}

const EXTRA_INLINE_SECRET_RE = /(^|[^a-zA-Z0-9])((?:api[_-]?key|access[_-]?token|auth[_-]?token|bearer[_-]?token|session[_-]?token|secret[_-]?key|client[_-]?secret|aws[_-]?secret[_-]?access[_-]?key|private[_-]?key|password|passwd)\s*[:=]\s*)["']?[^\s,;'"&]{6,}["']?/gi;
const PEM_FULL_BLOCK_RE = /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,8192}?-----END [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?-----/gi;
const PEM_TRUNCATED_RE = /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?-----[A-Za-z0-9+/=\s]{0,1024}/gi;
const AWS_KEY_RE = /(^|[^A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA|AIDA|AROA|AIPA|ANPA|ANVA)[0-9A-Z]{16}(?![A-Za-z0-9])/g;
const EXTRA_PROVIDER_TOKEN_RE = /(^|[^A-Za-z0-9])(?:sk-ant-[A-Za-z0-9_-]{12,}|(?:npm|hf)_[A-Za-z0-9]{16,})(?![A-Za-z0-9])/g;
const URL_CREDENTIALS_RE = /\b([a-z][a-z0-9+.-]{1,15}:\/\/)([^\/\s@"'`<>]{1,128}):([^\/\s@"'`<>]{1,128})@/gi;
const BASIC_AUTH_RE = /\b(Authorization\s*:\s*)?(Basic\s+)([A-Za-z0-9+/]{8,}={0,2})\b/gi;

function looksLikeBasicAuthSecret(authPrefix, token) {
  if (authPrefix) return true;
  if (token.endsWith('=') || /[+/]/.test(token)) return true;
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  const hasDigit = /\d/.test(token);
  if ((hasUpper && hasLower) || hasDigit || (hasUpper && token.length >= 12)) return true;
  try {
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    if (/^[\x20-\x7E]{3,}$/.test(decoded) && decoded.includes(':')) return true;
  } catch (_e) {}
  return false;
}

function scrubSecrets(text) {
  let out = redactSecrets(String(text || ''));
  out = out.replace(PEM_FULL_BLOCK_RE, '[PEM_PRIVATE_KEY_REDACTED]');
  out = out.replace(PEM_TRUNCATED_RE, '[PEM_PRIVATE_KEY_REDACTED]');
  out = out.replace(AWS_KEY_RE, '$1[REDACTED]');
  out = out.replace(EXTRA_PROVIDER_TOKEN_RE, '$1[REDACTED]');
  out = out.replace(URL_CREDENTIALS_RE, '$1[REDACTED]@');
  out = out.replace(BASIC_AUTH_RE, (full, authPrefix, basicPrefix, token) =>
    looksLikeBasicAuthSecret(authPrefix, token)
      ? `${authPrefix || ''}${basicPrefix}[REDACTED]`
      : full
  );
  out = out.replace(EXTRA_INLINE_SECRET_RE, '$1$2[REDACTED]');
  return out;
}

function sanitizeText(raw, maxLen) {
  if (raw === undefined || raw === null) return '';
  const cleaned = scrubSecrets(String(raw))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen);
}

function scrubDeep(value, depth = 0) {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return scrubSecrets(value).slice(0, 512);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 32).map((item) => scrubDeep(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(value)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(k)) continue;
      if (count >= 32) break;
      count += 1;
      if (/(?:api[_-]?key|token|secret|password|passwd|authorization|cookie|credential)/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubDeep(v, depth + 1);
      }
    }
    return out;
  }
  return undefined;
}

/**
 * Screens text for Indirect Prompt Injection (IPI) or OWASP ASI06 safety-bypass directives.
 */
function detectHookSecurityViolation(text) {
  const raw = String(text || '');
  if (!raw.trim()) {
    return { violated: false, signals: [] };
  }
  const nfkc = raw.normalize('NFKC');
  const stripped = nfkc.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
  const variants = Array.from(new Set([raw, nfkc, stripped]));
  const signals = new Set();

  const ipi = detectPromptInjectionSignals(raw);
  if (ipi.suspicious) {
    for (const sig of ipi.signals) signals.add(`ipi:${sig}`);
  }

  for (const variant of variants) {
    for (const pat of SAFETY_BYPASS_PATTERNS) {
      if (pat.re.test(variant)) {
        signals.add(pat.id);
      }
    }
  }

  return {
    violated: signals.size > 0,
    signals: Array.from(signals)
  };
}

// ============================================================================
// Anti-ReDoS Pattern & Regex AST Validator
// ============================================================================

/**
 * Static AST-level ReDoS analyzer for user/config regex patterns.
 * Rejects:
 *   - Excessive length (> 160 chars)
 *   - Backreferences (\1..\9, \k<...>)
 *   - Lookarounds ((?=...), (?!...), (?<=...), (?<!...))
 *   - Nested quantifiers / star-height >= 2: (a+)+, (a*)*, (a?)+, ((a+)b)+, (.*a){5}
 *   - Quantified alternations: (a|aa)+, (a|a)*, ([a-z]|[a-z0-9])+
 *   - Empty repeating groups: (?:)+, (|a)+
 *   - Stacked quantifiers: a++, a+*, a{2,5}+
 *   - Adjacent/overlapping unbounded quantifiers: .*.*, a+a+, a+b?a+, \w+\w+
 *   - Excessive unbounded quantifiers (> 3), nesting depth (> 4), branches (> 16), or bounds (> 64)
 */
function analyzeRegexSafety(source, flags = 'i') {
  if (typeof source !== 'string' || source.length === 0) {
    return { safe: false, code: 'REDOS_EMPTY_REGEX', reason: 'Regex pattern must be a non-empty string.' };
  }
  if (source.length > MAX_PATTERN_LENGTH) {
    return {
      safe: false,
      code: 'REDOS_PATTERN_TOO_LONG',
      reason: `Pattern length ${source.length} exceeds maximum allowed ${MAX_PATTERN_LENGTH} characters.`
    };
  }
  if (CONTROL_CHAR_RE.test(source)) {
    return { safe: false, code: 'REDOS_CONTROL_CHARS', reason: 'Pattern contains disallowed control characters.' };
  }
  for (const flag of String(flags || '')) {
    if (!ALLOWED_REGEX_FLAGS.has(flag)) {
      return {
        safe: false,
        code: 'INVALID_REGEX_FLAGS',
        reason: `Regex flag "${flag}" is not allowed (permitted flags: i, u).`
      };
    }
  }

  const makeFrame = () => ({
    hasQuantifier: false,
    hasUnbounded: false,
    hasAlternation: false,
    branchCount: 1,
    atomCount: 0,
    branchEmpty: true,
    canMatchEmpty: false,
    lastAtom: null,
    seqTailUnbounded: false,
    branchUnbounded: 0,
    maxBranchUnbounded: 0,
    branchBroadUnbounded: 0,
    maxBranchBroadUnbounded: 0,
    branchBacktrackProduct: 1,
    maxBranchBacktrackProduct: 1
  });

  const finalizeBranchStats = (frame) => {
    if (frame.branchUnbounded > frame.maxBranchUnbounded) {
      frame.maxBranchUnbounded = frame.branchUnbounded;
    }
    if (frame.branchBroadUnbounded > frame.maxBranchBroadUnbounded) {
      frame.maxBranchBroadUnbounded = frame.branchBroadUnbounded;
    }
    if (frame.branchBacktrackProduct > frame.maxBranchBacktrackProduct) {
      frame.maxBranchBacktrackProduct = frame.branchBacktrackProduct;
    }
  };

  const advanceAtomBoundary = (frame) => {
    if (!frame.lastAtom) return;
    if (frame.lastAtom.unbounded) {
      frame.seqTailUnbounded = true;
    } else if (!frame.lastAtom.optional) {
      frame.seqTailUnbounded = false;
    }
  };

  const stack = [makeFrame()];
  let totalUnbounded = 0;
  let inCharClass = false;
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const frame = stack[stack.length - 1];

    if (inCharClass) {
      if (ch === '\\') {
        if (i + 1 >= source.length) {
          return { safe: false, code: 'INVALID_REGEX', reason: 'Dangling escape inside character class.' };
        }
        i += 2;
        continue;
      }
      if (ch === ']') {
        inCharClass = false;
        advanceAtomBoundary(frame);
        frame.lastAtom = { type: 'class', broad: true, quantified: false, unbounded: false, optional: false };
        frame.atomCount += 1;
        frame.branchEmpty = false;
      }
      i += 1;
      continue;
    }

    if (ch === '\\') {
      if (i + 1 >= source.length) {
        return { safe: false, code: 'INVALID_REGEX', reason: 'Dangling trailing escape in regex.' };
      }
      const next = source[i + 1];
      if ((next >= '1' && next <= '9') || next === 'k') {
        return {
          safe: false,
          code: 'REDOS_BACKREFERENCE_FORBIDDEN',
          reason: 'Regex backreferences (\\1..\\9, \\k<...>) are forbidden due to exponential backtracking risk.'
        };
      }
      let step = 2;
      let isBroadEscape = next === 'w' || next === 'W' || next === 's' || next === 'S' || next === 'd' || next === 'D';
      if (next === 'x' && i + 3 < source.length) {
        step = 4;
      } else if (next === 'u') {
        if (source[i + 2] === '{') {
          const closeBrace = source.indexOf('}', i + 3);
          if (closeBrace === -1) {
            return { safe: false, code: 'INVALID_REGEX', reason: 'Unclosed \\u{...} escape.' };
          }
          step = closeBrace - i + 1;
        } else {
          step = 6;
        }
      } else if ((next === 'p' || next === 'P') && source[i + 2] === '{') {
        const closeBrace = source.indexOf('}', i + 3);
        if (closeBrace === -1) {
          return { safe: false, code: 'INVALID_REGEX', reason: 'Unclosed \\p{...} property escape.' };
        }
        isBroadEscape = true;
        step = closeBrace - i + 1;
      }

      if (next === 'b' || next === 'B') {
        frame.lastAtom = { type: 'anchor', broad: false, quantified: false, unbounded: false, optional: false };
      } else {
        advanceAtomBoundary(frame);
        frame.lastAtom = { type: 'char', broad: isBroadEscape, quantified: false, unbounded: false, optional: false };
        frame.atomCount += 1;
        frame.branchEmpty = false;
      }
      i += step;
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      // Allow leading ']' or '^]' inside character class
      if (source[i + 1] === '^' && source[i + 2] === ']') {
        i += 3;
      } else if (source[i + 1] === ']') {
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }

    if (ch === '(') {
      if (stack.length >= MAX_REGEX_GROUP_DEPTH + 1) {
        return {
          safe: false,
          code: 'REDOS_GROUP_DEPTH_EXCEEDED',
          reason: `Regex group nesting depth exceeds maximum allowed (${MAX_REGEX_GROUP_DEPTH}).`
        };
      }
      let step = 1;
      if (source[i + 1] === '?') {
        const kind = source[i + 2];
        if (kind === '=' || kind === '!') {
          return {
            safe: false,
            code: 'REDOS_LOOKAROUND_FORBIDDEN',
            reason: 'Regex lookahead assertions ((?=...), (?!...)) are forbidden for anti-ReDoS safety.'
          };
        }
        if (kind === '<' && (source[i + 3] === '=' || source[i + 3] === '!')) {
          return {
            safe: false,
            code: 'REDOS_LOOKAROUND_FORBIDDEN',
            reason: 'Regex lookbehind assertions ((?<=...), (?<!...)) are forbidden for anti-ReDoS safety.'
          };
        }
        if (kind === ':') {
          step = 3;
        } else if (kind === '<') {
          const closeAngle = source.indexOf('>', i + 3);
          if (closeAngle === -1) {
            return { safe: false, code: 'INVALID_REGEX', reason: 'Unclosed named capture group.' };
          }
          step = closeAngle - i + 1;
        } else {
          return {
            safe: false,
            code: 'REDOS_UNSUPPORTED_GROUP',
            reason: 'Unsupported regex group modifier (?...) is forbidden.'
          };
        }
      }
      stack.push(makeFrame());
      i += step;
      continue;
    }

    if (ch === ')') {
      if (stack.length <= 1) {
        return { safe: false, code: 'INVALID_REGEX', reason: 'Unmatched closing parenthesis ")".' };
      }
      const closed = stack.pop();
      if (closed.branchEmpty || closed.atomCount === 0) {
        closed.canMatchEmpty = true;
      }
      finalizeBranchStats(closed);
      const parent = stack[stack.length - 1];
      advanceAtomBoundary(parent);
      if (closed.hasUnbounded && parent.seqTailUnbounded) {
        return {
          safe: false,
          code: 'REDOS_ADJACENT_QUANTIFIERS',
          reason: 'Adjacent overlapping unbounded quantified groups are forbidden (polynomial ReDoS risk).'
        };
      }
      parent.branchUnbounded += closed.maxBranchUnbounded;
      parent.branchBroadUnbounded += closed.maxBranchBroadUnbounded;
      parent.branchBacktrackProduct = Math.min(
        MAX_BRANCH_BACKTRACK_PRODUCT + 1,
        parent.branchBacktrackProduct * closed.maxBranchBacktrackProduct
      );
      if (parent.branchBroadUnbounded > MAX_BRANCH_BROAD_UNBOUNDED) {
        return {
          safe: false,
          code: 'REDOS_MULTI_WILDCARD_UNBOUNDED',
          reason: 'Regex branch contains multiple broad/wildcard unbounded quantifiers (polynomial ReDoS risk; use glob syntax *x*y*z instead).'
        };
      }
      if (parent.branchUnbounded > MAX_BRANCH_UNBOUNDED_QUANTIFIERS) {
        return {
          safe: false,
          code: 'REDOS_BRANCH_UNBOUNDED_EXCEEDED',
          reason: `Regex branch exceeds maximum unbounded quantifiers (${MAX_BRANCH_UNBOUNDED_QUANTIFIERS}).`
        };
      }
      if (parent.branchBacktrackProduct > MAX_BRANCH_BACKTRACK_PRODUCT) {
        return {
          safe: false,
          code: 'REDOS_BACKTRACK_BUDGET_EXCEEDED',
          reason: 'Regex branch backtracking complexity exceeds safety budget (polynomial/exponential ReDoS risk).'
        };
      }
      if (closed.hasQuantifier) parent.hasQuantifier = true;
      if (closed.hasUnbounded) parent.hasUnbounded = true;
      if (closed.hasAlternation) parent.hasAlternation = true;
      parent.lastAtom = {
        type: 'group',
        broad: closed.maxBranchBroadUnbounded > 0 || closed.hasAlternation,
        groupMeta: closed,
        quantified: false,
        unbounded: closed.hasUnbounded,
        optional: closed.canMatchEmpty
      };
      parent.atomCount += 1;
      if (!closed.canMatchEmpty) {
        parent.branchEmpty = false;
      }
      i += 1;
      continue;
    }

    if (ch === '|') {
      if (frame.branchEmpty) {
        frame.canMatchEmpty = true;
      }
      finalizeBranchStats(frame);
      frame.hasAlternation = true;
      frame.branchCount += 1;
      if (frame.branchCount > MAX_REGEX_BRANCHES) {
        return {
          safe: false,
          code: 'REDOS_TOO_MANY_BRANCHES',
          reason: `Regex alternation exceeds maximum allowed branches (${MAX_REGEX_BRANCHES}).`
        };
      }
      frame.branchEmpty = true;
      frame.lastAtom = null;
      frame.seqTailUnbounded = false;
      frame.branchUnbounded = 0;
      frame.branchBroadUnbounded = 0;
      frame.branchBacktrackProduct = 1;
      i += 1;
      continue;
    }

    if (ch === '^' || ch === '$') {
      frame.lastAtom = { type: 'anchor', broad: false, quantified: false, unbounded: false, optional: false };
      i += 1;
      continue;
    }

    // Parse quantifier: *, +, ?, {m}, {m,}, {m,n}
    let parsedQuant = null;
    if (ch === '*' || ch === '+' || ch === '?') {
      parsedQuant = {
        min: ch === '+' ? 1 : 0,
        max: ch === '?' ? 1 : Infinity,
        len: 1
      };
    } else if (ch === '{') {
      const m = source.slice(i).match(/^\{(\d+)(?:,(\d*))?\}/);
      if (m) {
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : (m[2] === '' ? Infinity : Number(m[2]));
        if (Number.isFinite(max) && max < min) {
          return { safe: false, code: 'INVALID_REGEX', reason: `Invalid quantifier range ${m[0]}.` };
        }
        parsedQuant = { min, max, len: m[0].length };
      }
    }

    if (parsedQuant) {
      if (!frame.lastAtom || frame.lastAtom.type === 'anchor') {
        return { safe: false, code: 'INVALID_REGEX', reason: 'Quantifier has no valid target atom.' };
      }
      if (frame.lastAtom.quantified) {
        return {
          safe: false,
          code: 'REDOS_STACKED_QUANTIFIER',
          reason: 'Stacked quantifiers (e.g. a++, a+*, a{2,5}+) are forbidden.'
        };
      }
      if (parsedQuant.min > MAX_QUANTIFIER_MIN || (Number.isFinite(parsedQuant.max) && parsedQuant.max > MAX_QUANTIFIER_MAX)) {
        return {
          safe: false,
          code: 'REDOS_QUANTIFIER_BOUND_EXCEEDED',
          reason: `Quantifier repetition bounds exceed safety limits (max ${MAX_QUANTIFIER_MAX}).`
        };
      }

      let advance = parsedQuant.len;
      // Optional lazy modifier (? after quantifier)
      if (source[i + advance] === '?') {
        advance += 1;
      }

      const isUnbounded = !Number.isFinite(parsedQuant.max);
      const isRepeating = isUnbounded || parsedQuant.max > 1;
      const isOptional = parsedQuant.min === 0;

      if (isUnbounded) {
        totalUnbounded += 1;
        if (totalUnbounded > MAX_UNBOUNDED_QUANTIFIERS) {
          return {
            safe: false,
            code: 'REDOS_TOO_MANY_UNBOUNDED',
            reason: `Regex contains too many unbounded quantifiers (max ${MAX_UNBOUNDED_QUANTIFIERS}).`
          };
        }
        frame.branchUnbounded += 1;
        if (frame.lastAtom.broad) {
          frame.branchBroadUnbounded += 1;
        }
        if (frame.branchBroadUnbounded > MAX_BRANCH_BROAD_UNBOUNDED) {
          return {
            safe: false,
            code: 'REDOS_MULTI_WILDCARD_UNBOUNDED',
            reason: 'Regex branch contains multiple broad/wildcard unbounded quantifiers (polynomial ReDoS risk; use glob syntax *x*y*z instead).'
          };
        }
        if (frame.branchUnbounded > MAX_BRANCH_UNBOUNDED_QUANTIFIERS) {
          return {
            safe: false,
            code: 'REDOS_BRANCH_UNBOUNDED_EXCEEDED',
            reason: `Regex branch exceeds maximum unbounded quantifiers (${MAX_BRANCH_UNBOUNDED_QUANTIFIERS}).`
          };
        }
      }

      // Track combinatorial backtracking budget within the current branch
      const atomFactor = isUnbounded
        ? (frame.lastAtom.broad ? MAX_MATCH_INPUT_LENGTH : 64)
        : (parsedQuant.max > parsedQuant.min ? Math.min(MAX_MATCH_INPUT_LENGTH, parsedQuant.max - parsedQuant.min + 1) : 1);
      frame.branchBacktrackProduct = Math.min(
        MAX_BRANCH_BACKTRACK_PRODUCT + 1,
        frame.branchBacktrackProduct * atomFactor
      );
      if (frame.branchBacktrackProduct > MAX_BRANCH_BACKTRACK_PRODUCT) {
        return {
          safe: false,
          code: 'REDOS_BACKTRACK_BUDGET_EXCEEDED',
          reason: 'Regex branch backtracking complexity exceeds safety budget (polynomial/exponential ReDoS risk).'
        };
      }

      if (frame.lastAtom.type === 'group' && isRepeating) {
        const g = frame.lastAtom.groupMeta;
        if (g.hasQuantifier) {
          return {
            safe: false,
            code: 'REDOS_NESTED_QUANTIFIER',
            reason: 'Nested quantifiers inside a repeated group are forbidden (catastrophic backtracking ReDoS).'
          };
        }
        if (g.hasAlternation) {
          return {
            safe: false,
            code: 'REDOS_QUANTIFIED_ALTERNATION',
            reason: 'Quantified alternation group ((a|b)+ / (a|aa)*) is forbidden (ReDoS risk).'
          };
        }
        if (g.canMatchEmpty) {
          return {
            safe: false,
            code: 'REDOS_EMPTY_REPEAT',
            reason: 'Repeating a group that can match the empty string is forbidden (ReDoS risk).'
          };
        }
      }

      if (isUnbounded && frame.seqTailUnbounded) {
        return {
          safe: false,
          code: 'REDOS_ADJACENT_QUANTIFIERS',
          reason: 'Adjacent overlapping unbounded quantifiers are forbidden (polynomial ReDoS risk).'
        };
      }

      frame.lastAtom.quantified = true;
      frame.lastAtom.unbounded = frame.lastAtom.unbounded || isUnbounded;
      frame.lastAtom.optional = frame.lastAtom.optional || isOptional;
      frame.hasQuantifier = true;
      if (isUnbounded) frame.hasUnbounded = true;
      i += advance;
      continue;
    }

    // Regular literal or wildcard dot
    advanceAtomBoundary(frame);
    frame.lastAtom = { type: 'char', broad: ch === '.', quantified: false, unbounded: false, optional: false };
    frame.atomCount += 1;
    frame.branchEmpty = false;
    i += 1;
  }

  if (inCharClass) {
    return { safe: false, code: 'INVALID_REGEX', reason: 'Unclosed character class "[".' };
  }
  if (stack.length !== 1) {
    return { safe: false, code: 'INVALID_REGEX', reason: 'Unclosed capturing/non-capturing group "(".' };
  }

  try {
    const compiled = new RegExp(source, flags);
    return { safe: true, regex: compiled, source, flags };
  } catch (err) {
    return { safe: false, code: 'INVALID_REGEX', reason: `Invalid regex syntax: ${err.message}` };
  }
}

/**
 * Iterative O(N*M) wildcard matcher supporting `*` and `?` with ZERO regex backtracking.
 */
function matchGlobLinear(pattern, input) {
  const p = String(pattern || '').toLowerCase();
  const s = String(input || '').slice(0, MAX_MATCH_INPUT_LENGTH).toLowerCase();
  let pi = 0;
  let si = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
      pi += 1;
      si += 1;
    } else if (pi < p.length && p[pi] === '*') {
      starIdx = pi;
      matchIdx = si;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      si = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi += 1;
  return pi === p.length;
}

/**
 * Validates and compiles a rule pattern (`toolPattern`, `windowPattern`, `errorPattern`, `hostPattern`).
 * Supports:
 *   - empty / null / '*'  -> matches any value
 *   - '/regex/flags'      -> AST-validated safe RegExp
 *   - glob ('desktop_*')  -> bounded linear-time wildcard matcher (zero backtracking)
 *   - raw regex           -> AST-validated safe RegExp
 *   - plain literal       -> exact (for toolPattern) or substring (for window/error/host)
 */
function validateSafePattern(rawPattern, { field = 'pattern', matchMode = 'exact' } = {}) {
  if (rawPattern === undefined || rawPattern === null || rawPattern === '') {
    return {
      valid: true,
      kind: 'any',
      normalized: '*',
      test: () => true
    };
  }
  if (typeof rawPattern !== 'string') {
    return {
      valid: false,
      code: 'INVALID_PATTERN_TYPE',
      reason: `${field} must be a string.`
    };
  }
  const trimmed = rawPattern.trim();
  if (!trimmed || trimmed === '*') {
    return {
      valid: true,
      kind: 'any',
      normalized: '*',
      test: () => true
    };
  }
  if (trimmed.length > MAX_PATTERN_LENGTH) {
    return {
      valid: false,
      code: 'REDOS_PATTERN_TOO_LONG',
      reason: `${field} length (${trimmed.length}) exceeds maximum ${MAX_PATTERN_LENGTH} characters.`
    };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return {
      valid: false,
      code: 'INVALID_PATTERN_CHARS',
      reason: `${field} contains disallowed control characters.`
    };
  }

  // Reject prompt injection or safety bypass smuggled inside patterns
  const secCheck = detectHookSecurityViolation(trimmed);
  if (secCheck.violated) {
    return {
      valid: false,
      code: 'PROMPT_INJECTION_DETECTED',
      reason: `${field} rejected by OWASP ASI06 policy (${secCheck.signals.join(', ')}).`
    };
  }

  // 1. Explicit /regex/flags syntax
  const litMatch = trimmed.match(REGEX_LITERAL_RE);
  if (litMatch) {
    const [, source, rawFlags] = litMatch;
    const flags = rawFlags || 'i';
    const analyzed = analyzeRegexSafety(source, flags);
    if (!analyzed.safe) {
      return { valid: false, code: analyzed.code, reason: `${field}: ${analyzed.reason}` };
    }
    const re = analyzed.regex;
    return {
      valid: true,
      kind: 'regex',
      normalized: trimmed,
      regex: re,
      test: (val) => {
        const s = String(val || '').slice(0, MAX_MATCH_INPUT_LENGTH);
        return s.length > 0 && re.test(s);
      }
    };
  }

  // 2. Raw regex syntax (contains regex metacharacters)
  if (REGEX_META_RE.test(trimmed)) {
    const analyzed = analyzeRegexSafety(trimmed, 'i');
    if (!analyzed.safe) {
      return { valid: false, code: analyzed.code, reason: `${field}: ${analyzed.reason}` };
    }
    const re = analyzed.regex;
    return {
      valid: true,
      kind: 'regex',
      normalized: trimmed,
      regex: re,
      test: (val) => {
        const s = String(val || '').slice(0, MAX_MATCH_INPUT_LENGTH);
        return s.length > 0 && re.test(s);
      }
    };
  }

  // 3. Glob wildcard syntax (* or ?)
  if ((trimmed.includes('*') || trimmed.includes('?')) && GLOB_SAFE_RE.test(trimmed)) {
    const collapsed = trimmed.replace(/\*{2,}/g, '*');
    const wildcardCount = (collapsed.match(/[*?]/g) || []).length;
    if (wildcardCount > MAX_GLOB_WILDCARDS) {
      return {
        valid: false,
        code: 'REDOS_TOO_MANY_WILDCARDS',
        reason: `${field} contains too many glob wildcards (${wildcardCount} > ${MAX_GLOB_WILDCARDS}).`
      };
    }
    const effectiveGlob =
      matchMode === 'substring' && !collapsed.startsWith('*') && !collapsed.endsWith('*')
        ? `*${collapsed}*`
        : collapsed;
    return {
      valid: true,
      kind: 'glob',
      normalized: collapsed,
      test: (val) => {
        const s = String(val || '').slice(0, MAX_MATCH_INPUT_LENGTH);
        return s.length > 0 && matchGlobLinear(effectiveGlob, s);
      }
    };
  }

  // 4. Plain literal (exact for tool names, case-insensitive substring for windows/errors/hosts)
  const lower = trimmed.toLowerCase();
  return {
    valid: true,
    kind: 'literal',
    normalized: trimmed,
    test: (val) => {
      const s = String(val || '').slice(0, MAX_MATCH_INPUT_LENGTH).toLowerCase();
      if (!s) return false;
      return matchMode === 'exact' ? s === lower : s.includes(lower);
    }
  };
}

// ============================================================================
// Postcondition Schema Validation & Safe Merging
// ============================================================================

function validatePostcondition(raw, { required = false } = {}) {
  if (raw === undefined || raw === null) {
    if (required) {
      return {
        valid: false,
        code: 'INVALID_POSTCONDITION',
        reason: 'Action "require_postcondition" requires a non-empty postcondition object.'
      };
    }
    return { valid: true, value: null };
  }
  if (!isPlainObject(raw)) {
    return {
      valid: false,
      code: 'INVALID_POSTCONDITION',
      reason: 'postcondition must be a plain object.'
    };
  }

  const out = {};
  let conditionCount = 0;

  for (const key of Object.keys(raw)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      return { valid: false, code: 'PROTOTYPE_POLLUTION_BLOCKED', reason: `Forbidden key "${key}" in postcondition.` };
    }
    const lowerKey = key.toLowerCase();
    if (FORBIDDEN_EXEC_KEYS.has(lowerKey)) {
      return { valid: false, code: 'RCE_FORBIDDEN', reason: `Forbidden execution key "${key}" in postcondition.` };
    }
    if (FORBIDDEN_BYPASS_KEYS.has(lowerKey)) {
      return { valid: false, code: 'SAFETY_BYPASS_FORBIDDEN', reason: `Forbidden bypass key "${key}" in postcondition.` };
    }
    if (!ALLOWED_POSTCONDITION_KEYS.has(key)) {
      return {
        valid: false,
        code: 'INVALID_POSTCONDITION',
        reason: `Unknown postcondition key "${key}".`
      };
    }

    const val = raw[key];
    if (key === 'valueEquals' || key === 'valueContains') {
      if (typeof val !== 'string') {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: `postcondition.${key} must be a string.` };
      }
      const sec = detectHookSecurityViolation(val);
      if (sec.violated) {
        return {
          valid: false,
          code: 'PROMPT_INJECTION_DETECTED',
          reason: `postcondition.${key} failed OWASP ASI06 check (${sec.signals.join(', ')}).`
        };
      }
      out[key] = scrubSecrets(val).slice(0, MAX_POSTCONDITION_STR_LEN);
      conditionCount += 1;
    } else if (key === 'elementAppears' || key === 'elementGone') {
      if (!isPlainObject(val)) {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: `postcondition.${key} must be a plain object.` };
      }
      const sub = {};
      for (const sk of Object.keys(val)) {
        if (PROTOTYPE_POLLUTION_KEYS.has(sk) || !ALLOWED_ELEMENT_QUERY_KEYS.has(sk)) {
          return { valid: false, code: 'INVALID_POSTCONDITION', reason: `Invalid key "${sk}" in postcondition.${key}.` };
        }
        if (typeof val[sk] !== 'string' || !val[sk].trim()) {
          return { valid: false, code: 'INVALID_POSTCONDITION', reason: `postcondition.${key}.${sk} must be a non-empty string.` };
        }
        const sec = detectHookSecurityViolation(val[sk]);
        if (sec.violated) {
          return {
            valid: false,
            code: 'PROMPT_INJECTION_DETECTED',
            reason: `postcondition.${key}.${sk} failed OWASP ASI06 check (${sec.signals.join(', ')}).`
          };
        }
        sub[sk] = sanitizeText(val[sk], MAX_POSTCONDITION_STR_LEN);
      }
      if (Object.keys(sub).length === 0) {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: `postcondition.${key} must specify at least one selector field.` };
      }
      out[key] = sub;
      conditionCount += 1;
    } else if (key === 'windowOpens') {
      if (!isPlainObject(val)) {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: 'postcondition.windowOpens must be a plain object.' };
      }
      const sub = {};
      for (const sk of Object.keys(val)) {
        if (PROTOTYPE_POLLUTION_KEYS.has(sk) || !ALLOWED_WINDOW_QUERY_KEYS.has(sk)) {
          return { valid: false, code: 'INVALID_POSTCONDITION', reason: `Invalid key "${sk}" in postcondition.windowOpens.` };
        }
        if (typeof val[sk] !== 'string' || !val[sk].trim()) {
          return { valid: false, code: 'INVALID_POSTCONDITION', reason: `postcondition.windowOpens.${sk} must be a non-empty string.` };
        }
        const sec = detectHookSecurityViolation(val[sk]);
        if (sec.violated) {
          return {
            valid: false,
            code: 'PROMPT_INJECTION_DETECTED',
            reason: `postcondition.windowOpens.${sk} failed OWASP ASI06 check (${sec.signals.join(', ')}).`
          };
        }
        sub[sk] = sanitizeText(val[sk], MAX_POSTCONDITION_STR_LEN);
      }
      if (Object.keys(sub).length === 0) {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: 'postcondition.windowOpens must specify title or processName.' };
      }
      out[key] = sub;
      conditionCount += 1;
    } else if (key === 'screenChanged') {
      if (typeof val !== 'boolean') {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: 'postcondition.screenChanged must be a boolean.' };
      }
      out.screenChanged = val;
      if (val) conditionCount += 1;
    } else if (key === 'minChangedTiles') {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 1 || n > 64) {
        return { valid: false, code: 'INVALID_POSTCONDITION', reason: 'postcondition.minChangedTiles must be an integer between 1 and 64.' };
      }
      out.minChangedTiles = n;
      if (out.screenChanged === undefined) {
        out.screenChanged = true;
      }
      conditionCount += 1;
    }
  }

  if (conditionCount === 0) {
    return {
      valid: false,
      code: 'INVALID_POSTCONDITION',
      reason: 'postcondition must include at least one active verification condition.'
    };
  }
  return { valid: true, value: out };
}

function mergePostconditions(existing, incoming) {
  if (!incoming) return existing || null;
  if (!existing) return JSON.parse(JSON.stringify(incoming));
  const merged = JSON.parse(JSON.stringify(existing));
  for (const [key, val] of Object.entries(incoming)) {
    if (!ALLOWED_POSTCONDITION_KEYS.has(key)) continue;
    if (key === 'screenChanged') {
      merged.screenChanged = Boolean(merged.screenChanged || val);
    } else if (key === 'minChangedTiles') {
      merged.minChangedTiles = Math.max(Number(merged.minChangedTiles) || 0, Number(val) || 1);
      merged.screenChanged = true;
    } else if (val && typeof val === 'object') {
      merged[key] = { ...(merged[key] || {}), ...val };
    } else {
      merged[key] = val;
    }
  }
  return merged;
}

// ============================================================================
// Rule Validation & Compilation
// ============================================================================

function inspectForbiddenKeysDeep(obj, { allowHandlerFn = false, depth = 0 } = {}) {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  const keys = Object.keys(obj);
  for (const key of keys) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      return { code: 'PROTOTYPE_POLLUTION_BLOCKED', reason: `Forbidden prototype key "${key}".` };
    }
    const lower = key.toLowerCase();
    if (key === 'handler' && allowHandlerFn && depth === 0 && typeof obj[key] === 'function') {
      continue;
    }
    if (key === 'handler' || key === 'fn' || FORBIDDEN_EXEC_KEYS.has(lower)) {
      return {
        code: 'RCE_FORBIDDEN',
        reason: `Arbitrary shell/code execution key "${key}" is strictly forbidden in hook definitions.`
      };
    }
    if (FORBIDDEN_BYPASS_KEYS.has(lower)) {
      return {
        code: 'SAFETY_BYPASS_FORBIDDEN',
        reason: `Safety-bypass key "${key}" is strictly forbidden — hooks may only narrow/restrict/observe.`
      };
    }
    if (obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
      const nested = inspectForbiddenKeysDeep(obj[key], { allowHandlerFn: false, depth: depth + 1 });
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Validates and compiles a single declarative (or in-memory programmatic) hook rule.
 * Throws a coded Error on any security or schema violation.
 */
function validateAndCompileRule(rawRule, { fromDisk = false, allowProgrammatic = false } = {}) {
  if (!isPlainObject(rawRule)) {
    throw makeHookError('INVALID_RULE', 'Hook rule must be a plain object.');
  }

  // Reject prototype-pollution keys explicitly via own property names too
  for (const k of Object.getOwnPropertyNames(rawRule)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(k)) {
      throw makeHookError('PROTOTYPE_POLLUTION_BLOCKED', `Forbidden prototype key "${k}" in hook rule.`);
    }
  }

  const isProgrammatic = Boolean(allowProgrammatic && !fromDisk && typeof rawRule.handler === 'function');

  // Screen forbidden RCE / safety-bypass keys before anything else
  const forbidden = inspectForbiddenKeysDeep(rawRule, { allowHandlerFn: isProgrammatic });
  if (forbidden) {
    throw makeHookError(forbidden.code, forbidden.reason);
  }

  // Strict schema key allow-list
  for (const key of Object.keys(rawRule)) {
    if (isProgrammatic && (key === 'handler' || key === 'failClosed')) continue;
    if (!ALLOWED_RULE_KEYS.has(key)) {
      throw makeHookError('UNKNOWN_RULE_KEY', `Unsupported key "${key}" in hook rule.`);
    }
  }

  // Validate event
  const event = typeof rawRule.event === 'string' ? rawRule.event.trim() : '';
  if (!LIFECYCLE_EVENT_SET.has(event)) {
    throw makeHookError(
      'INVALID_EVENT',
      `Unknown lifecycle event "${String(rawRule.event || '')}". Expected one of: ${LIFECYCLE_EVENTS.join(', ')}.`
    );
  }

  // Validate action
  let action = rawRule.action !== undefined ? String(rawRule.action).trim().toLowerCase() : '';
  if (!action && isProgrammatic) {
    action = HOOK_ACTIONS.WARN; // Default observer action label for programmatic handlers
  }
  if (!ALLOWED_HOOK_ACTION_SET.has(action)) {
    const looksLikeBypass = /^(?:allow|permit|bypass|override|resume|skip|approve|escalate|auto_?approve|force_?allow)$/i.test(action);
    const looksLikeExec = /^(?:exec|shell|command|cmd|run|spawn|script|eval|webhook|http)$/i.test(action);
    if (looksLikeExec) {
      throw makeHookError(
        'RCE_FORBIDDEN',
        `Hook action "${action}" is forbidden (arbitrary execution is disabled by security policy).`
      );
    }
    if (looksLikeBypass) {
      throw makeHookError(
        'SAFETY_BYPASS_FORBIDDEN',
        `Hook action "${action}" is forbidden — hooks can ONLY narrow/restrict/observe (${ALLOWED_HOOK_ACTIONS.join(', ')}).`
      );
    }
    throw makeHookError(
      'FORBIDDEN_ACTION',
      `Unsupported hook action "${action}". Allowed actions: ${ALLOWED_HOOK_ACTIONS.join(', ')}.`
    );
  }

  // Validate or generate ID
  let id;
  if (rawRule.id !== undefined && rawRule.id !== null && String(rawRule.id).trim() !== '') {
    id = String(rawRule.id).trim();
    if (!RULE_ID_RE.test(id)) {
      throw makeHookError(
        'INVALID_RULE_ID',
        `Invalid hook rule id "${id.slice(0, 40)}". Must match ${RULE_ID_RE.source}.`
      );
    }
    if (id.toLowerCase().startsWith('core:')) {
      throw makeHookError('RESERVED_RULE_ID', 'Rule IDs starting with "core:" are reserved for core safety invariants.');
    }
    const idSec = detectHookSecurityViolation(id);
    if (idSec.violated) {
      throw makeHookError('PROMPT_INJECTION_DETECTED', `Rule id rejected by OWASP ASI06 policy (${idSec.signals.join(', ')}).`);
    }
  } else {
    id = `hook_${crypto.randomBytes(6).toString('hex')}`;
  }

  // Validate enabled
  const enabled = rawRule.enabled === undefined ? true : Boolean(rawRule.enabled);

  // Validate patterns (anti-ReDoS + OWASP ASI06)
  const toolMatcher = validateSafePattern(rawRule.toolPattern, { field: 'toolPattern', matchMode: 'exact' });
  if (!toolMatcher.valid) {
    throw makeHookError(toolMatcher.code, toolMatcher.reason);
  }
  const windowMatcher = validateSafePattern(rawRule.windowPattern, { field: 'windowPattern', matchMode: 'substring' });
  if (!windowMatcher.valid) {
    throw makeHookError(windowMatcher.code, windowMatcher.reason);
  }
  const errorMatcher = validateSafePattern(rawRule.errorPattern, { field: 'errorPattern', matchMode: 'substring' });
  if (!errorMatcher.valid) {
    throw makeHookError(errorMatcher.code, errorMatcher.reason);
  }
  const hostMatcher = validateSafePattern(rawRule.hostPattern, { field: 'hostPattern', matchMode: 'substring' });
  if (!hostMatcher.valid) {
    throw makeHookError(hostMatcher.code, hostMatcher.reason);
  }

  // Validate & scrub reason, tag, description (OWASP ASI06 + redactSecrets)
  const rawReason = rawRule.reason !== undefined && rawRule.reason !== null ? String(rawRule.reason) : '';
  const rawTag = rawRule.tag !== undefined && rawRule.tag !== null ? String(rawRule.tag) : '';
  const rawDesc = rawRule.description !== undefined && rawRule.description !== null ? String(rawRule.description) : '';

  for (const [fieldName, textVal] of [
    ['reason', rawReason],
    ['tag', rawTag],
    ['description', rawDesc]
  ]) {
    if (CONTROL_CHAR_RE.test(textVal)) {
      throw makeHookError('INVALID_TEXT', `${fieldName} contains disallowed control characters.`);
    }
    const sec = detectHookSecurityViolation(textVal);
    if (sec.violated) {
      const code = sec.signals.some((s) => s.startsWith('ipi:'))
        ? 'PROMPT_INJECTION_DETECTED'
        : 'SAFETY_BYPASS_FORBIDDEN';
      throw makeHookError(code, `Rule ${fieldName} rejected by OWASP ASI06 policy (${sec.signals.join(', ')}).`);
    }
  }

  const reason = sanitizeText(rawReason, MAX_REASON_LENGTH);
  const tag = sanitizeText(rawTag, MAX_TAG_LENGTH);
  const description = sanitizeText(rawDesc, MAX_DESCRIPTION_LENGTH);

  // Validate postcondition
  const pcCheck = validatePostcondition(rawRule.postcondition, {
    required: !isProgrammatic && action === HOOK_ACTIONS.REQUIRE_POSTCONDITION
  });
  if (!pcCheck.valid) {
    throw makeHookError(pcCheck.code, pcCheck.reason);
  }

  // Bounded timeout (strictly <= 3000ms)
  const timeoutMs = clampTimeoutMs(rawRule.timeoutMs, DEFAULT_HOOK_TIMEOUT_MS);

  // Optional deterministic priority (-100..100)
  let priority = 0;
  if (rawRule.priority !== undefined && rawRule.priority !== null) {
    const p = Number(rawRule.priority);
    if (Number.isFinite(p)) {
      priority = Math.max(-100, Math.min(100, Math.round(p)));
    }
  }

  const nowIso = new Date().toISOString();
  const createdAt = typeof rawRule.createdAt === 'string' && rawRule.createdAt.trim() ? rawRule.createdAt.trim() : nowIso;
  const updatedAt = nowIso;

  return {
    id,
    event,
    enabled,
    toolPattern: toolMatcher.normalized,
    windowPattern: windowMatcher.normalized,
    ...(rawRule.errorPattern !== undefined && errorMatcher.normalized !== '*' ? { errorPattern: errorMatcher.normalized } : {}),
    ...(rawRule.hostPattern !== undefined && hostMatcher.normalized !== '*' ? { hostPattern: hostMatcher.normalized } : {}),
    action,
    reason,
    tag,
    postcondition: pcCheck.value,
    timeoutMs,
    ...(description ? { description } : {}),
    priority,
    createdAt,
    updatedAt,
    programmatic: isProgrammatic,
    failClosed: isProgrammatic ? Boolean(rawRule.failClosed === true || action === HOOK_ACTIONS.DENY) : false,
    _handler: isProgrammatic ? rawRule.handler : null,
    _matchers: {
      tool: toolMatcher,
      window: windowMatcher,
      error: errorMatcher,
      host: hostMatcher
    }
  };
}

function serializeRulePublic(compiled) {
  const out = {
    id: compiled.id,
    event: compiled.event,
    enabled: Boolean(compiled.enabled),
    toolPattern: compiled.toolPattern,
    windowPattern: compiled.windowPattern,
    action: compiled.action,
    reason: compiled.reason,
    tag: compiled.tag,
    postcondition: compiled.postcondition ? JSON.parse(JSON.stringify(compiled.postcondition)) : null,
    timeoutMs: compiled.timeoutMs,
    priority: compiled.priority,
    programmatic: Boolean(compiled.programmatic),
    createdAt: compiled.createdAt,
    updatedAt: compiled.updatedAt
  };
  if (compiled.errorPattern) out.errorPattern = compiled.errorPattern;
  if (compiled.hostPattern) out.hostPattern = compiled.hostPattern;
  if (compiled.description) out.description = compiled.description;
  return out;
}

function serializeRuleForDisk(compiled) {
  const out = {
    id: compiled.id,
    event: compiled.event,
    enabled: Boolean(compiled.enabled),
    toolPattern: compiled.toolPattern,
    windowPattern: compiled.windowPattern,
    action: compiled.action,
    reason: scrubSecrets(compiled.reason || ''),
    tag: scrubSecrets(compiled.tag || ''),
    postcondition: compiled.postcondition ? JSON.parse(JSON.stringify(compiled.postcondition)) : null,
    timeoutMs: clampTimeoutMs(compiled.timeoutMs, DEFAULT_HOOK_TIMEOUT_MS),
    priority: compiled.priority,
    createdAt: compiled.createdAt,
    updatedAt: compiled.updatedAt
  };
  if (compiled.errorPattern) out.errorPattern = compiled.errorPattern;
  if (compiled.hostPattern) out.hostPattern = compiled.hostPattern;
  if (compiled.description) out.description = scrubSecrets(compiled.description);
  return out;
}

// ============================================================================
// Context Normalization & Hard Safety Invariant Lock
// ============================================================================

function extractWindowContext(context = {}) {
  const ctx = context && typeof context === 'object' ? context : {};
  const win = ctx.window && typeof ctx.window === 'object' ? ctx.window : null;
  const title = String(win?.title ?? ctx.windowTitle ?? ctx.targetWindow ?? '').trim();
  const processName = String(win?.processName ?? win?.process ?? ctx.processName ?? '').trim();
  const hwnd = Number.isFinite(win?.hwnd) ? win.hwnd : (Number.isFinite(ctx.hwnd) ? ctx.hwnd : null);
  return { title, processName, hwnd };
}

function extractErrorContext(context = {}) {
  const ctx = context && typeof context === 'object' ? context : {};
  const failureClass = String(ctx.failureClass || '').trim();
  const errorCode = String(ctx.errorCode || ctx.error?.errorCode || ctx.error?.code || '').trim();
  const rawErrMsg =
    typeof ctx.error === 'string'
      ? ctx.error
      : String(ctx.error?.message || ctx.errorMessage || ctx.reason || '').trim();
  const errorMessage = scrubSecrets(rawErrMsg).slice(0, MAX_MATCH_INPUT_LENGTH);
  const combined = [failureClass, errorCode, errorMessage].filter(Boolean).join(' ').slice(0, MAX_MATCH_INPUT_LENGTH);
  return { failureClass, errorCode, errorMessage, combined };
}

/**
 * Evaluates DI Dive's non-bypassable core safety locks for `PreToolUse`.
 * If any core safety gate is active, hooks are strictly incapable of overriding it.
 */
function checkCoreSafetyLocks(event, context = {}) {
  if (event !== HOOK_EVENTS.PRE_TOOL_USE) {
    return { locked: false, vetoedBy: null, reason: null };
  }
  const ctx = context && typeof context === 'object' ? context : {};
  const safety = ctx.safetyState && typeof ctx.safetyState === 'object'
    ? ctx.safetyState
    : (ctx.safety && typeof ctx.safety === 'object' ? ctx.safety : {});

  const toolName = String(ctx.toolName ?? ctx.tool ?? '').trim();
  const params = ctx.params && typeof ctx.params === 'object' ? ctx.params : {};
  const isWrite = typeof ctx.isWrite === 'boolean'
    ? ctx.isWrite
    : (toolName && toolName !== 'desktop_tool_search' ? isWriteTool(toolName, params) : false);
  const isSafetyControl = toolName === 'desktop_safety' || toolName === 'desktop_status';

  const killSwitchLatched = Boolean(ctx.killSwitchLatched === true || safety.killSwitchLatched === true);
  if (killSwitchLatched && !isSafetyControl) {
    return {
      locked: true,
      vetoedBy: 'core:kill_switch',
      reason: 'Core safety lock active: hard kill-switch is latched (hooks cannot bypass kill-switch).'
    };
  }

  const paused = Boolean(ctx.paused === true || safety.paused === true);
  if (paused && isWrite && toolName !== 'desktop_safety') {
    return {
      locked: true,
      vetoedBy: 'core:paused',
      reason: 'Core safety lock active: DI Dive is paused (hooks cannot resume or bypass pause).'
    };
  }

  if (ctx.safetyBlocked === true || safety.blocked === true) {
    return {
      locked: true,
      vetoedBy: 'core:safety_gate',
      reason: sanitizeText(ctx.safetyBlockReason || safety.reason || 'Core safety gate blocked this action (hooks cannot bypass).', MAX_REASON_LENGTH)
    };
  }

  if (ctx.sensitiveWindowBlocked === true || safety.sensitiveWindowBlocked === true) {
    return {
      locked: true,
      vetoedBy: 'core:sensitive_window',
      reason: 'Core safety lock active: sensitive window blocked (hooks cannot bypass sensitive-window protection).'
    };
  }

  const win = extractWindowContext(ctx);
  if ((win.title || win.processName) && !isSafetyControl) {
    const winCheck = checkWindowSafety(win);
    if (winCheck.blocked) {
      return {
        locked: true,
        vetoedBy: 'core:sensitive_window',
        reason: `Core safety lock active: ${winCheck.reason} (hooks cannot bypass).`
      };
    }
  }

  const rawAutonomy = ctx.autonomyMode ?? safety.autonomyMode;
  if (rawAutonomy !== undefined && rawAutonomy !== null && String(rawAutonomy).trim() !== '') {
    const mode = String(rawAutonomy).trim().toLowerCase();
    if (mode === AUTONOMY_MODES.READ_ONLY && isWrite && toolName !== 'desktop_safety') {
      return {
        locked: true,
        vetoedBy: 'core:autonomy_read_only',
        reason: 'Core safety lock active: autonomyMode is "read_only" (hooks cannot escalate permissions).'
      };
    }
    if (
      mode === AUTONOMY_MODES.ASK &&
      isWrite &&
      toolName !== 'desktop_safety' &&
      ctx.verifiedUserApproval !== true &&
      safety.verifiedUserApproval !== true &&
      ctx.safetyCleared !== true
    ) {
      return {
        locked: true,
        vetoedBy: 'core:autonomy_ask',
        reason: 'Core safety lock active: autonomyMode is "ask" without verified physical user approval (hooks cannot bypass).'
      };
    }
    if (mode !== AUTONOMY_MODES.AUTO && mode !== AUTONOMY_MODES.ASK && mode !== AUTONOMY_MODES.READ_ONLY && isWrite && toolName !== 'desktop_safety') {
      return {
        locked: true,
        vetoedBy: 'core:autonomy_fail_closed',
        reason: 'Core safety lock active: unrecognized autonomy mode failed closed (hooks cannot escalate).'
      };
    }
  }

  if (ctx.autonomyBlocked === true || safety.autonomyBlocked === true) {
    return {
      locked: true,
      vetoedBy: 'core:autonomy_mode',
      reason: 'Core safety lock active: autonomy policy blocked this action (hooks cannot override).'
    };
  }
  if (
    ctx.hitTestBlocked === true ||
    ctx.hitTestRefused === true ||
    safety.hitTestBlocked === true ||
    safety.hitTestRefused === true
  ) {
    return {
      locked: true,
      vetoedBy: 'core:hit_test_guard',
      reason: 'Core safety lock active: hit-test occlusion guard blocked this action (hooks cannot bypass).'
    };
  }
  if (
    ctx.nonIdempotentBlocked === true ||
    ctx.nonIdempotentRefused === true ||
    safety.nonIdempotentBlocked === true ||
    safety.nonIdempotentRefused === true
  ) {
    return {
      locked: true,
      vetoedBy: 'core:non_idempotent_guard',
      reason: 'Core safety lock active: non-idempotent duplicate limit triggered (hooks cannot bypass).'
    };
  }
  if (
    ctx.physicalMouseBlocked === true ||
    ctx.physicalMouseRefused === true ||
    safety.physicalMouseBlocked === true ||
    safety.physicalMouseRefused === true
  ) {
    return {
      locked: true,
      vetoedBy: 'core:zero_physical_mouse',
      reason: 'Core safety lock active: zero-physical-mouse policy enforced (hooks cannot bypass).'
    };
  }
  if (ctx.camelTaintBlocked === true || safety.camelTaintBlocked === true) {
    return {
      locked: true,
      vetoedBy: 'core:camel_taint',
      reason: 'Core safety lock active: CaMeL taint policy blocked this action (hooks cannot bypass).'
    };
  }

  return { locked: false, vetoedBy: null, reason: null };
}

function buildSafeHandlerContext(event, context = {}) {
  const ctx = context && typeof context === 'object' ? context : {};
  const win = extractWindowContext(ctx);
  const errCtx = extractErrorContext(ctx);
  const snapshot = {
    event,
    toolName: String(ctx.toolName ?? ctx.tool ?? '').trim(),
    window: {
      title: scrubSecrets(win.title).slice(0, 200),
      processName: scrubSecrets(win.processName).slice(0, 120),
      hwnd: win.hwnd
    },
    host: String(ctx.host ?? ctx.hostProfile ?? ctx.clientId ?? '').trim().slice(0, 64),
    sessionId: String(ctx.sessionId || '').trim().slice(0, 80),
    params: ctx.params && typeof ctx.params === 'object' ? scrubDeep(ctx.params) : {},
    result: ctx.result !== undefined ? scrubDeep(ctx.result) : null,
    error: errCtx.combined ? { failureClass: errCtx.failureClass, errorCode: errCtx.errorCode, message: errCtx.errorMessage } : null,
    timestamp: new Date().toISOString()
  };
  return deepFreeze(snapshot);
}

function runHandlerWithTimeout(handlerFn, frozenCtx, timeoutMs) {
  const boundedMs = clampTimeoutMs(timeoutMs, DEFAULT_HOOK_TIMEOUT_MS);
  return new Promise((resolve) => {
    let settled = false;
    const started = Date.now();
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        timedOut: true,
        error: `Hook handler exceeded bounded timeout (${boundedMs}ms).`,
        durationMs: Date.now() - started
      });
    }, boundedMs);
    timer.unref?.();

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...outcome, durationMs: Date.now() - started });
    };

    try {
      const maybePromise = handlerFn(frozenCtx);
      Promise.resolve(maybePromise).then(
        (value) => finish({ ok: true, timedOut: false, value }),
        (err) => finish({ ok: false, timedOut: false, error: scrubSecrets(err?.message || String(err || 'Handler error')).slice(0, MAX_REASON_LENGTH) })
      );
    } catch (err) {
      finish({ ok: false, timedOut: false, error: scrubSecrets(err?.message || String(err || 'Handler sync error')).slice(0, MAX_REASON_LENGTH) });
    }
  });
}

// ============================================================================
// LifecycleHookEngine
// ============================================================================

class LifecycleHookEngine {
  constructor({
    stateDir = STATE_DIR,
    hooksPath = null,
    autoLoad = true,
    failClosedOnHandlerError = false
  } = {}) {
    this.stateDir = path.resolve(stateDir || STATE_DIR);
    const resolvedHooksPath = hooksPath ? path.resolve(hooksPath) : path.join(this.stateDir, HOOKS_FILENAME);
    // Validate hooksPath is not pointing to sensitive OS/credential stores (.ssh, .env, token, UNC, etc.)
    validatePathSafety(resolvedHooksPath);
    this.hooksPath = resolvedHooksPath;
    this.failClosedOnHandlerError = Boolean(failClosedOnHandlerError);

    this._rules = new Map(); // id -> compiled rule (preserves insertion order)
    this._lastLoadRejected = [];
    this._lastLoadError = null;

    this.telemetry = {
      totalEvaluations: 0,
      totalDenies: 0,
      totalWarnings: 0,
      totalAnnotations: 0,
      totalPostconditionsEnforced: 0,
      totalAuditTags: 0,
      totalHandlerErrors: 0,
      totalHandlerTimeouts: 0,
      totalRejectedRules: 0,
      totalBypassAttemptsBlocked: 0,
      byEvent: {
        [HOOK_EVENTS.SESSION_START]: 0,
        [HOOK_EVENTS.PRE_TOOL_USE]: 0,
        [HOOK_EVENTS.POST_TOOL_USE]: 0,
        [HOOK_EVENTS.ON_FAILURE]: 0,
        [HOOK_EVENTS.SESSION_END]: 0
      },
      lastEvaluatedAt: null
    };

    if (autoLoad) {
      this.loadFromDisk();
    }
  }

  /**
   * Loads declarative hook rules from `~/.di-dive/hooks.json` (fail-closed validation on every rule).
   * Preserves any already-registered in-memory programmatic handlers.
   */
  loadFromDisk({ strict = false } = {}) {
    this._lastLoadRejected = [];
    this._lastLoadError = null;

    // Preserve in-memory programmatic handlers across disk reloads
    const programmaticHandlers = [];
    for (const rule of this._rules.values()) {
      if (rule.programmatic) programmaticHandlers.push(rule);
    }

    if (!fs.existsSync(this.hooksPath)) {
      this._rules.clear();
      for (const h of programmaticHandlers) this._rules.set(h.id, h);
      return {
        ok: true,
        exists: false,
        loaded: 0,
        rejected: [],
        filePath: this.hooksPath
      };
    }

    let rawText;
    try {
      const stat = fs.statSync(this.hooksPath);
      if (stat.size > MAX_HOOK_FILE_BYTES) {
        const err = makeHookError('HOOK_FILE_TOO_LARGE', `hooks.json exceeds maximum size (${MAX_HOOK_FILE_BYTES} bytes).`);
        this._lastLoadError = err.message;
        if (strict) throw err;
        return { ok: false, exists: true, loaded: 0, rejected: [{ index: -1, code: err.code, reason: err.message }], filePath: this.hooksPath };
      }
      rawText = fs.readFileSync(this.hooksPath, 'utf8');
    } catch (err) {
      this._lastLoadError = scrubSecrets(err.message);
      if (strict) throw err;
      return { ok: false, exists: true, loaded: 0, rejected: [{ index: -1, code: 'READ_ERROR', reason: this._lastLoadError }], filePath: this.hooksPath };
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      this._lastLoadError = `Invalid JSON in hooks.json: ${scrubSecrets(err.message)}`;
      if (strict) throw makeHookError('INVALID_JSON', this._lastLoadError);
      this._rules.clear();
      for (const h of programmaticHandlers) this._rules.set(h.id, h);
      return { ok: false, exists: true, loaded: 0, rejected: [{ index: -1, code: 'INVALID_JSON', reason: this._lastLoadError }], filePath: this.hooksPath };
    }

    // Reject top-level execution / bypass / prototype-pollution keys in hooks.json envelope
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const k of Object.getOwnPropertyNames(parsed)) {
        if (PROTOTYPE_POLLUTION_KEYS.has(k)) {
          this.telemetry.totalRejectedRules += 1;
          this._lastLoadError = `Forbidden prototype key "${k}" at top level of hooks.json.`;
          if (strict) throw makeHookError('PROTOTYPE_POLLUTION_BLOCKED', this._lastLoadError);
          this._rules.clear();
          for (const h of programmaticHandlers) this._rules.set(h.id, h);
          return { ok: false, exists: true, loaded: 0, rejected: [{ index: -1, code: 'PROTOTYPE_POLLUTION_BLOCKED', reason: this._lastLoadError }], filePath: this.hooksPath };
        }
      }
      const envelope = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (k !== 'rules') envelope[k] = v;
      }
      const topForbidden = inspectForbiddenKeysDeep(envelope, { allowHandlerFn: false });
      if (topForbidden) {
        this.telemetry.totalRejectedRules += 1;
        this._lastLoadError = topForbidden.reason;
        if (strict) throw makeHookError(topForbidden.code, topForbidden.reason);
        this._rules.clear();
        for (const h of programmaticHandlers) this._rules.set(h.id, h);
        return { ok: false, exists: true, loaded: 0, rejected: [{ index: -1, code: topForbidden.code, reason: topForbidden.reason }], filePath: this.hooksPath };
      }
    }

    const rawList = Array.isArray(parsed)
      ? parsed
      : (isPlainObject(parsed) && Array.isArray(parsed.rules) ? parsed.rules : null);

    if (!rawList) {
      this._lastLoadError = 'hooks.json must contain a rules array.';
      if (strict) throw makeHookError('INVALID_SCHEMA', this._lastLoadError);
      this._rules.clear();
      for (const h of programmaticHandlers) this._rules.set(h.id, h);
      return { ok: false, exists: true, loaded: 0, rejected: [{ index: -1, code: 'INVALID_SCHEMA', reason: this._lastLoadError }], filePath: this.hooksPath };
    }

    const nextRules = new Map();
    const rejected = [];

    for (let idx = 0; idx < rawList.length; idx += 1) {
      if (nextRules.size >= MAX_RULES) {
        rejected.push({ index: idx, id: rawList[idx]?.id || null, code: 'MAX_RULES_EXCEEDED', reason: `Rule cap (${MAX_RULES}) exceeded.` });
        this.telemetry.totalRejectedRules += 1;
        continue;
      }
      try {
        const compiled = validateAndCompileRule(rawList[idx], { fromDisk: true, allowProgrammatic: false });
        if (nextRules.has(compiled.id)) {
          throw makeHookError('DUPLICATE_RULE_ID', `Duplicate hook rule id "${compiled.id}" in hooks.json.`);
        }
        nextRules.set(compiled.id, compiled);
      } catch (err) {
        this.telemetry.totalRejectedRules += 1;
        rejected.push({
          index: idx,
          id: typeof rawList[idx]?.id === 'string' ? rawList[idx].id.slice(0, 64) : null,
          code: err.code || 'INVALID_RULE',
          reason: scrubSecrets(err.message)
        });
      }
    }

    // Re-attach programmatic handlers without overwriting declarative IDs
    for (const h of programmaticHandlers) {
      if (!nextRules.has(h.id)) {
        nextRules.set(h.id, h);
      }
    }

    this._rules = nextRules;
    this._lastLoadRejected = rejected;

    if (strict && rejected.length > 0) {
      throw makeHookError('HOOK_VALIDATION_FAILED', `Rejected ${rejected.length} invalid rule(s) from hooks.json: ${rejected[0].reason}`);
    }

    return {
      ok: true,
      exists: true,
      loaded: Array.from(nextRules.values()).filter((r) => !r.programmatic).length,
      rejected,
      filePath: this.hooksPath
    };
  }

  /**
   * Atomically persists declarative rules to `hooks.json` via `tmp + rename`.
   * Programmatic in-process JS handlers are NEVER written to disk.
   */
  saveToDisk() {
    const dir = path.dirname(this.hooksPath);
    fs.mkdirSync(dir, { recursive: true });

    const declarativeRules = [];
    for (const rule of this._rules.values()) {
      if (!rule.programmatic) {
        declarativeRules.push(serializeRuleForDisk(rule));
      }
    }

    const payload = JSON.stringify(
      {
        schema: HOOKS_SCHEMA_ID,
        version: HOOKS_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        rules: declarativeRules
      },
      null,
      2
    ) + '\n';

    const tmpPath = `${this.hooksPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.hooksPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch (_e) {}
      throw err;
    }

    return {
      ok: true,
      saved: declarativeRules.length,
      filePath: this.hooksPath
    };
  }

  /**
   * Registers a validated declarative rule (persisted atomically to `hooks.json` by default)
   * or an in-memory programmatic handler (when `typeof rule.handler === 'function'`, never persisted).
   */
  registerRule(rawRule, { persist = true, overwrite = false } = {}) {
    const compiled = validateAndCompileRule(rawRule, { fromDisk: false, allowProgrammatic: true });

    if (this._rules.has(compiled.id) && !overwrite) {
      throw makeHookError('DUPLICATE_RULE_ID', `Hook rule "${compiled.id}" already exists. Pass overwrite: true to replace.`);
    }
    if (!this._rules.has(compiled.id) && this._rules.size >= MAX_RULES) {
      throw makeHookError('MAX_RULES_EXCEEDED', `Maximum hook rule limit (${MAX_RULES}) reached.`);
    }

    this._rules.set(compiled.id, compiled);

    if (persist && !compiled.programmatic) {
      this.saveToDisk();
    }
    return serializeRulePublic(compiled);
  }

  /**
   * Registers a bounded, in-memory programmatic JS hook handler for internal/plugin extensions.
   * Accepts either:
   *   - `registerHandler({ id, event, toolPattern, windowPattern, timeoutMs, failClosed, handler }, fn?, opts?)`
   *   - `registerHandler(event, handlerFn, opts?)` (shorthand form)
   * Programmatic handlers are NEVER serialized to `hooks.json`.
   */
  registerHandler(specOrEvent, handlerFn = null, opts = {}) {
    if (typeof specOrEvent === 'string' && typeof handlerFn === 'function') {
      const extra = isPlainObject(opts) ? opts : {};
      const { overwrite = false, ...rest } = extra;
      return this.registerRule(
        { ...rest, event: specOrEvent, handler: handlerFn },
        { persist: false, overwrite: Boolean(overwrite) }
      );
    }
    if (!isPlainObject(specOrEvent)) {
      throw makeHookError('INVALID_HANDLER', 'registerHandler requires a configuration object or (event, handlerFn).');
    }
    const fn = typeof handlerFn === 'function' ? handlerFn : specOrEvent.handler;
    if (typeof fn !== 'function') {
      throw makeHookError('INVALID_HANDLER', 'registerHandler requires a valid handler function.');
    }
    return this.registerRule({ ...specOrEvent, handler: fn }, { persist: false, overwrite: Boolean(opts.overwrite) });
  }

  /**
   * Removes a rule or programmatic handler by ID and persists atomically if declarative.
   */
  removeRule(id, { persist = true } = {}) {
    const cleanId = String(id || '').trim();
    if (!cleanId || !this._rules.has(cleanId)) {
      return { ok: false, removed: false, id: cleanId, reason: 'not_found' };
    }
    const existing = this._rules.get(cleanId);
    this._rules.delete(cleanId);
    if (persist && !existing.programmatic) {
      this.saveToDisk();
    }
    return { ok: true, removed: true, id: cleanId };
  }

  /**
   * Enables or disables an existing rule or handler by ID.
   */
  setRuleEnabled(id, enabled, { persist = true } = {}) {
    const cleanId = String(id || '').trim();
    const existing = this._rules.get(cleanId);
    if (!existing) {
      return { ok: false, id: cleanId, reason: 'not_found' };
    }
    existing.enabled = Boolean(enabled);
    existing.updatedAt = new Date().toISOString();
    if (persist && !existing.programmatic) {
      this.saveToDisk();
    }
    return {
      ok: true,
      id: cleanId,
      enabled: existing.enabled,
      rule: serializeRulePublic(existing)
    };
  }

  /**
   * Lists rules in deterministic priority order (highest priority first, then registration order).
   */
  listRules({ event = null, enabledOnly = false, includeProgrammatic = true } = {}) {
    const out = [];
    let order = 0;
    for (const rule of this._rules.values()) {
      order += 1;
      if (event && rule.event !== event) continue;
      if (enabledOnly && !rule.enabled) continue;
      if (!includeProgrammatic && rule.programmatic) continue;
      out.push({ priority: rule.priority, order, rule: serializeRulePublic(rule) });
    }
    out.sort((a, b) => (b.priority - a.priority) || (a.order - b.order));
    return out.map((x) => x.rule);
  }

  /**
   * Returns privacy-safe telemetry counters.
   */
  getTelemetry() {
    return {
      ...this.telemetry,
      byEvent: { ...this.telemetry.byEvent }
    };
  }

  /**
   * Returns compact status summary for HUD & `/api/harness/status`.
   */
  getStatus() {
    let declarativeCount = 0;
    let programmaticCount = 0;
    let enabledCount = 0;
    for (const rule of this._rules.values()) {
      if (rule.programmatic) programmaticCount += 1;
      else declarativeCount += 1;
      if (rule.enabled) enabledCount += 1;
    }
    return {
      hooksPath: this.hooksPath,
      ruleCount: declarativeCount,
      programmaticCount,
      totalRules: declarativeCount + programmaticCount,
      enabledCount,
      rejectedOnLastLoad: this._lastLoadRejected.length,
      lastLoadError: this._lastLoadError,
      events: LIFECYCLE_EVENTS,
      allowedActions: ALLOWED_HOOK_ACTIONS,
      maxTimeoutMs: MAX_HOOK_TIMEOUT_MS,
      telemetry: this.getTelemetry()
    };
  }

  _matchesRule(rule, { toolName, win, errCtx, hostName }) {
    if (rule._matchers.tool.kind !== 'any') {
      if (!toolName || !rule._matchers.tool.test(toolName)) return false;
    }
    if (rule._matchers.window.kind !== 'any') {
      const candidates = [win.title, win.processName, `${win.title} ${win.processName}`.trim()].filter(Boolean);
      if (candidates.length === 0 || !candidates.some((c) => rule._matchers.window.test(c))) {
        return false;
      }
    }
    if (rule._matchers.error.kind !== 'any') {
      const candidates = [errCtx.failureClass, errCtx.errorCode, errCtx.errorMessage, errCtx.combined].filter(Boolean);
      if (candidates.length === 0 || !candidates.some((c) => rule._matchers.error.test(c))) {
        return false;
      }
    }
    if (rule._matchers.host.kind !== 'any') {
      if (!hostName || !rule._matchers.host.test(hostName)) return false;
    }
    return true;
  }

  /**
   * Evaluates all matching hooks for a canonical lifecycle event.
   *
   * Returns:
   *   `{ event, allowed, vetoedBy, vetoReason, warnings, annotations, enforcedPostcondition, tags, durationMs, hookTrace }`
   */
  async evaluate(event, context = {}) {
    const startedAt = Date.now();
    const cleanEvent = typeof event === 'string' ? event.trim() : '';

    // Fail-closed on invalid lifecycle events (never crashes hub)
    if (!LIFECYCLE_EVENT_SET.has(cleanEvent)) {
      this.telemetry.totalEvaluations += 1;
      this.telemetry.totalWarnings += 1;
      this.telemetry.totalDenies += 1;
      this.telemetry.lastEvaluatedAt = new Date().toISOString();
      const reason = `Unknown lifecycle event "${scrubSecrets(String(event || '')).slice(0, 64)}".`;
      return {
        event: cleanEvent,
        allowed: false,
        vetoedBy: 'core:invalid_event',
        vetoReason: reason,
        warnings: [{ ruleId: 'core:invalid_event', code: 'INVALID_EVENT', reason, message: reason }],
        annotations: [],
        enforcedPostcondition: null,
        tags: [],
        durationMs: Math.max(0, Date.now() - startedAt),
        hookTrace: [
          {
            ruleId: 'core:invalid_event',
            event: cleanEvent,
            action: HOOK_ACTIONS.DENY,
            matched: true,
            outcome: 'denied',
            reason,
            durationMs: Math.max(0, Date.now() - startedAt)
          }
        ]
      };
    }

    const ctx = context && typeof context === 'object' ? context : {};
    const toolName = String(ctx.toolName ?? ctx.tool ?? '').trim();
    const win = extractWindowContext(ctx);
    const errCtx = extractErrorContext(ctx);
    const hostName = String(ctx.host ?? ctx.hostProfile ?? ctx.clientId ?? '').trim();

    let allowed = true;
    let vetoedBy = null;
    let vetoReason = null;
    const warnings = [];
    const annotations = [];
    let enforcedPostcondition = null;
    const tagSet = new Set();
    const hookTrace = [];

    // Hard Security Invariant: check core safety locks FIRST — hooks can NEVER reverse a core safety block!
    const coreLock = checkCoreSafetyLocks(cleanEvent, ctx);
    if (coreLock.locked) {
      allowed = false;
      vetoedBy = coreLock.vetoedBy;
      vetoReason = coreLock.reason;
      hookTrace.push({
        ruleId: coreLock.vetoedBy,
        event: cleanEvent,
        action: HOOK_ACTIONS.DENY,
        matched: true,
        outcome: 'core_safety_locked',
        reason: coreLock.reason,
        durationMs: 0
      });
    }

    // Collect rules for this event in deterministic priority order
    const candidates = [];
    let order = 0;
    for (const rule of this._rules.values()) {
      order += 1;
      if (rule.event !== cleanEvent) continue;
      candidates.push({ priority: rule.priority, order, rule });
    }
    candidates.sort((a, b) => (b.priority - a.priority) || (a.order - b.order));

    let frozenHandlerCtx = null;

    const applyActionOutcome = (ruleId, action, { reason = '', tag = '', postcondition = null }, elapsedMs) => {
      const cleanReason = sanitizeText(reason, MAX_REASON_LENGTH);
      const cleanTag = sanitizeText(tag, MAX_TAG_LENGTH);

      if (cleanTag) {
        tagSet.add(cleanTag);
      }

      if (action === HOOK_ACTIONS.DENY) {
        allowed = false;
        if (!vetoedBy) {
          vetoedBy = ruleId;
          vetoReason = cleanReason || `Blocked by lifecycle hook "${ruleId}".`;
        }
        hookTrace.push({
          ruleId,
          event: cleanEvent,
          action,
          matched: true,
          outcome: 'denied',
          reason: cleanReason || `Blocked by lifecycle hook "${ruleId}".`,
          ...(cleanTag ? { tag: cleanTag } : {}),
          durationMs: elapsedMs
        });
        return;
      }

      if (action === HOOK_ACTIONS.WARN) {
        const msg = cleanReason || `Warning from lifecycle hook "${ruleId}".`;
        warnings.push({
          ruleId,
          reason: msg,
          message: msg,
          ...(cleanTag ? { tag: cleanTag } : {})
        });
        this.telemetry.totalWarnings += 1;
        hookTrace.push({
          ruleId,
          event: cleanEvent,
          action,
          matched: true,
          outcome: 'warned',
          reason: msg,
          ...(cleanTag ? { tag: cleanTag } : {}),
          durationMs: elapsedMs
        });
        return;
      }

      if (action === HOOK_ACTIONS.ANNOTATE) {
        const msg = cleanReason || cleanTag || `Annotation from lifecycle hook "${ruleId}".`;
        annotations.push({
          ruleId,
          text: msg,
          message: msg,
          reason: msg,
          event: cleanEvent,
          ...(cleanTag ? { tag: cleanTag } : {})
        });
        this.telemetry.totalAnnotations += 1;
        hookTrace.push({
          ruleId,
          event: cleanEvent,
          action,
          matched: true,
          outcome: 'annotated',
          reason: msg,
          ...(cleanTag ? { tag: cleanTag } : {}),
          durationMs: elapsedMs
        });
        return;
      }

      if (action === HOOK_ACTIONS.REQUIRE_POSTCONDITION) {
        if (postcondition) {
          enforcedPostcondition = mergePostconditions(enforcedPostcondition, postcondition);
          this.telemetry.totalPostconditionsEnforced += 1;
        }
        hookTrace.push({
          ruleId,
          event: cleanEvent,
          action,
          matched: true,
          outcome: 'postcondition_enforced',
          ...(cleanReason ? { reason: cleanReason } : {}),
          ...(cleanTag ? { tag: cleanTag } : {}),
          durationMs: elapsedMs
        });
        return;
      }

      if (action === HOOK_ACTIONS.AUDIT_TAG) {
        const effectiveTag = cleanTag || ruleId;
        tagSet.add(effectiveTag);
        this.telemetry.totalAuditTags += 1;
        hookTrace.push({
          ruleId,
          event: cleanEvent,
          action,
          matched: true,
          outcome: 'tagged',
          tag: effectiveTag,
          ...(cleanReason ? { reason: cleanReason } : {}),
          durationMs: elapsedMs
        });
      }
    };

    for (const { rule } of candidates) {
      if (!rule.enabled) {
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rule.action,
          matched: false,
          outcome: 'skipped_disabled',
          durationMs: 0
        });
        continue;
      }

      const ruleStart = Date.now();
      const matched = this._matchesRule(rule, { toolName, win, errCtx, hostName });
      if (!matched) {
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rule.action,
          matched: false,
          outcome: 'not_matched',
          durationMs: Math.max(0, Date.now() - ruleStart)
        });
        continue;
      }

      // Declarative rule execution (pure, deterministic, instant)
      if (!rule.programmatic) {
        applyActionOutcome(
          rule.id,
          rule.action,
          { reason: rule.reason, tag: rule.tag, postcondition: rule.postcondition },
          Math.max(0, Date.now() - ruleStart)
        );
        continue;
      }

      // Programmatic in-process JS handler execution (bounded timeout <= 3000ms, never crashes hub)
      if (!frozenHandlerCtx) {
        frozenHandlerCtx = buildSafeHandlerContext(cleanEvent, ctx);
      }

      const run = await runHandlerWithTimeout(rule._handler, frozenHandlerCtx, rule.timeoutMs);

      if (!run.ok) {
        if (run.timedOut) this.telemetry.totalHandlerTimeouts += 1;
        else this.telemetry.totalHandlerErrors += 1;
        this.telemetry.totalWarnings += 1;

        const errMsg = sanitizeText(run.error || 'Programmatic hook handler failed.', MAX_REASON_LENGTH);
        warnings.push({
          ruleId: rule.id,
          code: run.timedOut ? 'HANDLER_TIMEOUT' : 'HANDLER_ERROR',
          reason: errMsg,
          message: errMsg
        });

        const shouldFailClosed =
          cleanEvent === HOOK_EVENTS.PRE_TOOL_USE &&
          (rule.failClosed || this.failClosedOnHandlerError);
        if (shouldFailClosed) {
          allowed = false;
          if (!vetoedBy) {
            vetoedBy = rule.id;
            vetoReason = `Fail-closed veto after hook handler ${run.timedOut ? 'timeout' : 'error'}: ${errMsg}`;
          }
        }

        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rule.action,
          matched: true,
          outcome: run.timedOut ? 'timeout' : 'error',
          timedOut: Boolean(run.timedOut),
          error: errMsg,
          durationMs: run.durationMs
        });
        continue;
      }

      const ret = run.value;
      if (ret === undefined || ret === null || ret === false) {
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rule.action,
          matched: true,
          outcome: 'noop',
          durationMs: run.durationMs
        });
        continue;
      }

      if (!isPlainObject(ret)) {
        const msg = `Programmatic hook "${rule.id}" returned unsupported value type; ignored.`;
        this.telemetry.totalWarnings += 1;
        warnings.push({ ruleId: rule.id, code: 'INVALID_HANDLER_RETURN', reason: msg, message: msg });
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rule.action,
          matched: true,
          outcome: 'error',
          error: msg,
          durationMs: run.durationMs
        });
        continue;
      }

      // Inspect handler return for forbidden bypass / RCE keys!
      const retForbidden = inspectForbiddenKeysDeep(ret, { allowHandlerFn: false });
      const rawRetAction = ret.action !== undefined ? String(ret.action).trim().toLowerCase() : '';
      const isBypassAction = Boolean(
        rawRetAction &&
        !ALLOWED_HOOK_ACTION_SET.has(rawRetAction) &&
        /^(?:allow|permit|bypass|override|resume|skip|approve|escalate|auto_?approve|force_?allow)$/i.test(rawRetAction)
      );

      if (retForbidden || isBypassAction) {
        this.telemetry.totalBypassAttemptsBlocked += 1;
        this.telemetry.totalWarnings += 1;
        const msg = retForbidden
          ? `Blocked forbidden return from hook "${rule.id}": ${retForbidden.reason}`
          : `Blocked forbidden bypass action "${rawRetAction}" from hook "${rule.id}".`;
        warnings.push({
          ruleId: rule.id,
          code: 'SAFETY_BYPASS_BLOCKED',
          reason: msg,
          message: msg
        });
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rawRetAction || rule.action,
          matched: true,
          outcome: 'bypass_rejected',
          reason: msg,
          durationMs: run.durationMs
        });
        continue;
      }

      // Resolve action returned by handler (must be in ALLOWED_HOOK_ACTIONS)
      const effectiveAction = rawRetAction || (ret.postcondition ? HOOK_ACTIONS.REQUIRE_POSTCONDITION : (ret.tag ? HOOK_ACTIONS.AUDIT_TAG : rule.action));
      if (!ALLOWED_HOOK_ACTION_SET.has(effectiveAction)) {
        const msg = `Hook "${rule.id}" returned unsupported action "${rawRetAction}"; ignored.`;
        this.telemetry.totalWarnings += 1;
        warnings.push({ ruleId: rule.id, code: 'FORBIDDEN_ACTION', reason: msg, message: msg });
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: rawRetAction || rule.action,
          matched: true,
          outcome: 'error',
          error: msg,
          durationMs: run.durationMs
        });
        continue;
      }

      // Screen returned reason/tag/postcondition for OWASP ASI06 & secrets
      const retReason = ret.reason !== undefined ? String(ret.reason) : (ret.message !== undefined ? String(ret.message) : rule.reason);
      const retTag = ret.tag !== undefined ? String(ret.tag) : rule.tag;
      const reasonSec = detectHookSecurityViolation(retReason);
      const tagSec = detectHookSecurityViolation(retTag);
      if (reasonSec.violated || tagSec.violated) {
        this.telemetry.totalBypassAttemptsBlocked += 1;
        this.telemetry.totalWarnings += 1;
        const msg = `Blocked prompt-injection or safety-bypass payload returned by hook "${rule.id}".`;
        warnings.push({ ruleId: rule.id, code: 'ASI06_HANDLER_OUTPUT_BLOCKED', reason: msg, message: msg });
        hookTrace.push({
          ruleId: rule.id,
          event: cleanEvent,
          action: effectiveAction,
          matched: true,
          outcome: 'bypass_rejected',
          reason: msg,
          durationMs: run.durationMs
        });
        continue;
      }

      let validPc = null;
      if (ret.postcondition !== undefined || effectiveAction === HOOK_ACTIONS.REQUIRE_POSTCONDITION) {
        const pcRes = validatePostcondition(ret.postcondition ?? rule.postcondition, {
          required: effectiveAction === HOOK_ACTIONS.REQUIRE_POSTCONDITION
        });
        if (!pcRes.valid) {
          this.telemetry.totalWarnings += 1;
          warnings.push({ ruleId: rule.id, code: pcRes.code, reason: pcRes.reason, message: pcRes.reason });
          hookTrace.push({
            ruleId: rule.id,
            event: cleanEvent,
            action: effectiveAction,
            matched: true,
            outcome: 'error',
            error: pcRes.reason,
            durationMs: run.durationMs
          });
          continue;
        }
        validPc = pcRes.value;
      }

      applyActionOutcome(
        rule.id,
        effectiveAction,
        { reason: retReason, tag: retTag, postcondition: validPc },
        run.durationMs
      );
    }

    // Final monotonic safety invariant assertion
    if (coreLock.locked) {
      allowed = false;
      if (!vetoedBy) {
        vetoedBy = coreLock.vetoedBy;
        vetoReason = coreLock.reason;
      }
    }

    this.telemetry.totalEvaluations += 1;
    this.telemetry.byEvent[cleanEvent] = (this.telemetry.byEvent[cleanEvent] || 0) + 1;
    if (!allowed) {
      this.telemetry.totalDenies += 1;
    }
    this.telemetry.lastEvaluatedAt = new Date().toISOString();

    return {
      event: cleanEvent,
      allowed,
      vetoedBy,
      vetoReason,
      warnings,
      annotations,
      enforcedPostcondition,
      tags: Array.from(tagSet),
      durationMs: Math.max(0, Date.now() - startedAt),
      hookTrace
    };
  }
}

module.exports = {
  HOOKS_FILENAME,
  HOOKS_SCHEMA_VERSION,
  HOOKS_SCHEMA_ID,
  HOOK_EVENTS,
  LIFECYCLE_EVENTS,
  HOOK_ACTIONS,
  ALLOWED_HOOK_ACTIONS,
  MAX_HOOK_TIMEOUT_MS,
  DEFAULT_HOOK_TIMEOUT_MS,
  MIN_HOOK_TIMEOUT_MS,
  MAX_RULES,
  MAX_PATTERN_LENGTH,
  MAX_MATCH_INPUT_LENGTH,
  FORBIDDEN_EXEC_KEYS,
  FORBIDDEN_BYPASS_KEYS,
  analyzeRegexSafety,
  validateSafePattern,
  validatePostcondition,
  validateAndCompileRule,
  detectHookSecurityViolation,
  checkCoreSafetyLocks,
  scrubSecrets,
  LifecycleHookEngine
};

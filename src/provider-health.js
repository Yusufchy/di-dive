'use strict';

/**
 * Shared multi-provider health registry & circuit breaker.
 * Tracks sanitized states only — NEVER stores API keys, tokens, or raw provider payloads.
 *
 * States:
 *   available | degraded | rate_limited | quota_blocked | auth_failed | network_unavailable | model_unavailable | recovering
 */

const DEFAULT_QUOLDOWN_MS = 15 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 60 * 1000;
const TRANSIENT_COOLDOWN_MS = 20 * 1000;
const MODEL_UNAVAILABLE_COOLDOWN_MS = 5 * 60 * 1000;
const AUTH_FAILED_COOLDOWN_MS = 10 * 60 * 1000;

const KNOWN_PROVIDERS = [
  'gemini_live',
  'gemini_rest',
  'openai_realtime',
  'openai_rest',
  'local_whisper',
  'antigravity_host',
  'browser_stt'
];

const registry = new Map();

function ensureEntry(name) {
  if (!registry.has(name)) {
    registry.set(name, {
      provider: name,
      state: 'available',
      blockedUntil: 0,
      lastErrorCode: null,
      lastErrorCategory: null,
      lastErrorSummary: '',
      lastSuccessAt: 0,
      lastFailureAt: 0,
      consecutiveFailures: 0,
      totalSuccesses: 0,
      totalFailures: 0
    });
  }
  return registry.get(name);
}

function classifyProviderError(reason, code = null) {
  const msg = String(reason?.message || reason || '');
  const numericCode = Number(code ?? reason?.code ?? reason?.status ?? 0) || 0;

  if (/spending cap|billing|RESOURCE_EXHAUSTED|resource (?:has been )?exhausted|check quota|quota exceeded|quota exhausted|insufficient_quota/i.test(msg)) {
    return { category: 'quota_blocked', state: 'quota_blocked', cooldownMs: DEFAULT_QUOLDOWN_MS, summary: 'Quota or billing spending cap exceeded.' };
  }
  if (numericCode === 401 || numericCode === 403 || /\b(?:401|403)\b|invalid api key|unauthorized|permission denied|authentication/i.test(msg)) {
    return { category: 'auth_failed', state: 'auth_failed', cooldownMs: AUTH_FAILED_COOLDOWN_MS, summary: 'Provider authentication failed.' };
  }
  if (numericCode === 429 || /\b429\b|rate.?limit|too many requests/i.test(msg)) {
    return { category: 'rate_limited', state: 'rate_limited', cooldownMs: RATE_LIMIT_COOLDOWN_MS, summary: 'Provider rate-limited.' };
  }
  if (numericCode === 404 || /model.?not.?found|unsupported model|model unavailable/i.test(msg)) {
    return { category: 'model_unavailable', state: 'model_unavailable', cooldownMs: MODEL_UNAVAILABLE_COOLDOWN_MS, summary: 'Configured model unavailable.' };
  }
  // Generic WS 1011 WITHOUT quota/billing words is degraded, NOT quota_blocked!
  if (numericCode === 1011 || /\bWS\s*1011\b/i.test(msg)) {
    return { category: 'internal_error', state: 'degraded', cooldownMs: TRANSIENT_COOLDOWN_MS, summary: 'Provider returned internal error (WS 1011).' };
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|timed?\s*out|network|fetch failed|disconnected/i.test(msg)) {
    return { category: 'network_unavailable', state: 'network_unavailable', cooldownMs: TRANSIENT_COOLDOWN_MS, summary: 'Provider network unreachable or timed out.' };
  }
  return { category: 'transient_error', state: 'degraded', cooldownMs: TRANSIENT_COOLDOWN_MS, summary: 'Provider returned a transient error.' };
}

function recordProviderSuccess(provider) {
  const entry = ensureEntry(provider);
  entry.state = 'available';
  entry.blockedUntil = 0;
  entry.consecutiveFailures = 0;
  entry.lastErrorCode = null;
  entry.lastErrorCategory = null;
  entry.lastErrorSummary = '';
  entry.lastSuccessAt = Date.now();
  entry.totalSuccesses += 1;
  return { ...entry };
}

function recordProviderError(provider, reason, { code = null, cooldownMs = null } = {}) {
  const entry = ensureEntry(provider);
  const info = classifyProviderError(reason, code);
  entry.lastErrorCode = code ?? reason?.code ?? reason?.status ?? null;
  entry.lastErrorCategory = info.category;
  entry.lastErrorSummary = info.summary;
  entry.lastFailureAt = Date.now();
  entry.consecutiveFailures += 1;
  entry.totalFailures += 1;
  // Require 2 consecutive transient/network blips before cooling down so a single socket glitch never locks out voice;
  // trip immediately for quota, billing, rate limit, auth, or missing-model errors.
  const immediateBlock = ['quota_blocked', 'rate_limited', 'auth_failed', 'model_unavailable'].includes(info.state);
  if (immediateBlock || cooldownMs !== null || entry.consecutiveFailures >= 2) {
    const wait = cooldownMs !== null ? Math.max(1000, Number(cooldownMs)) : info.cooldownMs;
    entry.state = info.state;
    entry.blockedUntil = Math.max(entry.blockedUntil, Date.now() + wait);
  } else {
    entry.state = info.state;
  }
  return { ...entry, isQuotaBlocked: info.state === 'quota_blocked' };
}

function getProviderState(provider) {
  const entry = ensureEntry(provider);
  const now = Date.now();
  if (entry.blockedUntil > 0 && now >= entry.blockedUntil && entry.state !== 'available') {
    entry.state = 'recovering';
  }
  return {
    provider: entry.provider,
    state: entry.state,
    available: entry.blockedUntil === 0 || now >= entry.blockedUntil,
    cooldownRemainingMs: entry.blockedUntil > now ? entry.blockedUntil - now : 0,
    lastErrorCode: entry.lastErrorCode,
    lastErrorCategory: entry.lastErrorCategory,
    lastErrorSummary: entry.lastErrorSummary,
    consecutiveFailures: entry.consecutiveFailures,
    totalSuccesses: entry.totalSuccesses,
    totalFailures: entry.totalFailures
  };
}

function isProviderAvailable(provider) {
  return getProviderState(provider).available;
}

function getAllProviderHealth() {
  const out = {};
  for (const name of KNOWN_PROVIDERS) {
    out[name] = getProviderState(name);
  }
  for (const name of registry.keys()) {
    if (!out[name]) out[name] = getProviderState(name);
  }
  return out;
}

function resetProviderHealth(provider = null) {
  if (provider) {
    registry.delete(provider);
    return;
  }
  registry.clear();
}

// Backward-compatible Gemini helpers used across existing modules and tests
function markGeminiApiQuotaBlocked(reason, cooldownMs = DEFAULT_QUOLDOWN_MS) {
  const info = classifyProviderError(reason);
  if (info.state !== 'quota_blocked' && info.state !== 'rate_limited') return false;
  const wait = info.state === 'quota_blocked' ? Math.max(1000, cooldownMs) : info.cooldownMs;
  recordProviderError('gemini_live', reason, { cooldownMs: wait });
  recordProviderError('gemini_rest', reason, { cooldownMs: wait });
  return true;
}

function isGeminiApiAvailable() {
  return isProviderAvailable('gemini_live') && isProviderAvailable('gemini_rest');
}

module.exports = {
  KNOWN_PROVIDERS,
  classifyProviderError,
  recordProviderSuccess,
  recordProviderError,
  getProviderState,
  isProviderAvailable,
  getAllProviderHealth,
  resetProviderHealth,
  markGeminiApiQuotaBlocked,
  isGeminiApiAvailable
};

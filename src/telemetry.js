/**
 * Privacy-First Local Telemetry Store for DI Drive (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Writes strictly locally inside `<stateDir>/telemetry/`:
 *   - `usage.jsonl`  : append-only, auto-rotated (10 MB) per-tool metrics (synchronous append for clean Windows teardown)
 *   - `summary.json` : compact rolling aggregates (P50/P95 latencies, UIA vs Vision efficiency, Chrome delegations, safety blocks, kill switches)
 *
 * Privacy invariants:
 *   - Never logs typed text, clipboard contents, screenshots, or API keys.
 *   - Scrubs Bearer tokens, JWTs, API keys, emails, and URL query strings from error text.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { redactSecrets } = require('./security');

const MAX_LOG_BYTES = 10 * 1024 * 1024;
const MAX_SUMMARY_ERRORS = 40;
const MAX_SUMMARY_STALLS = 25;
const SLOW_CALL_THRESHOLD_MS = 5000;

const UIA_TOOLS = new Set([
  'desktop_ui_tree',
  'desktop_find_elements',
  'desktop_invoke',
  'desktop_set_value'
]);

function scrubErrorText(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  s = redactSecrets(s);
  s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL_REDACTED]');
  s = s.replace(/(https?:\/\/[^\s?#]+)\?[^\s"']+/gi, '$1?[QUERY_REDACTED]');
  return s.slice(0, 260);
}

function classifyError(errMsg = '') {
  const s = String(errMsg || '');
  if (/Sensitive window|SENSITIVE_WINDOW/i.test(s)) return 'SENSITIVE_WINDOW_BLOCK';
  if (/PAUSED|kill_switch|human mouse takeover|HARD KILL SWITCH/i.test(s)) return 'PAUSED_OR_KILL_SWITCH';
  if (/confirmHighRisk|read_only|Autonomy mode|Dangerous application|High-risk hotkey|Safety Block/i.test(s)) {
    return 'SAFETY_BLOCK';
  }
  if (/\[VERSION_SKEW\]|version_mismatch/i.test(s)) return 'VERSION_SKEW';
  if (/\[AMBIGUOUS_TARGET\]/i.test(s)) return 'AMBIGUOUS_TARGET';
  if (/\[NON_IDEMPOTENT_UNCERTAIN\]/i.test(s)) return 'NON_IDEMPOTENT_UNCERTAIN';
  if (/\[LOOP_BREAKER\]/i.test(s)) return 'LOOP_BREAKER';
  if (/\[CAPTURE_STALE\]/i.test(s)) return 'CAPTURE_STALE';
  if (/\[TARGET_MISMATCH\]|\[TARGET_OCCLUDED\]/i.test(s)) return 'TARGET_MISMATCH';
  if (/\[TARGET_GONE\]|UIA ref not found|not found|No UIA element/i.test(s)) return 'TARGET_GONE';
  if (/\[NO_BACKGROUND_PATH\]|\[PHYSICAL_MOUSE_REQUIRED\]/i.test(s)) return 'NO_BACKGROUND_PATH';
  if (/POSTCONDITION_FAILED|PASTE_NOT_VERIFIED|NO_EFFECT/i.test(s)) return 'NO_EFFECT';
  if (/Foreground verification failed|WRONG_WINDOW/i.test(s)) return 'WRONG_WINDOW';
  if (/GEMINI_API_KEY/i.test(s)) return 'MISSING_API_KEY';
  if (/timed out|timeout/i.test(s)) return 'TIMEOUT';
  if (/Native|spawn|exited|EPIPE/i.test(s)) return 'NATIVE_BRIDGE_ERROR';
  return 'RUNTIME_ERROR';
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.floor((p / 100) * sortedNums.length));
  return sortedNums[idx];
}

class LocalTelemetry {
  constructor({ stateDir, serviceName = 'di-dive', version = '0.1.0' } = {}) {
    this.dir = path.join(stateDir, 'telemetry');
    this.logFile = path.join(this.dir, 'usage.jsonl');
    this.summaryFile = path.join(this.dir, 'summary.json');
    this.serviceName = serviceName;
    this.version = version;
    this.stats = {
      updatedAt: null,
      serviceName,
      version,
      totalCalls: 0,
      totalErrors: 0,
      slowCallsTotal: 0,
      uiaCalls: 0,
      visionCalls: 0,
      chromeDelegations: 0,
      safetyBlocks: 0,
      killSwitchCount: 0,
      recentMs: [],
      byTool: {},
      byErrorCode: {},
      recentErrors: [],
      recentStalls: []
    };
    this._dirty = false;
    this._flushTimer = null;
    this._loadSummary();
  }

  _ensureDir() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch (_e) {}
  }

  _loadSummary() {
    try {
      if (fs.existsSync(this.summaryFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.summaryFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.stats = {
            ...this.stats,
            ...parsed,
            serviceName: this.serviceName,
            version: this.version
          };
        }
      }
    } catch (_e) {}
  }

  _rotateIfNeeded() {
    try {
      if (fs.existsSync(this.logFile) && fs.statSync(this.logFile).size >= MAX_LOG_BYTES) {
        const rotated = path.join(this.dir, `usage-${Date.now()}.jsonl`);
        fs.renameSync(this.logFile, rotated);
      }
    } catch (_e) {}
  }

  recordKillSwitch(reason = 'unknown') {
    const ts = new Date().toISOString();
    this.stats.updatedAt = ts;
    this.stats.killSwitchCount = (this.stats.killSwitchCount || 0) + 1;
    try {
      this._ensureDir();
      const entry = {
        ts,
        v: this.version,
        event: 'kill_switch',
        reason: scrubErrorText(reason)
      };
      fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (_e) {}
    this._scheduleFlush();
  }

  recordSafetyBlock(reason = 'blocked', tool = null) {
    const ts = new Date().toISOString();
    this.stats.updatedAt = ts;
    this.stats.safetyBlocks = (this.stats.safetyBlocks || 0) + 1;
    const cleanReason = scrubErrorText(reason);
    try {
      this._ensureDir();
      const entry = {
        ts,
        v: this.version,
        event: 'safety_block',
        ...(tool ? { tool } : {}),
        reason: cleanReason
      };
      fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (_e) {}
    this._scheduleFlush();
  }

  record({ tool, ok, durationMs = 0, result = null, error = null, clientId = null } = {}) {
    if (!tool || tool.startsWith('_hub_')) return;
    try {
      this._ensureDir();
      this._rotateIfNeeded();

      const ts = new Date().toISOString();
      const errMsg = ok ? null : scrubErrorText(error?.message || error || 'Unknown error');
      const errorCode = ok ? null : classifyError(errMsg);
      const dur = Math.max(0, Math.round(Number(durationMs) || 0));
      const isSlow = dur >= SLOW_CALL_THRESHOLD_MS;

      const entry = {
        ts,
        v: this.version,
        tool,
        ok: Boolean(ok),
        durationMs: dur,
        ...(isSlow ? { slow: true } : {}),
        ...(errorCode ? { errorCode, error: errMsg } : {}),
        ...(result?.pattern ? { pattern: result.pattern } : {}),
        ...(result?.model ? { model: result.model } : {}),
        ...(clientId ? { client: String(clientId).slice(0, 24) } : {})
      };

      fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`, 'utf8');

      this.stats.updatedAt = ts;
      this.stats.totalCalls += 1;
      if (!ok) this.stats.totalErrors += 1;
      if (isSlow) this.stats.slowCallsTotal = (this.stats.slowCallsTotal || 0) + 1;
      this.stats.recentMs = [...(this.stats.recentMs || []).slice(-199), dur];

      if (UIA_TOOLS.has(tool)) {
        this.stats.uiaCalls = (this.stats.uiaCalls || 0) + 1;
      }
      if (tool === 'desktop_vision_locate') {
        this.stats.visionCalls = (this.stats.visionCalls || 0) + 1;
      }
      if (tool === 'desktop_browser_handoff' && ok && (result?.recommendedHub || result?.onlineCount > 0)) {
        this.stats.chromeDelegations = (this.stats.chromeDelegations || 0) + 1;
      }
      if (!ok && (errorCode === 'SAFETY_BLOCK' || errorCode === 'SENSITIVE_WINDOW_BLOCK')) {
        this.stats.safetyBlocks = (this.stats.safetyBlocks || 0) + 1;
      }

      const tStat = this.stats.byTool[tool] || {
        calls: 0,
        errors: 0,
        slowCalls: 0,
        totalMs: 0,
        maxMs: 0,
        recentMs: []
      };
      tStat.calls += 1;
      if (!ok) tStat.errors += 1;
      if (isSlow) tStat.slowCalls = (tStat.slowCalls || 0) + 1;
      tStat.totalMs += dur;
      if (dur > tStat.maxMs) tStat.maxMs = dur;
      tStat.recentMs = [...(tStat.recentMs || []).slice(-49), dur];
      this.stats.byTool[tool] = tStat;

      if (isSlow) {
        this.stats.recentStalls = [
          { ts, v: this.version, tool, durationMs: dur, ok: Boolean(ok) },
          ...(this.stats.recentStalls || [])
        ].slice(0, MAX_SUMMARY_STALLS);
      }

      if (!ok && errorCode) {
        this.stats.byErrorCode[errorCode] = (this.stats.byErrorCode[errorCode] || 0) + 1;
        this.stats.recentErrors = [
          { ts, v: this.version, tool, errorCode, error: errMsg, durationMs: dur },
          ...(this.stats.recentErrors || [])
        ].slice(0, MAX_SUMMARY_ERRORS);
      }

      this._scheduleFlush();
    } catch (_e) {}
  }

  _scheduleFlush() {
    this._dirty = true;
    if (this._flushTimer) return;
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null;
      this.flushSync();
    }, 2000);
    this._flushTimer.unref?.();
  }

  flushSync() {
    if (this._flushTimer) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
    if (!this._dirty) return;
    this._dirty = false;
    try {
      this._ensureDir();
      const tmp = `${this.summaryFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(this.stats, null, 2), 'utf8');
      fs.renameSync(tmp, this.summaryFile);
    } catch (_e) {}
  }

  close() {
    this.flushSync();
  }

  getLearningsSnapshot() {
    const allSorted = [...(this.stats.recentMs || [])].sort((a, b) => a - b);
    const toolMetrics = Object.entries(this.stats.byTool || {})
      .map(([name, s]) => {
        const sorted = [...(s.recentMs || [])].sort((a, b) => a - b);
        return {
          tool: name,
          calls: s.calls,
          errors: s.errors,
          slowCalls: s.slowCalls || 0,
          errorRatePct: s.calls ? Math.round((s.errors / s.calls) * 1000) / 10 : 0,
          avgMs: s.calls ? Math.round(s.totalMs / s.calls) : 0,
          p50Ms: percentile(sorted, 50),
          p95Ms: percentile(sorted, 95),
          maxMs: s.maxMs || 0
        };
      })
      .sort((a, b) => b.calls - a.calls);

    const uiaCalls = this.stats.uiaCalls || 0;
    const visionCalls = this.stats.visionCalls || 0;
    const perceptionTotal = uiaCalls + visionCalls;
    const uiaEfficiencyPct =
      perceptionTotal > 0 ? Math.round((uiaCalls / perceptionTotal) * 1000) / 10 : 100;

    return {
      serviceName: this.serviceName,
      version: this.version,
      updatedAt: this.stats.updatedAt,
      totalCalls: this.stats.totalCalls,
      totalErrors: this.stats.totalErrors,
      slowCallsTotal: this.stats.slowCallsTotal || 0,
      overallSuccessRatePct: this.stats.totalCalls
        ? Math.round(((this.stats.totalCalls - this.stats.totalErrors) / this.stats.totalCalls) * 1000) / 10
        : 100,
      p50Ms: percentile(allSorted, 50),
      p95Ms: percentile(allSorted, 95),
      uiaCalls,
      visionCalls,
      uiaEfficiencyPct,
      chromeDelegations: this.stats.chromeDelegations || 0,
      safetyBlocks: this.stats.safetyBlocks || 0,
      killSwitchCount: this.stats.killSwitchCount || 0,
      errorHotspots: this.stats.byErrorCode || {},
      slowestTools: [...toolMetrics].sort((a, b) => b.p95Ms - a.p95Ms).slice(0, 10),
      mostErrorProneTools: toolMetrics.filter((t) => t.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 10),
      topTools: toolMetrics.slice(0, 15),
      recentErrors: (this.stats.recentErrors || []).slice(0, 15),
      recentStalls: (this.stats.recentStalls || []).slice(0, 15),
      telemetryDir: this.dir
    };
  }
}

module.exports = {
  LocalTelemetry,
  DiDriveTelemetry: LocalTelemetry,
  SLOW_CALL_THRESHOLD_MS,
  scrubErrorText,
  classifyError,
  percentile
};

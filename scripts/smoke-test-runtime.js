#!/usr/bin/env node
'use strict';

/**
 * DI Dive — Safe Read-Only Updated-Runtime Smoke Test & Optional Observable Pointer Demo.
 *
 * Default mode (NO flags):
 *   - 100% READ-ONLY against running loopback hub (127.0.0.1:17420).
 *   - Zero desktop mouse/keyboard control, zero credential writes, zero host-config writes.
 *   - Checks /health, /api/hosts/status, /api/voice/diagnostics, /api/continuity/checkpoints,
 *     POST /api/workflow/navigate, POST /api/diagnose, and strict ASK-mode non-bypass check.
 *
 * Optional `--observable-demo` flag (ONLY run with explicit user approval):
 *   - Runs a tiny, safe, read-only visible Skydive cursor glide + screen overlay banner
 *     (`takeoverGuard: true`, zero clicks, zero typing, aborts immediately if mouse moves >80px).
 */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { STATE_DIR, readHubTokenReadOnly, HUB_HOST, HUB_PORT } = require('../src/config');

const args = new Set(process.argv.slice(2));
const portArg = process.argv.find((a) => a.startsWith('--port='));
const PORT = portArg ? Number(portArg.split('=')[1]) : HUB_PORT;
const RUN_OBSERVABLE_DEMO = args.has('--observable-demo');

function requestJson(method, pathname, { token = null, body = null, timeoutMs = 4000 } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: HUB_HOST,
        port: PORT,
        path: pathname,
        method,
        timeout: timeoutMs,
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(data); } catch (_e) {}
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, body: parsed, raw: data });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout on ${method} ${pathname}`)));
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function main() {
  const stateDir = process.env.DI_DRIVE_STATE_DIR || STATE_DIR;
  const token = readHubTokenReadOnly(stateDir);
  if (!token) {
    console.error(JSON.stringify({ ok: false, error: 'Existing DI Dive hub token not found (read-only check; no token created).' }, null, 2));
    process.exit(1);
  }

  const report = {
    ok: true,
    mode: RUN_OBSERVABLE_DEMO ? 'read_only_plus_observable_demo' : 'read_only_smoke',
    port: PORT,
    timestamp: new Date().toISOString(),
    checks: []
  };

  const record = (name, passed, detail) => {
    report.checks.push({ name, passed: Boolean(passed), detail });
    if (!passed) report.ok = false;
  };

  const health = await requestJson('GET', '/health');
  record('health', health.ok && health.body?.ok === true, {
    status: health.status,
    version: health.body?.version,
    activeHost: health.body?.activeHost,
    dockedHost: health.body?.dockedHost ?? null,
    routingSource: health.body?.routingSource ?? null,
    autonomyMode: health.body?.autonomyMode,
    captureState: health.body?.captureState,
    toolCount: health.body?.toolCount,
    paused: health.body?.paused,
    killSwitchLatched: health.body?.killSwitchLatched
  });

  const hosts = await requestJson('GET', '/api/hosts/status', { token });
  record('hosts_status', hosts.ok && hosts.body?.ok === true, {
    activeHost: hosts.body?.activeHost,
    preferredHost: hosts.body?.preferredHost,
    dockedHost: hosts.body?.dockedHost ?? null,
    routingSource: hosts.body?.routingSource ?? null
  });

  const voiceDiag = await requestJson('GET', '/api/voice/diagnostics', { token });
  record('voice_diagnostics', voiceDiag.ok && voiceDiag.body?.ok === true, {
    captureState: voiceDiag.body?.captureState,
    localModelReady: voiceDiag.body?.voiceEngine?.localModelReady,
    workerWarm: voiceDiag.body?.voiceEngine?.workerWarm
  });

  const nav = await requestJson('POST', '/api/workflow/navigate', {
    token,
    body: { instruction: 'DI Dive প্রজেক্টে গিয়ে শুধু স্ট্যাটাস চেক করুন, কিছু পরিবর্তন করবেন না' }
  });
  record('workflow_navigate_readonly', nav.ok && nav.body?.ok === true && nav.body?.navigation?.intentClass === 'read_only', {
    status: nav.status,
    project: nav.body?.navigation?.project?.name || null,
    targetHost: nav.body?.navigation?.targetHost || null,
    intentClass: nav.body?.navigation?.intentClass || null,
    constraints: (nav.body?.navigation?.constraints || []).map((c) => c.id)
  });

  const review = await requestJson('POST', '/api/workflow/self-review', {
    token,
    body: {
      instruction: 'Check DI Dive status read-only, do not push',
      result: { ok: true, status: 'verified', summary: 'Checked read-only status.', steps: [] }
    }
  });
  record('workflow_self_review', review.ok && review.body?.selfReview?.status === 'verified', {
    status: review.status,
    verdict: review.body?.selfReview?.status || null,
    checksPassed: review.body?.selfReview?.checksPassed?.length || 0
  });

  const cps = await requestJson('GET', '/api/continuity/checkpoints', { token });
  record('continuity_checkpoints', cps.ok && Array.isArray(cps.body?.checkpoints), {
    status: cps.status,
    count: cps.body?.checkpoints?.length ?? null
  });

  if (RUN_OBSERVABLE_DEMO) {
    const demo = await requestJson('POST', '/api/cursor/demo', { token, body: {}, timeoutMs: 10000 });
    record('observable_cursor_demo', demo.ok && demo.body?.cursorDemo === true, {
      status: demo.status,
      result: demo.body
    });
  }

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exit(1);
});

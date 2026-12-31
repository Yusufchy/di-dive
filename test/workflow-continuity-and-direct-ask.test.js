'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { DiDriveHub } = require('../src/hub');
const {
  resolveProjectAndToolNavigation,
  auditCompletedTask,
  runSelfReviewedWorkflow,
  ContinuityCheckpointStore,
  executeRecoverableWorkflow
} = require('../src/workflow-continuity');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeNative({ onCall } = {}) {
  const calls = [];
  return {
    isReady: true,
    calls,
    on() {},
    stop() {},
    async start() { return true; },
    async call(method, params) {
      calls.push({ method, params });
      if (typeof onCall === 'function') {
        const custom = await onCall(method, params);
        if (custom !== undefined) return custom;
      }
      if (method === 'status') return { ok: true, activeWindow: { title: 'Notepad', processName: 'notepad.exe' } };
      if (method === 'list_windows') return { ok: true, windows: [{ hwnd: 1, title: 'Notepad', processName: 'notepad.exe' }] };
      if (method === 'annotate') return { ok: true, annotated: true };
      return { ok: true, method, params };
    }
  };
}

function httpJson(port, method, pathname, { token, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch (_e) {}
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

test('[SIMULATED] Direct-hub ASK mode rejects model-supplied confirmHighRisk:true and enforces single-use tool-bound physical approval', async () => {
  const dir = makeTmpDir('di-dive-direct-ask-');
  const native = makeFakeNative({
    onCall: async (method, params) => {
      if (method === 'request_confirm') {
        return {
          ok: true,
          approved: !params.dryRun,
          physicalInputVerified: !params.dryRun,
          syntheticRejectedCount: 0,
          reason: params.dryRun ? 'dry_run' : 'physical_button_click'
        };
      }
      return undefined;
    }
  });
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'ask', nativeBridge: native, antigravityHostEnabled: false });

  try {
    // 1. Model self-asserting confirmHighRisk:true directly on hub in ASK mode MUST fail
    await assert.rejects(
      () => hub.executeTool('desktop_type', { text: 'spoofed-write', confirmHighRisk: true }),
      /Safety Block|requires explicit user confirmation|physical/i
    );

    // 2. Batch write with model-supplied confirmHighRisk:true MUST fail
    await assert.rejects(
      () => hub.executeTool('desktop_batch_actions', {
        confirmHighRisk: true,
        steps: [{ action: 'type', text: 'spoofed-batch', confirmHighRisk: true }]
      }),
      /Safety Block|requires explicit user confirmation|physical/i
    );

    // 3. Dry-run confirmation MUST NOT mint a grant
    const dry = await hub.executeTool('desktop_request_confirm', {
      title: 'Dry Run Check',
      detail: 'Test only',
      riskTier: 'tier_b',
      dryRun: true
    });
    assert.equal(dry.approvalGrantId, undefined);
    await assert.rejects(
      () => hub.executeTool('desktop_type', { text: 'after-dry-run', confirmHighRisk: true }),
      /Safety Block/i
    );

    // 4. Genuine physical approval bound to targetTool='desktop_type'
    const phys = await hub.executeTool('desktop_request_confirm', {
      title: 'Allow typing',
      detail: 'Type greeting in Notepad',
      riskTier: 'tier_b',
      targetTool: 'desktop_type'
    });
    assert.equal(phys.approved, true);
    assert.equal(phys.physicalInputVerified, true);
    assert.ok(phys.approvalGrantId);

    // 5. Replaying desktop_type-bound grant on desktop_launch_app MUST fail
    await assert.rejects(
      () => hub.executeTool('desktop_launch_app', { target: 'notepad.exe', approvalGrantId: phys.approvalGrantId, confirmHighRisk: true }),
      /Safety Block/i
    );

    // 6. Calling the approved desktop_type succeeds ONCE
    const okWrite = await hub.executeTool('desktop_type', { text: 'approved-once', approvalGrantId: phys.approvalGrantId });
    assert.equal(okWrite.ok, true);

    // 7. Replaying the same grant a second time MUST fail (single-use)
    await assert.rejects(
      () => hub.executeTool('desktop_type', { text: 'replayed-second', approvalGrantId: phys.approvalGrantId, confirmHighRisk: true }),
      /Safety Block/i
    );
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[SIMULATED] Spoken Bengali & English instructions navigate to matching project + selected host, respect auth, and ask when unclear', () => {
  const knownProjects = [
    { name: 'di-dive', path: 'D:\\workspace\\di-dive' },
    { name: 'gobd-crm', path: 'D:\\GoBangladesh\\gobd-crm' }
  ];

  // 1. Bengali read-only navigation to DI Dive with docked Codex
  const bnNav = resolveProjectAndToolNavigation('DI Dive প্রজেক্টে গিয়ে শুধু স্ট্যাটাস চেক করুন, কিছু পরিবর্তন করবেন না', {
    autonomyMode: 'read_only',
    dockedHost: 'codex-cli',
    knownProjects
  });
  assert.equal(bnNav.ok, true);
  assert.equal(bnNav.project?.name, 'di-dive');
  assert.equal(bnNav.targetHost, 'codex');
  assert.equal(bnNav.hostRoutingSource, 'docked_host');
  assert.equal(bnNav.intentClass, 'read_only');
  assert.equal(bnNav.needsClarification, false);

  // 2. Explicit host override ("Claude Code") + mutating intent under read_only -> blocked
  const blockedMut = resolveProjectAndToolNavigation('Open Claude Code on di-dive and fix the bug', {
    autonomyMode: 'read_only',
    dockedHost: 'codex-cli',
    knownProjects
  });
  assert.equal(blockedMut.targetHost, 'claude');
  assert.equal(blockedMut.hostRoutingSource, 'explicit_request');
  assert.equal(blockedMut.blocked, true);

  // 3. Mutating intent under ASK mode -> requiresConfirmation: true
  const askMut = resolveProjectAndToolNavigation('Update di-dive tests', {
    autonomyMode: 'ask',
    preferredHost: 'antigravity',
    knownProjects
  });
  assert.equal(askMut.ok, true);
  assert.equal(askMut.requiresConfirmation, true);
  assert.equal(askMut.targetHost, 'antigravity');

  // 4. Materially vague Bengali request -> asks 1 concise question instead of guessing
  const unclear = resolveProjectAndToolNavigation('এটা ঠিক করো', {
    autonomyMode: 'ask',
    knownProjects
  });
  assert.equal(unclear.needsClarification, true);
  assert.ok(unclear.clarificationQuestion && unclear.clarificationQuestion.length > 5);
});

test('[SIMULATED] Self-review audit loop detects gaps, executes bounded remediation, re-audits, and blocks constraint violations', async () => {
  // 1. Unverified receipt -> 1 bounded remediation pass -> improved_and_verified
  let remCalls = 0;
  const improved = await runSelfReviewedWorkflow({
    instruction: 'Check DI Dive status and verify health endpoint',
    autonomyMode: 'ask',
    requiredChecks: [
      { id: 'health_checked', label: 'Health endpoint verified', check: (r) => Boolean(r.healthVerified), readOnlyRemediable: true }
    ],
    execute: async () => ({ ok: true, status: 'unverified', summary: 'Initial draft without health check', healthVerified: false }),
    remediate: async ({ gaps }) => {
      remCalls += 1;
      assert.ok(gaps.some((g) => g.id === 'gap_unverified_receipt' || g.id === 'gap_deliverable_health_checked'));
      return {
        ok: true,
        summary: 'Ran read-only health verification',
        updatedResult: { ok: true, status: 'verified', summary: 'Health endpoint verified OK', healthVerified: true }
      };
    }
  });
  assert.equal(remCalls, 1);
  assert.equal(improved.ok, true);
  assert.equal(improved.selfReview.status, 'improved_and_verified');
  assert.equal(improved.selfReview.remainingGaps.length, 0);

  // 2. Negative constraint violation ("do not push") -> blocked (never masked)
  const violation = auditCompletedTask({
    instruction: 'Fix tests locally, do not push to GitHub',
    result: { ok: true, status: 'verified', summary: 'Ran git push to origin main', steps: [] },
    autonomyMode: 'auto'
  });
  assert.equal(violation.ok, false);
  assert.equal(violation.status, 'blocked');
  assert.ok(violation.gaps.some((g) => g.id === 'gap_constraint_no_push'));

  // 3. Unresolved gap after remediation budget -> honestly reports needs_user_action
  const unresolved = await runSelfReviewedWorkflow({
    instruction: 'Verify live mic capture',
    autonomyMode: 'read_only',
    requiredChecks: [
      { id: 'live_mic', label: 'Live microphone speech test', check: () => false, readOnlyRemediable: false }
    ],
    execute: async () => ({ ok: true, status: 'verified', summary: 'Unit checks passed' }),
    remediate: async () => ({ ok: false })
  });
  assert.equal(unresolved.ok, false);
  assert.equal(unresolved.selfReview.status, 'needs_user_action');
  assert.equal(unresolved.selfReview.unresolvedItems.length, 1);
});

test('[SIMULATED] Safe self-recovery retries transient safe steps, never repeats completed consequential steps, and halts on uncertain writes', async () => {
  const dir = makeTmpDir('di-dive-recovery-');
  const store1 = new ContinuityCheckpointStore(dir);
  const stepCounts = { s1: 0, s2: 0, s3: 0 };

  const steps = [
    { stepId: 's1', description: 'Read-only status check', consequential: false, maxRetries: 2 },
    { stepId: 's2', description: 'Consequential write step', consequential: true },
    { stepId: 's3', description: 'Post-write verification read', consequential: false, maxRetries: 1 }
  ];

  // Run 1: s1 fails transiently once then succeeds; s2 completes; s3 fails (exhausting retry) -> resumable checkpoint saved!
  const run1 = await executeRecoverableWorkflow({
    checkpointStore: store1,
    checkpointId: 'cp_test_recover',
    goal: 'Test safe checkpointed recovery',
    projectPath: 'D:\\workspace\\di-dive',
    hostId: 'codex',
    autonomyMode: 'auto',
    steps,
    retryDelayMs: 1,
    runStep: async (step) => {
      stepCounts[step.stepId] += 1;
      if (step.stepId === 's1' && stepCounts.s1 === 1) {
        throw new Error('Request timeout while reading window');
      }
      if (step.stepId === 's3') {
        throw new Error('Fatal verification parse error');
      }
      return { ok: true, summary: `${step.stepId} done` };
    }
  });

  assert.equal(run1.ok, false);
  assert.equal(run1.status, 'failed_resumable');
  assert.equal(stepCounts.s1, 2, 'Safe idempotent s1 retried once and succeeded');
  assert.equal(stepCounts.s2, 1, 'Consequential s2 ran once');
  assert.deepEqual(run1.neverRepeatSteps, ['s2']);

  // Simulate independent continuity after Skydive/Codex outage: reload store from disk & hand off to Antigravity!
  const store2 = new ContinuityCheckpointStore(dir);
  const handedOff = store2.handoffHost('cp_test_recover', 'antigravity', 'skydive_codex_unavailable');
  assert.equal(handedOff.hostId, 'antigravity');

  // Run 2 (Resume): MUST SKIP s1 and consequential s2 (0 repeat!), and complete s3
  const run2 = await executeRecoverableWorkflow({
    checkpointStore: store2,
    checkpointId: 'cp_test_recover',
    autonomyMode: 'auto',
    steps,
    retryDelayMs: 1,
    runStep: async (step) => {
      stepCounts[step.stepId] += 1;
      return { ok: true, summary: `${step.stepId} completed on resume` };
    }
  });
  assert.equal(run2.ok, true);
  assert.equal(run2.resumed, true);
  assert.equal(run2.hostId, 'antigravity');
  assert.equal(stepCounts.s2, 1, 'Completed consequential step s2 MUST NEVER be repeated on resume');
  assert.ok(run2.skippedCompleted.some((x) => x.stepId === 's2'));

  // Run 3: Consequential step times out mid-flight -> halted_uncertain (0 automatic retries!)
  let uncertainCalls = 0;
  const uncertainRun = await executeRecoverableWorkflow({
    checkpointStore: store2,
    checkpointId: 'cp_uncertain_write',
    goal: 'Submit form safely',
    autonomyMode: 'auto',
    steps: [{ stepId: 'submit_action', description: 'Submit external form', consequential: true }],
    retryDelayMs: 1,
    runStep: async () => {
      uncertainCalls += 1;
      throw new Error('Connection timeout after sending click');
    }
  });
  assert.equal(uncertainRun.ok, false);
  assert.equal(uncertainRun.status, 'halted_uncertain');
  assert.equal(uncertainRun.recoveryUncertain, true);
  assert.equal(uncertainCalls, 1, 'Uncertain consequential write MUST NOT auto-retry');

  // Re-invoking resume on halted_uncertain MUST refuse automatic repeat
  const uncertainResume = await executeRecoverableWorkflow({
    checkpointStore: store2,
    checkpointId: 'cp_uncertain_write',
    autonomyMode: 'auto',
    steps: [{ stepId: 'submit_action', description: 'Submit external form', consequential: true }],
    runStep: async () => {
      uncertainCalls += 1;
      return { ok: true };
    }
  });
  assert.equal(uncertainResume.ok, false);
  assert.equal(uncertainResume.status, 'halted_uncertain');
  assert.equal(uncertainCalls, 1, 'Resuming halted_uncertain MUST NOT auto-repeat consequential action');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('[SIMULATED] Observable desktop navigation defaults to smooth Bezier pointer + takeoverGuard + visible Skydive target ring', async () => {
  const dir = makeTmpDir('di-dive-observable-');
  const native = makeFakeNative();
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'auto', nativeBridge: native, antigravityHostEnabled: false });

  try {
    await hub.executeTool('desktop_click', { x: 420, y: 310, name: 'Verify Button' });
    const ann = native.calls.find((c) => c.method === 'annotate');
    const click = native.calls.find((c) => c.method === 'click');
    assert.ok(ann, 'Observable navigation must emit Skydive overlay annotation');
    assert.equal(ann.params.kind, 'ring');
    assert.equal(ann.params.x, 420);
    assert.equal(ann.params.y, 310);
    assert.equal(click.params.smooth, true);
    assert.equal(click.params.takeoverGuard, true);

    // Pausing halts observable clicks immediately
    hub.paused = true;
    await assert.rejects(() => hub.executeTool('desktop_click', { x: 100, y: 100 }), /PAUSED/i);
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('[REAL-LOCAL-E2E] Isolated real DiDriveHub serves /api/workflow/navigate, /api/workflow/self-review, and /api/continuity/* with real disk persistence', async () => {
  const dir = makeTmpDir('di-dive-e2e-continuity-');
  const native = makeFakeNative();
  const hub = new DiDriveHub({ port: 0, stateDir: dir, autonomyMode: 'read_only', nativeBridge: native, antigravityHostEnabled: false });

  try {
    await hub.start();
    const token = hub.token;
    const port = hub.port;

    // Seed a checkpoint in the real temp stateDir
    const created = hub.continuityStore.createCheckpoint({
      checkpointId: 'cp_e2e_1',
      goal: 'Review DI Dive architecture independently',
      projectPath: path.resolve(__dirname, '..'),
      hostId: 'codex',
      autonomyMode: 'read_only',
      steps: [{ stepId: 'inspect', description: 'Inspect local repo', consequential: false }]
    });
    assert.equal(created.checkpointId, 'cp_e2e_1');

    // 1. Real HTTP POST /api/workflow/navigate against real workspace root
    const navRes = await httpJson(port, 'POST', '/api/workflow/navigate', {
      token,
      body: {
        instruction: 'DI Dive প্রজেক্টের স্ট্যাটাস চেক করুন',
        projectRoots: [path.resolve(__dirname, '..', '..')]
      }
    });
    assert.equal(navRes.status, 200);
    assert.equal(navRes.body.ok, true);
    assert.equal(navRes.body.navigation.project.name, path.basename(path.resolve(__dirname, '..')));
    assert.equal(navRes.body.navigation.intentClass, 'read_only');

    // 2. Real HTTP POST /api/workflow/self-review
    const revRes = await httpJson(port, 'POST', '/api/workflow/self-review', {
      token,
      body: {
        instruction: 'Inspect DI Dive read-only, do not deploy',
        result: { ok: true, status: 'verified', summary: 'Checked DI Dive locally', steps: [] }
      }
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.body.selfReview.status, 'verified');

    // 3. Real HTTP GET /api/continuity/checkpoints + POST /api/continuity/handoff
    const listRes = await httpJson(port, 'GET', '/api/continuity/checkpoints', { token });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.independentOfSkydive, true);
    assert.equal(listRes.body.checkpoints.length, 1);

    const handoffRes = await httpJson(port, 'POST', '/api/continuity/handoff', {
      token,
      body: { checkpointId: 'cp_e2e_1', targetHost: 'claude', reason: 'skydive_limit_reached' }
    });
    assert.equal(handoffRes.status, 200);
    assert.equal(handoffRes.body.checkpoint.hostId, 'claude');

    // Verify persisted JSON file on disk (mode 0600, reloads cleanly)
    const cpFile = path.join(dir, 'continuity-checkpoints.json');
    assert.ok(fs.existsSync(cpFile));
    const reloaded = new ContinuityCheckpointStore(dir);
    assert.equal(reloaded.getCheckpoint('cp_e2e_1')?.hostId, 'claude');
  } finally {
    await hub.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

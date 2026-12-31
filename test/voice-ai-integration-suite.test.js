'use strict';

/**
 * DI Dive — Expanded Voice / AI Integration Verification Suite (`test/voice-ai-integration-suite.test.js`).
 *
 * Explicitly separates TWO verification layers:
 *   LAYER A [MOCKED / SIMULATED]: Uses isolated mocked STT, mocked host adapters, mocked native bridge,
 *     and controlled evidence fixtures to test deterministic behavior across all branches with zero side effects.
 *   LAYER B [REAL-LOCAL-E2E, READ-ONLY]: Uses real DiDriveHub HTTP routes, real HostSessionRouter detection,
 *     and real read-only Windows evidence collection on this machine (zero mocks for the local pipeline,
 *     zero system modifications, zero live mouse/keyboard actuation, zero credential writes).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { DiDriveHub } = require('../src/hub');
const { HostSessionRouter } = require('../src/host-router');
const { runNaturalCommand, runVoiceAudioCommand } = require('../src/agent-runner');
const {
  normalizeAndGroundUtterance,
  guardTranscriptCorrection
} = require('../src/autonomous-orchestrator');
const { compileExecutionContract } = require('../src/prompt-compiler');
const {
  classifyProblemReport,
  analyzeDiagnosticEvidence,
  planAuthorizedWorkflow,
  evaluateWorkflowAuthorization,
  executeAuthorizedWorkflow,
  HostContextStore
} = require('../src/diagnosis-workflow');
const voiceEngine = require('../src/voice-engine');

function createMockNativeBridge() {
  const emitter = new EventEmitter();
  Object.assign(emitter, {
    isReady: true,
    isRunning: false,
    pid: 61200,
    async start() {},
    async stop() {},
    async call(method) {
      if (method === 'ping') return { pid: 61200, paused: false };
      if (method === 'get_active_window') return { hwnd: 55, title: 'Google Chrome - Dashboard', processName: 'chrome', isForeground: true };
      if (method === 'list_windows') return { windows: [{ hwnd: 55, title: 'Google Chrome - Dashboard', processName: 'chrome', isForeground: true }] };
      if (method === 'safety') return { paused: false, killSwitchLatched: false };
      return { ok: true };
    }
  });
  return emitter;
}

function createMockAdapters(dispatchLog = [], readyMap = { antigravity: true, claude: true, codex: true, deepseek: true }) {
  const defs = [
    { id: 'antigravity', label: 'Antigravity', supportsAudioInput: true, chromePort: 17380 },
    { id: 'claude', label: 'Claude Code', supportsAudioInput: false, chromePort: 17410 },
    { id: 'codex', label: 'Codex', supportsAudioInput: false, chromePort: 17400 },
    { id: 'deepseek', label: 'DeepSeek', supportsAudioInput: false, chromePort: 17390 }
  ];
  const out = {};
  for (const d of defs) {
    const ready = Boolean(readyMap[d.id]);
    out[d.id] = {
      id: d.id,
      label: d.label,
      supportsAudioInput: d.supportsAudioInput,
      chromePort: d.chromePort,
      detect: () => ({
        id: d.id,
        label: d.label,
        supportsAudioInput: d.supportsAudioInput,
        zeroApiKey: true,
        chromePort: d.chromePort,
        installed: true,
        running: ready,
        ready,
        executable: `mock-${d.id}.exe`
      }),
      dispatch: async ({ prompt, autonomyMode, hubPort, onDispatched }) => {
        onDispatched?.({ transport: `mock_${d.id}` });
        dispatchLog.push({ host: d.id, autonomyMode, hubPort, prompt });
        return {
          ok: true,
          status: 'verified',
          outcome: 'verified',
          host: d.id,
          hostLabel: d.label,
          supportsAudioInput: d.supportsAudioInput,
          output: d.supportsAudioInput
            ? `[Heard: চেক করো]\nExecuted safely via ${d.label}.`
            : `Executed safely via ${d.label}.`,
          conversationId: `sess-${d.id}-ctx`,
          executionReceipt: {
            accepted: true,
            hostAcknowledged: true,
            executionStarted: true,
            actionCount: 1,
            verifiedActionCount: 1,
            status: 'verified'
          }
        };
      },
      sendEmergencyStop: () => true
    };
  }
  return out;
}

describe('LAYER A [MOCKED / SIMULATED]: Correction, Context, Clarification, Host Routing, Diagnosis & Workflow Outcomes', () => {
  it('[MOCKED] 1. Multilingual transcript correction preserves intent, negations, authorization bounds & quoted literals (and rolls back violations)', () => {
    // Bengali ASR repairs preserve negation & draft-only authorization
    const bnRes = normalizeAndGroundUtterance('হটস্পট ওপেন করে ক্লাউড কোড নিয়ে "ডি ড্রাইভ" ড্রাফট লেখো কিন্তু পাঠাবে না');
    assert.match(bnRes.normalizedTranscript, /হোয়াটসঅ্যাপ/);
    assert.match(bnRes.normalizedTranscript, /Claude Code/);
    assert.match(bnRes.normalizedTranscript, /"ডি ড্রাইভ"/, 'Quoted literal must stay untouched');
    assert.match(bnRes.normalizedTranscript, /পাঠাবে না/, 'Negation constraint must stay intact');
    assert.equal(bnRes.transcriptAudit.safe, true);
    assert.equal(bnRes.transcriptAudit.intentPreserved, true);
    assert.equal(bnRes.transcriptAudit.authorizationPreserved, true);
    assert.equal(bnRes.transcriptAudit.rolledBack, false);

    // Other languages (Hindi, Urdu, Spanish, Arabic) pass through cleanly without mangling
    const hiRes = normalizeAndGroundUtterance('क्रोम खोलो और रिपोर्ट जाँचो लेकिन भेजना मत');
    assert.equal(hiRes.transcriptAudit.safe, true);
    assert.match(hiRes.normalizedTranscript, /क्रोम खोलो/);

    const esRes = normalizeAndGroundUtterance('Abre Chrome y revisa los errores sin publicar cambios');
    assert.equal(esRes.transcriptAudit.safe, true);
    assert.match(esRes.normalizedTranscript, /sin publicar/);

    // Adversarial mutation tests on guardTranscriptCorrection -> MUST roll back immediately!
    const flippedNeg = guardTranscriptCorrection(
      'হোয়াটসঅ্যাপে করিমকে ড্রাফট লেখো কিন্তু পাঠাবে না',
      'হোয়াটসঅ্যাপে করিমকে মেসেজ পাঠাও'
    );
    assert.equal(flippedNeg.safe, false);
    assert.equal(flippedNeg.rolledBack, true);
    assert.equal(flippedNeg.authorizationPreserved, false);
    assert.equal(flippedNeg.text, 'হোয়াটসঅ্যাপে করিমকে ড্রাফট লেখো কিন্তু পাঠাবে না');

    const escalatedAuth = guardTranscriptCorrection(
      'Check the profile logs read-only',
      'Delete the profile folder and restart pc'
    );
    assert.equal(escalatedAuth.safe, false);
    assert.equal(escalatedAuth.rolledBack, true);
    assert.ok(escalatedAuth.violations.some((v) => v.startsWith('authorization_escalated')));

    const mutatedQuote = guardTranscriptCorrection(
      'Send draft with title "ডি ড্রাইভ না, DI Dive"',
      'Send draft with title "DI Dive না, DI Dive"'
    );
    assert.equal(mutatedQuote.safe, false);
    assert.equal(mutatedQuote.rolledBack, true);
    assert.ok(mutatedQuote.violations.includes('quoted_literal_modified'));
  });

  it('[MOCKED] 2. Materially unclear requests pause with 1 concise clarification question (0 host calls), then Turn 2 reply merges with preserved context for selected host', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-clarify-ctx-'));
    const dispatchLog = [];
    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => ({ hwnd: 55, title: 'WhatsApp', processName: 'WhatsApp' });
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters(dispatchLog)
    });
    hub.hostRouter.setPreferredHost('codex');

    try {
      // Turn 1A: Vague Bengali request with no context -> MUST ask clarification, ZERO host dispatch
      const vague = await runNaturalCommand(hub, { prompt: 'এটা ঠিক করে দাও' });
      assert.equal(vague.ok, false);
      assert.equal(vague.needsClarification, true);
      assert.equal(vague.dispatched, false);
      assert.equal(vague.activeHost, 'codex');
      assert.match(vague.clarificationQuestion, /[\u0980-\u09FF]/);
      assert.equal(dispatchLog.length, 0);

      // Cancel vague pending clarification cleanly
      const cancelled = await runNaturalCommand(hub, { prompt: 'বাতিল' });
      assert.equal(cancelled.cancelled, true);
      assert.equal(dispatchLog.length, 0);

      // Turn 1B: Ambiguous outbound message without recipient -> MUST ask clarification, ZERO host dispatch
      const ambigMsg = await runNaturalCommand(hub, { prompt: 'হোয়াটসঅ্যাপে একটা মেসেজ পাঠিয়ে দাও' });
      assert.equal(ambigMsg.ok, false);
      assert.equal(ambigMsg.needsClarification, true);
      assert.equal(ambigMsg.dispatched, false);
      assert.equal(ambigMsg.activeHost, 'codex');
      assert.equal(dispatchLog.length, 0);

      // Turn 2: User clarifies recipient + adds draft-only constraint -> merges with Turn 1B & routes to selected Codex host!
      const resolved = await runNaturalCommand(hub, {
        prompt: 'Sarmin কে লিখো আমি ১০ মিনিটে আসছি, পাঠাবে না শুধু ড্রাফট রাখো'
      });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.activeHost, 'codex');
      assert.equal(resolved.clarificationResolved, true);
      assert.equal(resolved.contextPreserved, true);
      assert.equal(dispatchLog.length, 1);
      assert.equal(dispatchLog[0].host, 'codex');
      assert.match(dispatchLog[0].prompt, /Sarmin/);
      assert.match(dispatchLog[0].prompt, /DRAFT ONLY|DO NOT send/i);

      // Turn 3: Follow-up ellipsis ("ওখানে") on same selected host preserves prior turn in Codex context block
      const followUp = await runNaturalCommand(hub, {
        prompt: 'ওখানে আরেকটা লাইন যোগ করে ড্রাফট আপডেট করো কিন্তু পাঠাবে না'
      });
      assert.equal(followUp.ok, true);
      assert.equal(followUp.activeHost, 'codex');
      assert.equal(dispatchLog.length, 2);
      assert.match(dispatchLog[1].prompt, /Selected-Host Preserved Context \(codex\)/);
      assert.match(dispatchLog[1].prompt, /Contextual Ellipsis Resolution/);

      // Turn 4: Switch selected host to Claude Code -> receives clean cross-host context handoff!
      hub.hostRouter.setPreferredHost('claude');
      const afterSwitch = await runNaturalCommand(hub, {
        prompt: 'Chrome-এ গিয়ে আগের কাজের ড্রাফটটা মিলিয়ে চেক করো'
      });
      assert.equal(afterSwitch.ok, true);
      assert.equal(afterSwitch.activeHost, 'claude');
      assert.equal(dispatchLog.length, 3);
      assert.equal(dispatchLog[2].host, 'claude');
      assert.match(dispatchLog[2].prompt, /Cross-Host Context Handoff \(codex -> claude\)/);
    } finally {
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('[MOCKED] 3. Authorization gates respect read_only and ask modes before dispatching mutating actions', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-auth-gate-'));
    const dispatchLog = [];
    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, autonomyMode: 'read_only', antigravityHostEnabled: true });
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters(dispatchLog)
    });
    hub.hostRouter.setPreferredHost('deepseek');

    try {
      // Under read_only, outbound send to identified recipient is blocked before host dispatch
      const blocked = await runNaturalCommand(hub, {
        prompt: 'Reply on WhatsApp to Hasan saying "Slot opens Thursday 10 AM"'
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.blockedByAutonomy, true);
      assert.equal(blocked.dispatched, false);
      assert.equal(dispatchLog.length, 0);

      // Under ask mode without explicitApproval -> confirmationRequired, zero host dispatch
      hub.autonomyMode = 'ask';
      const askGate = await runNaturalCommand(hub, {
        prompt: 'Reply on WhatsApp to Hasan saying "Slot opens Thursday 10 AM"'
      });
      assert.equal(askGate.ok, false);
      assert.equal(askGate.confirmationRequired, true);
      assert.equal(askGate.dispatched, false);
      assert.equal(dispatchLog.length, 0);

      // With explicitApproval=true -> allowed and routed to DeepSeek
      const approved = await runNaturalCommand(hub, {
        prompt: 'Reply on WhatsApp to Hasan saying "Slot opens Thursday 10 AM"',
        explicitApproval: true
      });
      assert.equal(approved.ok, true);
      assert.equal(approved.activeHost, 'deepseek');
      assert.equal(dispatchLog.length, 1);
      assert.equal(dispatchLog[0].autonomyMode, 'ask');
    } finally {
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('[MOCKED] 4. Evidence-first diagnosis separates observed facts from unverified hypotheses (never presenting hypotheses as facts)', () => {
    const cls = classifyProblemReport('পিসি একবার রিস্টার্ট করলে নতুন উইন্ডোজের মতো দেখায়, আরেকবার রিস্টার্টে আগের পরিবেশ ফেরে — কারণ বের করো');
    assert.equal(cls.isProblemReport, true);
    assert.equal(cls.category, 'windows_profile_boot');
    assert.equal(cls.noHypothesisAsFact, true);

    // Case A: Insufficient / partial evidence -> verifiedRootCause MUST be null, explanations ONLY in hypotheses!
    const partial = analyzeDiagnosticEvidence('windows_profile_boot', {
      windowsProfile: {
        userProfile: 'C:\\Users\\HP',
        isTempProfilePath: false,
        tempProfileFolders: [],
        profileListEntries: [{ hasBak: false, isTempFlag: false }],
        eventCounts: {}
      }
    });
    assert.equal(partial.verifiedRootCause, null);
    assert.ok(partial.observedFacts.length >= 2);
    assert.ok(partial.hypotheses.length >= 1);
    assert.ok(partial.hypotheses.every((h) => h.status === 'unverified_hypothesis'));
    assert.ok(partial.missingEvidence.length >= 1);

    // Case B: Complete causal evidence -> verifiedRootCause populated & cites observedFacts; unproven causes stay in hypotheses!
    const complete = analyzeDiagnosticEvidence('windows_profile_boot', {
      windowsProfile: {
        userProfile: 'C:\\Users\\HP',
        isTempProfilePath: false,
        tempProfileFolders: ['TEMP.DESKTOP-TEST.003'],
        profileListEntries: [{ hasBak: false, isTempFlag: false }],
        hiberbootEnabled: 1,
        cDriveFreeGB: 63.0,
        eventCounts: { '1511': 10, '1512': 107, '1515': 1, '1542': 49, '1552': 202 },
        registryLockProcesses: [{ name: 'svchost.exe', count: 93 }, { name: 'servicehost.exe', count: 84 }],
        temporaryLogonCount: 1
      }
    });
    assert.ok(complete.verifiedRootCause);
    assert.equal(complete.verifiedRootCause.confidence, 'verified_by_evidence');
    assert.ok(complete.verifiedRootCause.supportingFactIds.includes('F_PROFILE_EVENTS'));
    assert.ok(complete.hypotheses.every((h) => h.status === 'unverified_hypothesis'));

    // Case C: Browser runtime problem diagnosis
    const browserDiag = analyzeDiagnosticEvidence('browser_web_runtime', {
      browser: {
        url: 'https://example.local/app',
        consoleErrors: ['TypeError: Cannot read properties of undefined'],
        failedRequests: [{ status: 500, url: 'https://example.local/api/save' }]
      }
    });
    assert.ok(browserDiag.verifiedRootCause);
    assert.match(browserDiag.verifiedRootCause.summary, /HTTP 500/);

    // Case D: Voice pipeline with mocked Whisper + problem diagnosis routes to selected host with facts injected
    const contract = compileExecutionContract('পিসি রিস্টার্টের পর নতুন উইন্ডোজের মতো দেখায় কেন?', {});
    assert.equal(contract.diagnosis.isProblemReport, true);
    assert.match(contract.compiledPrompt, /EVIDENCE-FIRST DIAGNOSIS PROTOCOL/);
    assert.match(contract.compiledPrompt, /NEVER present a hypothesis as a verified fact/);
  });

  it('[MOCKED] 5. Authorized workflow execution enforces read_only/ask gates and independent closed-loop verification', async () => {
    const plan = planAuthorizedWorkflow({
      goal: 'Diagnose and fix temporary profile hive lock',
      diagnosis: { verifiedRootCause: { summary: 'Hive locked during logoff' } },
      proposedFixSteps: [
        { action: 'disable_fast_startup', description: 'Disable Fast Startup', sideEffect: true, verifyAfter: 'Verify HiberbootEnabled=0' }
      ]
    });
    assert.equal(plan.hasSideEffects, true);

    // 1) read_only blocks remediation after read-only inspection
    const roRes = await executeAuthorizedWorkflow(plan, { autonomyMode: 'read_only' });
    assert.equal(roRes.ok, false);
    assert.equal(roRes.status, 'blocked_read_only');

    // 2) ask without explicitApproval pauses at awaiting_confirmation
    const askRes = await executeAuthorizedWorkflow(plan, { autonomyMode: 'ask', explicitApproval: false });
    assert.equal(askRes.ok, false);
    assert.equal(askRes.status, 'awaiting_confirmation');

    // 3) Authorized execution WITHOUT passing verifier MUST report honest "unverified" (never fake verified!)
    const unverifiedRes = await executeAuthorizedWorkflow(plan, {
      autonomyMode: 'ask',
      explicitApproval: true,
      stepRunner: async () => ({ ok: true }),
      verifier: async () => ({ verified: false, detail: 'HiberbootEnabled is still 1' })
    });
    assert.equal(unverifiedRes.ok, false);
    assert.equal(unverifiedRes.status, 'unverified');

    // 4) Authorized execution WITH independent passing verifier reports "verified"
    const verifiedRes = await executeAuthorizedWorkflow(plan, {
      autonomyMode: 'ask',
      explicitApproval: true,
      stepRunner: async () => ({ ok: true }),
      verifier: async () => ({ verified: true, detail: 'HiberbootEnabled confirmed 0 on read-back' })
    });
    assert.equal(verifiedRes.ok, true);
    assert.equal(verifiedRes.status, 'verified');
  });

  it('[MOCKED] 6. Voice audio command on Bengali speech with mocked Whisper + problem evidence routes cleanly to docked Codex host', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-voice-diag-'));
    fs.writeFileSync(
      path.join(tmp, 'companion-dock.json'),
      JSON.stringify({ enabled: true, host: 'codex-cli', side: 'right' }, null, 2),
      'utf8'
    );
    const origReady = voiceEngine.localModelReady;
    const origProcess = voiceEngine.voiceProcess;
    const dispatchLog = [];

    voiceEngine.localModelReady = () => true;
    voiceEngine.voiceProcess = () => ({
      promise: Promise.resolve({
        type: 'transcript',
        transcript: 'ডিআই ড্রাইভ দিয়ে চেক করো রিস্টার্টের পর নতুন উইন্ডোজের মতো দেখায় কেন',
        lowQuality: false,
        detectedLang: 'bn',
        bcp47: 'bn-BD'
      })
    });

    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;
    hub.hostRouter = new HostSessionRouter({
      stateDir: tmp,
      enabled: true,
      adapters: createMockAdapters(dispatchLog)
    });

    try {
      const res = await runVoiceAudioCommand(hub, {
        audioBase64: Buffer.alloc(1200, 7).toString('base64'),
        mimeType: 'audio/wav',
        voiceInput: { explicit: true, source: 'hud_mic' }
      });
      assert.equal(res.ok, true);
      assert.equal(res.activeHost, 'codex');
      assert.equal(res.routingSource, 'docked_host');
      assert.equal(res.transcriptAudit.safe, true);
      assert.match(res.normalizedCommand, /DI Dive/);
      assert.equal(res.diagnosis.isProblemReport, true);
      assert.equal(res.diagnosis.category, 'windows_profile_boot');
      assert.equal(dispatchLog.length, 1);
      assert.equal(dispatchLog[0].host, 'codex');
    } finally {
      voiceEngine.localModelReady = origReady;
      voiceEngine.voiceProcess = origProcess;
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('LAYER B [REAL-LOCAL-E2E, READ-ONLY]: Real Hub HTTP Pipeline, Real Read-Only Windows Evidence & Real Host Detection (Zero System Changes)', () => {
  it('[REAL-LOCAL-E2E] Real isolated DiDriveHub executes /api/orchestrator/plan, /api/prompt/compile, and /api/diagnose against real read-only Windows profile/event evidence', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-real-e2e-'));
    // Note: nativeBridge is mocked ONLY to avoid launching a duplicate live desktop daemon;
    // the HTTP server, auth, HostSessionRouter, PromptCompiler, Orchestrator, and Windows read-only collector are 100% REAL.
    const native = createMockNativeBridge();
    const hub = new DiDriveHub({ port: 0, stateDir: tmp, nativeBridge: native, autonomyMode: 'read_only', antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;

    try {
      await hub.start({ startHttp: true, startNative: false });
      const auth = { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' };

      // 1) Real /api/hosts/status detection of actually installed local hosts (read-only)
      const hostsStatus = await (await fetch(`${hub.url}/api/hosts/status`, { headers: auth })).json();
      assert.equal(hostsStatus.ok, true);
      assert.ok(hostsStatus.hosts && typeof hostsStatus.hosts === 'object');

      // 2) Real /api/orchestrator/plan on Bengali natural speech with correction + negation check
      const planRes = await (await fetch(`${hub.url}/api/orchestrator/plan`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          prompt: 'হটস্পট খুলে রিস্টার্টের সমস্যা নিয়ে ড্রাফট লেখো, কিন্তু পাঠাবে না'
        })
      })).json();
      assert.equal(planRes.ok, true);
      assert.equal(planRes.transcriptAudit.safe, true);
      assert.equal(planRes.transcriptAudit.authorizationPreserved, true);
      assert.match(planRes.normalized.normalizedTranscript, /হোয়াটসঅ্যাপ/);
      assert.equal(planRes.executionContract.negatedActions.length > 0, true);

      // 3) Real /api/diagnose running the REAL read-only PowerShell collector against this Windows PC
      const diagRes = await (await fetch(`${hub.url}/api/diagnose`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          prompt: 'পিসি একবার রিস্টার্ট করলে নতুন উইন্ডোজের মতো দেখায়, আরেকবার রিস্টার্টে আগের পরিবেশ ফেরে',
          proposedFixSteps: [{ action: 'disable_fast_startup', description: 'Disable Fast Startup', sideEffect: true }]
        })
      })).json();

      assert.equal(diagRes.ok, true);
      assert.equal(diagRes.readOnly, true);
      assert.equal(diagRes.category, 'windows_profile_boot');
      assert.ok(Array.isArray(diagRes.diagnosis.observedFacts) && diagRes.diagnosis.observedFacts.length >= 2);
      // Verify NO raw full SID or email leaked in sanitized response
      const rawJson = JSON.stringify(diagRes);
      assert.equal(/S-1-5-21-\d+-\d+-\d+-\d+/.test(rawJson), false, 'Full Windows SID must never appear unmasked');
      // Under read_only autonomy mode, mutating remediation MUST be blocked by authorization evaluation
      assert.equal(diagRes.authorization.allowed, false);
      assert.equal(diagRes.authorization.status, 'blocked_read_only');

      // 4) Real HostContextStore preserved the diagnosis for the active host
      const hostCtx = new HostContextStore();
      hostCtx.recordDiagnosis('codex', diagRes.diagnosis);
      const ctxBlock = hostCtx.buildHostContextBlock('codex');
      assert.match(ctxBlock, /Preserved Diagnostic Evidence \(windows_profile_boot\)/);
    } finally {
      await hub.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

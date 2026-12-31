'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const health = require('../src/provider-health');
const voice = require('../src/voice-engine');
const host = require('../src/antigravity-host');
const { HostSessionRouter } = require('../src/host-router');
const { classifyVoiceInput } = require('../src/voice-policy');
const { parseDeterministicCommand, correctVoice, runVoiceAudioCommand, runNaturalCommand } = require('../src/agent-runner');
const { DiDriveHub } = require('../src/hub');

describe('Zero-Key Multi-Host & Single-Pass Voice Suite (2026-12-29-zero-key-v4)', () => {
  beforeEach(() => {
    health.resetProviderHealth();
  });

  it('Gate 1: Zero-API-Key Enforcement — unsets all 4 cloud API keys, reports activeHost="antigravity", zeroApiKeyReady=true, and zero quota_blocked errors', async () => {
    const savedEnv = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY
    };
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const origDetect = host.detectAntigravity;
    const origSend = host.sendToAntigravity;
    let hostTurns = 0;

    host.detectAntigravity = () => ({
      installed: true,
      running: true,
      version: '2.43.1',
      daemonPort: 54152,
      languageServer: 'language_server.exe',
      supportsAudioInput: true
    });
    host.sendToAntigravity = async ({ prompt, onDispatched }) => {
      hostTurns += 1;
      onDispatched?.({ transport: 'agentapi_send_message' });
      assert.match(prompt, /Single-Pass Multimodal Voice-to-Action/);
      return {
        ok: true,
        conversationId: 'e606ee63-abcf-4c75-9bd1-897aa73aafee',
        output: '[Heard: ক্যালকুলেটর ওপেন করে দুই প্লাস দুই চার টেস্ট করো]\nক্যালকুলেটর খুলে ২ + ২ = ৪ যাচাই সম্পন্ন করেছি।'
      };
    };

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-zerokey-'));
    const native = new EventEmitter();
    Object.assign(native, { isReady: true, isRunning: false, stop: async () => {}, call: async () => ({ ok: true }) });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: true });
    hub._getActiveWindowCached = async () => null;

    try {
      await hub.start({ startHttp: true, startNative: false });

      const diagBefore = await (await fetch(`${hub.url}/api/voice/diagnostics`, {
        headers: { Authorization: `Bearer ${hub.token}` }
      })).json();
      assert.equal(diagBefore.ok, true);
      assert.equal(diagBefore.activeHost, 'antigravity');
      assert.equal(diagBefore.zeroApiKeyReady, true);
      assert.equal(diagBefore.supportsAudioInput, true);

      const vRes = await (await fetch(`${hub.url}/api/voice/command`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: Buffer.alloc(1200, 9).toString('base64'),
          mimeType: 'audio/webm;codecs=opus',
          voiceInput: { explicit: true, source: 'hud_mic' },
          correlationId: 'zk_turn_1',
          clientCaptureTimings: { activationToStartMs: 12, totalCaptureMs: 950, device: 'Microphone Array' }
        })
      })).json();

      assert.equal(vRes.ok, true);
      assert.equal(vRes.activeHost, 'antigravity');
      assert.equal(vRes.hostTurns, 1);
      assert.equal(hostTurns, 1);
      assert.equal(vRes.transcript, 'ক্যালকুলেটর ওপেন করে দুই প্লাস দুই চার টেস্ট করো');

      const diagAfter = await (await fetch(`${hub.url}/api/voice/diagnostics`, {
        headers: { Authorization: `Bearer ${hub.token}` }
      })).json();
      for (const p of Object.values(diagAfter.providerHealth)) {
        assert.notEqual(p.state, 'quota_blocked', `Provider ${p.provider} must not hit quota_blocked in zero-key mode`);
      }

      const evs = diagAfter.events.filter((e) => e.correlationId === 'zk_turn_1');
      const startEv = evs.find((e) => e.event === 'AUDIO_CAPTURE_STARTED');
      const dispatchEv = evs.find((e) => e.event === 'HOST_TURN_DISPATCHED');
      assert.ok(startEv && startEv.durationMs < 80, `Expected AUDIO_CAPTURE_STARTED < 80ms, got ${startEv?.durationMs}ms`);
      assert.ok(dispatchEv && dispatchEv.durationMs < 250, `Expected HOST_TURN_DISPATCHED < 250ms, got ${dispatchEv?.durationMs}ms`);
    } finally {
      host.detectAntigravity = origDetect;
      host.sendToAntigravity = origSend;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await hub.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Gate 2: Multi-Host Session Router routes multimodal hosts directly and text-only hosts (claude/codex/deepseek) through warm local Whisper', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-multihost-'));
    const origReady = voice.localModelReady;
    const origProcess = voice.voiceProcess;
    let whisperCalls = 0;
    const dispatched = [];

    voice.localModelReady = () => true;
    voice.voiceProcess = (mode) => {
      assert.equal(mode, 'transcribe');
      whisperCalls += 1;
      return {
        promise: Promise.resolve({
          type: 'transcript',
          transcript: 'এখন হোয়াটসঅ্যাপ ওপেন করে Sarmin কে Test Hi লিখো',
          lowQuality: false,
          detectedLang: 'bn',
          bcp47: 'bn-BD'
        })
      };
    };

    const mockAdapters = {
      antigravity: {
        id: 'antigravity',
        label: 'Antigravity',
        supportsAudioInput: true,
        detect: () => ({ id: 'antigravity', label: 'Antigravity', supportsAudioInput: true, installed: true, running: true, ready: true }),
        dispatch: async ({ prompt, onDispatched }) => {
          onDispatched?.();
          dispatched.push({ host: 'antigravity', prompt });
          return { ok: true, host: 'antigravity', output: '[Heard: test]\nDone via Antigravity.', conversationId: '11111111-2222-4333-8444-555555555555' };
        },
        sendEmergencyStop: () => true
      },
      claude: {
        id: 'claude',
        label: 'Claude Code',
        supportsAudioInput: false,
        detect: () => ({ id: 'claude', label: 'Claude Code', supportsAudioInput: false, installed: true, running: true, ready: true }),
        dispatch: async ({ prompt, onDispatched }) => {
          onDispatched?.();
          dispatched.push({ host: 'claude', prompt });
          return { ok: true, host: 'claude', output: 'হোয়াটসঅ্যাপে Sarmin-এর চ্যাট খুলেছি।', conversationId: 'claude-sess-01' };
        },
        sendEmergencyStop: () => true
      },
      codex: {
        id: 'codex',
        label: 'Codex',
        supportsAudioInput: false,
        detect: () => ({ id: 'codex', label: 'Codex', supportsAudioInput: false, installed: true, running: true, ready: true }),
        dispatch: async ({ prompt, onDispatched }) => {
          onDispatched?.();
          dispatched.push({ host: 'codex', prompt });
          return { ok: true, host: 'codex', output: 'Done via Codex.', conversationId: 'codex-thread-01' };
        },
        sendEmergencyStop: () => true
      },
      deepseek: {
        id: 'deepseek',
        label: 'DeepSeek',
        supportsAudioInput: false,
        detect: () => ({ id: 'deepseek', label: 'DeepSeek', supportsAudioInput: false, installed: true, running: true, ready: true }),
        dispatch: async ({ prompt, onDispatched }) => {
          onDispatched?.();
          dispatched.push({ host: 'deepseek', prompt });
          return { ok: true, host: 'deepseek', output: 'Done via DeepSeek.', conversationId: 'dsh-sess-01' };
        },
        sendEmergencyStop: () => true
      }
    };

    const native = new EventEmitter();
    Object.assign(native, { isReady: true, isRunning: false, stop: async () => {}, call: async () => ({ ok: true }) });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: true });
    hub.hostRouter = new HostSessionRouter({ stateDir: dir, enabled: true, adapters: mockAdapters });

    try {
      // 1. Default Auto -> Antigravity (supportsAudioInput: true) -> 0 Whisper calls, 1 multimodal host turn
      const r1 = await runVoiceAudioCommand(hub, {
        audioBase64: Buffer.alloc(1200, 3).toString('base64'),
        mimeType: 'audio/wav',
        voiceInput: { explicit: true, source: 'hud_mic' }
      });
      assert.equal(r1.ok, true);
      assert.equal(r1.activeHost, 'antigravity');
      assert.equal(whisperCalls, 0);
      assert.equal(dispatched.length, 1);

      // 2. Switch preferred host to Claude Code (supportsAudioInput: false) -> 1 local Whisper call -> 1 Claude turn (NOT hijacked by type_text!)
      hub.hostRouter.setPreferredHost('claude');
      const r2 = await runVoiceAudioCommand(hub, {
        audioBase64: Buffer.alloc(1200, 5).toString('base64'),
        mimeType: 'audio/wav',
        voiceInput: { explicit: true, source: 'hud_mic' }
      });
      assert.equal(r2.ok, true);
      assert.equal(r2.activeHost, 'claude');
      assert.equal(r2.mode, 'claude_host');
      assert.equal(whisperCalls, 1);
      assert.equal(dispatched.length, 2);
      assert.equal(dispatched[1].host, 'claude');
      assert.match(dispatched[1].prompt, /Sarmin কে Test Hi লিখো/);
    } finally {
      voice.localModelReady = origReady;
      voice.voiceProcess = origProcess;
      await hub.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Gate 3: Compound Bengali & code-switched commands are never hijacked by single-step open_calculator or type_text', () => {
    const calcCompound = 'ক্যালকুলেটর ওপেন করে দুই প্লাস দুই চার টেস্ট করো';
    const waCompound = 'এখন হোয়াটসঅ্যাপ ওপেন করে Sarmin কে Test Hi লিখো';

    assert.equal(classifyVoiceInput(calcCompound, { explicit: true, source: 'hud_mic' }).accepted, true);
    assert.equal(classifyVoiceInput(waCompound, { explicit: true, source: 'hud_mic' }).accepted, true);

    // Must return null from deterministic single-action parser so the full multi-step command goes to the Host Agent!
    assert.equal(parseDeterministicCommand(correctVoice(calcCompound)), null);
    assert.equal(parseDeterministicCommand(correctVoice(waCompound)), null);
  });

  it('Gate 4: Emergency Stop aborts active host turn in <300ms with 0 duplicate conversations', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-emerg-'));
    const pinnedId = 'e606ee63-abcf-4c75-9bd1-897aa73aafee';
    host.savePinnedConversationId(dir, pinnedId);
    let stopCalls = 0;

    const mockAdapters = {
      antigravity: {
        id: 'antigravity',
        label: 'Antigravity',
        supportsAudioInput: true,
        detect: () => ({ id: 'antigravity', label: 'Antigravity', supportsAudioInput: true, installed: true, running: true, ready: true }),
        dispatch: ({ signal, onDispatched }) =>
          new Promise((_res, rej) => {
            onDispatched?.();
            signal?.addEventListener('abort', () => rej(new Error('Cancelled by user.')), { once: true });
          }),
        sendEmergencyStop: () => {
          stopCalls += 1;
          return true;
        }
      }
    };

    const native = new EventEmitter();
    Object.assign(native, { isReady: true, isRunning: false, stop: async () => {}, call: async () => ({ ok: true }) });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: true });
    hub.hostRouter = new HostSessionRouter({ stateDir: dir, enabled: true, adapters: mockAdapters });

    try {
      await hub.start({ startHttp: true, startNative: false });
      const pendingTurn = fetch(`${hub.url}/api/agent/run`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'ক্যালকুলেটর ওপেন করে দুই প্লাস দুই চার টেস্ট করো' })
      }).then((r) => r.json());

      await new Promise((r) => setTimeout(r, 40));
      const tStop0 = Date.now();
      const cancelRes = await (await fetch(`${hub.url}/api/agent/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' },
        body: '{}'
      })).json();
      const settled = await pendingTurn;
      const stopLatencyMs = Date.now() - tStop0;

      assert.equal(cancelRes.ok, true);
      assert.equal(settled.cancelled, true);
      assert.ok(stopLatencyMs < 300, `Expected emergency stop < 300ms, got ${stopLatencyMs}ms`);
      assert.equal(stopCalls, 1);
      assert.equal(host.loadPinnedConversationId(dir), pinnedId, 'Pinned conversation ID must remain untouched (0 duplicates)');
    } finally {
      await hub.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('classifies WS 1011 internal error as degraded (not quota_blocked) and preserves provider-health classification', () => {
    const info = health.classifyProviderError('WebSocket disconnected (WS 1011)', 1011);
    assert.equal(info.state, 'degraded');
    assert.equal(info.category, 'internal_error');
    assert.equal(health.markGeminiApiQuotaBlocked('WS 1011 internal server error'), false);
    assert.equal(health.classifyProviderError('HTTP 429 monthly spending cap exceeded', 429).state, 'quota_blocked');
  });

  it('parses all 6 simple deterministic Bengali acceptance phrases cleanly', () => {
    const phrases = [
      ['আমার কথা শুনতে পাচ্ছেন?', 'hearing_check'],
      ['ক্যালকুলেটর ওপেন করেন।', 'open_calculator'],
      ['Notepad খুলে লিখুন, DI Dive voice test.', 'open_notepad_and_type'],
      ['Chrome খুলে একটা নতুন tab ওপেন করুন।', 'chrome_new_tab'],
      ['না, আগের উইন্ডোতে যান।', 'previous_window'],
      ['এখন কাজ বন্ধ করেন।', 'safety_pause']
    ];
    for (const [text, expectedIntent] of phrases) {
      const admitted = classifyVoiceInput(text, { explicit: true, source: 'hud_mic' });
      assert.equal(admitted.accepted, true, `Should admit: ${text}`);
      const parsed = parseDeterministicCommand(correctVoice(admitted.text));
      assert.equal(parsed?.intent, expectedIntent, `Wrong intent for "${text}": got ${parsed?.intent}`);
    }
  });

  it('preserves zero-key-v4 revision alignment across hub, HUD, and launcher scripts', () => {
    const html = fs.readFileSync(path.join(__dirname, '../ui/hud.html'), 'utf8');
    const ps1 = fs.readFileSync(path.join(__dirname, '../scripts/launch-di-drive.ps1'), 'utf8');
    const hubSrc = fs.readFileSync(path.join(__dirname, '../src/hub.js'), 'utf8');
    const pySrc = fs.readFileSync(path.join(__dirname, '../native/voice-engine.py'), 'utf8');

    assert.match(html, /EXPECTED_VOICE_REVISION\s*=\s*'2026-12-29-zero-key-v4'/);
    assert.match(html, /id="hostSelectorSelect"/);
    assert.match(ps1, /2026-12-29-zero-key-v4/);
    assert.match(hubSrc, /2026-12-29-zero-key-v4/);
    assert.doesNotMatch(pySrc, /from scipy/);
    assert.match(pySrc, /repetition_penalty=1\.15/);
    assert.match(pySrc, /no_repeat_ngram_size=3/);
    assert.match(pySrc, /script_mismatch_for_bn/);
  });

  it('5-Stage Autonomous Orchestrator normalizes spelled/fuzzy entities, resolves ellipsis, deconstructs tool-chains, and enforces safety stop signals', async () => {
    const orch = require('../src/autonomous-orchestrator');

    // Stage 1: Fuzzy consonant echo ("sharmin srmn" -> "Sharmin") + spelled tokens ("S-A-R-M-I-N" -> "Sarmin") + phonetic repair
    const n1 = orch.normalizeAndGroundUtterance('হটস্পট ওপেন করে sharmin srmn কে মেসেজ টেস্ট লিখো');
    assert.match(n1.normalizedTranscript, /হোয়াটসঅ্যাপ/);
    assert.match(n1.normalizedTranscript, /Sharmin/);
    assert.doesNotMatch(n1.normalizedTranscript, /\bsrmn\b/);
    assert.equal(n1.entityHints.length, 1);
    assert.equal(n1.entityHints[0].candidate, 'Sharmin');

    const n2 = orch.normalizeAndGroundUtterance('WhatsApp এ S-A-R-M-I-N নামটা খুঁজো');
    assert.match(n2.normalizedTranscript, /Sarmin/);
    assert.equal(n2.spelledHints[0].collapsed, 'SARMIN');

    // Literal dictated text is never mutated
    const literal = orch.normalizeAndGroundUtterance('write "sharmin srmn S-A-R-M-I-N"');
    assert.equal(literal.normalizedTranscript, 'write "sharmin srmn S-A-R-M-I-N"');

    // Contextual ellipsis resolution
    const ellip = orch.normalizeAndGroundUtterance('এখন ওখানে টেস্ট লিখো', {
      foregroundWindow: { title: 'Untitled - Notepad' },
      recentConversation: [{ user: 'নোটপ্যাড ওপেন করো', assistant: 'নোটপ্যাড খুলেছি।' }]
    });
    assert.equal(ellip.ellipsisResolved, true);
    assert.match(ellip.inferredContextNote, /নোটপ্যাড ওপেন করো/);

    // Stage 2 & 3: Sub-task deconstruction & low-level toolset mapping (Browser Federation + Desktop UIA + Local File Ops)
    const plan = orch.deconstructExecutionPlan(
      orch.normalizeAndGroundUtterance('Chrome খুলে Gmail এ গিয়ে তারপর ফোল্ডার চেক করো')
    );
    assert.ok(plan.subTasks.length >= 2);
    assert.equal(plan.subTasks[0].domain, 'browser_federation');
    assert.equal(plan.subTasks[plan.subTasks.length - 1].domain, 'local_file_ops');

    // Ambiguous outbound send without recipient flags ask-once clarification
    const ambig = orch.deconstructExecutionPlan(orch.normalizeAndGroundUtterance('send an email right now'));
    assert.equal(ambig.requiresClarification, true);

    // Stage 4 & 5: Safety halt signal inspection + HTTP /api/orchestrator/plan endpoint
    assert.equal(orch.inspectToolOutputForSafetyStop('ok').halted, false);
    assert.equal(orch.inspectToolOutputForSafetyStop('[HARD KILL SWITCH OFF] stopped').halted, true);
    assert.equal(orch.inspectToolOutputForSafetyStop('[Sensitive Window Auto-Pause] banking').halted, true);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-orch-'));
    const native = new EventEmitter();
    Object.assign(native, { isReady: true, isRunning: false, stop: async () => {}, call: async () => ({ ok: true }) });
    const hub = new DiDriveHub({ port: 0, stateDir: dir, nativeBridge: native, antigravityHostEnabled: false });
    hub._getActiveWindowCached = async () => ({ title: 'WhatsApp', processName: 'WhatsApp' });
    try {
      await hub.start({ startHttp: true, startNative: false });
      const res = await (await fetch(`${hub.url}/api/orchestrator/plan`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hub.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'এখন হোয়াটসঅ্যাপ ওপেন করে sharmin srmn কে Test Hi লিখো' })
      })).json();
      assert.equal(res.ok, true);
      assert.match(res.normalized.normalizedTranscript, /Sharmin/);
      assert.ok(res.plan.subTasks.length >= 2);
    } finally {
      await hub.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

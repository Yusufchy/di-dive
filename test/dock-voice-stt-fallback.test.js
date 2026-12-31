'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const voiceEngine = require('../src/voice-engine');
const { runVoiceAudioCommand } = require('../src/agent-runner');
const { DiDriveHub } = require('../src/hub');
const { resetProviderHealth } = require('../src/provider-health');

function makeSilentWavBase64(bytes = 1200) {
  return Buffer.alloc(bytes, 1).toString('base64');
}

function makeFakeHostRouter({ activeId = 'codex', label = 'Codex', onSend }) {
  const hostObj = {
    id: activeId,
    label,
    supportsAudioInput: false,
    ready: true,
    installed: true,
    running: true
  };
  return {
    getPreferredHost: () => activeId,
    setPreferredHost: () => ({ activeHost: activeId, supportsAudioInput: false }),
    resolveActiveHostDetail: () => ({
      host: hostObj,
      targetHost: activeId,
      routingSource: 'docked_host',
      unavailableReason: null
    }),
    dispatch: async (opts) => {
      if (typeof onSend === 'function') return onSend(opts || {});
      return { ok: true, status: 'verified', reply: `Executed via ${activeId}`, steps: [] };
    }
  };
}

test('Path B: local_whisper script_mismatch_for_bn falls back to Gemini STT and dispatches Bengali to selected Codex host', async () => {
  resetProviderHealth('local_whisper');
  resetProviderHealth('gemini_rest');

  const origVoiceProcess = voiceEngine.voiceProcess;
  const origLocalReady = voiceEngine.localModelReady;
  const events = [];
  const sentToHost = [];

  voiceEngine.localModelReady = () => true;
  voiceEngine.voiceProcess = (mode) => {
    assert.equal(mode, 'transcribe');
    return {
      promise: Promise.resolve({
        type: 'transcript',
        transcript: '',
        rawCandidate: 'अपनी क्या मागे सुंते सें?',
        lowQuality: true,
        reason: 'script_mismatch_for_bn:bn',
        detectedLang: 'bn',
        languageProbability: 0.91,
        bcp47: 'bn-BD'
      }),
      finish() {}
    };
  };

  const fakeHub = {
    port: 17420,
    autonomyMode: 'auto',
    paused: false,
    killSwitchLatched: false,
    hostRouter: makeFakeHostRouter({
      activeId: 'codex',
      label: 'Codex',
      onSend: async (opts) => {
        sentToHost.push(opts);
        return {
          ok: true,
          status: 'verified',
          reply: 'Codex received Bengali command',
          steps: [{ tool: 'codex_cli', ok: true, label: 'Dispatched' }]
        };
      }
    }),
    _recordPipelineEvent: (cid, event, data) => events.push({ cid, event, data }),
    emitActivity: () => {},
    executeTool: async () => ({ ok: true, windows: [] })
  };

  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              transcript: 'ক্রোম ব্রাউজার চেক করে বলুন কী ট্যাব খোলা আছে',
              detectedLang: 'bn',
              bcp47: 'bn-BD',
              languageName: 'বাংলা'
            })
          }]
        }
      }]
    })
  });

  try {
    const res = await runVoiceAudioCommand(fakeHub, {
      audioBase64: makeSilentWavBase64(),
      mimeType: 'audio/wav',
      host: 'codex',
      apiKey: 'test-fake-gemini-key-123456',
      fetchImpl: fakeFetch,
      voiceInput: { explicit: true, source: 'companion_dock_mic' }
    });

    assert.equal(res.activeHost, 'codex');
    assert.equal(res.voiceEngine, 'gemini_audio_rest_to_codex');
    assert.equal(res.transcript, 'ক্রোম ব্রাউজার চেক করে বলুন কী ট্যাব খোলা আছে');
    assert.ok(events.some((e) => e.event === 'TRANSCRIPTION_FALLBACK' && e.data.result === 'script_mismatch_for_bn:bn'));
    assert.ok(events.some((e) => e.event === 'FINAL_TRANSCRIPT_RECEIVED' && e.data.provider === 'gemini_audio_rest'));
    assert.equal(sentToHost.length, 1);
    assert.match(String(sentToHost[0].prompt || ''), /ক্রোম ব্রাউজার চেক করে বলুন কী ট্যাব খোলা আছে/);
  } finally {
    voiceEngine.voiceProcess = origVoiceProcess;
    voiceEngine.localModelReady = origLocalReady;
    resetProviderHealth('local_whisper');
    resetProviderHealth('gemini_rest');
  }
});

test('Path B: when local_whisper rejects Bengali and no cloud STT key exists, emits TASK_FAILED with actionable guidance (never silent)', async () => {
  resetProviderHealth('local_whisper');
  const origVoiceProcess = voiceEngine.voiceProcess;
  const origLocalReady = voiceEngine.localModelReady;
  const origGem = process.env.GEMINI_API_KEY;
  const origGoog = process.env.GOOGLE_API_KEY;
  const origOai = process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.OPENAI_API_KEY;

  const events = [];
  voiceEngine.localModelReady = () => true;
  voiceEngine.voiceProcess = () => ({
    promise: Promise.resolve({
      type: 'transcript',
      transcript: '',
      lowQuality: true,
      reason: 'script_mismatch_for_bn:bn',
      detectedLang: 'bn',
      languageProbability: 0.89,
      bcp47: 'bn-BD'
    }),
    finish() {}
  });

  const fakeHub = {
    port: 17420,
    autonomyMode: 'auto',
    paused: false,
    killSwitchLatched: false,
    hostRouter: makeFakeHostRouter({ activeId: 'claude', label: 'Claude Code' }),
    _recordPipelineEvent: (cid, event, data) => events.push({ cid, event, data }),
    emitActivity: () => {},
    executeTool: async () => ({ ok: true })
  };

  try {
    const res = await runVoiceAudioCommand(fakeHub, {
      audioBase64: makeSilentWavBase64(),
      mimeType: 'audio/wav',
      host: 'claude',
      voiceInput: { explicit: true, source: 'companion_dock_mic' }
    });

    assert.equal(res.ok, false);
    assert.equal(res.transcriptionFailed, true);
    assert.equal(res.reason, 'script_mismatch_for_bn:bn');
    assert.match(res.summary, /Antigravity|GEMINI_API_KEY/i);
    assert.ok(events.some((e) => e.event === 'TRANSCRIPTION_FALLBACK'));
    assert.ok(events.some((e) => e.event === 'TASK_FAILED' && e.data.result === 'script_mismatch_for_bn:bn'));
  } finally {
    voiceEngine.voiceProcess = origVoiceProcess;
    voiceEngine.localModelReady = origLocalReady;
    if (origGem !== undefined) process.env.GEMINI_API_KEY = origGem;
    if (origGoog !== undefined) process.env.GOOGLE_API_KEY = origGoog;
    if (origOai !== undefined) process.env.OPENAI_API_KEY = origOai;
    resetProviderHealth('local_whisper');
  }
});

test('Right-side dock voice records _lastAudioDiagnostics and resets captureState cleanly (never stuck on SPEECH_DETECTED)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-dock-stt-'));
  const origVoiceProcess = voiceEngine.voiceProcess;
  const origLocalReady = voiceEngine.localModelReady;
  const origWarmup = voiceEngine.warmupLocalWorker;
  const origGem = process.env.GEMINI_API_KEY;
  const origGoog = process.env.GOOGLE_API_KEY;
  const origOai = process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.OPENAI_API_KEY;

  const hub = new DiDriveHub({ stateDir: tmpDir, autonomyMode: 'auto' });
  hub.native = { isReady: true, call: async () => ({ ok: true }) };
  hub.hostRouter = makeFakeHostRouter({ activeId: 'codex', label: 'Codex' });

  voiceEngine.localModelReady = () => true;
  voiceEngine.warmupLocalWorker = () => ({ ok: true, warm: true });
  voiceEngine.voiceProcess = (mode, opts) => {
    if (mode === 'capture') {
      return {
        promise: (async () => {
          opts?.onEvent?.({ type: 'listening', device: 'Test Headset Mic', api: 'Windows WASAPI', sampleRate: 48000, deviceId: 14 });
          opts?.onEvent?.({ type: 'level', rms: 0.12, db: -18.4, peak: 0.35, speechProb: 0.92, frames: 40, dropped: 0 });
          voiceEngine.setCaptureState(voiceEngine.VOICE_STATES.SPEECH_DETECTED, { firstFrameReceived: true });
          opts?.onEvent?.({ type: 'speech' });
          return { type: 'audio', device: 'Test Headset Mic', audioBase64: makeSilentWavBase64() };
        })(),
        finish() {}
      };
    }
    return {
      promise: Promise.resolve({
        type: 'transcript',
        transcript: '',
        lowQuality: true,
        reason: 'script_mismatch_for_bn:bn',
        detectedLang: 'bn',
        languageProbability: 0.88,
        bcp47: 'bn-BD'
      }),
      finish() {}
    };
  };

  try {
    await hub._runCompanionDockVoiceToggle('codex-cli');
    assert.ok(hub._lastAudioDiagnostics, '_lastAudioDiagnostics must be populated on dock mic capture');
    assert.equal(hub._lastAudioDiagnostics.device, 'Test Headset Mic');
    assert.equal(hub._lastAudioDiagnostics.source, 'companion_dock');
    assert.equal(hub._lastAudioDiagnostics.rms, 0.12);
    const st = voiceEngine.getVoiceEngineStatus();
    assert.notEqual(st.captureState, voiceEngine.VOICE_STATES.SPEECH_DETECTED);
    assert.equal(st.captureState, voiceEngine.VOICE_STATES.FAILED);
    assert.ok(hub._pipelineEvents.some((e) => e.event === 'TASK_FAILED'));
  } finally {
    voiceEngine.voiceProcess = origVoiceProcess;
    voiceEngine.localModelReady = origLocalReady;
    voiceEngine.warmupLocalWorker = origWarmup;
    if (origGem !== undefined) process.env.GEMINI_API_KEY = origGem;
    if (origGoog !== undefined) process.env.GOOGLE_API_KEY = origGoog;
    if (origOai !== undefined) process.env.OPENAI_API_KEY = origOai;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

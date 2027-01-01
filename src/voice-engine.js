'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const script = path.join(root, 'native', 'voice-engine.py');

function isValidWhisperModelDir(dirPath) {
  if (!dirPath) return false;
  return ['model.bin', 'config.json', 'tokenizer.json'].every((name) => {
    try { return fs.statSync(path.join(dirPath, name)).size > 0; } catch { return false; }
  });
}

function resolveLocalModelDir() {
  const candidates = [
    process.env.DI_DIVE_LOCAL_WHISPER_MODEL ? path.resolve(process.env.DI_DIVE_LOCAL_WHISPER_MODEL) : null,
    path.join(root, 'assets', 'stt-large-v3-turbo'),
    path.join(root, 'assets', 'stt-medium'),
    path.join(root, 'assets', 'stt-small')
  ].filter(Boolean);
  for (const dir of candidates) {
    if (isValidWhisperModelDir(dir)) return dir;
  }
  return path.join(root, 'assets', 'stt-small');
}

const model = resolveLocalModelDir();

const VOICE_STATES = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  INITIALIZING: 'INITIALIZING',
  DEVICE_SELECTED: 'DEVICE_SELECTED',
  CAPTURE_STARTING: 'CAPTURE_STARTING',
  FIRST_FRAME_RECEIVED: 'FIRST_FRAME_RECEIVED',
  LISTENING: 'LISTENING',
  SPEECH_DETECTED: 'SPEECH_DETECTED',
  TRANSCRIBING: 'TRANSCRIBING',
  COMMAND_ACCEPTED: 'COMMAND_ACCEPTED',
  EXECUTING: 'EXECUTING',
  VERIFYING: 'VERIFYING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED'
});

let _cachedPython = null;
let _lastWorkerError = '';
let _workerWarm = false;
let _captureWorkerWarm = false;
let _cachedDevices = null;
let _cachedAutoDevice = null;
let _captureState = VOICE_STATES.DISCONNECTED;
let _firstFrameReceived = false;
let _captureStateUpdatedAt = null;
let _lastCaptureError = null;

function setCaptureState(nextState, opts = {}) {
  const valid = Object.values(VOICE_STATES).includes(nextState);
  if (!valid) return _captureState;
  _captureState = nextState;
  _captureStateUpdatedAt = new Date().toISOString();
  if (typeof opts.firstFrameReceived === 'boolean') {
    _firstFrameReceived = opts.firstFrameReceived;
  } else if (nextState === VOICE_STATES.FIRST_FRAME_RECEIVED) {
    _firstFrameReceived = true;
  } else if (
    nextState === VOICE_STATES.DISCONNECTED ||
    nextState === VOICE_STATES.INITIALIZING ||
    nextState === VOICE_STATES.CAPTURE_STARTING
  ) {
    _firstFrameReceived = false;
  }
  if (opts.error !== undefined) {
    _lastCaptureError = opts.error ? String(opts.error) : null;
  } else if (nextState !== VOICE_STATES.FAILED) {
    _lastCaptureError = null;
  }
  return _captureState;
}

function isNativeVoiceAvailable() {
  if (!fs.existsSync(script)) return false;
  const py = discoverPython();
  if (!py) return false;
  if (path.isAbsolute(py)) {
    try {
      return fs.existsSync(py);
    } catch (_e) {
      return false;
    }
  }
  return true;
}

function discoverPython() {
  if (process.env.DI_DIVE_PYTHON && fs.existsSync(process.env.DI_DIVE_PYTHON)) {
    return process.env.DI_DIVE_PYTHON;
  }
  if (_cachedPython && fs.existsSync(_cachedPython)) {
    return _cachedPython;
  }

  const candidates = [];
  const localApp = process.env.LOCALAPPDATA || '';
  if (localApp) {
    const pyRoot = path.join(localApp, 'Programs', 'Python');
    try {
      if (fs.existsSync(pyRoot)) {
        const dirs = fs.readdirSync(pyRoot)
          .filter((d) => /^Python3\d+$/i.test(d))
          .sort()
          .reverse();
        for (const d of dirs) {
          candidates.push(path.join(pyRoot, d, 'python.exe'));
        }
      }
    } catch (_e) {}
  }

  if (process.platform === 'win32') {
    for (const cmd of ['python.exe', 'py.exe']) {
      try {
        const out = execFileSync('where.exe', [cmd], { encoding: 'utf8', windowsHide: true, timeout: 2500 }).trim();
        for (const line of out.split(/\r?\n/)) {
          const clean = line.trim();
          if (clean && !/WindowsApps\\python3?\.exe$/i.test(clean) && fs.existsSync(clean)) {
            candidates.push(clean);
          }
        }
      } catch (_e) {}
    }
  } else {
    candidates.push('/usr/bin/python3', '/usr/local/bin/python3');
  }

  const found = candidates.find((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  });
  _cachedPython = found || (process.platform === 'win32' ? 'python' : 'python3');
  return _cachedPython;
}

function localModelReady() {
  return isValidWhisperModelDir(resolveLocalModelDir());
}

// Persistent hot WASAPI + Silero VAD capture worker (eliminates 6.8s–14.0s cold Python import latency on Mic click;
// keeps microphone CLOSED while idle; opens WASAPI stream in <35ms on request).
let captureWorker = null;

function stopCaptureWorker() {
  const current = captureWorker;
  if (!current) {
    setCaptureState(VOICE_STATES.DISCONNECTED, { firstFrameReceived: false });
    return;
  }
  captureWorker = null;
  _captureWorkerWarm = false;
  setCaptureState(VOICE_STATES.DISCONNECTED, { firstFrameReceived: false });
  clearTimeout(current.idleTimer);
  if (current.pending) current.pending.settle(new Error('Voice capture worker stopped'));
  if (current.child.exitCode === null) {
    try { current.child.kill(); } catch (_e) {}
  }
}

function ensureCaptureWorker() {
  if (captureWorker && captureWorker.child.exitCode === null) return captureWorker;
  if (_captureState === VOICE_STATES.DISCONNECTED || _captureState === VOICE_STATES.FAILED) {
    setCaptureState(VOICE_STATES.INITIALIZING, { firstFrameReceived: false });
  }
  const python = discoverPython();
  const child = spawn(python, ['-u', script, 'daemon'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const current = (captureWorker = {
    child,
    ready: false,
    readyCallbacks: [],
    pending: null,
    idleTimer: null,
    buffer: '',
    stderr: ''
  });

  function failAll(msg) {
    if (current !== captureWorker) return;
    const errText = String(msg || current.stderr.slice(-300) || 'Voice capture worker unavailable');
    _lastWorkerError = errText;
    setCaptureState(VOICE_STATES.FAILED, { firstFrameReceived: false, error: errText });
    const waiters = current.readyCallbacks.splice(0);
    for (const cb of waiters) {
      try { cb(new Error(errText)); } catch (_e) {}
    }
    current.pending?.settle(new Error(errText));
    const failed = captureWorker;
    captureWorker = null;
    _captureWorkerWarm = false;
    if (failed) {
      clearTimeout(failed.idleTimer);
      if (failed.child.exitCode === null) {
        try { failed.child.kill(); } catch (_e) {}
      }
    }
  }

  child.on('error', (err) => failAll(err?.message));
  child.on('close', (code) => {
    if (current === captureWorker) {
      failAll(`Voice capture worker exited (code=${code})${current.stderr ? ': ' + current.stderr.slice(-240) : ''}`);
    }
  });
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => {
    if (current === captureWorker) current.stderr = (current.stderr + d.toString()).slice(-1200);
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (current !== captureWorker) return;
    current.buffer += chunk;
    if (current.buffer.length > 24 * 1024 * 1024) return failAll('Voice capture payload too large');
    let nl;
    while ((nl = current.buffer.indexOf('\n')) !== -1) {
      const line = current.buffer.slice(0, nl).trim();
      current.buffer = current.buffer.slice(nl + 1);
      if (!line) continue;
      let event;
      try { event = JSON.parse(line); } catch { return failAll('Malformed capture worker JSON'); }
      if (event.type === 'capture_worker_ready') {
        current.ready = true;
        _captureWorkerWarm = true;
        if (Array.isArray(event.devices) && event.devices.length) _cachedDevices = event.devices;
        if (event.cachedDevice) {
          _cachedAutoDevice = {
            name: event.cachedDevice,
            id: event.cachedDeviceId,
            sampleRate: event.cachedSampleRate
          };
          if (_captureState === VOICE_STATES.INITIALIZING || _captureState === VOICE_STATES.DISCONNECTED) {
            setCaptureState(VOICE_STATES.DEVICE_SELECTED, { firstFrameReceived: false });
          }
        }
        const waiters = current.readyCallbacks.splice(0);
        for (const cb of waiters) {
          try { cb(null); } catch (_e) {}
        }
        continue;
      }
      if (!current.pending) continue;
      if (event.type === 'error') {
        setCaptureState(VOICE_STATES.FAILED, { error: event.message || 'Voice capture error' });
        current.pending.settle(new Error(event.message || 'Voice capture error'));
      } else if (event.type === 'cancelled') {
        setCaptureState(VOICE_STATES.DISCONNECTED, { firstFrameReceived: false });
        current.pending.settle(new Error(event.message || 'Voice cancelled'));
      } else if (['audio', 'no_speech', 'incomplete_audio', 'devices'].includes(event.type)) {
        if (event.type === 'devices' && Array.isArray(event.devices)) _cachedDevices = event.devices;
        if (event.type === 'incomplete_audio') {
          setCaptureState(VOICE_STATES.FAILED, { error: event.message || 'Incomplete audio' });
        } else if (event.type === 'no_speech') {
          setCaptureState(VOICE_STATES.COMPLETED, { firstFrameReceived: false });
        } else if (event.type === 'audio') {
          setCaptureState(VOICE_STATES.TRANSCRIBING, { firstFrameReceived: true });
        }
        current.pending.settle(null, event);
      } else {
        if (event.type === 'listening') {
          setCaptureState(VOICE_STATES.LISTENING);
        } else if (event.type === 'audio_chunk' || (event.type === 'level' && Number(event.frames) > 0)) {
          if (!_firstFrameReceived) {
            _firstFrameReceived = true;
            if (_captureState === VOICE_STATES.CAPTURE_STARTING || _captureState === VOICE_STATES.DEVICE_SELECTED || _captureState === VOICE_STATES.INITIALIZING) {
              setCaptureState(VOICE_STATES.FIRST_FRAME_RECEIVED, { firstFrameReceived: true });
            }
          }
        } else if (event.type === 'speech') {
          setCaptureState(VOICE_STATES.SPEECH_DETECTED, { firstFrameReceived: true });
        }
        current.pending.onEvent?.(event);
      }
    }
  });
  return current;
}

function warmupCaptureWorker() {
  try {
    const cw = ensureCaptureWorker();
    return { ok: true, warm: Boolean(cw.ready || _captureWorkerWarm), started: true };
  } catch (err) {
    _lastWorkerError = err.message;
    return { ok: false, reason: err.message };
  }
}

function runViaCaptureWorker(mode, { signal, onEvent, device = 'auto', streamRate = 16000, refresh = false } = {}) {
  if (mode === 'devices' && !refresh && !captureWorker?.pending && _cachedDevices && !captureWorker?.ready) {
    return { promise: Promise.resolve({ type: 'devices', devices: _cachedDevices }), finish() {} };
  }
  if (captureWorker?.pending) {
    return null; // Fall back to isolated subprocess if busy
  }
  const current = ensureCaptureWorker();
  clearTimeout(current.idleTimer);
  let settled = false;
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  const timeoutMs = mode === 'devices' ? 12000 : 110000;
  const timer = setTimeout(() => settle(new Error('Voice operation timed out')), timeoutMs);
  timer.unref?.();

  const abort = () => {
    if (!settled && current === captureWorker && current.child.stdin.writable) {
      try { current.child.stdin.write(JSON.stringify({ cmd: 'cancel' }) + '\n'); } catch (_e) {}
    }
    settle(signal?.reason || new Error('Voice cancelled'));
  };

  function settle(error, value) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (current.pending && current.pending.settle === settle) {
      current.pending = null;
    }
    current.idleTimer = setTimeout(stopCaptureWorker, 1800000); // keep hot 30 min
    current.idleTimer.unref?.();
    if (error) reject(error);
    else resolve(value);
  }

  current.pending = { settle, onEvent };
  signal?.addEventListener('abort', abort, { once: true });

  if (mode === 'capture') {
    setCaptureState(VOICE_STATES.CAPTURE_STARTING, { firstFrameReceived: false, error: null });
  }
  const dispatchCmd = (err) => {
    if (settled) return;
    if (err) { settle(err); return; }
    try {
      const payload = mode === 'devices'
        ? { cmd: 'devices', refresh: Boolean(refresh) }
        : { cmd: 'capture', device: String(device), streamRate: streamRate === 24000 ? 24000 : 16000 };
      current.child.stdin.write(JSON.stringify(payload) + '\n');
    } catch (writeErr) {
      settle(writeErr);
    }
  };

  if (current.ready) dispatchCmd(null);
  else current.readyCallbacks.push(dispatchCmd);

  return {
    promise,
    finish: () => {
      if (!settled && current === captureWorker && current.child.stdin.writable) {
        try { current.child.stdin.write(JSON.stringify({ cmd: 'finish' }) + '\n'); } catch (_e) {}
      }
    }
  };
}

function voiceProcess(mode, { signal, onEvent, audioBase64, device = 'auto', streamRate = 16000, languageHint = 'auto', refresh = false } = {}) {
  signal?.throwIfAborted();
  if (mode === 'transcribe') return localTranscription(audioBase64, signal, { languageHint });
  if (mode === 'capture' || mode === 'devices') {
    const viaWorker = runViaCaptureWorker(mode, { signal, onEvent, device, streamRate, refresh });
    if (viaWorker) return viaWorker;
  }
  const python = discoverPython();
  const args = [script, mode, ...(mode === 'capture' ? [String(device), String(streamRate === 24000 ? 24000 : 16000)] : [])];
  const child = spawn(python, ['-u', ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let settled = false;
  let buffer = '';
  let stderr = '';
  let result;
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  const abort = () => settle(signal?.reason || new Error('Voice cancelled'));
  const timer = setTimeout(
    () => settle(new Error('Voice operation timed out')),
    mode === 'capture' ? 110000 : mode === 'devices' ? 12000 : 120000
  );
  timer.unref?.();

  function settle(error, value) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (child.exitCode === null) {
      try { child.kill(); } catch (_e) {}
    }
    if (error) reject(error);
    else resolve(value);
  }

  signal?.addEventListener('abort', abort, { once: true });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (data) => {
    buffer += data;
    if (buffer.length > 24 * 1024 * 1024) return settle(new Error('Voice payload too large'));
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      try {
        const event = JSON.parse(line);
        if (event.type === 'error') return settle(new Error(event.message));
        if (['audio', 'no_speech', 'incomplete_audio', 'transcript', 'devices'].includes(event.type)) result = event;
        else onEvent?.(event);
      } catch (e) {
        return settle(e);
      }
    }
  });
  child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-1200); });
  child.on('error', settle);
  child.stdin.on('error', () => {});
  child.on('close', (code) =>
    code === 0 && result
      ? settle(null, result)
      : settle(new Error('Voice engine unavailable: ' + stderr.slice(-300)))
  );

  return {
    promise,
    finish: () => {
      if (!settled && child.stdin.writable) child.stdin.write('finish\n');
    }
  };
}

// Persistent single-request-at-a-time local Faster Whisper worker.
let worker = null;

function stopLocalWorker() {
  stopCaptureWorker();
  const current = worker;
  if (!current) return;
  worker = null;
  _workerWarm = false;
  clearTimeout(current.timer);
  if (current.pending) current.pending.finish(new Error('Local transcription cancelled'));
  if (current.child.exitCode === null) {
    try { current.child.kill(); } catch (_e) {}
  }
}

function ensureWorker() {
  if (worker) return worker;
  const python = discoverPython();
  const activeModelDir = resolveLocalModelDir();
  const child = spawn(python, ['-u', script, 'worker', activeModelDir], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const current = (worker = { child, pending: null, timer: null, buffer: '', stderr: '', ready: false });

  function failed(msg) {
    if (current !== worker) return;
    _lastWorkerError = String(msg || current.stderr.slice(-300) || 'Local speech process unavailable');
    current.pending?.finish(new Error(_lastWorkerError));
    if (current === worker) {
      worker = null;
      _workerWarm = false;
      clearTimeout(current.timer);
      if (current.child.exitCode === null) {
        try { current.child.kill(); } catch (_e) {}
      }
    }
  }

  child.on('error', (err) => failed(err?.message));
  child.on('close', (code) => {
    if (current === worker) failed(`Local speech worker exited (code=${code})${current.stderr ? ': ' + current.stderr.slice(-240) : ''}`);
  });
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => {
    if (current === worker) current.stderr = (current.stderr + d.toString()).slice(-1200);
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (current !== worker) return;
    current.buffer += chunk;
    if (current.buffer.length > 2 * 1024 * 1024) return failed('Local speech worker output overflow');
    let nl;
    while ((nl = current.buffer.indexOf('\n')) !== -1) {
      const line = current.buffer.slice(0, nl).trim();
      current.buffer = current.buffer.slice(nl + 1);
      if (!line) continue;
      let event;
      try { event = JSON.parse(line); } catch { return failed('Malformed local speech worker JSON'); }
      if (event.type === 'worker_ready') {
        current.ready = true;
        _workerWarm = true;
        continue;
      }
      if (event.type === 'error') {
        if (current.pending) current.pending.finish(new Error(event.message || 'Local transcription error'));
        else _lastWorkerError = String(event.message || 'Local transcription error');
        continue;
      }
      if (event.type === 'transcript' && typeof event.transcript === 'string') {
        current.pending?.finish(null, event);
      }
    }
  });
  return current;
}

function warmupLocalWorker() {
  const cap = warmupCaptureWorker();
  if (!localModelReady()) return { ok: cap.ok, captureWarm: cap.warm, warm: false, reason: 'model_missing' };
  try {
    ensureWorker();
    return { ok: true, warm: _workerWarm, captureWarm: cap.warm, started: true };
  } catch (err) {
    _lastWorkerError = err.message;
    return { ok: false, reason: err.message };
  }
}

function localTranscription(audioBase64, signal, { languageHint = 'auto' } = {}) {
  if (worker?.pending) throw new Error('Local speech model busy');
  const current = ensureWorker();
  clearTimeout(current.timer);
  const promise = new Promise((resolve, reject) => {
    const abort = () => finish(signal?.reason || new Error('Voice cancelled'));
    const timer = setTimeout(() => finish(new Error('Local speech timed out')), 120000);
    timer.unref?.();
    function finish(error, event) {
      if (current.pending?.finish !== finish) return;
      current.pending = null;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) {
        if (current === worker) {
          worker = null;
          _workerWarm = false;
          if (current.child.exitCode === null) { try { current.child.kill(); } catch (_e) {} }
        }
        reject(error);
        return;
      }
      current.timer = setTimeout(() => {
        if (current === worker && !current.pending) {
          worker = null;
          _workerWarm = false;
          if (current.child.exitCode === null) { try { current.child.kill(); } catch (_e) {} }
        }
      }, 1800000);
      current.timer.unref?.();
      resolve(event);
    }
    current.pending = { finish };
    signal?.addEventListener('abort', abort, { once: true });
    current.child.stdin.write(JSON.stringify({ audioBase64, languageHint }) + '\n');
  });
  return { promise, finish() {} };
}

function waitUntilCaptureWarm(timeoutMs = 8000) {
  try {
    const cw = ensureCaptureWorker();
    if (cw.ready) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(Boolean(cw.ready)), Math.max(200, Number(timeoutMs) || 8000));
      t.unref?.();
      cw.readyCallbacks.push((err) => {
        clearTimeout(t);
        resolve(!err && Boolean(cw.ready));
      });
    });
  } catch (_e) {
    return Promise.resolve(false);
  }
}

function isWorkerWarm() {
  return Boolean(
    worker &&
    worker.ready === true &&
    _workerWarm &&
    worker.child &&
    worker.child.exitCode === null &&
    !worker.child.killed
  );
}

function resolveLocalBnOnnxModelDir() {
  const candidates = [
    process.env.DI_DIVE_BN_ONNX_MODEL ? path.resolve(process.env.DI_DIVE_BN_ONNX_MODEL) : null,
    path.join(root, 'assets', 'stt-bn-onnx'),
    path.join(root, 'assets', 'moonshine-base-bn'),
    path.join(root, 'assets', 'sherpa-onnx-bn')
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        const files = fs.readdirSync(dir);
        if (files.some((f) => /\.onnx$/i.test(f))) {
          return { ready: true, dir, files: files.filter((f) => /\.(?:onnx|txt|json)$/i.test(f)).slice(0, 8) };
        }
      }
    } catch (_e) {}
  }
  return { ready: false, dir: path.join(root, 'assets', 'stt-bn-onnx'), files: [] };
}

let _cachedTtsVoices = null;
function probeInstalledTtsVoicesReadOnly({ refresh = false } = {}) {
  if (_cachedTtsVoices && !refresh) return _cachedTtsVoices;
  const info = { platform: process.platform, voices: [], hasBengaliVoice: false, hasEnglishVoice: false };
  try {
    if (process.platform === 'win32') {
      const cmd =
        "Add-Type -AssemblyName System.Speech; " +
        "(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | " +
        "ForEach-Object { @{ name=$_.VoiceInfo.Name; culture=$_.VoiceInfo.Culture.Name; gender=$_.VoiceInfo.Gender.ToString() } } | ConvertTo-Json -Compress";
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', cmd],
        { encoding: 'utf8', windowsHide: true, timeout: 3500 }
      ).trim();
      if (out) {
        const parsed = JSON.parse(out);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        info.voices = list.filter((v) => v && v.name);
      }
    }
  } catch (_e) {}
  info.hasBengaliVoice = info.voices.some((v) => /^bn(?:-|$)/i.test(String(v.culture || '')) || /bangla|bengali/i.test(String(v.name || '')));
  info.hasEnglishVoice = info.voices.some((v) => /^en(?:-|$)/i.test(String(v.culture || '')));
  _cachedTtsVoices = info;
  return info;
}

function getVoiceCapabilityProfile({ hostStatus = null, refreshTts = false } = {}) {
  const whisperDir = resolveLocalModelDir();
  const whisperReady = isValidWhisperModelDir(whisperDir);
  const whisperTier = path.basename(whisperDir || '');
  const bnOnnx = resolveLocalBnOnnxModelDir();
  const tts = probeInstalledTtsVoicesReadOnly({ refresh: refreshTts });
  const hasGeminiKey = Boolean(String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim());
  const hasOpenAiKey = Boolean(String(process.env.OPENAI_API_KEY || '').trim());
  const multimodalPrimary = Boolean(hostStatus?.supportsAudioInput);

  const recommendedBnRoute = multimodalPrimary
    ? 'multimodal_host_direct_audio'
    : bnOnnx.ready
      ? 'local_onnx_bn_stt'
      : hasOpenAiKey || hasGeminiKey
        ? 'cloud_realtime_stt_with_browser_smart_live'
        : 'browser_smart_live_bn_bd';

  const guidance = [];
  if (!bnOnnx.ready && !multimodalPrimary && !hasOpenAiKey && !hasGeminiKey) {
    guidance.push('Use HUD Voice: Smart Live (Chrome bn-BD streaming) for real-time Bengali on text-only hosts, or place a quantized sherpa-onnx/moonshine-base-bn ONNX model in assets/stt-bn-onnx/.');
  }
  if (process.platform === 'win32' && !tts.hasBengaliVoice) {
    guidance.push('Windows Bengali TTS voice pack is not installed (only English voices detected); install Windows Bangla (Bangladesh) Speech pack in Settings -> Time & Language -> Speech for native spoken Bengali playback.');
  }

  return {
    whisper: {
      ready: whisperReady,
      modelTier: whisperTier,
      dir: whisperDir,
      suitableForRawBengaliCpu: /large-v3|medium/i.test(whisperTier)
    },
    bengaliOnnx: {
      ready: bnOnnx.ready,
      dir: bnOnnx.dir,
      files: bnOnnx.files,
      supportedEngines: ['sherpa-onnx', 'moonshine-base-bn']
    },
    cloudSttKeys: {
      geminiConfigured: hasGeminiKey,
      openaiConfigured: hasOpenAiKey
    },
    tts: {
      hasBengaliVoice: tts.hasBengaliVoice,
      hasEnglishVoice: tts.hasEnglishVoice,
      installedVoiceCount: tts.voices.length,
      cultures: [...new Set(tts.voices.map((v) => v.culture).filter(Boolean))]
    },
    recommendedBengaliRoute: recommendedBnRoute,
    guidance
  };
}

function getVoiceEngineStatus() {
  const nativeVoiceAvailable = isNativeVoiceAvailable();
  return {
    pythonPath: discoverPython(),
    localModelReady: localModelReady(),
    nativeVoiceAvailable,
    captureState: _captureState,
    firstFrameReceived: Boolean(_firstFrameReceived),
    captureStateUpdatedAt: _captureStateUpdatedAt,
    lastCaptureError: _lastCaptureError,
    captureWorkerRunning: Boolean(captureWorker && captureWorker.child.exitCode === null && !captureWorker.child.killed),
    captureWorkerWarm: Boolean(
      captureWorker &&
      captureWorker.ready === true &&
      _captureWorkerWarm &&
      captureWorker.child &&
      captureWorker.child.exitCode === null &&
      !captureWorker.child.killed
    ),
    cachedAutoDevice: _cachedAutoDevice,
    workerRunning: Boolean(worker && worker.child.exitCode === null && !worker.child.killed),
    workerWarm: isWorkerWarm(),
    lastWorkerError: _lastWorkerError || null
  };
}

module.exports = {
  VOICE_STATES,
  setCaptureState,
  isNativeVoiceAvailable,
  discoverPython,
  localModelReady,
  voiceProcess,
  warmupCaptureWorker,
  waitUntilCaptureWarm,
  stopCaptureWorker,
  warmupLocalWorker,
  stopLocalWorker,
  isWorkerWarm,
  getVoiceEngineStatus,
  resolveLocalBnOnnxModelDir,
  probeInstalledTtsVoicesReadOnly,
  getVoiceCapabilityProfile
};

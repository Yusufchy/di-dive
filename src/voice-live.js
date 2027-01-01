'use strict';

/**
 * DI Drive — Real-Time Voice Companion (Tier 4: Gemini Live 1)
 *
 * Bidirectional audio/screen/tool-calling client targeting `gemini-live-1` over
 * Gemini's BidiGenerateContent WebSocket, wired directly to DI Drive's `desktop_*`
 * MCP tools with instant barge-in and OS kill-switch abort.
 *
 * Zero external npm dependencies (pure Node.js >= 18).
 */

const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const DEFAULT_LIVE_MODEL = 'gemini-live-1';
const DEFAULT_LIVE_VOICE = 'Charon';
const DEFAULT_HUB_URL = 'http://127.0.0.1:17420';
const GEMINI_LIVE_WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const API_KEY_SYM = Symbol('diDriveGeminiApiKey');

const DEFAULT_SYSTEM_INSTRUCTION = [
  'You are DI Drive Voice Companion (by Digital Intelligence Review / VionixAI), a fast, safety-first Windows desktop co-pilot.',
  'Always follow the 4-Tier Hybrid Steering Ladder:',
  '- Tier 0 (Browser Fast-Path): For web browser tasks, check desktop_browser_handoff to delegate to running VionixAI Chrome Extension CDP/WebMCP hubs (:17380-:17410) before clicking browser pixels.',
  '- Tier 1 (Native Windows UIA): Prefer desktop_list_windows, desktop_ui_tree, desktop_find_elements, desktop_invoke, and desktop_set_value for deterministic zero-cursor-hijack control.',
  '- Tier 2 (Selective Delta Vision): Only capture desktop_screenshot (preferring deltaOnly / SoM) and call desktop_vision_locate (Gemini 4 Neon / Gemini Helium) when UIA has no semantic element.',
  '- Tier 3 (Visual Overlay & Break-Glass Safety): Use desktop_annotate to show non-activating guidance rings/banners. Never bypass Sensitive-Window Auto-Pause (password managers, UAC, banking). Confirm high-risk or destructive actions aloud first, and halt immediately on kill_switch (Ctrl+Alt+Shift+P or Double-Esc) or user barge-in.',
  'Keep spoken replies crisp, calm, and action-oriented.',
].join('\n');

const FALLBACK_DESKTOP_TOOLS = [
  {
    name: 'desktop_status',
    description: 'Read live DI Drive health, kill-switch/pause state, autonomy mode, active window, and Chrome federation status.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'desktop_list_windows',
    description: 'List visible top-level Windows desktop windows with hwnd, title, processName, and bounds.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: { type: 'string', description: 'Optional case-insensitive substring matching title or processName.' },
      },
    },
  },
  {
    name: 'desktop_focus_window',
    description: 'Focus, restore, maximize, minimize, snap, or close a desktop window.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Target window handle.' },
        titleContains: { type: 'string', description: 'Substring of window title.' },
        action: { type: 'string', enum: ['focus', 'maximize', 'minimize', 'snap_left', 'snap_right', 'center', 'close'] },
      },
    },
  },
  {
    name: 'desktop_ui_tree',
    description: 'Read Windows UI Automation semantic tree with short element refs (u_1, u_2, ...) and bounding boxes.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Optional target window handle (defaults to foreground window).' },
        maxDepth: { type: 'number', description: 'Maximum UIA traversal depth.' },
      },
    },
  },
  {
    name: 'desktop_find_elements',
    description: 'Search Windows UIA elements by name, controlType, or automationId.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring to match element name or automationId.' },
        controlType: { type: 'string', description: 'Optional UIA control type filter.' },
      },
    },
  },
  {
    name: 'desktop_invoke',
    description: 'Activate a UIA control directly via Invoke/Toggle/SelectionItem pattern without hijacking the cursor.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'UIA element ref (e.g. u_3).' },
        query: { type: 'string', description: 'Fallback semantic query if ref is omitted.' },
      },
    },
  },
  {
    name: 'desktop_set_value',
    description: 'Set text directly into a UIA input control via ValuePattern.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'UIA element ref.' },
        value: { type: 'string', description: 'Text value to write.' },
      },
      required: ['value'],
    },
  },
  {
    name: 'desktop_click',
    description: 'Click a UIA ref or physical (x, y) coordinates with smooth cubic-Bezier cursor motion.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Optional UIA ref to click.' },
        x: { type: 'number', description: 'Physical X coordinate.' },
        y: { type: 'number', description: 'Physical Y coordinate.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        clicks: { type: 'number', description: 'Click count (1-3).' },
      },
    },
  },
  {
    name: 'desktop_type',
    description: 'Type Unicode text into the focused control via Win32 SendInput.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type.' },
        pressEnter: { type: 'boolean', description: 'Press Enter after typing.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'desktop_hotkey',
    description: 'Send a keyboard shortcut chord such as Ctrl+C or Alt+Tab.',
    inputSchema: {
      type: 'object',
      properties: {
        keys: { type: 'string', description: 'Key chord string (e.g. Ctrl+S).' },
      },
      required: ['keys'],
    },
  },
  {
    name: 'desktop_screenshot',
    description: 'Capture DPI-aware desktop/window screenshot with 8x8 tile delta diff and optional Set-of-Marks.',
    inputSchema: {
      type: 'object',
      properties: {
        activeWindowOnly: { type: 'boolean' },
        deltaOnly: { type: 'boolean' },
        annotateSom: { type: 'boolean' },
        maxWidth: { type: 'number' },
      },
    },
  },
  {
    name: 'desktop_vision_locate',
    description: 'Selective Vision fallback (Gemini 4 Neon / Gemini Helium) for non-UIA canvases and graphics.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Visual element description to locate.' },
        fast: { type: 'boolean', description: 'Use Gemini Helium for ultra-low latency.' },
      },
      required: ['target'],
    },
  },
  {
    name: 'desktop_annotate',
    description: 'Draw click-through transparent guidance rings, boxes, or banners on screen without stealing focus.',
    inputSchema: {
      type: 'object',
      properties: {
        banner: { type: 'string', description: 'Top HUD guidance banner text.' },
        x: { type: 'number' },
        y: { type: 'number' },
        label: { type: 'string' },
        clear: { type: 'boolean' },
      },
    },
  },
  {
    name: 'desktop_safety',
    description: 'Pause or resume automation, switch autonomy mode (auto/ask/read_only), or inspect safety state.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'pause', 'resume', 'set_mode'] },
        mode: { type: 'string', enum: ['auto', 'ask', 'read_only'] },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'desktop_browser_handoff',
    description: 'Inspect running VionixAI Chrome Extension hubs (:17380-:17410) for Tier-0 CDP/WebMCP browser steering.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'probe'] },
      },
    },
  },
];

function redactSecrets(text, explicitSecret) {
  let out = String(text || '');
  if (explicitSecret && explicitSecret.length >= 6) {
    out = out.split(explicitSecret).join('[REDACTED_API_KEY]');
  }
  out = out.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED_API_KEY]');
  out = out.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]');
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  return out;
}

function resolveEnvApiKey(explicitKey) {
  if (typeof explicitKey === 'string' && explicitKey.trim()) return explicitKey.trim();
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  if (process.env.GOOGLE_API_KEY && process.env.GOOGLE_API_KEY.trim()) {
    return process.env.GOOGLE_API_KEY.trim();
  }
  return '';
}

function sanitizeSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object') {
    return { type: 'OBJECT', properties: {} };
  }

  const rawType = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  const typeMap = {
    object: 'OBJECT',
    string: 'STRING',
    number: 'NUMBER',
    integer: 'INTEGER',
    boolean: 'BOOLEAN',
    array: 'ARRAY',
  };
  const normalizedType = typeMap[String(rawType || 'object').toLowerCase()] || 'OBJECT';
  const out = { type: normalizedType };

  if (typeof schema.description === 'string' && schema.description.trim()) {
    out.description = schema.description.trim();
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0 && normalizedType === 'STRING') {
    out.enum = schema.enum.map((v) => String(v));
  }

  if (normalizedType === 'ARRAY') {
    out.items = schema.items ? sanitizeSchemaForGemini(schema.items) : { type: 'STRING' };
  }

  if (normalizedType === 'OBJECT') {
    const props = {};
    if (schema.properties && typeof schema.properties === 'object') {
      for (const [key, val] of Object.entries(schema.properties)) {
        props[key] = sanitizeSchemaForGemini(val);
      }
    }
    out.properties = props;
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      const validRequired = schema.required.filter((reqKey) => Object.prototype.hasOwnProperty.call(props, reqKey));
      if (validRequired.length > 0) {
        out.required = validRequired;
      }
    }
  }

  return out;
}

function loadDefaultToolsCatalog() {
  try {
    // Lazy-load sibling src/tools.js when available without coupling startup order.
    const toolsMod = require('./tools');
    if (toolsMod && Array.isArray(toolsMod.TOOLS) && toolsMod.TOOLS.length > 0) {
      return toolsMod.TOOLS;
    }
  } catch (_) {
    // Fallback to compact built-in desktop_* catalog.
  }
  return FALLBACK_DESKTOP_TOOLS;
}

/**
 * Converts DI Drive's `desktop_*` MCP tools into Gemini Live API `functionDeclarations`.
 *
 * @param {Array<object>} [toolsList]
 * @returns {Array<{ name: string, description: string, parameters: object }>}
 */
function buildDesktopToolDeclarations(toolsList) {
  const source = Array.isArray(toolsList) && toolsList.length > 0 ? toolsList : loadDefaultToolsCatalog();
  const declarations = [];
  const seen = new Set();

  for (const tool of source) {
    if (!tool || typeof tool.name !== 'string') continue;
    const name = tool.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const schema = tool.inputSchema || tool.parameters || { type: 'object', properties: {} };
    declarations.push({
      name,
      description:
        typeof tool.description === 'string' && tool.description.trim()
          ? tool.description.trim()
          : `Execute DI Drive tool ${name}.`,
      parameters: sanitizeSchemaForGemini(schema),
    });
  }

  return declarations;
}

/**
 * Builds a clean Gemini Live 1 session configuration for HUD, CLI, and WebSocket setup.
 * NEVER includes or leaks any raw API key string.
 *
 * @param {object} [options]
 * @param {string} [options.model]
 * @param {string} [options.voice]
 * @param {Array<object>} [options.tools]
 * @param {string} [options.systemInstruction]
 * @returns {object}
 */
function createVoiceSessionConfig({
  model = DEFAULT_LIVE_MODEL,
  voice = DEFAULT_LIVE_VOICE,
  tools,
  systemInstruction,
} = {}) {
  const shortModel =
    typeof model === 'string' && model.trim()
      ? model.trim().replace(/^models\//, '')
      : DEFAULT_LIVE_MODEL;
  const modelResource = `models/${shortModel}`;
  const selectedVoice =
    typeof voice === 'string' && voice.trim() ? voice.trim() : DEFAULT_LIVE_VOICE;
  const instructionText =
    typeof systemInstruction === 'string' && systemInstruction.trim()
      ? systemInstruction.trim()
      : DEFAULT_SYSTEM_INSTRUCTION;

  const functionDeclarations = buildDesktopToolDeclarations(tools);
  const apiKeyConfigured = Boolean(resolveEnvApiKey());

  return {
    model: shortModel,
    modelResource,
    wsEndpoint: GEMINI_LIVE_WS_URL,
    voice: selectedVoice,
    responseModalities: ['AUDIO'],
    apiKeyConfigured,
    toolCount: functionDeclarations.length,
    functionDeclarations,
    setup: {
      model: modelResource,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: selectedVoice,
            },
          },
        },
      },
      systemInstruction: {
        parts: [{ text: instructionText }],
      },
      tools: [
        {
          functionDeclarations,
        },
      ],
    },
  };
}

function summarizeToolResultForLive(toolName, result) {
  if (!result || typeof result !== 'object') {
    return { ok: true, result };
  }
  if (typeof result.base64 === 'string' && result.base64.length > 256) {
    const clone = Object.assign({}, result);
    clone.base64 = `[omitted ${result.base64.length} base64 chars; streamed as screen frame]`;
    return { ok: true, tool: toolName, result: clone };
  }
  return { ok: true, tool: toolName, result };
}

/**
 * Lightweight EventEmitter WebSocket client for Gemini Live 1 (`gemini-live-1`).
 * Supports bidirectional audio/screen/text turns, local `desktop_*` tool execution,
 * and instant barge-in / abort when DI Drive's `kill_switch` fires.
 */
class GeminiLiveVoiceClient extends EventEmitter {
  constructor({
    model = DEFAULT_LIVE_MODEL,
    voice = DEFAULT_LIVE_VOICE,
    tools,
    systemInstruction,
    apiKey,
    executeTool,
    wsFactory,
    wsEndpoint = GEMINI_LIVE_WS_URL,
    connectTimeoutMs = 15000,
  } = {}) {
    super();
    this[API_KEY_SYM] = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : '';
    this.sessionConfig = createVoiceSessionConfig({ model, voice, tools, systemInstruction });
    if (this[API_KEY_SYM]) {
      this.sessionConfig.apiKeyConfigured = true;
    }
    this.wsEndpoint = wsEndpoint;
    this._executeTool = typeof executeTool === 'function' ? executeTool : null;
    this._wsFactory = typeof wsFactory === 'function' ? wsFactory : null;
    this._connectTimeoutMs = Math.max(1000, Number(connectTimeoutMs) || 15000);

    this._ws = null;
    this.connected = false;
    this.setupComplete = false;
    this.aborted = false;
    this._turnEpoch = 0;
  }

  /**
   * Connects to Gemini Live BidiGenerateContent WebSocket and sends initial setup payload.
   */
  connect() {
    if (this.connected && this._ws) {
      return Promise.resolve({ connected: true, model: this.sessionConfig.model });
    }

    const key = resolveEnvApiKey(this[API_KEY_SYM]);
    if (!key) {
      return Promise.reject(
        new Error(
          'GEMINI_API_KEY is not set; set GEMINI_API_KEY to connect Gemini Live 1 real-time voice sessions.'
        )
      );
    }

    const WsCtor = this._wsFactory || globalThis.WebSocket;
    if (typeof WsCtor !== 'function') {
      return Promise.reject(
        new Error(
          'Global WebSocket is unavailable in this Node.js runtime; use Node.js >= 22 or provide a wsFactory.'
        )
      );
    }

    this.aborted = false;
    const targetUrl = `${this.wsEndpoint}?key=${encodeURIComponent(key)}`;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.disconnect(1000, 'connect_timeout');
          reject(new Error(`Gemini Live 1 connection timed out after ${this._connectTimeoutMs}ms.`));
        }
      }, this._connectTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      let ws;
      try {
        ws = this._wsFactory ? this._wsFactory(targetUrl) : new WsCtor(targetUrl);
      } catch (err) {
        clearTimeout(timer);
        reject(new Error(`Failed to open Gemini Live WebSocket: ${redactSecrets(err.message, key)}`));
        return;
      }

      this._ws = ws;

      const onOpen = () => {
        clearTimeout(timer);
        this.connected = true;
        this._sendJson({ setup: this.sessionConfig.setup });
        this.emit('connected', {
          model: this.sessionConfig.model,
          endpoint: this.wsEndpoint,
        });
        if (!settled) {
          settled = true;
          resolve({ connected: true, model: this.sessionConfig.model });
        }
      };

      const onMessage = (event) => {
        const data = event && event.data !== undefined ? event.data : event;
        this._handleIncoming(data).catch((err) => {
          this.emit('error', new Error(redactSecrets(err.message, key)));
        });
      };

      const onError = (event) => {
        const rawMsg = (event && event.message) || (event && event.error && event.error.message) || 'WebSocket error';
        const safeErr = new Error(redactSecrets(rawMsg, key));
        if (!settled) {
          clearTimeout(timer);
          settled = true;
          reject(safeErr);
          return;
        }
        this.emit('error', safeErr);
      };

      const onClose = (event) => {
        clearTimeout(timer);
        const code = event && typeof event.code === 'number' ? event.code : 1000;
        const reason = event && typeof event.reason === 'string' ? redactSecrets(event.reason, key) : '';
        this.connected = false;
        this.setupComplete = false;
        this._ws = null;
        this.emit('close', { code, reason });
        if (!settled) {
          settled = true;
          reject(new Error(`Gemini Live WebSocket closed before open (code ${code}).`));
        }
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', onOpen);
        ws.addEventListener('message', onMessage);
        ws.addEventListener('error', onError);
        ws.addEventListener('close', onClose);
      } else if (typeof ws.on === 'function') {
        ws.on('open', onOpen);
        ws.on('message', onMessage);
        ws.on('error', onError);
        ws.on('close', onClose);
      }
    });
  }

  _sendJson(payload) {
    if (!this._ws || !this.connected) {
      throw new Error('GeminiLiveVoiceClient is not connected.');
    }
    this._ws.send(JSON.stringify(payload));
  }

  sendTextTurn(text, { endOfTurn = true } = {}) {
    if (this.aborted) {
      throw new Error('Voice session is halted by kill_switch; call resumeAfterKillSwitch() first.');
    }
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    this._sendJson({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text: cleanText }],
          },
        ],
        turnComplete: Boolean(endOfTurn),
      },
    });
  }

  sendAudioChunk(audioData, mimeType = 'audio/pcm;rate=16000') {
    if (this.aborted || !this.connected) return false;
    const base64 = Buffer.isBuffer(audioData) ? audioData.toString('base64') : String(audioData || '');
    if (!base64) return false;
    this._sendJson({
      realtimeInput: {
        mediaChunks: [{ mimeType, data: base64 }],
      },
    });
    return true;
  }

  sendScreenFrame(frame, mimeType = 'image/jpeg') {
    if (this.aborted || !this.connected) return false;
    let data = '';
    let resolvedMime = mimeType;
    if (frame && typeof frame === 'object' && typeof frame.base64 === 'string') {
      data = frame.base64;
      resolvedMime = frame.mimeType || mimeType;
    } else if (Buffer.isBuffer(frame)) {
      data = frame.toString('base64');
    } else if (typeof frame === 'string') {
      data = frame;
    }
    if (!data) return false;
    this._sendJson({
      realtimeInput: {
        mediaChunks: [{ mimeType: resolvedMime, data }],
      },
    });
    return true;
  }

  /**
   * Instant user barge-in: invalidates in-flight tool responses and notifies listeners
   * to stop active TTS/audio playback immediately.
   */
  bargeIn(reason = 'user_barge_in') {
    this._turnEpoch += 1;
    const event = { reason, epoch: this._turnEpoch, ts: new Date().toISOString() };
    this.emit('bargeIn', event);
    if (this.connected && this._ws) {
      try {
        this._sendJson({
          clientContent: {
            turns: [],
            turnComplete: false,
          },
        });
      } catch (_) {
        // Best-effort interrupt frame.
      }
    }
    return event;
  }

  /**
   * Hard abort triggered when DI Drive's OS kill switch (Ctrl+Alt+Shift+P / Double-Esc) fires.
   */
  handleKillSwitch(reason = 'kill_switch') {
    this.aborted = true;
    this._turnEpoch += 1;
    const payload = { reason, aborted: true, ts: new Date().toISOString() };
    this.emit('bargeIn', payload);
    this.emit('killSwitch', payload);
    this.disconnect(1000, 'di_drive_kill_switch');
    return payload;
  }

  resumeAfterKillSwitch() {
    this.aborted = false;
    this.emit('resumed', { aborted: false, ts: new Date().toISOString() });
  }

  /**
   * Subscribes to a DI Drive NativeBridge or Hub EventEmitter so hardware kill_switch
   * events immediately abort voice output and pending tool execution.
   */
  attachKillSwitchSource(emitter) {
    if (!emitter || typeof emitter.on !== 'function') {
      return () => {};
    }
    const handler = (data) => {
      const reason = (data && data.reason) || 'native_kill_switch';
      this.handleKillSwitch(reason);
    };
    emitter.on('kill_switch', handler);
    return () => {
      if (typeof emitter.off === 'function') emitter.off('kill_switch', handler);
      else if (typeof emitter.removeListener === 'function') emitter.removeListener('kill_switch', handler);
    };
  }

  disconnect(code = 1000, reason = 'client_close') {
    if (!this._ws) {
      this.connected = false;
      this.setupComplete = false;
      return;
    }
    const ws = this._ws;
    this._ws = null;
    this.connected = false;
    this.setupComplete = false;
    try {
      ws.close(code, reason);
    } catch (_) {
      // Ignore close errors on already-closed sockets.
    }
  }

  async _handleIncoming(rawData) {
    let text = '';
    if (typeof rawData === 'string') {
      text = rawData;
    } else if (Buffer.isBuffer(rawData)) {
      text = rawData.toString('utf8');
    } else if (rawData instanceof ArrayBuffer) {
      text = Buffer.from(rawData).toString('utf8');
    } else if (rawData && typeof rawData.text === 'function') {
      text = await rawData.text();
    } else {
      text = String(rawData || '');
    }

    if (!text.trim()) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch (_) {
      return;
    }

    this.emit('message', msg);

    if (msg.setupComplete) {
      this.setupComplete = true;
      this.emit('setupComplete', msg.setupComplete);
    }

    if (msg.serverContent) {
      if (msg.serverContent.interrupted) {
        this._turnEpoch += 1;
        this.emit('bargeIn', { reason: 'server_interrupted', epoch: this._turnEpoch });
      }
      const parts =
        msg.serverContent.modelTurn && Array.isArray(msg.serverContent.modelTurn.parts)
          ? msg.serverContent.modelTurn.parts
          : [];
      for (const part of parts) {
        if (part && typeof part.text === 'string' && part.text.length > 0) {
          this.emit('text', { text: part.text });
        }
        const inline = part && (part.inlineData || part.inline_data);
        if (inline && typeof inline.data === 'string') {
          this.emit('audio', {
            mimeType: inline.mimeType || inline.mime_type || 'audio/pcm;rate=24000',
            data: inline.data,
          });
        }
      }
      if (msg.serverContent.turnComplete) {
        this.emit('turnComplete');
      }
    }

    if (msg.toolCallCancellation) {
      this._turnEpoch += 1;
      this.emit('toolCallCancellation', msg.toolCallCancellation);
    }

    if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
      await this._dispatchToolCalls(msg.toolCall.functionCalls);
    }
  }

  async _dispatchToolCalls(functionCalls) {
    const epoch = this._turnEpoch;
    const functionResponses = [];

    for (const call of functionCalls) {
      const id = call && call.id ? String(call.id) : undefined;
      const name = call && call.name ? String(call.name) : '';
      const args = (call && call.args && typeof call.args === 'object') ? call.args : {};

      if (this.aborted || epoch !== this._turnEpoch) {
        functionResponses.push({
          id,
          name,
          response: { ok: false, aborted: true, error: 'Aborted by DI Drive kill_switch or barge-in.' },
        });
        continue;
      }

      this.emit('toolCall', { id, name, args });

      if (!this._executeTool) {
        functionResponses.push({
          id,
          name,
          response: { ok: false, error: 'No executeTool handler configured on GeminiLiveVoiceClient.' },
        });
        continue;
      }

      try {
        const result = await this._executeTool(name, args);
        if (this.aborted || epoch !== this._turnEpoch) {
          return;
        }
        if (result && typeof result === 'object' && typeof result.base64 === 'string' && this.connected) {
          this.sendScreenFrame(result);
        }
        functionResponses.push({
          id,
          name,
          response: summarizeToolResultForLive(name, result),
        });
      } catch (err) {
        if (this.aborted || epoch !== this._turnEpoch) {
          return;
        }
        functionResponses.push({
          id,
          name,
          response: {
            ok: false,
            error: redactSecrets(err && err.message ? err.message : String(err), this[API_KEY_SYM]),
          },
        });
      }
    }

    if (this.aborted || epoch !== this._turnEpoch || !this.connected) {
      return;
    }

    const responsePayload = {
      toolResponse: {
        functionResponses,
      },
    };
    this._sendJson(responsePayload);
    this.emit('toolResponse', responsePayload.toolResponse);
  }
}

function readLocalHubTokenFallback() {
  try {
    const tokenPath = fs.existsSync(path.join(os.homedir(), '.di-dive', 'token'))
      ? path.join(os.homedir(), '.di-dive', 'token')
      : path.join(os.homedir(), '.di-drive', 'token');
    if (fs.existsSync(tokenPath)) {
      return fs.readFileSync(tokenPath, 'utf8').trim();
    }
  } catch (_) {
    // Ignore missing or unreadable local token file.
  }
  return '';
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 2500) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  if (timer && typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetch(url, Object.assign({}, options, {
      signal: controller ? controller.signal : undefined,
    }));
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * CLI helper for `di-dive voice`: checks local hub health, prints Gemini Live 1
 * status & HUD URL (`http://127.0.0.1:17420/hud`), and provides an interactive
 * text/voice-test loop when attached to a TTY.
 *
 * @param {string} [hubUrl='http://127.0.0.1:17420']
 * @param {string} [token]
 */
async function runVoiceCli(hubUrl = DEFAULT_HUB_URL, token) {
  const baseUrl = String(hubUrl || DEFAULT_HUB_URL).replace(/\/+$/, '');
  const hudUrl = `${baseUrl}/hud`;
  const authToken = (typeof token === 'string' && token.trim()) || readLocalHubTokenFallback();
  const localConfig = createVoiceSessionConfig();

  let hubHealth = null;
  let hubOnline = false;
  let remoteVoiceConfig = null;

  try {
    const healthRes = await fetchJsonWithTimeout(`${baseUrl}/health`, { method: 'GET' }, 2500);
    if (healthRes.ok && healthRes.json) {
      hubOnline = true;
      hubHealth = healthRes.json;
    }
  } catch (_) {
    hubOnline = false;
  }

  if (hubOnline && authToken) {
    try {
      const cfgRes = await fetchJsonWithTimeout(
        `${baseUrl}/api/voice/config`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${authToken}` },
        },
        2500
      );
      if (cfgRes.ok && cfgRes.json) {
        remoteVoiceConfig = cfgRes.json;
      }
    } catch (_) {
      // Fall back to local voice session config.
    }
  }

  const activeConfig = remoteVoiceConfig || localConfig;

  console.log('============================================================');
  console.log(' DI Drive — Gemini Live 1 Voice Companion');
  console.log('============================================================');
  console.log(` Hub Status     : ${hubOnline ? 'ONLINE' : 'OFFLINE'} (${baseUrl})`);
  console.log(` Command HUD    : ${hudUrl}`);
  console.log(` Live Model     : ${activeConfig.model || DEFAULT_LIVE_MODEL} (${activeConfig.modelResource || `models/${DEFAULT_LIVE_MODEL}`})`);
  console.log(` Voice          : ${activeConfig.voice || DEFAULT_LIVE_VOICE}`);
  console.log(` Desktop Tools  : ${activeConfig.toolCount || (activeConfig.functionDeclarations ? activeConfig.functionDeclarations.length : 0)} function declarations`);
  console.log(
    ` GEMINI_API_KEY : ${activeConfig.apiKeyConfigured ? 'CONFIGURED (ready for Live Audio)' : 'NOT SET (set GEMINI_API_KEY to enable Live Audio; local HUD & UIA work offline)'}`
  );
  console.log(' Kill Switch    : Ctrl+Alt+Shift+P  or  Double-Esc');
  console.log('============================================================');

  if (!hubOnline) {
    console.log('Tip: Start the local hub & Command HUD first with: di-dive hud');
  }

  const nonInteractive =
    !process.stdin.isTTY ||
    process.argv.includes('--status') ||
    process.argv.includes('--check') ||
    process.argv.includes('--once');

  if (nonInteractive) {
    return {
      ok: true,
      hubOnline,
      hudUrl,
      health: hubHealth,
      voiceConfig: activeConfig,
    };
  }

  const callHubTool = async (tool, params = {}) => {
    if (!hubOnline) {
      throw new Error(`DI Dive hub is offline at ${baseUrl}. Start it with "di-dive hud".`);
    }
    if (!authToken) {
      throw new Error('Hub Bearer token not found (~/.di-dive/token).');
    }
    const res = await fetchJsonWithTimeout(
      `${baseUrl}/api/tool`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ tool, params }),
      },
      15000
    );
    if (!res.ok) {
      throw new Error(`Hub tool ${tool} failed (${res.status}): ${res.text.slice(0, 200)}`);
    }
    return res.json;
  };

  let liveClient = null;
  console.log('Commands: /status  /windows  /pause  /resume  /live  /barge  /quit');
  console.log('Type a command or prompt (press Ctrl+C or /quit to exit):');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'di-dive-voice> ',
  });
  rl.prompt();

  await new Promise((resolve) => {
    rl.on('line', async (rawLine) => {
      const line = rawLine.trim();
      if (!line) {
        rl.prompt();
        return;
      }
      if (line === '/quit' || line === '/exit') {
        if (liveClient) liveClient.disconnect();
        rl.close();
        return;
      }

      try {
        if (line === '/status') {
          const out = await callHubTool('desktop_status');
          console.log(JSON.stringify(out, null, 2));
        } else if (line === '/windows') {
          const out = await callHubTool('desktop_list_windows');
          console.log(JSON.stringify(out, null, 2));
        } else if (line === '/pause' || line === '/resume') {
          const action = line.slice(1);
          if (action === 'pause' && liveClient) liveClient.handleKillSwitch('cli_pause');
          const out = await callHubTool('desktop_safety', { action, reason: 'voice_cli' });
          console.log(JSON.stringify(out, null, 2));
        } else if (line === '/barge') {
          if (liveClient) {
            liveClient.bargeIn('cli_barge_in');
            console.log('[voice] Barge-in sent.');
          } else {
            console.log('[voice] Live session not connected. Run /live first.');
          }
        } else if (line === '/live') {
          if (liveClient && liveClient.connected) {
            console.log('[voice] Already connected to Gemini Live 1.');
          } else {
            liveClient = new GeminiLiveVoiceClient({
              executeTool: (name, args) => callHubTool(name, args),
            });
            liveClient.on('text', ({ text }) => console.log(`[gemini-live-1] ${text}`));
            liveClient.on('toolCall', ({ name }) => console.log(`[tool] Executing ${name}...`));
            liveClient.on('bargeIn', ({ reason }) => console.log(`[voice] Barge-in (${reason})`));
            liveClient.on('error', (err) => console.error(`[voice error] ${err.message}`));
            await liveClient.connect();
            console.log(`[voice] Connected to ${DEFAULT_LIVE_MODEL}. Type any instruction to send a live turn.`);
          }
        } else if (liveClient && liveClient.connected) {
          liveClient.sendTextTurn(line);
        } else {
          console.log(`Unknown command "${line}". Use /status, /windows, /pause, /resume, /live, or /quit.`);
        }
      } catch (err) {
        console.error(`[error] ${err.message}`);
      }
      rl.prompt();
    });

    rl.on('close', () => {
      if (liveClient) liveClient.disconnect();
      resolve();
    });
  });

  return {
    ok: true,
    hubOnline,
    hudUrl,
    health: hubHealth,
    voiceConfig: activeConfig,
  };
}

module.exports = {
  createVoiceSessionConfig,
  GeminiLiveVoiceClient,
  DEFAULT_LIVE_MODEL,
  buildDesktopToolDeclarations,
  runVoiceCli,
};

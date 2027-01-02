/**
 * Shared MCP 2025-11-25 / 2025-06-18 Protocol Engine for DI Drive (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Used identically by both stdio (`src/mcp-server.js`) and Streamable HTTP (`POST /mcp` in `src/hub.js`).
 *
 * Features:
 *   - 22 desktop_* tools with MCP 2025-11-25 annotations & toolset profile filtering
 *   - Image content blocks for `desktop_screenshot`
 *   - Spotlighting provenance wrappers on `desktop_ui_tree` and `desktop_clipboard`
 *   - `structuredContent` alongside LLM text blocks
 *   - 6 live `didrive://` resources (including `didrive://audit`)
 *   - 5 built-in automation & safety playbooks (prompts)
 *   - `notifications/progress` and `notifications/cancelled` handling
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { TOOLS, TOOLSETS, getToolByName, getToolsForProfile, normalizeParams, validateToolArgs } = require('./tools');
const { spotlightUntrustedText } = require('./security');
const { detectClientProfile } = require('./harness-collab');

const COMPANION_APP_URI = 'ui://di-dive/companion.html';
const COMPANION_APP_HTML_PATH = path.resolve(__dirname, '..', 'ui', 'companion-app.html');

const SUPPORTED_PROTOCOLS = Object.freeze([
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05'
]);

const RESOURCES = Object.freeze([
  {
    uri: 'didrive://status',
    name: 'DI Drive Live Status',
    description: 'Real-time DI Drive hub health, native daemon status, pause/kill-switch latch, autonomy mode, active window, and UIA/Vision metrics.',
    mimeType: 'application/json'
  },
  {
    uri: 'didrive://windows',
    name: 'Visible Windows Inventory',
    description: 'Live JSON list of visible top-level Windows desktop windows with HWND, processName, bounds, browser flags, and safety classification.',
    mimeType: 'application/json'
  },
  {
    uri: 'didrive://telemetry',
    name: 'Local Privacy-First Telemetry & Learnings',
    description: '100% local tool latency P50/P95, UIA vs Vision efficiency ratio, Chrome delegations, safety blocks, and error hotspots.',
    mimeType: 'application/json'
  },
  {
    uri: 'didrive://chrome-federation',
    name: 'VionixAI Chrome Extension Federation Status',
    description: 'Live health probe of local VionixAI Chrome Extension hubs (:17380 Antigravity, :17390 DeepSeek, :17400 Codex, :17410 Claude).',
    mimeType: 'application/json'
  },
  {
    uri: 'didrive://safety',
    name: 'Break-Glass Safety & Autonomy State',
    description: 'Current pause state, hardware kill-switch hotkey, autonomy mode (auto/ask/read_only), and recent sensitive-window auto-pause events.',
    mimeType: 'application/json'
  },
  {
    uri: 'didrive://audit',
    name: 'Transparent Local Action Audit & Security Disclosure',
    description: 'Plain-English security & privacy disclosure (loopback boundary, opt-in cloud policy, kill switches, audit log path) plus privacy-scrubbed audit trail of recent allowed and blocked desktop actions.',
    mimeType: 'application/json'
  },
  {
    uri: COMPANION_APP_URI,
    name: 'DI Dive Companion Side-Pane UI',
    description: 'Interactive Skydive-grade DI Dive companion panel for Antigravity side pane and sidebar: ON/OFF Kill Switch, Autonomy Mode, Floating Host-Dock control, Universal AI Host Connector, and Smooth Cursor test.',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false
      }
    }
  }
]);

const PROMPTS = Object.freeze([
  {
    name: 'uia-first-workflow',
    description: 'Steer any native Windows application deterministically using Tier-1 UI Automation (desktop_ui_tree -> desktop_invoke / desktop_set_value) before touching pixels.',
    arguments: [
      { name: 'app', description: 'Optional target application name or window title.', required: false },
      { name: 'goal', description: 'Desired desktop task objective.', required: true }
    ]
  },
  {
    name: 'hybrid-vision-fallback',
    description: 'Handle non-UIA canvases, charts, Electron custom controls, or games using desktop_screenshot(deltaOnly=true) + desktop_vision_locate (Gemini 4 Neon / Helium).',
    arguments: [
      { name: 'target', description: 'Visual element description to locate and interact with.', required: true }
    ]
  },
  {
    name: 'safe-multi-step-automation',
    description: 'Run an atomic multi-step desktop macro with desktop_batch_actions, Skydive desktop_annotate guidance rings, and Break-Glass safety verification.',
    arguments: [
      { name: 'workflow', description: 'Summary of the multi-step desktop workflow.', required: true }
    ]
  },
  {
    name: 'browser-chrome-federation',
    description: 'Detect browser windows and delegate web automation directly to VionixAI Chrome Extension hubs (:17380-:17410) for CDP/WebMCP speed.',
    arguments: [
      { name: 'url', description: 'Optional target web URL.', required: false },
      { name: 'intent', description: 'Web automation goal.', required: false }
    ]
  },
  {
    name: 'voice-live-steering',
    description: 'Launch and verify real-time Gemini Live 1 voice-to-desktop steering through the DI Drive Command HUD.',
    arguments: [
      { name: 'mode', description: 'Preferred autonomy mode ("auto" or "ask").', required: false }
    ]
  }
]);

function formatToolResult(name, result, rawArgs = {}) {
  if (name === 'desktop_click' && result && result.dryRun === true && result.crop && result.crop.base64) {
    const { base64, ...cropMeta } = result.crop;
    const meta = { ...result, crop: cropMeta };
    const mimeType = result.crop.mimeType || 'image/png';
    return {
      content: [
        { type: 'image', data: base64, mimeType },
        { type: 'text', text: JSON.stringify(meta, null, 2) }
      ],
      structuredContent: meta
    };
  }

  if (name === 'desktop_screenshot' && result && result.base64) {
    const { base64, ...meta } = result;
    const mimeType = result.mimeType || (result.format === 'png' ? 'image/png' : 'image/jpeg');
    return {
      content: [
        { type: 'image', data: base64, mimeType },
        { type: 'text', text: JSON.stringify(meta, null, 2) }
      ],
      structuredContent: meta
    };
  }

  if (name === 'desktop_ui_tree' && result && typeof result === 'object') {
    const win = result.window || {};
    const origin = `${win.processName || 'windows'}:${win.title || 'desktop'}`;
    const rawTree = result.formattedTree || '(no interactive UIA elements)';
    const spot = spotlightUntrustedText(rawTree, { origin, sourceType: 'UIA_TREE' });
    const header = [
      `Window: "${win.title || ''}" (process=${win.processName || 'unknown'}, hwnd=${win.hwnd || 0})`,
      `Elements: ${result.elementCount ?? (result.elements ? result.elements.length : 0)} (${result.elapsedMs ?? 0}ms)`
    ].join('\n');
    const structured = {
      ...result,
      provenance: spot.provenance
    };
    return {
      content: [{ type: 'text', text: `${header}\n\n${spot.framed}` }],
      structuredContent: structured
    };
  }

  if (
    name === 'desktop_clipboard' &&
    result &&
    typeof result === 'object' &&
    String(result.action || rawArgs.action || 'get').toLowerCase() !== 'set'
  ) {
    const spot = spotlightUntrustedText(result.text || '', {
      origin: 'windows-clipboard',
      sourceType: 'CLIPBOARD'
    });
    const structured = {
      ...result,
      provenance: spot.provenance
    };
    return {
      content: [{ type: 'text', text: spot.framed }],
      structuredContent: structured
    };
  }

  const out = {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
  };
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    out.structuredContent = result;
  }
  return out;
}

function renderPromptMessages(name, args = {}) {
  switch (name) {
    case 'uia-first-workflow':
      return {
        description: 'Tier-1 UIA-first deterministic Windows automation workflow',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Goal: ${args.goal || 'Inspect and control target Windows application'}. ` +
                `${args.app ? `Target app: "${args.app}". ` : ''}` +
                'Follow the DI Drive 4-Tier ladder: (1) Check desktop_status and desktop_list_windows; ' +
                '(2) Read the Windows UIA semantic tree with desktop_ui_tree; ' +
                '(3) Prefer background-safe desktop_invoke and desktop_set_value by ref (u_1, u_2, ...) before any pixel click; ' +
                '(4) Verify completion with desktop_wait_for or desktop_ui_tree.'
            }
          }
        ]
      };
    case 'hybrid-vision-fallback':
      return {
        description: 'Tier-2 selective vision grounding with Gemini 4 Neon / Gemini Helium',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Locate visual target "${args.target || 'requested canvas control'}" when UIA does not expose it: ` +
                'First call desktop_ui_tree to confirm UIA lacks the control, then call desktop_vision_locate ' +
                '(compact crop <= 1024px, annotate=true) to get exact physical screen coordinates, and interact with desktop_click(smooth=true).'
            }
          }
        ]
      };
    case 'safe-multi-step-automation':
      return {
        description: 'Atomic batch automation with Skydive overlay guidance and Break-Glass safety',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Execute workflow "${args.workflow || 'multi-step desktop task'}" cleanly: ` +
                'Verify desktop_safety(action="status"), show a non-activating banner with desktop_annotate, ' +
                'batch deterministic steps inside desktop_batch_actions, and clear annotations on completion.'
            }
          }
        ]
      };
    case 'browser-chrome-federation':
      return {
        description: 'Tier-0 handoff to running VionixAI Chrome Extension hubs',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Call desktop_browser_handoff(${args.url ? `url="${args.url}", ` : ''}` +
                `intent="${args.intent || 'automate browser tab'}") to detect online VionixAI Chrome Extension hubs (:17380-:17410). ` +
                'If a hub is online, delegate web actions to its CDP/WebMCP tools instead of OS mouse clicks.'
            }
          }
        ]
      };
    case 'voice-live-steering':
      return {
        description: 'Gemini Live 1 real-time voice-to-desktop steering setup',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Verify DI Drive status via desktop_status, set autonomy mode to "${args.mode || 'ask'}" via desktop_safety(action="set_mode") for safe voice confirmation, ` +
                'and direct the user to the Command HUD at http://127.0.0.1:17420/hud to start a Gemini Live 1 voice steering session.'
            }
          }
        ]
      };
    default:
      throw new Error(`Unknown prompt: ${name}`);
  }
}

function createMcpDispatcher({
  serverInfo,
  instructions,
  toolsetProfile = 'all',
  executeTool,
  onProgressNotification,
  onClientInitialize
}) {
  const activeTools = getToolsForProfile(toolsetProfile);
  const activeToolMap = new Map(activeTools.map((t) => [t.name, t]));
  const inFlightRequests = new Map();
  let activeClientInfo = null;
  let activeHostProfile = null;

  async function readResource(uri) {
    if (uri === 'didrive://status') {
      const data = await executeTool('desktop_status', {}, 15000);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    if (uri === 'didrive://windows') {
      const data = await executeTool('desktop_list_windows', {}, 15000);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    if (uri === 'didrive://telemetry') {
      const data = await executeTool('_hub_telemetry', {}, 5000);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    if (uri === 'didrive://chrome-federation') {
      const data = await executeTool('_hub_chrome_federation', {}, 5000);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    if (uri === 'didrive://safety') {
      const data = await executeTool('desktop_safety', { action: 'status' }, 5000);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    if (uri === 'didrive://audit') {
      const data = await executeTool('_hub_audit', {}, 5000);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    if (uri === COMPANION_APP_URI) {
      const customPath = process.env.DI_DIVE_COMPANION_HTML || COMPANION_APP_HTML_PATH;
      const html = fs.readFileSync(customPath, 'utf8');
      return {
        contents: [
          {
            uri,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
            _meta: {
              ui: {
                prefersBorder: false
              }
            }
          }
        ]
      };
    }
    throw new Error(`Unknown resource URI: ${uri}`);
  }

  function handleNotification(msg) {
    if (msg && msg.method === 'notifications/cancelled') {
      const reqId = msg.params?.requestId;
      const ctrl = inFlightRequests.get(reqId);
      if (ctrl) {
        ctrl.abort(new Error(msg.params?.reason || 'Cancelled by MCP client'));
        inFlightRequests.delete(reqId);
      }
    }
  }

  async function handleRequest(msg) {
    const { id, method, params = {} } = msg || {};

    switch (method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        const negotiatedProtocol = SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0];
        if (params && params.clientInfo && typeof params.clientInfo === 'object') {
          activeClientInfo = {
            name: String(params.clientInfo.name || '').slice(0, 120),
            version: String(params.clientInfo.version || '').slice(0, 64)
          };
          const detected = detectClientProfile({ clientInfo: activeClientInfo });
          activeHostProfile = detected ? detected.id : null;
          if (typeof onClientInitialize === 'function') {
            try {
              onClientInitialize({
                clientInfo: activeClientInfo,
                hostProfile: activeHostProfile,
                protocolVersion: negotiatedProtocol
              });
            } catch (_e) {}
          }
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: negotiatedProtocol,
            capabilities: {
              tools: { listChanged: true },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false }
            },
            serverInfo,
            instructions
          }
        };
      }

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: activeTools } };

      case 'tools/call': {
        const name = params.name;
        const tool = activeToolMap.get(name);
        if (!tool) {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } };
        }
        const rawArgs = params.arguments || {};
        if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `Invalid arguments for "${name}": expected a JSON object.` }]
            }
          };
        }
        const prepared = normalizeParams(name, rawArgs);
        const validation = validateToolArgs(name, prepared);
        if (!validation.ok) {
          if (validation.unknownTool) {
            return { jsonrpc: '2.0', id, error: { code: -32602, message: validation.error } };
          }
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: validation.error }]
            }
          };
        }
        const ctrl = new AbortController();
        inFlightRequests.set(id, ctrl);
        const progressToken = params._meta?.progressToken;
        const onProgress =
          progressToken !== undefined && typeof onProgressNotification === 'function'
            ? (ev) => {
                onProgressNotification({
                  jsonrpc: '2.0',
                  method: 'notifications/progress',
                  params: {
                    progressToken,
                    progress: ev.progress ?? 0,
                    total: ev.total ?? undefined,
                    message: ev.message || ''
                  }
                });
              }
            : null;
        try {
          const callTimeout = Math.max(30000, Number(prepared.timeoutMs) || 30000);
          const result = await executeTool(name, prepared, callTimeout, {
            onProgress,
            signal: ctrl.signal,
            ...(activeClientInfo ? { clientInfo: activeClientInfo, hostProfile: activeHostProfile } : {})
          });
          return { jsonrpc: '2.0', id, result: formatToolResult(name, result, rawArgs) };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: err?.message || String(err) }]
            }
          };
        } finally {
          inFlightRequests.delete(id);
        }
      }

      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };

      case 'resources/read': {
        try {
          const res = await readResource(params.uri);
          return { jsonrpc: '2.0', id, result: res };
        } catch (err) {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: err.message } };
        }
      }

      case 'prompts/list':
        return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };

      case 'prompts/get': {
        try {
          const res = renderPromptMessages(params.name, params.arguments || {});
          return { jsonrpc: '2.0', id, result: res };
        } catch (err) {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: err.message } };
        }
      }

      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }
  }

  return {
    handleRequest,
    handleNotification,
    activeTools,
    getClientContext: () => ({ clientInfo: activeClientInfo, hostProfile: activeHostProfile }),
    RESOURCES,
    PROMPTS,
    TOOLSETS
  };
}

module.exports = {
  SUPPORTED_PROTOCOLS,
  RESOURCES,
  PROMPTS,
  getToolByName,
  validateToolArgs,
  formatToolResult,
  renderPromptMessages,
  createMcpDispatcher
};

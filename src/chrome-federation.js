/**
 * Tier-0 Chrome Extension Federation for DI Drive (v0.1.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Probes running local VionixAI Chrome Extension hubs:
 *   - 17380: Gemini Antigravity in Chrome (`antigravity-chrome`)
 *   - 17390: DeepSeek Harness in Chrome   (`deepseek-chrome`)
 *   - 17400: ChatGPT Codex in Chrome      (`codex-chrome`)
 *   - 17410: Claude Code in Chrome        (`claude-chrome`)
 *
 * When a browser task can be handled directly via CDP / WebMCP, DI Drive recommends
 * delegating to an online Chrome hub instead of falling back to OS mouse/pixel clicks.
 */

'use strict';

const fs = require('node:fs');
const { CHROME_FEDERATION_HUBS } = require('./config');

const DEFAULT_PROBE_TIMEOUT_MS = 600;
const DEFAULT_CALL_TIMEOUT_MS = 30000;
const BROWSER_PROCESS_RE = /^(?:chrome|msedge|brave|vivaldi|opera|firefox|chromium|arc|waterfox)(?:\.exe)?$/i;
const BROWSER_TITLE_RE = /\s[-–—]\s(?:Google Chrome|Microsoft Edge|Brave|Mozilla Firefox|Opera|Vivaldi)\s*$/i;

const READ_ONLY_CHROME_TOOLS = Object.freeze(new Set([
  'chrome_status',
  'chrome_list_tabs',
  'chrome_read_page',
  'chrome_deep_read',
  'chrome_get_page_text',
  'chrome_find_elements',
  'chrome_inspect_element',
  'chrome_read_multiple_tabs',
  'chrome_audit_page',
  'chrome_extract_data',
  'chrome_screenshot',
  'chrome_get_console_logs',
  'chrome_get_network_logs',
  'chrome_track_downloads',
  'chrome_watch_page',
  'chrome_performance_trace',
  'chrome_memory_audit'
]));

function isReadOnlyChromeTool(toolName) {
  return READ_ONLY_CHROME_TOOLS.has(String(toolName || '').trim());
}

/**
 * Normalizes common parameter aliases on chrome_* MCP tool calls and deletes
 * alias keys so strict JSON Schema validators on VionixAI Chrome hubs pass.
 */
function normalizeChromeToolArgs(toolName, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
  const name = String(toolName || '').trim().toLowerCase();

  if (name === 'chrome_evaluate') {
    const hasExpr =
      args.expression !== undefined &&
      args.expression !== null &&
      (typeof args.expression !== 'string' || args.expression.trim().length > 0);
    if (!hasExpr) {
      for (const alias of ['code', 'script', 'js']) {
        const val = args[alias];
        const valid = val !== undefined && val !== null && (typeof val !== 'string' || val.trim().length > 0);
        if (valid) {
          args.expression = val;
          break;
        }
      }
    }
    delete args.code;
    delete args.script;
    delete args.js;
  } else if (name === 'chrome_open_url') {
    const hasUrl =
      args.url !== undefined &&
      args.url !== null &&
      (typeof args.url !== 'string' || args.url.trim().length > 0);
    if (!hasUrl) {
      for (const alias of ['href', 'uri']) {
        const val = args[alias];
        const valid = val !== undefined && val !== null && (typeof val !== 'string' || val.trim().length > 0);
        if (valid) {
          args.url = val;
          break;
        }
      }
    }
    delete args.href;
    delete args.uri;
  } else if (name === 'chrome_click' || name === 'chrome_type' || name === 'chrome_fill_form') {
    const hasSelector =
      args.selector !== undefined &&
      args.selector !== null &&
      (typeof args.selector !== 'string' || args.selector.trim().length > 0);
    if (!hasSelector && args.css !== undefined && args.css !== null) {
      if (typeof args.css !== 'string' || args.css.trim().length > 0) {
        args.selector = args.css;
      }
    }
    delete args.css;

    if (name === 'chrome_type') {
      if ((args.text === undefined || args.text === null) && args.value !== undefined && args.value !== null) {
        args.text = args.value;
      }
      delete args.value;
    } else if (name === 'chrome_fill_form' && Array.isArray(args.fields)) {
      args.fields = args.fields.map((field) => {
        if (!field || typeof field !== 'object' || Array.isArray(field)) return field;
        const copy = { ...field };
        const hasFieldSelector =
          copy.selector !== undefined &&
          copy.selector !== null &&
          (typeof copy.selector !== 'string' || copy.selector.trim().length > 0);
        if (!hasFieldSelector && copy.css !== undefined && copy.css !== null) {
          if (typeof copy.css !== 'string' || copy.css.trim().length > 0) {
            copy.selector = copy.css;
          }
        }
        delete copy.css;
        return copy;
      });
    }
  }

  return args;
}

/**
 * Dynamically maps a DOM getBoundingClientRect() rectangle into exact physical
 * screen coordinates, absorbing Chrome bookmarks bars, debugging infobars, and
 * per-monitor DPI scaling.
 *
 * Expects physical outerHeight/windowBounds when available and CSS innerHeight:
 *   chromeTopOffset = Math.max(0, outerHeight - Math.round(innerHeight * dpr)) - frameBottomBorder
 */
function mapDomRectToScreen(domRect, viewportMeta = {}) {
  const rect = domRect && typeof domRect === 'object' ? domRect : {};
  const meta = viewportMeta && typeof viewportMeta === 'object' ? viewportMeta : {};

  const rawDpr = Number(meta.dpiScale ?? meta.dpr ?? meta.devicePixelRatio ?? 1);
  const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;

  const winX = Number(meta.windowX ?? meta.screenX ?? meta.bounds?.x ?? 0);
  const winY = Number(meta.windowY ?? meta.screenY ?? meta.bounds?.y ?? 0);
  const safeWinX = Number.isFinite(winX) ? winX : 0;
  const safeWinY = Number.isFinite(winY) ? winY : 0;

  const hasViewportScreenX =
    meta.viewportScreenX !== undefined &&
    meta.viewportScreenX !== null &&
    Number.isFinite(Number(meta.viewportScreenX));
  const hasViewportScreenY =
    meta.viewportScreenY !== undefined &&
    meta.viewportScreenY !== null &&
    Number.isFinite(Number(meta.viewportScreenY));

  let chromeTopOffset = 0;
  let originY;
  if (hasViewportScreenY) {
    originY = Number(meta.viewportScreenY);
    chromeTopOffset = Math.max(0, Math.round(originY - safeWinY));
  } else {
    const outerH = Number(meta.outerHeight ?? meta.windowOuterHeight ?? meta.bounds?.height);
    const innerH = Number(meta.innerHeight ?? meta.windowInnerHeight);
    const rawBottomBorder = Number(meta.frameBottomBorder ?? 0);
    const frameBottomBorder = Number.isFinite(rawBottomBorder) && rawBottomBorder > 0 ? Math.round(rawBottomBorder) : 0;

    if (meta.chromeTopOffset !== undefined && meta.chromeTopOffset !== null && Number.isFinite(Number(meta.chromeTopOffset))) {
      chromeTopOffset = Math.max(0, Math.round(Number(meta.chromeTopOffset)));
    } else if (Number.isFinite(outerH) && Number.isFinite(innerH) && outerH > 0 && innerH > 0) {
      chromeTopOffset = Math.max(0, Math.max(0, outerH - Math.round(innerH * dpr)) - frameBottomBorder);
    }
    originY = safeWinY + chromeTopOffset;
  }

  let frameLeftBorder = 0;
  let originX;
  if (hasViewportScreenX) {
    originX = Number(meta.viewportScreenX);
    frameLeftBorder = Math.max(0, Math.round(originX - safeWinX));
  } else {
    const outerW = Number(meta.outerWidth ?? meta.windowOuterWidth ?? meta.bounds?.width);
    const innerW = Number(meta.innerWidth ?? meta.windowInnerWidth);
    if (meta.frameLeftBorder !== undefined && meta.frameLeftBorder !== null && Number.isFinite(Number(meta.frameLeftBorder))) {
      frameLeftBorder = Math.max(0, Math.round(Number(meta.frameLeftBorder)));
    } else if (meta.chromeLeftOffset !== undefined && meta.chromeLeftOffset !== null && Number.isFinite(Number(meta.chromeLeftOffset))) {
      frameLeftBorder = Math.max(0, Math.round(Number(meta.chromeLeftOffset)));
    } else if (Number.isFinite(outerW) && Number.isFinite(innerW) && outerW > 0 && innerW > 0) {
      frameLeftBorder = Math.max(0, Math.round((outerW - Math.round(innerW * dpr)) / 2));
    }
    originX = safeWinX + frameLeftBorder;
  }

  const domX = Number(rect.x ?? rect.left ?? 0);
  const domY = Number(rect.y ?? rect.top ?? 0);
  const domW = Number(rect.width ?? 0);
  const domH = Number(rect.height ?? 0);

  const x = Math.round(originX + (Number.isFinite(domX) ? domX : 0) * dpr);
  const y = Math.round(originY + (Number.isFinite(domY) ? domY : 0) * dpr);
  const width = Math.max(0, Math.round((Number.isFinite(domW) ? domW : 0) * dpr));
  const height = Math.max(0, Math.round((Number.isFinite(domH) ? domH : 0) * dpr));
  const cx = Math.round(x + width / 2);
  const cy = Math.round(y + height / 2);

  return { x, y, width, height, cx, cy, chromeTopOffset, dpr };
}

/**
 * Exact inverse of `mapDomRectToScreen`: maps a physical desktop screen point `(screenX, screenY)`
 * into CSS viewport coordinates `(clientX, clientY)` for zero-focus-steal Tier-0 Chrome CDP clicks.
 */
function mapScreenPointToDom(screenX, screenY, viewportMeta = {}) {
  const sx = Number(screenX);
  const sy = Number(screenY);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) {
    return { inViewport: false, reason: 'invalid_coordinates', clientX: null, clientY: null, dpr: 1, chromeTopOffset: 0 };
  }
  const meta = viewportMeta && typeof viewportMeta === 'object' ? viewportMeta : {};
  const rawDpr = Number(meta.dpiScale ?? meta.dpr ?? meta.devicePixelRatio ?? 1);
  const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;

  const winX = Number(meta.windowX ?? meta.screenX ?? meta.bounds?.x ?? 0);
  const winY = Number(meta.windowY ?? meta.screenY ?? meta.bounds?.y ?? 0);
  const safeWinX = Number.isFinite(winX) ? winX : 0;
  const safeWinY = Number.isFinite(winY) ? winY : 0;

  const innerW = Number(meta.innerWidth ?? meta.windowInnerWidth ?? 0);
  const innerH = Number(meta.innerHeight ?? meta.windowInnerHeight ?? 0);

  const hasViewportScreenX = meta.viewportScreenX !== undefined && meta.viewportScreenX !== null && Number.isFinite(Number(meta.viewportScreenX));
  const hasViewportScreenY = meta.viewportScreenY !== undefined && meta.viewportScreenY !== null && Number.isFinite(Number(meta.viewportScreenY));

  let originY;
  let chromeTopOffset = 0;
  if (hasViewportScreenY) {
    originY = Number(meta.viewportScreenY);
    chromeTopOffset = Math.max(0, Math.round(originY - safeWinY));
  } else {
    const outerH = Number(meta.outerHeight ?? meta.windowOuterHeight ?? meta.bounds?.height);
    const frameBottomBorder = Number.isFinite(Number(meta.frameBottomBorder)) && Number(meta.frameBottomBorder) > 0
      ? Math.round(Number(meta.frameBottomBorder))
      : 0;
    if (Number.isFinite(outerH) && outerH > 0 && innerH > 0) {
      chromeTopOffset = Math.max(0, Math.max(0, outerH - Math.round(innerH * dpr)) - frameBottomBorder);
    } else if (Number.isFinite(Number(meta.chromeTopOffset))) {
      chromeTopOffset = Math.max(0, Math.round(Number(meta.chromeTopOffset)));
    }
    originY = safeWinY + chromeTopOffset;
  }

  let originX;
  if (hasViewportScreenX) {
    originX = Number(meta.viewportScreenX);
  } else {
    const outerW = Number(meta.outerWidth ?? meta.windowOuterWidth ?? meta.bounds?.width);
    const frameLeftBorder = Number.isFinite(outerW) && outerW > 0 && innerW > 0
      ? Math.max(0, Math.round((outerW - Math.round(innerW * dpr)) / 2))
      : 0;
    originX = safeWinX + frameLeftBorder;
  }

  const clientX = Math.round((sx - originX) / dpr);
  const clientY = Math.round((sy - originY) / dpr);
  const inViewport =
    innerW > 0 && innerH > 0
      ? clientX >= 0 && clientY >= 0 && clientX < innerW && clientY < innerH
      : clientX >= 0 && clientY >= 0;

  return {
    inViewport,
    reason: inViewport ? 'ok' : 'outside_viewport',
    clientX,
    clientY,
    dpr,
    chromeTopOffset,
    originX,
    originY
  };
}

/**
 * Tier-0 Zero-Focus-Steal Chrome Auto-CDP Click Helper.
 * Routes eligible Chrome/Chromium viewport clicks directly through a connected local
 * VionixAI Chrome Extension hub (:17380-:17410) with ZERO physical mouse touch,
 * ZERO Windows touch cursor hiding, and ZERO foreground focus theft.
 */
async function tryAutoChromeCdpClick({
  x = null,
  y = null,
  selector = null,
  activeWindow = null,
  preferredBrand = null,
  preferredPort = null,
  timeoutMs = 2200,
  fetchImpl = globalThis.fetch,
  callChromeToolImpl = null
} = {}) {
  if (!isBrowserWindow(activeWindow)) {
    return { matched: false, reason: 'not_browser_window' };
  }
  const invoker = typeof callChromeToolImpl === 'function' ? callChromeToolImpl : callChromeTool;
  const cleanSelector = typeof selector === 'string' && selector.trim() ? selector.trim() : null;

  if (cleanSelector) {
    try {
      const res = await invoker({
        toolName: 'chrome_click',
        args: { selector: cleanSelector },
        preferredBrand,
        preferredPort,
        timeoutMs,
        fetchImpl
      });
      return {
        matched: true,
        mode: 'chrome_cdp_auto_click',
        strategy: 'selector',
        hub: res.hub || null,
        selector: cleanSelector,
        data: res.data,
        physicalMouseTouched: false,
        pointerMoved: false,
        focusStolen: false
      };
    } catch (err) {
      return { matched: false, reason: err?.message || 'chrome_selector_click_failed' };
    }
  }

  const sx = Number(x);
  const sy = Number(y);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) {
    return { matched: false, reason: 'missing_coordinates' };
  }

  const bounds = activeWindow?.bounds && typeof activeWindow.bounds === 'object' ? activeWindow.bounds : null;
  const expr = `(() => {
    const sx = ${JSON.stringify(sx)};
    const sy = ${JSON.stringify(sy)};
    const winBounds = ${JSON.stringify(bounds)};
    const dpr = window.devicePixelRatio || 1;
    const winX = winBounds && Number.isFinite(winBounds.x) ? winBounds.x : (window.screenX * dpr);
    const winY = winBounds && Number.isFinite(winBounds.y) ? winBounds.y : (window.screenY * dpr);
    const outerW = winBounds && Number.isFinite(winBounds.width) ? winBounds.width : (window.outerWidth * dpr);
    const outerH = winBounds && Number.isFinite(winBounds.height) ? winBounds.height : (window.outerHeight * dpr);
    const innerW = window.innerWidth;
    const innerH = window.innerHeight;
    const frameLeft = Math.max(0, Math.round((outerW - Math.round(innerW * dpr)) / 2));
    const chromeTop = Math.max(0, outerH - Math.round(innerH * dpr) - frameLeft);
    const cx = Math.round((sx - (winX + frameLeft)) / dpr);
    const cy = Math.round((sy - (winY + chromeTop)) / dpr);
    if (cx < 0 || cy < 0 || cx >= innerW || cy >= innerH) {
      return { matched: false, reason: 'outside_viewport', cx, cy, innerW, innerH };
    }
    let el = document.elementFromPoint(cx, cy);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(cx, cy);
      if (!inner || inner === el) break;
      el = inner;
    }
    if (!el || el === document.documentElement || el === document.body) {
      return { matched: false, reason: 'non_interactive_root', cx, cy };
    }
    const target = el.closest('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="option"], input, select, textarea, label, [contenteditable="true"], [tabindex]') || el;
    const rect = target.getBoundingClientRect();
    const common = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0, buttons: 1 };
    try { target.dispatchEvent(new PointerEvent('pointerdown', common)); } catch {}
    try { target.dispatchEvent(new MouseEvent('mousedown', common)); } catch {}
    try { target.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0 })); } catch {}
    try { target.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0 })); } catch {}
    if (typeof target.click === 'function') target.click();
    if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName)) {
      try { target.focus({ preventScroll: true }); } catch {}
    }
    return {
      matched: true,
      cx,
      cy,
      tag: String(target.tagName || '').toLowerCase(),
      role: target.getAttribute ? (target.getAttribute('role') || '') : '',
      label: String(target.getAttribute?.('aria-label') || target.innerText || target.textContent || '').trim().slice(0, 80),
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
    };
  })()`;

  try {
    const res = await invoker({
      toolName: 'chrome_evaluate',
      args: { expression: expr },
      preferredBrand,
      preferredPort,
      timeoutMs,
      fetchImpl
    });
    const payload = res?.data && typeof res.data === 'object'
      ? (res.data.result && typeof res.data.result === 'object' ? res.data.result : res.data)
      : null;
    if (payload && payload.matched === true) {
      return {
        matched: true,
        mode: 'chrome_cdp_auto_click',
        strategy: 'viewport_element_from_point',
        hub: res.hub || null,
        clientX: payload.cx,
        clientY: payload.cy,
        tag: payload.tag || null,
        role: payload.role || null,
        label: payload.label || '',
        rect: payload.rect || null,
        physicalMouseTouched: false,
        pointerMoved: false,
        focusStolen: false
      };
    }
    return { matched: false, reason: payload?.reason || 'chrome_dom_unmatched' };
  } catch (err) {
    return { matched: false, reason: err?.message || 'chrome_cdp_unavailable' };
  }
}

function resolveHubToken(hub) {
  const tokenPath = hub && hub.tokenPath ? String(hub.tokenPath) : '';
  if (!tokenPath) return null;
  try {
    const token = fs.readFileSync(tokenPath, 'utf8').trim();
    return token.length >= 16 ? token : null;
  } catch (_e) {
    return null;
  }
}

function isBrowserWindow(winInfo) {
  if (!winInfo || typeof winInfo !== 'object') return false;
  const proc = String(winInfo.processName || '').trim();
  const title = String(winInfo.title || '').trim();
  return BROWSER_PROCESS_RE.test(proc) || BROWSER_TITLE_RE.test(title);
}

async function probeSingleHub(hub, { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  const url = `http://127.0.0.1:${hub.port}`;
  const healthUrl = `${url}/health`;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, Math.min(5000, Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS)));
  timer.unref?.();

  try {
    const resp = await fetchImpl(healthUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json', Connection: 'close' }
    });
    const latencyMs = Date.now() - started;
    if (!resp || !resp.ok) {
      try {
        await resp?.body?.cancel?.();
      } catch (_e) {}
      return {
        ...hub,
        url,
        online: false,
        extensionConnected: false,
        latencyMs,
        status: resp ? resp.status : 0,
        version: null,
        health: null
      };
    }
    let data = null;
    try {
      data = await resp.json();
    } catch (_e) {}

    const extensionConnected = Boolean(
      data &&
        (data.extensionConnected === true ||
          data.connected === true ||
          (typeof data.extensions === 'number' && data.extensions > 0) ||
          (Array.isArray(data.extensions) && data.extensions.length > 0))
    );

    return {
      ...hub,
      url,
      online: true,
      extensionConnected,
      latencyMs,
      status: resp.status,
      version: data?.version || data?.bridgeVersion || null,
      health: data
    };
  } catch (_err) {
    return {
      ...hub,
      url,
      online: false,
      extensionConnected: false,
      latencyMs: Date.now() - started,
      status: 0,
      version: null,
      health: null
    };
  } finally {
    clearTimeout(timer);
  }
}

function parseSemver(v) {
  const m = String(v || '').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

function compareSemverDesc(a, b) {
  const pa = parseSemver(a?.version);
  const pb = parseSemver(b?.version);
  for (let i = 0; i < 3; i++) {
    if (pb[i] !== pa[i]) return pb[i] - pa[i];
  }
  return (a?.latencyMs ?? 9999) - (b?.latencyMs ?? 9999);
}

async function probeChromeHubs({ timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  const hubs = await Promise.all(
    CHROME_FEDERATION_HUBS.map((h) => probeSingleHub(h, { timeoutMs, fetchImpl }))
  );
  const onlineHubs = hubs.filter((h) => h.online);
  const connectedHubs = onlineHubs.filter((h) => h.extensionConnected).sort(compareSemverDesc);
  const rankedOnline = [...onlineHubs].sort(compareSemverDesc);
  const recommendedHub = connectedHubs[0] || rankedOnline[0] || null;

  return {
    probedAt: new Date().toISOString(),
    onlineCount: onlineHubs.length,
    totalKnown: hubs.length,
    recommendedHub,
    hubs
  };
}

function suggestChromeTools(intent = '') {
  const s = String(intent || '').toLowerCase();
  const tools = [];
  if (/\b(?:read|scrape|dom|extract|inspect|text|content)\b/.test(s)) {
    tools.push('chrome_deep_read', 'chrome_extract_data');
  }
  if (/\b(?:download|export|pdf|save|report|file)\b/.test(s)) {
    tools.push('chrome_download_file', 'chrome_track_downloads');
  }
  if (/\b(?:open|navigate|url|tab|visit)\b/.test(s)) {
    tools.push('chrome_open_url', 'chrome_list_tabs');
  }
  if (/\b(?:audit|cwv|wcag|seo|accessibility|perf|network|console)\b/.test(s)) {
    tools.push('chrome_audit_page', 'chrome_get_network_logs', 'chrome_get_console_logs');
  }
  if (/\b(?:click|fill|form|type|submit|workflow|multi)\b/.test(s)) {
    tools.push('chrome_webmcp', 'chrome_batch_actions');
  }
  if (tools.length === 0) {
    tools.push('chrome_status', 'chrome_deep_read', 'chrome_webmcp', 'chrome_batch_actions');
  }
  return Array.from(new Set(tools));
}

function sanitizeChromeHubForOutput(hub) {
  if (!hub || typeof hub !== 'object') return null;
  const copy = { ...hub };
  if ('tokenPath' in copy) {
    copy.tokenConfigured = Boolean(resolveHubToken(hub));
    delete copy.tokenPath;
  }
  return copy;
}

function sanitizeChromeFederationReport(report) {
  if (!report || typeof report !== 'object') return report;
  return {
    ...report,
    recommendedHub: sanitizeChromeHubForOutput(report.recommendedHub),
    ...(report.selectedHub !== undefined ? { selectedHub: sanitizeChromeHubForOutput(report.selectedHub) } : {}),
    hubs: Array.isArray(report.hubs) ? report.hubs.map(sanitizeChromeHubForOutput) : []
  };
}

async function adviseBrowserHandoff({
  intent = '',
  url = '',
  preferredBrand = null,
  activeWindow = null,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
} = {}) {
  const report = await probeChromeHubs({ timeoutMs, fetchImpl });
  const pref = preferredBrand ? String(preferredBrand).toLowerCase() : null;
  const preferredOnline = pref
    ? report.hubs.find((h) => h.id === pref && h.online)
    : null;
  // Prefer an extension-connected hub; fail over cleanly if preferredBrand is offline or has no extension attached.
  const selectedHub =
    preferredOnline && preferredOnline.extensionConnected
      ? preferredOnline
      : (report.recommendedHub && report.recommendedHub.extensionConnected
          ? report.recommendedHub
          : preferredOnline || report.recommendedHub);
  const failoverUsed = Boolean(pref && selectedHub && selectedHub.id !== pref);
  const activeWindowIsBrowser = isBrowserWindow(activeWindow);
  const suggestedTools = suggestChromeTools(`${intent} ${url}`);

  const advice = selectedHub
    ? `Delegate browser operations to ${selectedHub.name} (MCP server "${selectedHub.mcpServer}", ${selectedHub.url}, extensionConnected=${selectedHub.extensionConnected}${failoverUsed ? `, failed over from "${pref}"` : ''}) using ${suggestedTools.join(', ')} for native CDP/WebMCP speed and zero focus stealing.`
    : 'No local VionixAI Chrome Extension hubs (:17380-:17410) are currently online. Fall back to DI Drive Tier-1 UIA (desktop_ui_tree + desktop_invoke/desktop_set_value) or start a VionixAI Chrome Extension bridge.';

  return {
    ...sanitizeChromeFederationReport(report),
    shouldDelegateToChrome: Boolean(selectedHub),
    selectedHub: sanitizeChromeHubForOutput(selectedHub),
    requestedBrand: pref,
    failoverUsed,
    activeWindowIsBrowser,
    intent: intent || null,
    targetUrl: url || null,
    suggestedTools,
    advice
  };
}

async function selectTargetHub({
  preferredBrand = null,
  preferredPort = null,
  requireExtension = true,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
} = {}) {
  const report = await probeChromeHubs({ timeoutMs, fetchImpl });
  const targetPort = Number(preferredPort);
  const portHub =
    Number.isFinite(targetPort) && targetPort > 0
      ? report.hubs.find((h) => Number(h.port) === targetPort && h.online)
      : null;
  const pref = preferredBrand ? String(preferredBrand).toLowerCase() : null;
  const preferredHub = portHub || (pref ? report.hubs.find((h) => h.id === pref && h.online) : null);
  let selected = null;
  if (preferredHub && (!requireExtension || preferredHub.extensionConnected)) {
    selected = preferredHub;
  } else if (requireExtension) {
    selected = report.hubs.filter((h) => h.online && h.extensionConnected).sort(compareSemverDesc)[0] || preferredHub || report.recommendedHub;
  } else {
    selected = preferredHub || report.recommendedHub;
  }
  return { report, selected };
}

function parseMcpToolCallResult(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid MCP response from Chrome extension hub.');
  }
  if (payload.error) {
    throw new Error(payload.error.message || `Chrome hub JSON-RPC error (${payload.error.code})`);
  }
  const result = payload.result;
  if (!result || typeof result !== 'object') return result;
  let extracted = result.structuredContent;
  if (extracted === undefined && Array.isArray(result.content)) {
    const textPart = result.content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
    if (textPart) {
      try {
        extracted = JSON.parse(textPart.text);
      } catch (_e) {
        extracted = textPart.text;
      }
    }
  }
  if (result.isError) {
    const msg =
      typeof extracted === 'string'
        ? extracted
        : extracted?.error || extracted?.message || 'Chrome extension tool execution failed.';
    throw new Error(msg);
  }
  return extracted !== undefined ? extracted : result;
}

async function callChromeTool({
  toolName,
  args = {},
  preferredBrand = null,
  port = null,
  preferredPort = null,
  timeoutMs = DEFAULT_CALL_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  tokenOverride = null
} = {}) {
  const name = String(toolName || '').trim();
  if (!name || !/^chrome_[a-z0-9_]+$/i.test(name)) {
    throw new Error('Parameter "toolName" must be a valid chrome_* MCP tool name.');
  }

  const probeMs = Math.min(2000, Math.max(150, Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS));
  const { selected } = await selectTargetHub({
    preferredBrand,
    preferredPort: preferredPort ?? port,
    requireExtension: name !== 'chrome_status' && name !== 'chrome_track_downloads',
    timeoutMs: probeMs,
    fetchImpl
  });

  if (!selected) {
    throw new Error('No online VionixAI Chrome Extension hub (:17380-:17410) available for delegated execution.');
  }

  const token = tokenOverride || resolveHubToken(selected);
  if (!token) {
    throw new Error(`Local Bearer token missing or unreadable for ${selected.name} (${selected.mcpServer}).`);
  }

  const callMs = Math.max(500, Math.min(120000, Number(timeoutMs) || DEFAULT_CALL_TIMEOUT_MS));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), callMs);
  timer.unref?.();

  const normalizedArgs = normalizeChromeToolArgs(name, args);

  try {
    const resp = await fetchImpl(`http://127.0.0.1:${selected.port}/mcp`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        Connection: 'close'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `didrive-${Date.now()}`,
        method: 'tools/call',
        params: {
          name,
          arguments: normalizedArgs
        }
      })
    });

    if (!resp || !resp.ok) {
      throw new Error(`${selected.name} /mcp returned HTTP ${resp ? resp.status : 0}`);
    }
    const payload = await resp.json();
    const data = parseMcpToolCallResult(payload);
    return {
      ok: true,
      hub: {
        id: selected.id,
        name: selected.name,
        port: selected.port,
        mcpServer: selected.mcpServer,
        version: selected.version
      },
      toolName: name,
      data
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchChromeTelemetry({
  preferredBrand = null,
  port = null,
  preferredPort = null,
  timeoutMs = 2500,
  fetchImpl = globalThis.fetch,
  tokenOverride = null
} = {}) {
  const probeMs = Math.min(1500, Math.max(150, Number(timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS));
  const { selected } = await selectTargetHub({
    preferredBrand,
    preferredPort: preferredPort ?? port,
    requireExtension: false,
    timeoutMs: probeMs,
    fetchImpl
  });

  if (!selected) {
    throw new Error('No online VionixAI Chrome Extension hub (:17380-:17410) available for telemetry.');
  }

  const token = tokenOverride || resolveHubToken(selected);
  if (!token) {
    throw new Error(`Local Bearer token missing or unreadable for ${selected.name} (${selected.mcpServer}).`);
  }

  const reqMs = Math.max(300, Math.min(10000, Number(timeoutMs) || 2500));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), reqMs);
  timer.unref?.();

  try {
    const resp = await fetchImpl(`http://127.0.0.1:${selected.port}/telemetry`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        Connection: 'close'
      }
    });
    if (!resp || !resp.ok) {
      throw new Error(`${selected.name} /telemetry returned HTTP ${resp ? resp.status : 0}`);
    }
    const telemetry = await resp.json();
    return {
      ok: true,
      hub: {
        id: selected.id,
        name: selected.name,
        port: selected.port,
        mcpServer: selected.mcpServer,
        version: selected.version
      },
      telemetry
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  CHROME_HUBS: CHROME_FEDERATION_HUBS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_CALL_TIMEOUT_MS,
  READ_ONLY_CHROME_TOOLS,
  isReadOnlyChromeTool,
  isBrowserWindow,
  normalizeChromeToolArgs,
  mapDomRectToScreen,
  mapScreenPointToDom,
  tryAutoChromeCdpClick,
  resolveHubToken,
  sanitizeChromeHubForOutput,
  sanitizeChromeFederationReport,
  probeChromeHubs,
  adviseBrowserHandoff,
  callChromeTool,
  fetchChromeTelemetry
};

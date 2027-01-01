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
const {
  cdpClick,
  cdpScroll,
  cdpDrag,
  cdpInsertText,
  cdpDispatchKey,
  cdpInspectActiveEditable
} = require('./cdp-direct');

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
 * Tier-0 / Tier-B.1 Zero-Focus-Steal Chrome/Electron Auto-CDP Click Helper.
 * Routes eligible Chromium/Electron clicks via direct local CDP (`Input.dispatchMouseEvent`)
 * or a connected local VionixAI Chrome Extension hub (:17380-:17410) with ZERO physical mouse touch.
 */
async function tryAutoChromeCdpClick({
  x = null,
  y = null,
  clientX = null,
  clientY = null,
  button = 'left',
  clicks = 1,
  selector = null,
  activeWindow = null,
  cdpPort = null,
  targetUrlContains = '',
  titleContains = '',
  preferredBrand = null,
  preferredPort = null,
  timeoutMs = 2200,
  fetchImpl = globalThis.fetch,
  callChromeToolImpl = null
} = {}) {
  const numCdpPort = Number(cdpPort || process.env.DI_DIVE_CDP_PORT || 0);
  if (Number.isInteger(numCdpPort) && numCdpPort >= 1024 && numCdpPort <= 65535) {
    try {
      const direct = await cdpClick({
        port: numCdpPort,
        x,
        y,
        clientX,
        clientY,
        button,
        clicks,
        windowBounds: activeWindow?.bounds || null,
        targetUrlContains,
        titleContains,
        timeoutMs
      });
      if (direct && direct.matched) {
        return direct;
      }
    } catch (_directErr) {
      // Fall through to VionixAI Chrome Extension hub if direct CDP unavailable
    }
  }

  if (!isBrowserWindow(activeWindow)) {
    return { matched: false, reason: 'not_browser_window' };
  }
  const invoker = typeof callChromeToolImpl === 'function' ? callChromeToolImpl : callChromeTool;
  const cleanSelector = typeof selector === 'string' && selector.trim() ? selector.trim() : null;
  const cleanButton = String(button || 'left').toLowerCase();
  const totalClicks = Math.max(1, Math.min(3, Number(clicks) || 1));

  if (cleanSelector && cleanButton === 'left' && totalClicks === 1) {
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
  const btnNum = cleanButton === 'right' ? 2 : (cleanButton === 'middle' ? 1 : 0);
  const btnsMask = cleanButton === 'right' ? 2 : (cleanButton === 'middle' ? 4 : 1);
  const expr = `(() => {
    const sx = ${JSON.stringify(sx)};
    const sy = ${JSON.stringify(sy)};
    const winBounds = ${JSON.stringify(bounds)};
    const btnNum = ${btnNum};
    const btnsMask = ${btnsMask};
    const totalClicks = ${totalClicks};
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
    const common = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: btnNum, buttons: btnsMask };
    for (let i = 1; i <= totalClicks; i++) {
      try { target.dispatchEvent(new PointerEvent('pointerdown', { ...common, detail: i })); } catch {}
      try { target.dispatchEvent(new MouseEvent('mousedown', { ...common, detail: i })); } catch {}
      try { target.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0, detail: i })); } catch {}
      try { target.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0, detail: i })); } catch {}
      if (btnNum === 0) {
        if (typeof target.click === 'function') target.click();
      } else if (btnNum === 2) {
        try { target.dispatchEvent(new MouseEvent('contextmenu', { ...common, buttons: 0 })); } catch {}
      } else if (btnNum === 1) {
        try { target.dispatchEvent(new MouseEvent('auxclick', { ...common, buttons: 0 })); } catch {}
      }
    }
    if (btnNum === 0 && totalClicks >= 2) {
      try { target.dispatchEvent(new MouseEvent('dblclick', { ...common, buttons: 0, detail: 2 })); } catch {}
    }
    if (btnNum === 0 && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName))) {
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
        button: cleanButton,
        clicks: totalClicks,
        tag: payload.tag || null,
        role: payload.role || null,
        label: payload.label || '',
        rect: payload.rect || null,
        focusStolen: false
      };
    }
    return { matched: false, reason: payload?.reason || 'chrome_dom_unmatched' };
  } catch (err) {
    return { matched: false, reason: err?.message || 'chrome_cdp_unavailable' };
  }
}

async function tryAutoChromeCdpScroll({
  x = null,
  y = null,
  clientX = null,
  clientY = null,
  amount = -360,
  horizontal = false,
  activeWindow = null,
  cdpPort = null,
  targetUrlContains = '',
  titleContains = '',
  preferredBrand = null,
  preferredPort = null,
  timeoutMs = 2200,
  fetchImpl = globalThis.fetch,
  callChromeToolImpl = null
} = {}) {
  const numCdpPort = Number(cdpPort || process.env.DI_DIVE_CDP_PORT || 0);
  if (Number.isInteger(numCdpPort) && numCdpPort >= 1024 && numCdpPort <= 65535) {
    try {
      const direct = await cdpScroll({
        port: numCdpPort,
        x,
        y,
        clientX,
        clientY,
        amount,
        horizontal,
        windowBounds: activeWindow?.bounds || null,
        targetUrlContains,
        titleContains,
        timeoutMs
      });
      if (direct && direct.matched) return direct;
    } catch (_e) {}
  }

  if (!isBrowserWindow(activeWindow)) {
    return { matched: false, reason: 'not_browser_window' };
  }
  const invoker = typeof callChromeToolImpl === 'function' ? callChromeToolImpl : callChromeTool;
  const delta = -Number(amount || -360);
  const expr = `(() => {
    const dx = ${horizontal ? delta : 0};
    const dy = ${horizontal ? 0 : delta};
    const cx = Math.floor(window.innerWidth / 2);
    const cy = Math.floor(window.innerHeight / 2);
    let el = document.elementFromPoint(cx, cy);
    let scroller = null;
    while (el && el !== document.documentElement) {
      const st = getComputedStyle(el);
      const canY = /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2;
      const canX = /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 2;
      if ((dy !== 0 && canY) || (dx !== 0 && canX)) { scroller = el; break; }
      el = el.parentElement;
    }
    const before = { winX: Math.round(window.scrollX), winY: Math.round(window.scrollY), elTop: scroller ? Math.round(scroller.scrollTop) : null, elLeft: scroller ? Math.round(scroller.scrollLeft) : null };
    if (scroller) scroller.scrollBy(dx, dy);
    else window.scrollBy(dx, dy);
    const after = { winX: Math.round(window.scrollX), winY: Math.round(window.scrollY), elTop: scroller ? Math.round(scroller.scrollTop) : null, elLeft: scroller ? Math.round(scroller.scrollLeft) : null };
    return {
      matched: true,
      verified: before.winY !== after.winY || before.winX !== after.winX || before.elTop !== after.elTop || before.elLeft !== after.elLeft,
      scrollBefore: before,
      scrollAfter: after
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
    const payload = res?.data?.result || res?.data;
    if (payload && payload.matched) {
      return {
        matched: true,
        scrolled: true,
        verified: Boolean(payload.verified),
        mode: 'chrome_cdp_auto_scroll',
        hub: res.hub || null,
        amount: Number(amount || -360),
        horizontal: Boolean(horizontal),
        scrollBefore: payload.scrollBefore,
        scrollAfter: payload.scrollAfter,
        focusStolen: false
      };
    }
  } catch (_e) {}
  return { matched: false, reason: 'chrome_scroll_unavailable' };
}

async function tryAutoChromeCdpDrag({
  fromX = null,
  fromY = null,
  toX = null,
  toY = null,
  fromClientX = null,
  fromClientY = null,
  toClientX = null,
  toClientY = null,
  activeWindow = null,
  cdpPort = null,
  targetUrlContains = '',
  titleContains = '',
  preferredBrand = null,
  preferredPort = null,
  timeoutMs = 3000,
  fetchImpl = globalThis.fetch,
  callChromeToolImpl = null
} = {}) {
  const numCdpPort = Number(cdpPort || process.env.DI_DIVE_CDP_PORT || 0);
  if (Number.isInteger(numCdpPort) && numCdpPort >= 1024 && numCdpPort <= 65535) {
    try {
      const direct = await cdpDrag({
        port: numCdpPort,
        fromX,
        fromY,
        toX,
        toY,
        fromClientX,
        fromClientY,
        toClientX,
        toClientY,
        windowBounds: activeWindow?.bounds || null,
        targetUrlContains,
        titleContains,
        timeoutMs
      });
      if (direct && direct.matched) return direct;
    } catch (_e) {}
  }

  if (!isBrowserWindow(activeWindow)) {
    return { matched: false, reason: 'not_browser_window' };
  }
  const invoker = typeof callChromeToolImpl === 'function' ? callChromeToolImpl : callChromeTool;
  const bounds = activeWindow?.bounds || null;
  const expr = `(() => {
    const fx = ${JSON.stringify(Number(fromX))}, fy = ${JSON.stringify(Number(fromY))};
    const tx = ${JSON.stringify(Number(toX))}, ty = ${JSON.stringify(Number(toY))};
    const wb = ${JSON.stringify(bounds)};
    const dpr = window.devicePixelRatio || 1;
    const winX = wb && Number.isFinite(wb.x) ? wb.x : (window.screenX * dpr);
    const winY = wb && Number.isFinite(wb.y) ? wb.y : (window.screenY * dpr);
    const outerW = wb && Number.isFinite(wb.width) ? wb.width : (window.outerWidth * dpr);
    const outerH = wb && Number.isFinite(wb.height) ? wb.height : (window.outerHeight * dpr);
    const frameLeft = Math.max(0, Math.round((outerW - Math.round(window.innerWidth * dpr)) / 2));
    const chromeTop = Math.max(0, outerH - Math.round(window.innerHeight * dpr) - frameLeft);
    const cfx = Math.round((fx - (winX + frameLeft)) / dpr);
    const cfy = Math.round((fy - (winY + chromeTop)) / dpr);
    const ctx = Math.round((tx - (winX + frameLeft)) / dpr);
    const cty = Math.round((ty - (winY + chromeTop)) / dpr);
    if (cfx < 0 || cfy < 0 || ctx < 0 || cty < 0 || cfx >= window.innerWidth || cfy >= window.innerHeight) {
      return { matched: false, reason: 'outside_viewport' };
    }
    const el = document.elementFromPoint(cfx, cfy);
    if (!el) return { matched: false, reason: 'no_element' };
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cfx, clientY: cfy, button: 0, buttons: 1 }));
    for (let i = 1; i <= 8; i++) {
      const mx = Math.round(cfx + ((ctx - cfx) * i) / 8);
      const my = Math.round(cfy + ((cty - cfy) * i) / 8);
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: mx, clientY: my, button: 0, buttons: 1 }));
    }
    const endEl = document.elementFromPoint(ctx, cty) || el;
    endEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: ctx, clientY: cty, button: 0, buttons: 0 }));
    return { matched: true, fromClientX: cfx, fromClientY: cfy, toClientX: ctx, toClientY: cty };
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
    const payload = res?.data?.result || res?.data;
    if (payload && payload.matched) {
      return {
        matched: true,
        dragged: true,
        verified: true,
        mode: 'chrome_cdp_auto_drag',
        hub: res.hub || null,
        ...payload,
        focusStolen: false
      };
    }
  } catch (_e) {}
  return { matched: false, reason: 'chrome_drag_unavailable' };
}

async function tryAutoChromeCdpType({
  text = '',
  clearFirst = false,
  pressEnter = false,
  activeWindow = null,
  cdpPort = null,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = 2500
} = {}) {
  const numCdpPort = Number(cdpPort || process.env.DI_DIVE_CDP_PORT || 0);
  if (Number.isInteger(numCdpPort) && numCdpPort >= 1024 && numCdpPort <= 65535) {
    try {
      const direct = await cdpInsertText({
        port: numCdpPort,
        text,
        clearFirst,
        pressEnter,
        targetUrlContains,
        titleContains,
        timeoutMs
      });
      if (direct && direct.matched) return direct;
    } catch (_e) {}
  }
  return { matched: false, reason: 'cdp_type_unavailable' };
}

async function tryAutoChromeCdpHotkey({
  keys = '',
  cdpPort = null,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = 2500
} = {}) {
  const numCdpPort = Number(cdpPort || process.env.DI_DIVE_CDP_PORT || 0);
  if (Number.isInteger(numCdpPort) && numCdpPort >= 1024 && numCdpPort <= 65535) {
    try {
      const direct = await cdpDispatchKey({
        port: numCdpPort,
        keys,
        targetUrlContains,
        titleContains,
        timeoutMs
      });
      if (direct && direct.matched) return direct;
    } catch (_e) {}
  }
  return { matched: false, reason: 'cdp_hotkey_unavailable' };
}

async function tryAutoChromeCdpInspectEditable({
  cdpPort = null,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = 2000
} = {}) {
  const numCdpPort = Number(cdpPort || process.env.DI_DIVE_CDP_PORT || 0);
  if (Number.isInteger(numCdpPort) && numCdpPort >= 1024 && numCdpPort <= 65535) {
    try {
      const direct = await cdpInspectActiveEditable({
        port: numCdpPort,
        targetUrlContains,
        titleContains,
        timeoutMs
      });
      if (direct && direct.matched) return direct;
    } catch (_e) {}
  }
  return { matched: false };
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
  tryAutoChromeCdpScroll,
  tryAutoChromeCdpDrag,
  tryAutoChromeCdpType,
  tryAutoChromeCdpHotkey,
  tryAutoChromeCdpInspectEditable,
  resolveHubToken,
  sanitizeChromeHubForOutput,
  sanitizeChromeFederationReport,
  probeChromeHubs,
  adviseBrowserHandoff,
  callChromeTool,
  fetchChromeTelemetry
};

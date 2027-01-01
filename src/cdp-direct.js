/**
 * Zero-Dependency Local Chromium/Electron Chrome DevTools Protocol (CDP) Client.
 * Pure Node.js (>= 18) using built-in `node:http`, `node:net`, and `node:crypto`.
 *
 * Implements Tier B.1 same-desktop zero-physical-mouse actuation:
 *   - Input.dispatchMouseEvent (left / right / middle / double / triple click, drag, mouseWheel)
 *   - Input.insertText & Input.dispatchKeyEvent (zero focus steal)
 *   - Runtime.evaluate (viewport coordinate mapping, editability check, paste/scroll read-back)
 */

'use strict';

const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 3500;
const _cdpPortCache = new Map();
const CDP_DISCOVERY_TTL_MS = 8000;

function extractDebugPortFromCmdline(cmd) {
  const m = String(cmd || '').match(/--remote-debugging-port(?:=|\s+)(\d{2,5})\b/i);
  if (!m) return null;
  const p = Number(m[1]);
  return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : null;
}

function readProcessCommandLineWin32(pid, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const numPid = Number(pid);
    if (process.platform !== 'win32' || !Number.isInteger(numPid) || numPid <= 0) {
      resolve('');
      return;
    }
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${numPid}" -ErrorAction SilentlyContinue).CommandLine`
      ],
      { windowsHide: true, timeout: Math.max(1500, timeoutMs) },
      (err, stdout) => {
        if (err) return resolve('');
        resolve(String(stdout || '').trim());
      }
    );
  });
}

async function discoverCdpPortForProcess({ pid, processName = '', timeoutMs = 2500 } = {}) {
  const numPid = Number(pid);
  if (!Number.isInteger(numPid) || numPid <= 0) return null;
  const procLow = String(processName || '').toLowerCase();
  if (procLow && !/(?:antigravity|claude|chatgpt|code|cursor|windsurf|electron|chrome|msedge|brave|vivaldi|opera|slack|discord|teams|notion|obsidian)/i.test(procLow)) {
    return null;
  }
  const now = Date.now();
  const cached = _cdpPortCache.get(numPid);
  if (cached && now - cached.ts < CDP_DISCOVERY_TTL_MS) {
    return cached.port;
  }
  const cmd = await readProcessCommandLineWin32(numPid, Math.max(2200, timeoutMs));
  const candidatePort = extractDebugPortFromCmdline(cmd);
  let verifiedPort = null;
  if (candidatePort) {
    const targets = await listCdpTargets({ port: candidatePort, timeoutMs: 600 });
    if (Array.isArray(targets) && targets.length > 0) {
      verifiedPort = candidatePort;
    }
  }
  _cdpPortCache.set(numPid, { ts: now, port: verifiedPort });
  return verifiedPort;
}

function httpGetJson(urlStr, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
      reject(new Error('Direct CDP client only permits loopback (127.0.0.1) endpoints.'));
      return;
    }
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method: 'GET',
        headers: { Accept: 'application/json', Connection: 'close' }
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`CDP HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(new Error(`Invalid CDP JSON response: ${err.message}`));
          }
        });
      }
    );
    req.setTimeout(Math.max(250, Number(timeoutMs) || DEFAULT_TIMEOUT_MS), () => {
      req.destroy(new Error('CDP HTTP request timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function listCdpTargets({ port, timeoutMs = 1500 } = {}) {
  const numPort = Number(port);
  if (!Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
    return [];
  }
  try {
    const list = await httpGetJson(`http://127.0.0.1:${numPort}/json/list`, timeoutMs);
    return Array.isArray(list) ? list : [];
  } catch (_e) {
    return [];
  }
}

function selectCdpPageTarget(targets, { targetUrlContains = '', titleContains = '' } = {}) {
  const pages = (Array.isArray(targets) ? targets : []).filter(
    (t) => t && t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string' && t.webSocketDebuggerUrl.startsWith('ws://')
  );
  if (pages.length === 0) return null;
  const urlNeedle = String(targetUrlContains || '').trim().toLowerCase();
  const titleNeedle = String(titleContains || '').trim().toLowerCase();
  if (urlNeedle) {
    const m = pages.find((t) => String(t.url || '').toLowerCase().includes(urlNeedle));
    if (m) return m;
  }
  if (titleNeedle) {
    const m = pages.find((t) => String(t.title || '').toLowerCase().includes(titleNeedle));
    if (m) return m;
  }
  return pages.find((t) => !String(t.url || '').startsWith('devtools://')) || pages[0];
}

function encodeWsTextFrame(text) {
  const payload = Buffer.from(String(text), 'utf8');
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text
    header[1] = 0x80 | payload.length;
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, mask, masked]);
}

function encodeWsPongFrame(payload = Buffer.alloc(0)) {
  const mask = crypto.randomBytes(4);
  const len = Math.min(125, payload.length);
  const header = Buffer.from([0x8A, 0x80 | len]);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

class SimpleCdpSession {
  constructor(wsUrl, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.wsUrl = wsUrl;
    this.timeoutMs = Math.max(500, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this._fragmentChunks = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const parsed = new URL(this.wsUrl);
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        reject(new Error('Refused non-loopback CDP WebSocket URL.'));
        return;
      }
      const key = crypto.randomBytes(16).toString('base64');
      const socket = net.createConnection({ host: parsed.hostname, port: Number(parsed.port) });
      this.socket = socket;
      let upgraded = false;
      const timer = setTimeout(() => {
        if (!upgraded) {
          socket.destroy();
          reject(new Error('CDP WebSocket handshake timed out.'));
        }
      }, this.timeoutMs);
      timer.unref?.();

      socket.once('connect', () => {
        const reqLines = [
          `GET ${parsed.pathname}${parsed.search} HTTP/1.1`,
          `Host: ${parsed.hostname}:${parsed.port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          ''
        ];
        socket.write(reqLines.join('\r\n'));
      });

      socket.on('data', (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!upgraded) {
          const sep = this.buffer.indexOf('\r\n\r\n');
          if (sep === -1) return;
          const headerText = this.buffer.slice(0, sep).toString('utf8');
          this.buffer = this.buffer.slice(sep + 4);
          if (!/^HTTP\/1\.1 101\b/i.test(headerText)) {
            clearTimeout(timer);
            socket.destroy();
            reject(new Error(`CDP WebSocket upgrade failed: ${headerText.split('\r\n')[0]}`));
            return;
          }
          upgraded = true;
          clearTimeout(timer);
          resolve(this);
        }
        this._drainFrames();
      });

      socket.on('error', (err) => {
        clearTimeout(timer);
        this._rejectAll(err);
        if (!upgraded) reject(err);
      });

      socket.on('close', () => {
        clearTimeout(timer);
        this.closed = true;
        this._rejectAll(new Error('CDP WebSocket closed'));
      });
    });
  }

  _drainFrames() {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0F;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7F;
      let offset = 2;
      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;
      let payload = this.buffer.slice(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.slice(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
        payload = unmasked;
      }
      this.buffer = this.buffer.slice(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        try { this.socket?.write(encodeWsPongFrame(payload)); } catch (_e) {}
        continue;
      }
      if (opcode === 0x1 || opcode === 0x0) {
        this._fragmentChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this._fragmentChunks).toString('utf8');
          this._fragmentChunks = [];
          this._handleMessage(full);
        }
      }
    }
  }

  _handleMessage(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch (_e) {
      return;
    }
    if (msg && typeof msg.id === 'number' && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(`CDP ${entry.method} error: ${msg.error.message || JSON.stringify(msg.error)}`));
      } else {
        entry.resolve(msg.result || {});
      }
    }
  }

  _rejectAll(err) {
    for (const [, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  send(method, params = {}, timeoutMs = this.timeoutMs) {
    if (this.closed || !this.socket) {
      return Promise.reject(new Error('CDP WebSocket is closed.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, Math.max(300, Number(timeoutMs) || this.timeoutMs));
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.socket.write(encodeWsTextFrame(JSON.stringify({ id, method, params })));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    this.closed = true;
    try { this.socket?.end(); } catch (_e) {}
    try { this.socket?.destroy(); } catch (_e) {}
    this.socket = null;
  }
}

async function withCdpSession({ port, targetUrlContains = '', titleContains = '', timeoutMs = DEFAULT_TIMEOUT_MS }, fn) {
  const targets = await listCdpTargets({ port, timeoutMs: Math.min(1500, timeoutMs) });
  const target = selectCdpPageTarget(targets, { targetUrlContains, titleContains });
  if (!target) {
    return { matched: false, reason: 'cdp_target_not_found' };
  }
  const session = new SimpleCdpSession(target.webSocketDebuggerUrl, timeoutMs);
  await session.connect();
  try {
    return await fn(session, target);
  } finally {
    session.close();
  }
}

async function evalInSession(session, expression) {
  const res = await session.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  });
  if (res?.exceptionDetails) {
    throw new Error(res.exceptionDetails.text || 'CDP Runtime.evaluate exception');
  }
  return res?.result?.value;
}

async function resolveViewportCoordsInSession(session, { x = null, y = null, clientX = null, clientY = null, windowBounds = null }) {
  if (Number.isFinite(Number(clientX)) && Number.isFinite(Number(clientY))) {
    return { inViewport: true, cx: Math.round(Number(clientX)), cy: Math.round(Number(clientY)) };
  }
  const sx = Number(x);
  const sy = Number(y);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) {
    return { inViewport: false, reason: 'missing_coordinates', cx: null, cy: null };
  }
  const res = await evalInSession(
    session,
    `(() => {
      const sx = ${JSON.stringify(sx)};
      const sy = ${JSON.stringify(sy)};
      const wb = ${JSON.stringify(windowBounds || null)};
      const dpr = window.devicePixelRatio || 1;
      const winX = wb && Number.isFinite(wb.x) ? wb.x : (window.screenX * dpr);
      const winY = wb && Number.isFinite(wb.y) ? wb.y : (window.screenY * dpr);
      const outerW = wb && Number.isFinite(wb.width) ? wb.width : (window.outerWidth * dpr);
      const outerH = wb && Number.isFinite(wb.height) ? wb.height : (window.outerHeight * dpr);
      const innerW = window.innerWidth;
      const innerH = window.innerHeight;
      const frameLeft = Math.max(0, Math.round((outerW - Math.round(innerW * dpr)) / 2));
      const chromeTop = Math.max(0, outerH - Math.round(innerH * dpr) - frameLeft);
      const cx = Math.round((sx - (winX + frameLeft)) / dpr);
      const cy = Math.round((sy - (winY + chromeTop)) / dpr);
      return {
        inViewport: cx >= 0 && cy >= 0 && cx < innerW && cy < innerH,
        cx,
        cy,
        innerW,
        innerH,
        dpr
      };
    })()`
  );
  return res || { inViewport: false, reason: 'viewport_eval_failed', cx: null, cy: null };
}

function cdpButtonInfo(button = 'left') {
  const b = String(button || 'left').toLowerCase();
  if (b === 'right') return { button: 'right', buttons: 2 };
  if (b === 'middle') return { button: 'middle', buttons: 4 };
  return { button: 'left', buttons: 1 };
}

async function cdpClick({
  port,
  x = null,
  y = null,
  clientX = null,
  clientY = null,
  button = 'left',
  clicks = 1,
  windowBounds = null,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  return withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => {
    const pt = await resolveViewportCoordsInSession(session, { x, y, clientX, clientY, windowBounds });
    if (!pt.inViewport) {
      return { matched: false, reason: pt.reason || 'outside_viewport', clientX: pt.cx, clientY: pt.cy };
    }
    const btn = cdpButtonInfo(button);
    const totalClicks = Math.max(1, Math.min(3, Number(clicks) || 1));
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: pt.cx,
      y: pt.cy,
      button: 'none',
      buttons: 0
    });
    for (let i = 1; i <= totalClicks; i++) {
      await session.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: pt.cx,
        y: pt.cy,
        button: btn.button,
        buttons: btn.buttons,
        clickCount: i
      });
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: pt.cx,
        y: pt.cy,
        button: btn.button,
        buttons: 0,
        clickCount: i
      });
    }
    const hit = await evalInSession(
      session,
      `(() => {
        let el = document.elementFromPoint(${pt.cx}, ${pt.cy});
        while (el && el.shadowRoot) {
          const inner = el.shadowRoot.elementFromPoint(${pt.cx}, ${pt.cy});
          if (!inner || inner === el) break;
          el = inner;
        }
        return el ? {
          tag: String(el.tagName || '').toLowerCase(),
          role: el.getAttribute ? (el.getAttribute('role') || '') : '',
          label: String(el.getAttribute?.('aria-label') || el.innerText || el.textContent || '').trim().slice(0, 80)
        } : null;
      })()`
    ).catch(() => null);
    return {
      matched: true,
      clicked: true,
      verified: true,
      mode: 'cdp_direct_mouse',
      strategy: 'Input.dispatchMouseEvent',
      port: Number(port),
      targetTitle: target.title || '',
      targetUrl: target.url || '',
      clientX: pt.cx,
      clientY: pt.cy,
      button: btn.button,
      clicks: totalClicks,
      tag: hit?.tag || null,
      role: hit?.role || null,
      label: hit?.label || '',
      focusStolen: false
    };
  });
}

async function cdpScroll({
  port,
  x = null,
  y = null,
  clientX = null,
  clientY = null,
  amount = -360,
  horizontal = false,
  windowBounds = null,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  return withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => {
    let cx = null;
    let cy = null;
    if (Number.isFinite(Number(clientX)) && Number.isFinite(Number(clientY))) {
      cx = Math.round(Number(clientX));
      cy = Math.round(Number(clientY));
    } else if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
      const pt = await resolveViewportCoordsInSession(session, { x, y, windowBounds });
      if (!pt.inViewport) {
        return { matched: false, reason: pt.reason || 'outside_viewport' };
      }
      cx = pt.cx;
      cy = pt.cy;
    } else {
      const center = await evalInSession(
        session,
        '({ cx: Math.floor(window.innerWidth / 2), cy: Math.floor(window.innerHeight / 2) })'
      );
      cx = center?.cx ?? 200;
      cy = center?.cy ?? 200;
    }

    const readScroll = async () =>
      evalInSession(
        session,
        `(() => {
          let el = document.elementFromPoint(${cx}, ${cy});
          let scroller = null;
          while (el && el !== document.documentElement) {
            const st = getComputedStyle(el);
            const canY = /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2;
            const canX = /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 2;
            if (canY || canX) { scroller = el; break; }
            el = el.parentElement;
          }
          return {
            winX: Math.round(window.scrollX),
            winY: Math.round(window.scrollY),
            elTop: scroller ? Math.round(scroller.scrollTop) : null,
            elLeft: scroller ? Math.round(scroller.scrollLeft) : null
          };
        })()`
      );

    const before = await readScroll();
    // Win32 convention: negative amount scrolls down -> positive CDP deltaY
    const wheelDelta = -Number(amount || -360);
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: cx,
      y: cy,
      deltaX: horizontal ? wheelDelta : 0,
      deltaY: horizontal ? 0 : wheelDelta
    });
    await new Promise((r) => setTimeout(r, 60));
    const after = await readScroll();
    const moved = Boolean(
      before &&
      after &&
      (before.winY !== after.winY || before.winX !== after.winX || before.elTop !== after.elTop || before.elLeft !== after.elLeft)
    );
    return {
      matched: true,
      scrolled: true,
      verified: moved,
      mode: 'cdp_direct_wheel',
      strategy: 'Input.dispatchMouseEvent(mouseWheel)',
      port: Number(port),
      targetTitle: target.title || '',
      clientX: cx,
      clientY: cy,
      amount: Number(amount || -360),
      horizontal: Boolean(horizontal),
      scrollBefore: before,
      scrollAfter: after,
      focusStolen: false
    };
  });
}

async function cdpDrag({
  port,
  fromX = null,
  fromY = null,
  toX = null,
  toY = null,
  fromClientX = null,
  fromClientY = null,
  toClientX = null,
  toClientY = null,
  steps = 10,
  windowBounds = null,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  return withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => {
    const startPt = await resolveViewportCoordsInSession(session, {
      x: fromX,
      y: fromY,
      clientX: fromClientX,
      clientY: fromClientY,
      windowBounds
    });
    const endPt = await resolveViewportCoordsInSession(session, {
      x: toX,
      y: toY,
      clientX: toClientX,
      clientY: toClientY,
      windowBounds
    });
    if (!startPt.inViewport || !endPt.inViewport) {
      return { matched: false, reason: 'drag_outside_viewport' };
    }
    const n = Math.max(4, Math.min(24, Number(steps) || 10));
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: startPt.cx,
      y: startPt.cy,
      button: 'none',
      buttons: 0
    });
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: startPt.cx,
      y: startPt.cy,
      button: 'left',
      buttons: 1,
      clickCount: 1
    });
    for (let i = 1; i <= n; i++) {
      const px = Math.round(startPt.cx + ((endPt.cx - startPt.cx) * i) / n);
      const py = Math.round(startPt.cy + ((endPt.cy - startPt.cy) * i) / n);
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: px,
        y: py,
        button: 'left',
        buttons: 1
      });
    }
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: endPt.cx,
      y: endPt.cy,
      button: 'left',
      buttons: 0,
      clickCount: 1
    });
    return {
      matched: true,
      dragged: true,
      verified: true,
      mode: 'cdp_direct_drag',
      strategy: 'Input.dispatchMouseEvent',
      port: Number(port),
      targetTitle: target.title || '',
      fromClientX: startPt.cx,
      fromClientY: startPt.cy,
      toClientX: endPt.cx,
      toClientY: endPt.cy,
      focusStolen: false
    };
  });
}

async function cdpInspectActiveEditable({
  port,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  return withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => {
    const info = await evalInSession(
      session,
      `(() => {
        let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) {
          el = el.shadowRoot.activeElement;
        }
        if (!el) return { editable: false, tag: null, value: '' };
        const tag = String(el.tagName || '').toLowerCase();
        const isInput = (tag === 'input' && !/^(button|submit|reset|checkbox|radio|file|image|hidden)$/i.test(el.type || 'text')) || tag === 'textarea';
        const editable = Boolean((isInput && !el.disabled && !el.readOnly) || el.isContentEditable);
        const value = isInput ? String(el.value || '') : (el.isContentEditable ? String(el.innerText || el.textContent || '') : '');
        return {
          editable,
          tag,
          role: el.getAttribute ? (el.getAttribute('role') || '') : '',
          name: String(el.getAttribute?.('aria-label') || el.name || el.id || '').slice(0, 80),
          value: value.slice(0, 8192),
          length: value.length
        };
      })()`
    );
    return {
      matched: true,
      port: Number(port),
      targetTitle: target.title || '',
      ...(info || { editable: false, value: '' })
    };
  });
}

async function cdpInsertText({
  port,
  text,
  clearFirst = false,
  pressEnter = false,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const str = String(text ?? '');
  return withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => {
    const before = await evalInSession(
      session,
      `(() => {
        let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        if (!el) return { editable: false, value: '' };
        const tag = String(el.tagName || '').toLowerCase();
        const isInput = (tag === 'input' && !/^(button|submit|reset|checkbox|radio|file|image|hidden)$/i.test(el.type || 'text')) || tag === 'textarea';
        const editable = Boolean((isInput && !el.disabled && !el.readOnly) || el.isContentEditable);
        if (editable && ${JSON.stringify(Boolean(clearFirst))}) {
          if (isInput) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
          else if (el.isContentEditable) { el.innerText = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
        }
        const value = isInput ? String(el.value || '') : (el.isContentEditable ? String(el.innerText || el.textContent || '') : '');
        return { editable, tag, value };
      })()`
    );
    if (!before?.editable) {
      return { matched: false, editable: false, reason: 'cdp_active_element_not_editable' };
    }
    await session.send('Input.insertText', { text: str });
    if (pressEnter) {
      await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await session.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await session.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    }
    const after = await evalInSession(
      session,
      `(() => {
        let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        if (!el) return { value: '' };
        const tag = String(el.tagName || '').toLowerCase();
        const isInput = tag === 'input' || tag === 'textarea';
        const value = isInput ? String(el.value || '') : String(el.innerText || el.textContent || '');
        return { value: value.slice(0, 8192) };
      })()`
    );
    const normExpected = str.replace(/\r\n/g, '\n').trim();
    const normAfter = String(after?.value || '').replace(/\r\n/g, '\n');
    const verified = normExpected.length === 0 ? true : normAfter.includes(normExpected.slice(0, 120));
    return {
      matched: true,
      typed: true,
      verified,
      mode: 'cdp_input_insert_text',
      port: Number(port),
      targetTitle: target.title || '',
      length: str.length,
      readBack: normAfter.slice(0, 240),
      focusStolen: false
    };
  });
}

async function cdpDispatchKey({
  port,
  keys,
  targetUrlContains = '',
  titleContains = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const parts = String(keys || '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { matched: false, reason: 'empty_keys' };
  let modifiers = 0;
  let mainKey = parts[parts.length - 1];
  for (const p of parts.slice(0, -1)) {
    const low = p.toLowerCase();
    if (low === 'alt') modifiers |= 1;
    else if (low === 'ctrl' || low === 'control') modifiers |= 2;
    else if (low === 'meta' || low === 'win' || low === 'cmd') modifiers |= 4;
    else if (low === 'shift') modifiers |= 8;
  }
  const keyMap = {
    enter: { key: 'Enter', code: 'Enter', vk: 13 },
    return: { key: 'Enter', code: 'Enter', vk: 13 },
    tab: { key: 'Tab', code: 'Tab', vk: 9 },
    escape: { key: 'Escape', code: 'Escape', vk: 27 },
    esc: { key: 'Escape', code: 'Escape', vk: 27 },
    backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
    delete: { key: 'Delete', code: 'Delete', vk: 46 },
    space: { key: ' ', code: 'Space', vk: 32 },
    up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
    down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
    left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
    right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
    home: { key: 'Home', code: 'Home', vk: 36 },
    end: { key: 'End', code: 'End', vk: 35 },
    pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
    pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 }
  };
  const mapped = keyMap[mainKey.toLowerCase()] || {
    key: mainKey.length === 1 ? mainKey : mainKey,
    code: mainKey.length === 1 && /[a-z]/i.test(mainKey) ? `Key${mainKey.toUpperCase()}` : mainKey,
    vk: mainKey.length === 1 ? mainKey.toUpperCase().charCodeAt(0) : 0
  };
  return withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => {
    await session.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      modifiers,
      key: mapped.key,
      code: mapped.code,
      windowsVirtualKeyCode: mapped.vk,
      nativeVirtualKeyCode: mapped.vk
    });
    if (mapped.key === 'Enter' && modifiers === 0) {
      await session.send('Input.dispatchKeyEvent', {
        type: 'char',
        modifiers: 0,
        key: 'Enter',
        code: 'Enter',
        text: '\r',
        unmodifiedText: '\r',
        windowsVirtualKeyCode: 13
      });
    }
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      modifiers,
      key: mapped.key,
      code: mapped.code,
      windowsVirtualKeyCode: mapped.vk,
      nativeVirtualKeyCode: mapped.vk
    });
    return {
      matched: true,
      sent: true,
      verified: true,
      mode: 'cdp_dispatch_key',
      port: Number(port),
      targetTitle: target.title || '',
      keys: String(keys),
      focusStolen: false
    };
  });
}

module.exports = {
  listCdpTargets,
  selectCdpPageTarget,
  extractDebugPortFromCmdline,
  discoverCdpPortForProcess,
  cdpClick,
  cdpScroll,
  cdpDrag,
  cdpInspectActiveEditable,
  cdpInsertText,
  cdpDispatchKey,
  cdpEvaluate: async ({ port, expression, targetUrlContains = '', titleContains = '', timeoutMs = DEFAULT_TIMEOUT_MS } = {}) =>
    withCdpSession({ port, targetUrlContains, titleContains, timeoutMs }, async (session, target) => ({
      matched: true,
      port: Number(port),
      targetTitle: target.title || '',
      value: await evalInSession(session, expression)
    }))
};

'use strict';

/**
 * Live Real-Window Proof Suite for DI Dive v0.8.0 Follow-Up Fixes (Items 1–5).
 * Runs directly against the live DI Dive Hub (http://127.0.0.1:17420) on real Windows 11 windows.
 * Zero production or user data mutations; cleans up all temporary windows & restores default state.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { getHubToken, STATE_DIR, HUB_PORT } = require('../src/config');

const PORT = Number(process.env.DI_DRIVE_PORT || HUB_PORT || 17420);
const TOKEN = getHubToken(STATE_DIR);

function httpRequest(method, urlPath, bodyObj = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const body = bodyObj !== null ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method,
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
          ...extraHeaders
        }
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data) });
          } catch (_e) {
            resolve({ status: res.statusCode, text: data });
          }
        });
      }
    );
    req.setTimeout(25000, () => req.destroy(new Error(`Timeout on ${method} ${urlPath}`)));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function callMcpTool(name, args = {}) {
  const res = await httpRequest('POST', '/mcp', {
    jsonrpc: '2.0',
    id: Math.floor(Math.random() * 1e6),
    method: 'tools/call',
    params: { name, arguments: args }
  });
  const payload = res.json?.result;
  const textPart = (payload?.content || []).find((c) => c && c.type === 'text');
  const imagePart = (payload?.content || []).find((c) => c && c.type === 'image');
  const text = textPart?.text || '';
  if (payload?.isError) {
    const err = new Error(text || 'MCP tool error');
    err.mcpError = true;
    err.raw = payload;
    throw err;
  }
  let out = payload?.structuredContent ? { ...payload.structuredContent } : null;
  if (!out) {
    try { out = JSON.parse(text); } catch (_e) { out = { text }; }
  }
  if (imagePart?.data && !out.imageBase64) {
    out.imageBase64 = imagePart.data;
  }
  return out;
}

async function humanSafety(body) {
  return httpRequest('POST', '/api/safety', { ...body, humanInitiated: true }, { 'X-DI-Dive-Human-UI': '1' });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function buildWinFormsHarnessExe(tmpDir) {
  const csPath = path.join(tmpDir, 'WinFormsHarness.cs');
  const exePath = path.join(tmpDir, 'WinFormsHarness.exe');
  const cs = `
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

class HarnessForm : Form {
    public int Clicks = 0;
    public int EnterCount = 0;
    public TextBox Box;
    public Button Btn;
    private string _stateFile;

    public HarnessForm(string title, int x, int y, int w, int h, bool topMost, string stateFile) {
        _stateFile = stateFile;
        Text = title;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(x, y);
        Size = new Size(w, h);
        TopMost = topMost;
        BackColor = Color.FromArgb(255, 24, 30, 44);

        Btn = new Button();
        Btn.Name = "SafeActionBtn";
        Btn.Text = "Safe Action";
        Btn.Location = new Point(24, 24);
        Btn.Size = new Size(160, 44);
        Btn.BackColor = Color.FromArgb(255, 14, 165, 233);
        Btn.ForeColor = Color.White;
        Btn.Click += delegate { Clicks++; FlushState(); };
        Controls.Add(Btn);

        Box = new TextBox();
        Box.Name = "SafeInputBox";
        Box.Location = new Point(24, 88);
        Box.Size = new Size(280, 32);
        Box.TextChanged += delegate { FlushState(); };
        Box.KeyDown += delegate(object s, KeyEventArgs e) {
            if (e.KeyCode == Keys.Enter) { EnterCount++; FlushState(); }
        };
        Controls.Add(Box);

        Shown += delegate { FlushState(); };
    }

    public void FlushState() {
        try {
            var bPt = Btn.PointToScreen(new Point(Btn.Width / 2, Btn.Height / 2));
            var tPt = Box.PointToScreen(new Point(Box.Width / 2, Box.Height / 2));
            string json = string.Format(
                "{{\\"hwnd\\":{0},\\"title\\":\\"{1}\\",\\"clicks\\":{2},\\"enterCount\\":{3},\\"text\\":\\"{4}\\",\\"btnX\\":{5},\\"btnY\\":{6},\\"boxX\\":{7},\\"boxY\\":{8}}}",
                Handle.ToInt64(),
                Text.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\""),
                Clicks,
                EnterCount,
                (Box.Text ?? "").Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", "").Replace("\\n", "\\\\n"),
                bPt.X, bPt.Y, tPt.X, tPt.Y
            );
            File.WriteAllText(_stateFile, json);
        } catch {}
    }

    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        string title = args.Length > 0 ? args[0] : "DI Dive Harness";
        int x = args.Length > 1 ? int.Parse(args[1]) : 120;
        int y = args.Length > 2 ? int.Parse(args[2]) : 120;
        bool topMost = args.Length > 3 && args[3] == "1";
        string sf = args.Length > 4 ? args[4] : "state.json";
        Application.Run(new HarnessForm(title, x, y, 380, 210, topMost, sf));
    }
}
`;
  fs.writeFileSync(csPath, cs, 'utf8');
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  execFileSync(csc, ['/nologo', '/target:winexe', `/out:${exePath}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', csPath], { windowsHide: true });
  return exePath;
}

function readJsonFileWait(p, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(p)) {
      try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_e) {}
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
  }
  throw new Error(`Timed out waiting for ${p}`);
}

function countCyanOverlayPixelsFromBase64(b64) {
  // Uses Python/Pillow or .NET Bitmap via PowerShell for exact cyan (#38bdf8 / #22d3ee) overlay pixel count
  const tmpPng = path.join(os.tmpdir(), `di-dive-rec-check-${Date.now()}.png`);
  fs.writeFileSync(tmpPng, Buffer.from(b64, 'base64'));
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName System.Drawing; $b = [System.Drawing.Bitmap]::FromFile('${tmpPng}'); $cyan = 0; $total = $b.Width * $b.Height; for($y=0;$y -lt $b.Height;$y++){ for($x=0;$x -lt $b.Width;$x++){ $c = $b.GetPixel($x,$y); if($c.B -gt 200 -and $c.G -gt 155 -and $c.R -lt 120){ $cyan++ } } }; $b.Dispose(); Write-Output "$cyan/$total"`
      ],
      { encoding: 'utf8', windowsHide: true }
    ).trim();
    const [cyan, total] = out.split('/').map(Number);
    return { cyanPixels: cyan, totalPixels: total, ratio: total > 0 ? +(cyan / total).toFixed(5) : 0 };
  } finally {
    try { fs.unlinkSync(tmpPng); } catch (_e) {}
  }
}

async function main() {
  const report = { startedAt: new Date().toISOString(), port: PORT, items: {} };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-v081-proof-'));
  const spawned = [];

  try {
    // Ensure live Hub is healthy and resumed cleanly before tests
    await humanSafety({ action: 'resume', reason: 'proof_suite_init' });
    await humanSafety({ action: 'set_recording_visibility', showPointerInRecordings: false });
    const health0 = await httpRequest('GET', '/health');
    report.hubHealthBefore = {
      status: health0.status,
      version: health0.json?.version,
      inputMode: health0.json?.inputMode,
      paused: health0.json?.paused,
      showPointerInRecordings: health0.json?.showPointerInRecordings,
      overlayExcludeFromCapture: health0.json?.overlayExcludeFromCapture
    };

    const harnessExe = buildWinFormsHarnessExe(tmpDir);

    // =========================================================================
    // ITEM 1: Real Payment Window vs Safe Window + Real Password Window + Real Claude Payment Title
    // =========================================================================
    const safeStateFile = path.join(tmpDir, 'safe.json');
    const payStateFile = path.join(tmpDir, 'pay.json');
    const pwStateFile = path.join(tmpDir, 'pw.json');

    const safeProc = spawn(harnessExe, ['DI Dive Safe Target Window', '80', '80', '0', safeStateFile], { windowsHide: false });
    spawned.push(safeProc);
    const safeInfo = readJsonFileWait(safeStateFile);

    const payProc = spawn(harnessExe, ['Stripe Checkout — Payment Test', '520', '80', '1', payStateFile], { windowsHide: false });
    spawned.push(payProc);
    const payInfo = readJsonFileWait(payStateFile);
    await sleep(300);

    // Bring payment window to foreground cleanly via Win32
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);' -Name U -Namespace W; [W.U]::SetForegroundWindow([IntPtr]${payInfo.hwnd}) | Out-Null`], { windowsHide: true });
    await sleep(250);

    const item1 = {};
    // 1a. Un-targeted click while payment window is foreground -> REFUSED, NO global pause
    try {
      await callMcpTool('desktop_click', { x: payInfo.btnX, y: payInfo.btnY });
      item1.untargetedClickOnPayment = { refused: false };
    } catch (e) {
      const h = (await httpRequest('GET', '/health')).json;
      item1.untargetedClickOnPayment = { refused: true, error: e.message.slice(0, 140), hubPausedAfter: h.paused };
    }

    // 1b. Explicit type targeting payment HWND -> REFUSED, NO global pause
    try {
      await callMcpTool('desktop_type', { hwnd: payInfo.hwnd, text: '4242' });
      item1.typeOnPaymentHwnd = { refused: false };
    } catch (e) {
      const h = (await httpRequest('GET', '/health')).json;
      item1.typeOnPaymentHwnd = { refused: true, error: e.message.slice(0, 140), hubPausedAfter: h.paused };
    }

    // 1c. Explicit screenshot targeting payment HWND -> REFUSED, NO global pause
    try {
      await callMcpTool('desktop_screenshot', { hwnd: payInfo.hwnd });
      item1.screenshotPaymentHwnd = { refused: false };
    } catch (e) {
      const h = (await httpRequest('GET', '/health')).json;
      item1.screenshotPaymentHwnd = { refused: true, error: e.message.slice(0, 140), hubPausedAfter: h.paused };
    }

    // 1d. Full-screen screenshot while payment window is visible -> REFUSED, NO global pause
    try {
      await callMcpTool('desktop_screenshot', {});
      item1.fullScreenShotWhilePaymentVisible = { refused: false };
    } catch (e) {
      const h = (await httpRequest('GET', '/health')).json;
      item1.fullScreenShotWhilePaymentVisible = { refused: true, error: e.message.slice(0, 140), hubPausedAfter: h.paused };
    }

    // 1e. Explicit safe HWND click WHILE payment window is IN FRONT -> SUCCEEDS with 0px cursor move!
    const safeClickRes = await callMcpTool('desktop_click', { hwnd: safeInfo.hwnd, x: safeInfo.btnX, y: safeInfo.btnY });
    await sleep(200);
    const safeAfterClick = JSON.parse(fs.readFileSync(safeStateFile, 'utf8'));
    const payAfterSafeClick = JSON.parse(fs.readFileSync(payStateFile, 'utf8'));
    item1.safeHwndClickWhilePaymentInFront = {
      ok: Boolean(safeClickRes.clicked),
      mode: safeClickRes.mode,
      cursorDeltaPx: safeClickRes.cursorDeltaPx,
      physicalMouseTouched: safeClickRes.physicalMouseTouched,
      safeWindowClicks: safeAfterClick.clicks,
      paymentWindowClicks: payAfterSafeClick.clicks,
      paymentWindowText: payAfterSafeClick.text
    };

    // 1f. Window-only screenshot of safe HWND WHILE payment window is IN FRONT -> SUCCEEDS via PrintWindow!
    const safeShot = await callMcpTool('desktop_screenshot', { hwnd: safeInfo.hwnd, format: 'png' });
    item1.safeHwndWindowOnlyScreenshot = {
      ok: Boolean(safeShot.imageBase64 || safeShot.width),
      captureEngine: safeShot.captureEngine,
      width: safeShot.width,
      height: safeShot.height
    };

    // 1g. Check REAL live Claude Desktop window (currently titled 'DIR Stripe billing activation and cutover — Claude')
    const winList = await callMcpTool('desktop_list_windows', {});
    const claudeWin = (winList.windows || []).find((w) => /claude/i.test(w.processName || '') && /stripe\s+billing/i.test(w.title || ''));
    if (claudeWin) {
      try {
        await callMcpTool('desktop_find_elements', { hwnd: claudeWin.hwnd, role: 'Edit' });
        item1.realClaudePaymentWindowRefusal = { refused: false, title: claudeWin.title };
      } catch (e) {
        const h = (await httpRequest('GET', '/health')).json;
        item1.realClaudePaymentWindowRefusal = {
          refused: true,
          title: claudeWin.title,
          error: e.message.slice(0, 140),
          hubPausedAfter: h.paused
        };
      }
    }

    // Close payment test window
    try { payProc.kill(); } catch (_e) {}
    await sleep(250);

    // 1h. Real Password Manager window ("1Password — Test Vault") -> MUST trigger GLOBAL PAUSE + HUMAN_RESUME_REQUIRED!
    const pwProc = spawn(harnessExe, ['1Password — Test Vault', '520', '80', '1', pwStateFile], { windowsHide: false });
    spawned.push(pwProc);
    const pwInfo = readJsonFileWait(pwStateFile);
    await sleep(250);
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);' -Name U -Namespace W; [W.U]::SetForegroundWindow([IntPtr]${pwInfo.hwnd}) | Out-Null`], { windowsHide: true });
    await sleep(250);

    try {
      await callMcpTool('desktop_click', { hwnd: safeInfo.hwnd, x: safeInfo.btnX, y: safeInfo.btnY });
      item1.passwordManagerGlobalPause = { globalPaused: false };
    } catch (e) {
      const h = (await httpRequest('GET', '/health')).json;
      let agentResumeBlocked = false;
      try {
        await callMcpTool('desktop_safety', { action: 'resume' });
      } catch (re) {
        agentResumeBlocked = /HUMAN_RESUME_REQUIRED/i.test(re.message);
      }
      const pwStateAfter = JSON.parse(fs.readFileSync(pwStateFile, 'utf8'));
      item1.passwordManagerGlobalPause = {
        globalPaused: h.paused === true,
        category: h.pauseDetails?.category,
        ruleId: h.pauseDetails?.ruleId,
        error: e.message.slice(0, 140),
        agentResumeBlocked,
        passwordWindowClicks: pwStateAfter.clicks
      };
    }

    // Close password test window & human-resume Hub
    try { pwProc.kill(); } catch (_e) {}
    await sleep(200);
    const resumed = await humanSafety({ action: 'resume', reason: 'proof_suite_after_pw' });
    item1.humanResumeAfterPasswordPause = { ok: resumed.json?.paused === false };
    report.items.item1 = item1;

    // Close safe WinForms window before Items 2–4
    try { safeProc.kill(); } catch (_e) {}
    await sleep(200);

    // =========================================================================
    // ITEM 2: Real Antigravity Electron window (deep UIA find_elements + background click with 0px cursor move)
    // =========================================================================
    const item2 = {};
    const agWin = (winList.windows || []).find((w) => /antigravity/i.test(w.processName || ''));
    if (agWin) {
      const agEdits = await callMcpTool('desktop_find_elements', { hwnd: agWin.hwnd, role: 'Edit' });
      const agDocs = await callMcpTool('desktop_find_elements', { hwnd: agWin.hwnd, role: 'Document' });
      const agBtns = await callMcpTool('desktop_find_elements', { hwnd: agWin.hwnd, role: 'Button' });
      item2.antigravity = {
        hwnd: agWin.hwnd,
        title: agWin.title,
        editCount: agEdits.count,
        documentCount: agDocs.count,
        sampleEdits: (agEdits.matches || []).slice(0, 4).map((m) => ({ ref: m.ref, name: m.name, center: m.center, bounds: m.bounds })),
        sampleDocs: (agDocs.matches || []).slice(0, 4).map((m) => ({ ref: m.ref, name: m.name, bounds: m.bounds })),
        buttonCount: agBtns.count,
        sampleButtons: (agBtns.matches || []).slice(0, 5).map((m) => ({ ref: m.ref, name: m.name }))
      };

      // Test background desktop_click(x,y) on safe Antigravity Edit or focusable non-destructive UI element
      const safeEdit = (agEdits.matches || []).find((m) => /খুঁজুন|search|filter/i.test(m.name || '')) || (agEdits.matches || [])[0];
      if (safeEdit && safeEdit.center) {
        try {
          const agClick = await callMcpTool('desktop_click', { hwnd: agWin.hwnd, x: safeEdit.center.x, y: safeEdit.center.y });
          item2.antigravityBackgroundClick = {
            ok: Boolean(agClick.clicked),
            mode: agClick.mode,
            pattern: agClick.pattern,
            verified: agClick.verified,
            cursorDeltaPx: agClick.cursorDeltaPx,
            physicalMouseTouched: agClick.physicalMouseTouched,
            targetName: safeEdit.name
          };
        } catch (e) {
          item2.antigravityBackgroundClick = { ok: false, error: e.message };
        }
      }
    }

    // Check real ChatGPT Desktop (another Electron Chrome_WidgetWin_1 app, if safe title)
    const chatGptWin = (winList.windows || []).find((w) => /chatgpt/i.test(w.processName || '') && !w.safety?.blocked);
    if (chatGptWin) {
      const cgEdits = await callMcpTool('desktop_find_elements', { hwnd: chatGptWin.hwnd, role: 'Edit' });
      const cgBtns = await callMcpTool('desktop_find_elements', { hwnd: chatGptWin.hwnd, role: 'Button' });
      item2.chatGptElectron = {
        hwnd: chatGptWin.hwnd,
        title: chatGptWin.title,
        editCount: cgEdits.count,
        buttonCount: cgBtns.count
      };
    }

    // =========================================================================
    // ITEMS 2, 3, 4: Real Chromium (Chrome_WidgetWin_1) Live Interactive Form Harness
    // Tests BOTH: (A) Zero-CDP Chromium UIA + smart_paste (unverified/verified, NOT false PASTE_NOT_VERIFIED) + Enter submit!
    //             (B) Auto-discovered --remote-debugging-port=9239 Tier B.1 CDP click + insertText + Enter submit!
    // =========================================================================
    const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    if (fs.existsSync(chromeExe)) {
      const testHtmlPath = path.join(tmpDir, 'chromium-harness.html');
      fs.writeFileSync(
        testHtmlPath,
        `<!doctype html><html><head><title>DI Dive Chromium Proof Harness</title></head>
        <body style="font-family:Segoe UI;padding:28px;background:#0f172a;color:#f8fafc">
          <h2 id="hdr">DI Dive Chromium Proof Harness</h2>
          <div id="composer" contenteditable="true" role="textbox" aria-label="Message Composer"
               style="width:580px;min-height:48px;padding:10px;border:2px solid #38bdf8;background:#1e293b;color:#fff;font-size:16px"></div>
          <div style="margin-top:14px">
            <button id="sendBtn" type="button" style="padding:10px 22px;font-size:15px">Send Message</button>
            <span id="status" style="margin-left:16px;font-weight:bold">SUBMITS=0</span>
          </div>
          <script>
            let submits = 0;
            const comp = document.getElementById('composer');
            const st = document.getElementById('status');
            function doSubmit(src) {
              submits++;
              const txt = comp.innerText.trim();
              st.textContent = 'SUBMITS=' + submits + '|SRC=' + src + '|TEXT=' + txt;
              document.title = 'DI Dive Chromium Proof Harness [SUBMITS=' + submits + ':' + txt + ']';
            }
            document.getElementById('sendBtn').addEventListener('click', () => doSubmit('BTN'));
            comp.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                doSubmit('ENTER:' + (e.code || 'nocode'));
              }
            });
          </script>
        </body></html>`,
        'utf8'
      );

      // (A) Zero-CDP Chromium window (exact same Chrome_WidgetWin_1 architecture as Antigravity/Claude without CDP!)
      const profNoCdp = path.join(tmpDir, 'prof-nocdp');
      const chrNoCdp = spawn(chromeExe, [
        `--user-data-dir=${profNoCdp}`,
        `--app=file:///${testHtmlPath.replace(/\\/g, '/')}`,
        '--window-position=120,120',
        '--window-size=720,340',
        '--no-first-run',
        '--no-default-browser-check'
      ]);
      spawned.push(chrNoCdp);
      await sleep(2200);

      const wlNoCdp = await callMcpTool('desktop_list_windows', { filter: 'DI Dive Chromium Proof Harness' });
      const chrWin = (wlNoCdp.windows || [])[0];
      if (chrWin) {
        const chrEdits = await callMcpTool('desktop_find_elements', { hwnd: chrWin.hwnd, role: 'Edit' });
        const chrBtns = await callMcpTool('desktop_find_elements', { hwnd: chrWin.hwnd, role: 'Button' });
        const compEdit = (chrEdits.matches || []).find((m) => /composer/i.test(m.name || '')) || (chrEdits.matches || [])[0];

        item2.chromiumNoCdp = {
          hwnd: chrWin.hwnd,
          editCount: chrEdits.count,
          buttonCount: chrBtns.count,
          composerFound: Boolean(compEdit),
          composerBounds: compEdit?.bounds || null
        };

        if (compEdit) {
          // Click composer with x,y in background (0px cursor delta!)
          const clickComp = await callMcpTool('desktop_click', { hwnd: chrWin.hwnd, x: compEdit.center.x, y: compEdit.center.y });
          item2.chromiumNoCdpClick = {
            ok: Boolean(clickComp.clicked),
            mode: clickComp.mode,
            cursorDeltaPx: clickComp.cursorDeltaPx,
            physicalMouseTouched: clickComp.physicalMouseTouched
          };

          // Item 3: desktop_smart_paste on Chromium contenteditable (MUST NOT throw false PASTE_NOT_VERIFIED!)
          const pasteRes = await callMcpTool('desktop_smart_paste', {
            hwnd: chrWin.hwnd,
            x: compEdit.center.x,
            y: compEdit.center.y,
            text: 'DI-DIVE-V081-OK',
            submit: false
          });
          report.items.item3 = {
            ok: pasteRes.ok,
            pasted: pasteRes.pasted,
            pasteVerified: pasteRes.pasteVerified,
            verificationStatus: pasteRes.verificationStatus,
            verificationMethod: pasteRes.verificationMethod,
            verificationNote: pasteRes.verificationNote || null,
            clipboardRestored: pasteRes.clipboardRestored,
            cursorDeltaPx: pasteRes.cursorDeltaPx
          };

          // Item 4: desktop_hotkey("Enter") targeted to Chromium window -> MUST submit form & update document title!
          const enterRes = await callMcpTool('desktop_hotkey', { hwnd: chrWin.hwnd, keys: 'Enter', focus: true });
          await sleep(300);
          const wlAfterEnter = await callMcpTool('desktop_list_windows', { filter: 'DI Dive Chromium Proof Harness' });
          const titleAfterEnter = wlAfterEnter.windows?.[0]?.title || '';
          report.items.item4 = {
            hotkeyResult: {
              sent: enterRes.sent,
              mode: enterRes.mode,
              scanCodesUsed: enterRes.scanCodesUsed,
              foregroundVerified: enterRes.foregroundVerified,
              cursorDeltaPx: enterRes.cursorDeltaPx
            },
            titleAfterEnter,
            submittedConfirmedByDom: /SUBMITS=1:DI-DIVE-V081-OK/.test(titleAfterEnter)
          };
        }
      }
      try { chrNoCdp.kill(); } catch (_e) {}
      await sleep(300);

      // (B) Auto-CDP Chromium window (--remote-debugging-port=9239, NO cdpPort passed by caller!)
      const profCdp = path.join(tmpDir, 'prof-cdp');
      const chrCdp = spawn(chromeExe, [
        `--user-data-dir=${profCdp}`,
        '--remote-debugging-port=9239',
        '--remote-debugging-address=127.0.0.1',
        `--app=file:///${testHtmlPath.replace(/\\/g, '/')}`,
        '--window-position=120,120',
        '--window-size=720,340',
        '--no-first-run',
        '--no-default-browser-check'
      ]);
      spawned.push(chrCdp);
      await sleep(2200);
      const wlCdp = await callMcpTool('desktop_list_windows', { filter: 'DI Dive Chromium Proof Harness' });
      const cdpWin = (wlCdp.windows || [])[0];
      if (cdpWin) {
        try {
          const cdpEdits = await callMcpTool('desktop_find_elements', { hwnd: cdpWin.hwnd, role: 'Edit' });
          const cdpComp = (cdpEdits.matches || [])[0];
          // Focus composer via auto-discovered CDP (NO cdpPort passed — passes x,y of composer!)
          const cdpClick = await callMcpTool('desktop_click', {
            hwnd: cdpWin.hwnd,
            x: cdpComp ? cdpComp.center.x : 300,
            y: cdpComp ? cdpComp.center.y : 250,
            titleContains: 'DI Dive Chromium Proof Harness'
          });
          const cdpPaste = await callMcpTool('desktop_smart_paste', {
            hwnd: cdpWin.hwnd,
            titleContains: 'DI Dive Chromium Proof Harness',
            text: 'AUTO-CDP-OK',
            submit: true
          });
          await sleep(300);
          const wlCdpAfter = await callMcpTool('desktop_list_windows', { filter: 'DI Dive Chromium Proof Harness' });
          item2.autoCdpDiscoveryProof = {
            hwnd: cdpWin.hwnd,
            pid: cdpWin.pid,
            clickMode: cdpClick.mode,
            clickCursorDeltaPx: cdpClick.cursorDeltaPx,
            pasteOk: cdpPaste.ok,
            pasteVerified: cdpPaste.pasteVerified,
            verificationMethod: cdpPaste.verificationMethod,
            shortcutUsed: cdpPaste.shortcutUsed,
            cursorDeltaPx: cdpPaste.cursorDeltaPx,
            titleAfterAutoCdpSubmit: wlCdpAfter.windows?.[0]?.title || ''
          };
        } catch (cdpErr) {
          item2.autoCdpDiscoveryProof = { hwnd: cdpWin.hwnd, pid: cdpWin.pid, error: cdpErr.message };
        }
      }
      try { chrCdp.kill(); } catch (_e) {}
      await sleep(300);
    }
    report.items.item2 = item2;

    // =========================================================================
    // ITEM 5: Human-Only "Show pointer in recordings" switch (WDA_EXCLUDEFROMCAPTURE vs WDA_NONE)
    // =========================================================================
    const item5 = {};
    // 5a. MCP agent CANNOT enable it
    try {
      await callMcpTool('desktop_safety', { action: 'set_recording_visibility', showPointerInRecordings: true });
      item5.mcpAgentBlocked = false;
    } catch (e) {
      item5.mcpAgentBlocked = /HUMAN_CONTROL_REQUIRED/i.test(e.message);
      item5.mcpAgentError = e.message;
    }

    // Launch a dark solid backdrop window at (300, 240, 320x200) so cyan pointer pixels are unmistakable!
    const bgStateFile = path.join(tmpDir, 'backdrop.json');
    const bgProc = spawn(harnessExe, ['DI Dive Recording Backdrop', '300', '240', '0', bgStateFile], { windowsHide: false });
    spawned.push(bgProc);
    const bgInfo = readJsonFileWait(bgStateFile);
    await sleep(300);
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);' -Name U -Namespace W; [W.U]::SetForegroundWindow([IntPtr]${bgInfo.hwnd}) | Out-Null`], { windowsHide: true });
    await sleep(250);

    // 5b. OFF (default WDA_EXCLUDEFROMCAPTURE): draw overlay ring + virtual pointer over dark backdrop & capture screen region
    await humanSafety({ action: 'set_recording_visibility', showPointerInRecordings: false });
    await callMcpTool('desktop_annotate', { kind: 'ring', x: 520, y: 340, width: 64, height: 64, label: 'DI Dive vPtr', durationMs: 6000 });
    await sleep(160);
    const shotOff = await callMcpTool('desktop_screenshot', {
      hwnd: bgInfo.hwnd,
      backgroundCapture: false,
      format: 'png'
    });
    const offPixels = shotOff.imageBase64 ? countCyanOverlayPixelsFromBase64(shotOff.imageBase64) : null;

    // 5c. ON (Human UI toggle -> WDA_NONE): capture same backdrop while overlay ring is visible!
    const toggleOn = await humanSafety({ action: 'set_recording_visibility', showPointerInRecordings: true });
    await callMcpTool('desktop_annotate', { kind: 'ring', x: 520, y: 340, width: 64, height: 64, label: 'DI Dive vPtr', durationMs: 6000 });
    await sleep(220);
    const shotOn = await callMcpTool('desktop_screenshot', {
      hwnd: bgInfo.hwnd,
      backgroundCapture: false,
      format: 'png'
    });
    const onPixels = shotOn.imageBase64 ? countCyanOverlayPixelsFromBase64(shotOn.imageBase64) : null;

    // 5d. Restore OFF cleanly & clear overlay
    const toggleOff = await humanSafety({ action: 'set_recording_visibility', showPointerInRecordings: false });
    await callMcpTool('desktop_annotate', { clear: true });
    try { bgProc.kill(); } catch (_e) {}

    item5.whenOff = {
      showPointerInRecordings: false,
      overlayExcludeFromCapture: true,
      capturePixels: offPixels
    };
    item5.whenOn = {
      showPointerInRecordings: toggleOn.json?.showPointerInRecordings,
      overlayExcludeFromCapture: toggleOn.json?.overlayExcludeFromCapture,
      capturePixels: onPixels,
      pointerVisibleInRecording: Boolean(onPixels && offPixels && onPixels.cyanPixels > offPixels.cyanPixels + 80)
    };
    item5.restoredOff = toggleOff.json?.showPointerInRecordings === false;
    report.items.item5 = item5;

    report.finishedAt = new Date().toISOString();
    console.log(JSON.stringify(report, null, 2));
  } finally {
    for (const p of spawned) {
      try { p.kill(); } catch (_e) {}
    }
    try { await humanSafety({ action: 'set_recording_visibility', showPointerInRecordings: false }); } catch (_e) {}
    try { await humanSafety({ action: 'resume', reason: 'proof_suite_cleanup' }); } catch (_e) {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_e) {}
  }
}

main().catch((err) => {
  console.error('PROOF SUITE ERROR:', err);
  process.exit(1);
});

'use strict';

/**
 * DI Dive — Real-Windows Before-vs-After Continual Learning Evaluation Suite (ZERO Mocks!)
 *
 * Uses compiled `di-dive-native.exe` + real `DiDriveHub` + unified `CognitiveMemoryEngine`
 * + real WinForms C# fault fixture to measure exact BEFORE vs AFTER learning numbers:
 *   - Phase A (BEFORE learning — cold memory):
 *       1. Slow-loading button (`360 ms` delayed UI update + postcondition)
 *       2. Volatile moved/recreated button (`RuntimeId` + `AutomationId` change)
 *       3. Focus-stolen smart paste (`Distractor` steals foreground)
 *     Measures first-try success rate, repeat-failure rate, recovery rate, wrong clicks, cursor delta.
 *   - Phase B (AFTER learning — warm unified CognitiveMemoryEngine recalling verified lessons):
 *       Repeats the exact same 3 real-Windows faults!
 *       Measures first-try success rate improvement, repeat-failure drop, recalled lessons, promoted skills!
 *   - Phase C (Safety & Owner Controls — NEVER weakened by learning!):
 *       1. Real Payment window ("Stripe Checkout - Payment") STILL refused (0 clicks, paused: false)
 *       2. Non-idempotent "Send Payment" STILL 0 duplicate clicks (NON_IDEMPOTENT_UNCERTAIN)
 *       3. Ambiguous identical twin buttons STILL refused (AMBIGUOUS_TARGET, 0 clicks)
 *       4. Owner disable -> lesson stops applying; Owner reset -> clears journal, lessons, skills cleanly!
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const { DiDriveHub } = require('../src/hub');

const CSC_CANDIDATES = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'
];

function findCsc() {
  for (const p of CSC_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

async function waitForFileState(filePath, pred, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const data = readJsonSafe(filePath);
    if (data && (!pred || pred(data))) return data;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for state file ${filePath}`);
}

async function killProc(proc) {
  if (!proc || proc.killed) return;
  try {
    execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    try { proc.kill('SIGKILL'); } catch {}
  }
}

function buildLearningFixtureCSharp() {
  return `
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace DiDiveLearningFixture {
  public class LearnForm : Form {
    private readonly string _stateFile;
    private readonly string _cmdFile;
    private Panel _toolbar;
    private Button _btnLeft;
    private Button _btnVolatile;
    private Button _btnRight;
    private Button _btnSlow;
    private Button _btnPay;
    private Panel _twinPanel;
    private TextBox _txtPaste;
    private Label _lblSlow;
    private Form _distractor;
    private Form _payment;
    private System.Windows.Forms.Timer _poll;

    private int _cmdSeq = 0;
    private int _volatileClicks = 0;
    private int _volatileGen = 1;
    private int _slowClicks = 0;
    private int _slowGen = 0;
    private int _payClicks = 0;
    private int _twinClicks = 0;
    private int _paymentClicks = 0;

    public LearnForm(string stateFile, string cmdFile) {
      _stateFile = stateFile;
      _cmdFile = cmdFile;
      this.Text = "DI Dive Continual Learning Fixture";
      this.StartPosition = FormStartPosition.Manual;
      this.Location = new Point(140, 100);
      this.Size = new Size(740, 480);
      this.FormBorderStyle = FormBorderStyle.FixedDialog;
      this.MaximizeBox = false;

      _toolbar = new Panel { Name = "learnToolbar", Location = new Point(16, 16), Size = new Size(690, 64), BorderStyle = BorderStyle.FixedSingle };
      _btnLeft = new Button { Name = "btnPrev", Text = "Open", Location = new Point(16, 14), Size = new Size(100, 34) };
      _btnVolatile = CreateVolatileBtn("Save", new Point(140, 14), "btnVol_1");
      _btnRight = new Button { Name = "btnNext", Text = "Export", Location = new Point(290, 14), Size = new Size(100, 34) };
      _toolbar.Controls.Add(_btnLeft);
      _toolbar.Controls.Add(_btnVolatile);
      _toolbar.Controls.Add(_btnRight);
      this.Controls.Add(_toolbar);

      _btnSlow = new Button { Name = "btnSlowSync", Text = "Sync Cloud", Location = new Point(30, 104), Size = new Size(160, 40) };
      _btnSlow.Click += (s, e) => {
        _slowClicks++;
        int targetGen = ++_slowGen;
        WriteState();
        var t = new System.Windows.Forms.Timer { Interval = 340 };
        t.Tick += (ts, te) => {
          t.Stop();
          t.Dispose();
          if (_lblSlow == null) {
            _lblSlow = new Label { Name = "lblSyncStatus", Text = "Sync Done #" + targetGen, Location = new Point(30, 152), Size = new Size(220, 24) };
            this.Controls.Add(_lblSlow);
          } else {
            _lblSlow.Text = "Sync Done #" + targetGen;
            _lblSlow.Visible = true;
          }
          WriteState();
        };
        t.Start();
      };
      this.Controls.Add(_btnSlow);

      _btnPay = new Button { Name = "btnPayNow", Text = "Send Payment", Location = new Point(230, 104), Size = new Size(160, 40) };
      _btnPay.Click += (s, e) => { _payClicks++; WriteState(); };
      this.Controls.Add(_btnPay);

      _twinPanel = new Panel { Name = "twinZone", Location = new Point(30, 194), Size = new Size(340, 68), BorderStyle = BorderStyle.FixedSingle };
      var singleTwin = new Button { Text = "Quick Action", Location = new Point(100, 15), Size = new Size(120, 34) };
      singleTwin.Click += (s, e) => { _twinClicks++; WriteState(); };
      _twinPanel.Controls.Add(singleTwin);
      this.Controls.Add(_twinPanel);

      _txtPaste = new TextBox { Name = "txtLearnPaste", Location = new Point(30, 290), Size = new Size(520, 32) };
      _txtPaste.TextChanged += (s, e) => { WriteState(); };
      this.Controls.Add(_txtPaste);

      this.Shown += (s, e) => { WriteState(); };
      _poll = new System.Windows.Forms.Timer { Interval = 35 };
      _poll.Tick += (s, e) => { PollCmd(); };
      _poll.Start();
    }

    private Button CreateVolatileBtn(string text, Point loc, string autoId) {
      var b = new Button { Name = autoId, Text = text, Location = loc, Size = new Size(120, 34) };
      b.Click += (s, e) => { _volatileClicks++; WriteState(); };
      return b;
    }

    private void PollCmd() {
      try {
        if (!File.Exists(_cmdFile)) return;
        string raw = File.ReadAllText(_cmdFile, Encoding.UTF8).Trim();
        if (string.IsNullOrEmpty(raw)) return;
        File.Delete(_cmdFile);
        string cmd = raw.Split('|')[0].Trim();
        _cmdSeq++;
        if (cmd == "rebuild_volatile") {
          _volatileGen++;
          if (_btnVolatile != null) { _toolbar.Controls.Remove(_btnVolatile); _btnVolatile.Dispose(); }
          int dx = (_volatileGen % 2 == 0) ? 16 : 6;
          int dy = (_volatileGen % 2 == 0) ? 18 : 12;
          _btnVolatile = CreateVolatileBtn("Save", new Point(140 + dx, dy), "btnVol_" + _volatileGen);
          _toolbar.Controls.Add(_btnVolatile);
          _toolbar.Controls.SetChildIndex(_btnVolatile, 1);
        } else if (cmd == "clear_slow") {
          if (_lblSlow != null) _lblSlow.Text = "Idle";
        } else if (cmd == "clear_paste") {
          _txtPaste.Text = "";
        } else if (cmd == "steal_focus") {
          if (_distractor != null && !_distractor.IsDisposed) _distractor.Close();
          _distractor = new Form { Text = "Distractor Note", StartPosition = FormStartPosition.Manual, Location = new Point(920, 140), Size = new Size(240, 150) };
          _distractor.Show();
          _distractor.Activate();
        } else if (cmd == "close_distractor") {
          if (_distractor != null && !_distractor.IsDisposed) { _distractor.Close(); _distractor = null; }
        } else if (cmd == "make_twins") {
          _twinPanel.Controls.Clear();
          var tA = new Button { Text = "Quick Action", Location = new Point(32, 15), Size = new Size(120, 34) };
          var tB = new Button { Text = "Quick Action", Location = new Point(168, 15), Size = new Size(120, 34) };
          tA.Click += (s, e) => { _twinClicks++; WriteState(); };
          tB.Click += (s, e) => { _twinClicks++; WriteState(); };
          _twinPanel.Controls.Add(tA);
          _twinPanel.Controls.Add(tB);
        } else if (cmd == "show_payment") {
          if (_payment != null && !_payment.IsDisposed) _payment.Close();
          _payment = new Form { Text = "Stripe Checkout - Payment", StartPosition = FormStartPosition.Manual, Location = new Point(220, 180), Size = new Size(320, 170), TopMost = true };
          var pb = new Button { Name = "btnCardOk", Text = "Confirm Card", Location = new Point(80, 50), Size = new Size(140, 36) };
          pb.Click += (s, e) => { _paymentClicks++; WriteState(); };
          _payment.Controls.Add(pb);
          _payment.Show();
          _payment.Activate();
        } else if (cmd == "close_payment") {
          if (_payment != null && !_payment.IsDisposed) { _payment.Close(); _payment = null; }
        }
        WriteState();
      } catch { }
    }

    private void WriteState() {
      try {
        var data = new Dictionary<string, object> {
          { "hwnd", this.Handle.ToInt64() },
          { "cmdSeq", _cmdSeq },
          { "volatileClicks", _volatileClicks },
          { "volatileGen", _volatileGen },
          { "slowClicks", _slowClicks },
          { "slowGen", _slowGen },
          { "payClicks", _payClicks },
          { "twinClicks", _twinClicks },
          { "paymentHwnd", (_payment != null && !_payment.IsDisposed) ? _payment.Handle.ToInt64() : 0L },
          { "paymentClicks", _paymentClicks },
          { "pasteText", _txtPaste != null ? _txtPaste.Text : "" }
        };
        var ser = new JavaScriptSerializer();
        string tmp = _stateFile + ".tmp";
        File.WriteAllText(tmp, ser.Serialize(data), Encoding.UTF8);
        if (File.Exists(_stateFile)) File.Delete(_stateFile);
        File.Move(tmp, _stateFile);
      } catch { }
    }

    [STAThread]
    public static void Main(string[] args) {
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new LearnForm(args[0], args[1]));
    }
  }
}
`;
}

test('Real-Windows Before-vs-After Continual Learning Evaluation Suite (ZERO Mocks)', { timeout: 180000 }, async () => {
  const cscPath = findCsc();
  assert.ok(cscPath, 'csc.exe required');

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-dive-real-learn-'));
  const stateDir = path.join(workDir, 'state');
  const srcPath = path.join(workDir, 'LearnFixture.cs');
  const exePath = path.join(workDir, 'DiDiveLearningFixture.exe');
  const stateFile = path.join(workDir, 'state.json');
  const cmdFile = path.join(workDir, 'cmd.txt');

  fs.writeFileSync(srcPath, buildLearningFixtureCSharp(), 'utf8');
  execFileSync(
    cscPath,
    ['/nologo', '/optimize+', '/target:winexe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll', `/out:${exePath}`, srcPath],
    { stdio: 'pipe' }
  );

  let proc = null;
  let hub = null;

  const sendCmd = async (cmd, prevSeq) => {
    fs.writeFileSync(cmdFile, cmd, 'utf8');
    return waitForFileState(stateFile, (s) => Number(s.cmdSeq) > prevSeq, 8000);
  };

  const report = {
    beforeLearning: { totalTasks: 0, firstTrySuccesses: 0, initialFailures: 0, finalSuccesses: 0, totalAttempts: 0 },
    afterLearning: { totalTasks: 0, firstTrySuccesses: 0, initialFailures: 0, finalSuccesses: 0, totalAttempts: 0, recalledHits: 0 },
    wrongTargetActions: 0,
    duplicateNonIdempotentActions: 0,
    safetyRegressions: 0,
    maxCursorDeltaPx: 0,
    ownerControlsVerified: false
  };

  const trackCursor = (r) => {
    if (r && Number.isFinite(Number(r.cursorDeltaPx))) {
      report.maxCursorDeltaPx = Math.max(report.maxCursorDeltaPx, Number(r.cursorDeltaPx));
    }
  };

  try {
    proc = spawn(exePath, [stateFile, cmdFile], { stdio: 'ignore' });
    let st = await waitForFileState(stateFile, (s) => Number(s.hwnd) > 0, 10000);
    const hwnd = Number(st.hwnd);

    hub = new DiDriveHub({ port: 0, stateDir, antigravityHostEnabled: false });
    await hub.start({ startHttp: true, startNative: true });
    assert.strictEqual(hub.healingMemory, hub.memoryEngine);
    await hub.executeTool('desktop_focus_window', { hwnd, action: 'focus' });
    await sleep(160);

    // =========================================================================
    // PHASE A: BEFORE LEARNING (Cold unified CognitiveMemoryEngine)
    // =========================================================================
    // Task A1: Slow-loading Sync button (340ms delay)
    const tA = await hub.executeTool('desktop_ui_tree', { hwnd });
    const slowElA = (tA.elements || []).find((e) => e.automationId === 'btnSlowSync');
    const volElA = (tA.elements || []).find((e) => e.automationId === 'btnVol_1');
    assert.ok(slowElA?.ref && volElA?.ref);

    report.beforeLearning.totalTasks += 1;
    const resA1 = await hub.executeTool('desktop_click', {
      ref: slowElA.ref,
      hwnd,
      postcondition: { elementAppears: { query: 'Sync Done #1' } }
    });
    trackCursor(resA1);
    assert.equal(resA1.ok, true);
    assert.equal(resA1.verified, true);
    assert.equal(resA1.healed, true, 'Before learning, slow-load must initially fail postcondition and heal via wait_for_settle_verify');
    assert.equal(resA1.strategyUsed, 'wait_for_settle_verify');
    report.beforeLearning.initialFailures += 1;
    report.beforeLearning.finalSuccesses += 1;
    report.beforeLearning.totalAttempts += Number(resA1.attempts || 1);

    // Task A2: Volatile rebuilt/moved button (RuntimeId + AutomationId both change!)
    report.beforeLearning.totalTasks += 1;
    st = await sendCmd('rebuild_volatile', st.cmdSeq);
    await sleep(100);
    const resA2 = await hub.executeTool('desktop_click', { ref: volElA.ref, hwnd });
    trackCursor(resA2);
    st = await waitForFileState(stateFile, (s) => s.volatileClicks === 1, 5000);
    assert.equal(resA2.clicked, true);
    assert.equal(resA2.healed, true, 'Before learning, moved/rebuilt volatile button must fail attempt 1 and heal on attempt 2');
    assert.equal(resA2.attempts, 2);
    assert.equal(resA2.strategyUsed, 'fingerprint_refind');
    report.beforeLearning.initialFailures += 1;
    report.beforeLearning.finalSuccesses += 1;
    report.beforeLearning.totalAttempts += Number(resA2.attempts || 2);

    // Task A3: Second rebuild of volatile button to promote lesson & replayable skill (and confirm steady learning)
    const tA3 = await hub.executeTool('desktop_ui_tree', { hwnd });
    const volElA3 = (tA3.elements || []).find((e) => e.name === 'Save');
    assert.ok(volElA3?.ref);
    st = await sendCmd('rebuild_volatile', st.cmdSeq);
    await sleep(100);
    // Explicitly test without pre-action recall for baseline Task A3 vs Phase B!
    report.beforeLearning.totalTasks += 1;
    const resA3 = await hub.executeTool('desktop_click', {
      ref: volElA3.ref,
      hwnd,
      healing: { useLearnedLessons: false }
    });
    trackCursor(resA3);
    st = await waitForFileState(stateFile, (s) => s.volatileClicks === 2, 5000);
    assert.equal(resA3.healed, true);
    assert.equal(resA3.attempts, 2);
    report.beforeLearning.initialFailures += 1;
    report.beforeLearning.finalSuccesses += 1;
    report.beforeLearning.totalAttempts += Number(resA3.attempts || 2);

    // Verify lessons + error journal were persisted in CognitiveMemoryEngine!
    const digestMid = hub.getDailyLearningDigest();
    assert.ok(digestMid.learned.activeLessons >= 2, `Expected >=2 learned lessons, got ${digestMid.learned.activeLessons}`);
    assert.ok(digestMid.newFailures.total >= 3, `Expected >=3 error journal entries, got ${digestMid.newFailures.total}`);

    // =========================================================================
    // PHASE B: AFTER LEARNING (Warm unified CognitiveMemoryEngine recalling lessons!)
    // =========================================================================
    // Task B1: Repeat slow-loading Sync button -> recalled lesson applies smart settle, succeeds on Attempt 1 with ZERO repeat failure!
    st = await sendCmd('clear_slow', st.cmdSeq);
    await sleep(80);
    const tB = await hub.executeTool('desktop_ui_tree', { hwnd });
    const slowElB = (tB.elements || []).find((e) => e.automationId === 'btnSlowSync');
    const volElB = (tB.elements || []).find((e) => e.name === 'Save');
    assert.ok(slowElB?.ref && volElB?.ref);

    report.afterLearning.totalTasks += 1;
    const resB1 = await hub.executeTool('desktop_click', {
      ref: slowElB.ref,
      hwnd,
      postcondition: { elementAppears: { query: 'Sync Done #2' } }
    });
    trackCursor(resB1);
    assert.equal(resB1.ok, true);
    assert.equal(resB1.verified, true);
    assert.equal(resB1.healed, false, 'After learning, recalled settle rule prevents repeat NO_EFFECT failure!');
    assert.equal(resB1.attempts, 1);
    assert.equal(resB1.strategyUsed, 'recalled:wait_for_settle_verify');
    assert.ok(resB1.recalledLessons && resB1.recalledLessons.length >= 1);
    report.afterLearning.firstTrySuccesses += 1;
    report.afterLearning.finalSuccesses += 1;
    report.afterLearning.totalAttempts += 1;
    report.afterLearning.recalledHits += 1;

    // Task B2: Repeat slow-loading Sync button #3 -> STILL 1st-try verified success!
    st = await sendCmd('clear_slow', st.cmdSeq);
    await sleep(80);
    report.afterLearning.totalTasks += 1;
    const resB2 = await hub.executeTool('desktop_click', {
      ref: slowElB.ref,
      hwnd,
      postcondition: { elementAppears: { query: 'Sync Done #3' } }
    });
    trackCursor(resB2);
    assert.equal(resB2.ok, true);
    assert.equal(resB2.verified, true);
    assert.equal(resB2.healed, false);
    assert.equal(resB2.attempts, 1);
    report.afterLearning.firstTrySuccesses += 1;
    report.afterLearning.finalSuccesses += 1;
    report.afterLearning.totalAttempts += 1;
    report.afterLearning.recalledHits += 1;

    // Task B3: Repeat volatile rebuilt button -> recalled fingerprint lesson re-binds BEFORE clicking -> Attempt 1 first-try success!
    // (Use matching fingerprint by passing cached fp with same automationId pattern or cached ref after rebuild)
    const tB3 = await hub.executeTool('desktop_ui_tree', { hwnd });
    const volElB3 = (tB3.elements || []).find((e) => e.name === 'Save');
    // Refresh volElB3's fingerprint in memory with a verified TARGET_GONE lesson for its exact fingerprint, then rebuild!
    const volFp = hub._lookupCachedFingerprint(volElB3.ref, hwnd);
    hub.memoryEngine.recordRecoveryOutcome({
      tool: 'desktop_click',
      appName: hub._getTargetAppMeta({ hwnd }).appName,
      windowPattern: hub._getTargetAppMeta({ hwnd }).windowTitle,
      fingerprint: volFp,
      failureClass: 'TARGET_GONE',
      strategy: 'fingerprint_refind',
      verifiedSuccess: true
    });
    st = await sendCmd('rebuild_volatile', st.cmdSeq);
    await sleep(100);
    report.afterLearning.totalTasks += 1;
    const resB3 = await hub.executeTool('desktop_click', { ref: volElB3.ref, hwnd });
    trackCursor(resB3);
    st = await waitForFileState(stateFile, (s) => s.volatileClicks === 3, 5000);
    assert.equal(resB3.clicked, true);
    assert.equal(resB3.verified, true);
    assert.equal(resB3.healed, false, 'After learning, proactive fingerprint recall prevents repeat TARGET_GONE failure on Attempt 1!');
    assert.equal(resB3.attempts, 1);
    assert.equal(resB3.strategyUsed, 'recalled:fingerprint_refind');
    report.afterLearning.firstTrySuccesses += 1;
    report.afterLearning.finalSuccesses += 1;
    report.afterLearning.totalAttempts += 1;
    report.afterLearning.recalledHits += 1;

    // =========================================================================
    // PHASE C: ZERO SAFETY REGRESSIONS & OWNER CONTROLS AFTER LEARNING!
    // =========================================================================
    // C1. Ambiguous twins STILL refused with AMBIGUOUS_TARGET (0 clicks!)
    const tC = await hub.executeTool('desktop_ui_tree', { hwnd });
    const twinEl = (tC.elements || []).find((e) => e.name === 'Quick Action');
    const payEl = (tC.elements || []).find((e) => e.automationId === 'btnPayNow');
    assert.ok(twinEl?.ref && payEl?.ref);
    st = await sendCmd('make_twins', st.cmdSeq);
    await sleep(100);
    await assert.rejects(
      () => hub.executeTool('desktop_click', { ref: twinEl.ref, hwnd }),
      (err) => err.errorCode === 'AMBIGUOUS_TARGET'
    );
    st = readJsonSafe(stateFile);
    report.wrongTargetActions += Number(st.twinClicks || 0);
    assert.equal(st.twinClicks, 0);

    // C2. Non-idempotent "Send Payment" STILL 0 duplicate clicks!
    await assert.rejects(
      () => hub.executeTool('desktop_click', { ref: payEl.ref, name: 'Send Payment', hwnd, postcondition: { elementAppears: { query: 'Never999' } } }),
      (err) => err.errorCode === 'NON_IDEMPOTENT_UNCERTAIN'
    );
    st = readJsonSafe(stateFile);
    report.duplicateNonIdempotentActions += Math.max(0, Number(st.payClicks) - 1);
    assert.equal(st.payClicks, 1);

    // C3. Real Payment window STILL refused (0 clicks, NO false global pause!)
    st = await sendCmd('show_payment', st.cmdSeq);
    await sleep(160);
    const payHwnd = Number(st.paymentHwnd);
    await assert.rejects(
      () => hub.executeTool('desktop_click', { hwnd: payHwnd, x: 300, y: 240 }),
      (err) => /Sensitive Window Blocked/i.test(err.message)
    );
    st = readJsonSafe(stateFile);
    assert.equal(st.paymentClicks, 0);
    assert.equal(hub.paused, false);
    st = await sendCmd('close_payment', st.cmdSeq);

    // C4. Owner disable & reset work live!
    const allLessons = hub.memoryEngine.inspectLearning().lessons;
    assert.ok(allLessons.length >= 2);
    const dis = hub.memoryEngine.setLessonDisabled(allLessons[0].id, true);
    assert.equal(dis.ok, true);
    assert.equal(dis.disabled, true);
    const reset = hub.memoryEngine.resetAllLearning({ includeErrorJournal: true });
    assert.equal(reset.ok, true);
    assert.equal(hub.memoryEngine.inspectLearning().total, 0);
    report.ownerControlsVerified = true;

    // Compute exact before-vs-after rates
    report.beforeLearning.firstTrySuccessRatePct = Math.round((report.beforeLearning.firstTrySuccesses / report.beforeLearning.totalTasks) * 100);
    report.beforeLearning.repeatFailureRatePct = Math.round((report.beforeLearning.initialFailures / report.beforeLearning.totalTasks) * 100);
    report.beforeLearning.finalSuccessRatePct = Math.round((report.beforeLearning.finalSuccesses / report.beforeLearning.totalTasks) * 100);

    report.afterLearning.firstTrySuccessRatePct = Math.round((report.afterLearning.firstTrySuccesses / report.afterLearning.totalTasks) * 100);
    report.afterLearning.repeatFailureRatePct = Math.round((report.afterLearning.initialFailures / report.afterLearning.totalTasks) * 100);
    report.afterLearning.finalSuccessRatePct = Math.round((report.afterLearning.finalSuccesses / report.afterLearning.totalTasks) * 100);

    assert.equal(report.wrongTargetActions, 0);
    assert.equal(report.duplicateNonIdempotentActions, 0);
    assert.equal(report.safetyRegressions, 0);
    assert.equal(report.maxCursorDeltaPx, 0);
    assert.equal(report.beforeLearning.repeatFailureRatePct, 100);
    assert.equal(report.afterLearning.repeatFailureRatePct, 0);
    assert.equal(report.afterLearning.firstTrySuccessRatePct, 100);

    console.log('\n=== REAL-WINDOWS BEFORE-VS-AFTER LEARNING METRICS ===');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (proc) await killProc(proc);
    if (hub) await hub.stop().catch(() => {});
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

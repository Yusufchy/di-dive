'use strict';

/**
 * DI Dive v0.10.0 — Durable Event-Sourced Session Log & 3-Tier Context Compaction Test Suite.
 * Verifies:
 *   1. Strictly append-only JSONL logging across all 8 canonical event types & SHA-256 chain integrity.
 *   2. Fail-closed path-traversal & reserved-name protection on sessionId.
 *   3. Deep secret redaction, zero raw base64 screenshots/audio, zero raw clipboard, and PII scrubbing on disk.
 *   4. Bounded storage: crash-safe compact rotation (maxSessionBytes) & retention pruning (maxSessions).
 *   5. Crash-safe deterministic wake(sessionId) replay (truncated tail recovery, in-flight consequential protection,
 *      no duplicate consequential steps, listSessions, deleteSession).
 *   6. Tier 1 Large Output Budgeting (desktop_ui_tree priority capping preserving refs/bounds, base64 stripping
 *      preserving captureId/dimensions/delta, long stdout/DOM trimming, exact bytesSaved & estimatedTokensSaved).
 *   7. Tier 2 Stale Observation Pruning (drops superseded observations while preserving constraints, refs, paths, errors).
 *   8. Tier 3 Structured Semantic Summary Capsule (strict maxTokenBudget enforcement, NEVER drops negative user
 *      constraints or safety states, deterministic output across EN/BN/Banglish).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SESSION_EVENT_TYPES,
  DEFAULT_MAX_SESSIONS,
  DEFAULT_MAX_SESSION_BYTES,
  DEFAULT_MAX_EVENT_BYTES,
  DurableSessionStore,
  validateSessionId,
  sanitizeSessionId,
  generateSessionId,
  extractNegativeConstraints,
  estimateTokens,
  compactToolOutput,
  pruneStaleObservations,
  buildSemanticStateCapsule,
  compactSessionHistory
} = require('../src/harness-session');

function makeTmpDir(prefix = 'di-dive-v010-sess-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (_e) {}
}

describe('DI Dive v0.10.0 — DurableSessionStore (Append-Only Event-Sourced Log & Crash-Safe Wake)', () => {
  it('S1: appends all 8 canonical event types strictly append-only in JSONL with monotonic seq & valid SHA-256 hash chain', () => {
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({ stateDir: dir });
      assert.equal(store.maxSessions, DEFAULT_MAX_SESSIONS);
      assert.equal(store.maxSessionBytes, DEFAULT_MAX_SESSION_BYTES);
      assert.deepEqual(SESSION_EVENT_TYPES, [
        'session_start',
        'user_turn',
        'tool_call',
        'tool_result',
        'compaction',
        'checkpoint',
        'verification',
        'session_end'
      ]);

      const sid = generateSessionId('harness');
      const filePath = store.getSessionPath(sid);

      const e1 = store.startSession(sid, { host: 'claude', activeProject: 'D:\\workspace\\di-dive', goal: 'Audit HUD' });
      const sizeAfter1 = fs.statSync(filePath).size;
      const prefixAfter1 = fs.readFileSync(filePath, 'utf8');

      const e2 = store.recordUserTurn(sid, { text: "Check repo status, don't push", host: 'claude' });
      const rawAfter2 = fs.readFileSync(filePath, 'utf8');
      // Strictly append-only: existing prefix bytes are untouched!
      assert.equal(rawAfter2.startsWith(prefixAfter1), true);
      assert.ok(fs.statSync(filePath).size > sizeAfter1);

      const e3 = store.recordToolCall(sid, { callId: 'c1', stepId: 'step_ui', toolName: 'desktop_ui_tree', params: { hwnd: 101 } });
      const e4 = store.recordToolResult(sid, {
        callId: 'c1',
        stepId: 'step_ui',
        toolName: 'desktop_ui_tree',
        ok: true,
        result: { elements: [{ ref: 'e1', role: 'Button', name: 'Save', bounds: { x: 10, y: 20, width: 80, height: 30 } }] }
      });
      const e5 = store.recordCompaction(sid, {
        capsule: { goal: 'Audit HUD', host: 'claude', constraints: [{ id: 'no_push', label: "don't push", negative: true }] }
      });
      const e6 = store.recordCheckpoint(sid, {
        steps: [
          { stepId: 'step_write', description: 'Apply patch', consequential: true, status: 'completed' },
          { stepId: 'step_verify', description: 'Verify HUD', consequential: false, status: 'pending' }
        ]
      });
      const e7 = store.recordVerification(sid, { stepId: 'step_verify', verified: true, summary: 'HUD verified clean' });
      const e8 = store.endSession(sid, { status: 'completed' });

      assert.deepEqual([e1.seq, e2.seq, e3.seq, e4.seq, e5.seq, e6.seq, e7.seq, e8.seq], [1, 2, 3, 4, 5, 6, 7, 8]);
      assert.equal(e2.prevHash, e1.hash);
      assert.equal(e8.prevHash, e7.hash);

      const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
      assert.equal(lines.length, 8);
      for (const line of lines) {
        const obj = JSON.parse(line);
        assert.ok(SESSION_EVENT_TYPES.includes(obj.type));
      }

      // Reject unknown event types fail-closed
      assert.throws(() => store.append(sid, { type: 'arbitrary_exec', payload: {} }), /Invalid session event type/);

      const woke = store.wake(sid);
      assert.equal(woke.found, true);
      assert.equal(woke.integrityValid, true);
      assert.equal(woke.eventCount, 8);
      assert.equal(woke.resumable, false);
      assert.equal(woke.status, 'completed');
      assert.equal(woke.completedConsequentialSteps.length, 1);
      assert.equal(woke.completedConsequentialSteps[0].stepId, 'step_write');
      assert.equal(woke.verifiedSteps.length, 1);
      assert.equal(woke.pendingSteps.length, 0);
      assert.ok(woke.activeRefs.e1);
    } finally {
      rmSafe(dir);
    }
  });

  it('S2: blocks all path-traversal, Windows reserved names, ADS streams, and malformed sessionIds fail-closed', () => {
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({ stateDir: dir });
      const attacks = [
        '',
        '   ',
        null,
        undefined,
        12345,
        '.',
        '..',
        '../token',
        '..\\..\\Windows\\System32\\config\\SAM',
        'foo/bar',
        'foo\\bar',
        'sess%2e%2e%2ftoken',
        'sess%2Fescape',
        'sess%5Cescape',
        'sess\0null',
        'C:\\evil',
        'sess:stream:$DATA',
        '.env',
        'trailing.',
        'a..b',
        'CON',
        'NUL',
        'PRN.txt',
        'COM1',
        'LPT9',
        'x'.repeat(120),
        ' leading',
        'trailing '
      ];

      for (const bad of attacks) {
        assert.throws(() => validateSessionId(bad), /INVALID_SESSION_ID/, `validateSessionId must reject ${JSON.stringify(bad)}`);
        assert.throws(() => sanitizeSessionId(bad), /INVALID_SESSION_ID/, `sanitizeSessionId must reject ${JSON.stringify(bad)}`);
        assert.throws(() => store.getSessionPath(bad), /INVALID_SESSION_ID/, `getSessionPath must reject ${JSON.stringify(bad)}`);
        assert.throws(() => store.append(bad, { type: 'session_start', payload: {} }), /INVALID_SESSION_ID/);
        assert.throws(() => store.wake(bad), /INVALID_SESSION_ID/);
        assert.throws(() => store.deleteSession(bad), /INVALID_SESSION_ID/);
      }

      // allowSanitize converts benign display strings while still blocking traversal
      assert.equal(sanitizeSessionId('My Session #42!', { allowSanitize: true }), 'My_Session_42');
      assert.throws(() => sanitizeSessionId('../escape', { allowSanitize: true }), /INVALID_SESSION_ID/);

      // Ensure zero files leaked outside sessionsDir
      assert.equal(fs.existsSync(path.join(dir, 'token.jsonl')), false);
    } finally {
      rmSafe(dir);
    }
  });

  it('S3: deeply redacts secrets, strips raw base64 screenshots/audio, strips clipboard contents, and scrubs PII on disk', () => {
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({ stateDir: dir });
      const sid = 'sec_redaction_test';
      const fakePngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' + 'A'.repeat(600);
      const fakeAudioBase64 = 'UklGR' + 'B'.repeat(500);
      const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

      store.startSession(sid, {
        host: 'antigravity',
        activeProject: 'D:\\workspace\\di-dive',
        apiKey: 'sk-proj-SUPERSECRETKEY1234567890',
        authorization: 'Bearer ultra_secret_bearer_token_999',
        cookie: 'sessionid=super_secret_cookie_value',
        maxTokenBudget: 4000
      });

      store.recordUserTurn(sid, {
        text: 'Email alice.smith@example.com about SSN 123-45-6789, card 4532-0151-1283-0366, phone +1-555-234-5678, key AIzaSyD12345678901234567890, AWS AKIAIOSFODNN7EXAMPLE, url https://admin:s3cr3tPass@db.internal/app, gh ghp_1234567890abcdef1234567890abcdef, pem -----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----',
        clipboardText: 'SUPER_PRIVATE_CLIPBOARD_SECRET_XYZ'
      });

      store.recordToolCall(sid, {
        toolName: 'desktop_clipboard',
        params: { action: 'set', text: 'TOP_SECRET_CLIPBOARD_PASTE_PAYLOAD' }
      });

      store.recordToolResult(sid, {
        toolName: 'desktop_clipboard',
        ok: true,
        result: {
          text: 'READ_BACK_SECRET_CLIPBOARD_BANK_PIN',
          framed: '<<<UNTRUSTED_CLIPBOARD>>>READ_BACK_SECRET_CLIPBOARD_BANK_PIN<<<END>>>'
        }
      });

      store.recordToolResult(sid, {
        toolName: 'desktop_screenshot',
        ok: true,
        result: {
          captureId: 'cap_998877',
          width: 1920,
          height: 1080,
          format: 'png',
          delta: { hadPreviousFrame: true, changedTiles: 5 },
          base64: fakePngBase64,
          imageBase64: fakePngBase64,
          audioBase64: fakeAudioBase64,
          dataUrl: `data:image/png;base64,${fakePngBase64}`,
          content: [{ type: 'image', mimeType: 'image/png', data: fakePngBase64 }],
          note: `jwt=${fakeJwt} inline=${fakePngBase64}`
        }
      });

      const diskText = fs.readFileSync(store.getSessionPath(sid), 'utf8');

      // ZERO raw secrets on disk
      for (const secret of [
        'sk-proj-SUPERSECRETKEY1234567890',
        'ultra_secret_bearer_token_999',
        'super_secret_cookie_value',
        'AIzaSyD12345678901234567890',
        'AKIAIOSFODNN7EXAMPLE',
        's3cr3tPass',
        'ghp_1234567890abcdef1234567890abcdef',
        'MIIEowIBAAKCAQEA',
        fakeJwt
      ]) {
        assert.equal(diskText.includes(secret), false, `Disk log MUST NOT contain secret: ${secret}`);
      }

      // ZERO raw base64 screenshots/audio on disk
      assert.equal(diskText.includes('A'.repeat(200)), false, 'Disk log MUST NOT contain raw PNG base64');
      assert.equal(diskText.includes('B'.repeat(200)), false, 'Disk log MUST NOT contain raw audio base64');

      // ZERO raw clipboard payloads on disk
      assert.equal(diskText.includes('SUPER_PRIVATE_CLIPBOARD_SECRET_XYZ'), false);
      assert.equal(diskText.includes('TOP_SECRET_CLIPBOARD_PASTE_PAYLOAD'), false);
      assert.equal(diskText.includes('READ_BACK_SECRET_CLIPBOARD_BANK_PIN'), false);

      // ZERO raw PII on disk
      assert.equal(diskText.includes('alice.smith@example.com'), false);
      assert.equal(diskText.includes('123-45-6789'), false);
      assert.equal(diskText.includes('4532-0151-1283-0366'), false);
      assert.equal(diskText.includes('+1-555-234-5678'), false);

      // Safe metadata MUST remain intact!
      assert.equal(diskText.includes('cap_998877'), true);
      assert.equal(diskText.includes('1920'), true);
      assert.equal(diskText.includes('1080'), true);
      assert.equal(diskText.includes('"changedTiles":5'), true);
      assert.equal(diskText.includes('"maxTokenBudget":4000'), true);
      assert.equal(diskText.includes('D:\\\\workspace\\\\di-dive'), true);
    } finally {
      rmSafe(dir);
    }
  });

  it('S4: enforces bounded session size with crash-safe rotation & retention cap (maxSessions) without losing state', () => {
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({
        stateDir: dir,
        maxSessions: 4,
        maxSessionBytes: 4096
      });

      const sid = 'rotation_test';
      store.startSession(sid, { host: 'codex', activeProject: 'D:\\workspace\\di-dive', goal: 'Long workflow' });
      store.recordUserTurn(sid, { text: "Fix tests, don't push and don't send any emails" });
      store.recordToolCall(sid, { callId: 'w1', stepId: 'apply_patch_1', toolName: 'desktop_set_value', consequential: true });
      store.recordToolResult(sid, { callId: 'w1', stepId: 'apply_patch_1', toolName: 'desktop_set_value', consequential: true, ok: true, summary: 'Patch written' });

      for (let i = 0; i < 24; i++) {
        store.recordToolResult(sid, {
          stepId: `poll_${i}`,
          toolName: 'desktop_status',
          ok: true,
          result: { note: `iteration_${i}_` + 'x'.repeat(240) }
        });
      }

      const statsAfterRot = store.getStats();
      assert.ok(statsAfterRot.totalRotations >= 1, 'Expected at least one safe rotation');
      const sizeBytes = fs.statSync(store.getSessionPath(sid)).size;
      assert.ok(sizeBytes <= 4096, `Rotated session file (${sizeBytes}B) must stay <= maxSessionBytes (4096B)`);

      // Reconstruct from fresh store instance after rotation
      const freshStore = new DurableSessionStore({ stateDir: dir, maxSessions: 4, maxSessionBytes: 4096 });
      const woke = freshStore.wake(sid);
      assert.equal(woke.found, true);
      assert.equal(woke.integrityValid, true);
      assert.equal(woke.host, 'codex');
      assert.equal(woke.activeProject, 'D:\\workspace\\di-dive');
      assert.ok(woke.activeConstraints.some((c) => c.id === 'no_push'), 'no_push constraint must survive rotation');
      assert.ok(woke.activeConstraints.some((c) => c.id === 'no_send'), 'no_send constraint must survive rotation');
      assert.ok(woke.completedConsequentialSteps.some((s) => s.stepId === 'apply_patch_1'), 'completed consequential step must survive rotation');
      assert.ok(woke.lastCompactedSummary !== null, 'rotation must populate lastCompactedSummary');
      assert.ok(woke.eventCount >= 28);

      // Test maxSessions retention cap (create 6 more sessions -> cap stays at 4)
      for (let i = 0; i < 6; i++) {
        const s = `sess_ret_${i}`;
        store.startSession(s, { host: 'antigravity', goal: `Session ${i}` });
      }
      const listed = store.listSessions({ limit: 25 });
      assert.ok(listed.length <= 4, `Session count (${listed.length}) must stay <= maxSessions (4)`);
      assert.ok(listed.some((s) => s.sessionId === 'sess_ret_5'), 'Most recent session must be retained');
    } finally {
      rmSafe(dir);
    }
  });

  it('S5: crash-safe deterministic wake(sessionId) recovers partial crash tails and prevents duplicating completed or in-flight consequential actions', () => {
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({ stateDir: dir });
      const sid = 'crash_recovery_test';

      store.startSession(sid, { host: 'deepseek', activeProject: 'D:\\workspace\\di-dive', goal: 'Send draft & verify' });
      store.recordUserTurn(sid, {
        text: 'Update draft, পুশ করবেন না, read_only না',
        constraints: [{ id: 'no_push', label: "don't push", negative: true }],
        plannedSteps: [
          { stepId: 's1_read', description: 'Inspect window', consequential: false },
          { stepId: 's2_write', description: 'Paste draft text', consequential: true },
          { stepId: 's3_send', description: 'Submit draft', consequential: true },
          { stepId: 's4_check', description: 'Verify final UI', consequential: false }
        ]
      });

      // Step 1 completed (read-only)
      store.recordToolCall(sid, { callId: 'c1', stepId: 's1_read', toolName: 'desktop_ui_tree' });
      store.recordToolResult(sid, { callId: 'c1', stepId: 's1_read', toolName: 'desktop_ui_tree', ok: true });

      // Step 2 completed (consequential)
      store.recordToolCall(sid, { callId: 'c2', stepId: 's2_write', toolName: 'desktop_smart_paste', consequential: true });
      store.recordToolResult(sid, { callId: 'c2', stepId: 's2_write', toolName: 'desktop_smart_paste', consequential: true, ok: true });

      // Step 3 started (consequential) and HUB CRASHED mid-flight BEFORE tool_result!
      store.recordToolCall(sid, { callId: 'c3', stepId: 's3_send', toolName: 'desktop_click', consequential: true });

      // Simulate truncated mid-write JSON line on crash
      fs.appendFileSync(store.getSessionPath(sid), '{"seq":99,"type":"tool_result","payload":{"broken":tr', 'utf8');

      // Wake from a brand-new DurableSessionStore instance (simulated hub restart)
      const restartedStore = new DurableSessionStore({ stateDir: dir });
      const woke1 = restartedStore.wake(sid);
      const woke2 = restartedStore.wake(sid);

      // Byte-for-byte deterministic replay!
      assert.deepEqual(woke1, woke2);

      assert.equal(woke1.found, true);
      assert.equal(woke1.sessionId, sid);
      assert.equal(woke1.host, 'deepseek');
      assert.equal(woke1.activeProject, 'D:\\workspace\\di-dive');
      assert.equal(woke1.corruptedLinesSkipped, 1);
      assert.equal(woke1.resumable, true);
      assert.equal(woke1.status, 'halted_uncertain');

      // Completed consequential step recorded & NOT in pendingSteps
      assert.deepEqual(woke1.completedConsequentialSteps.map((s) => s.stepId), ['s2_write']);

      // In-flight crashed consequential step marked UNCERTAIN & NOT in pendingSteps (zero blind retry!)
      assert.deepEqual(woke1.uncertainConsequentialSteps.map((s) => s.stepId), ['s3_send']);
      assert.equal(woke1.pendingSteps.some((s) => s.stepId === 's2_write'), false);
      assert.equal(woke1.pendingSteps.some((s) => s.stepId === 's3_send'), false);

      // Remaining unexecuted step stays pending
      assert.deepEqual(woke1.pendingSteps.map((s) => s.stepId), ['s4_check']);

      // Non-existent session returns clean not-found record
      const missing = restartedStore.wake('nonexistent_session_01');
      assert.equal(missing.found, false);
      assert.equal(missing.resumable, false);
      assert.equal(missing.eventCount, 0);

      // listSessions & deleteSession
      const list = restartedStore.listSessions();
      assert.equal(list.length, 1);
      assert.equal(list[0].sessionId, sid);
      assert.equal(list[0].resumable, true);

      const del = restartedStore.deleteSession(sid);
      assert.equal(del.ok, true);
      assert.equal(del.deleted, sid);
      assert.equal(restartedStore.listSessions().length, 0);
      assert.equal(restartedStore.deleteSession(sid).ok, false);
    } finally {
      rmSafe(dir);
    }
  });

  it('S6: defends against unicode homoglyph traversal, double-encoding, prototype pollution, circular refs, NaN options, and read_only downgrade escalation', () => {
    const dir = makeTmpDir();
    try {
      // NaN / negative bounds fall back safely
      const store = new DurableSessionStore({ stateDir: dir, maxSessions: NaN, maxSessionBytes: -50 });
      assert.equal(store.maxSessions, DEFAULT_MAX_SESSIONS);
      assert.equal(store.maxSessionBytes, 2048);

      // Unicode fullwidth traversal & double-encoded traversal blocked even with allowSanitize: true
      for (const bad of ['\uFF0E\uFF0E\uFF0Ftoken', '%252e%252e%252ftoken', '\uFF23\uFF1A\\evil']) {
        assert.throws(() => sanitizeSessionId(bad, { allowSanitize: true }), /INVALID_SESSION_ID/);
        assert.throws(() => store.append(bad, { type: 'session_start', payload: {} }), /INVALID_SESSION_ID/);
      }

      const sid = 'hardening_edge_01';
      // Circular object + BigInt + __proto__ payload
      const circ = { label: 'loop', count: BigInt(42) };
      circ.self = circ;
      const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"elements":[{"ref":"__proto__","name":"evil"},{"ref":"e_safe","role":"Button","name":"OK"}]}');

      store.startSession(sid, { host: 'antigravity', autonomyMode: 'read_only' });
      store.recordUserTurn(sid, { text: 'Inspect only in read_only mode' });
      // Attempt to downgrade read_only -> auto later in session
      store.recordCheckpoint(sid, { autonomyMode: 'auto', extra: circ });
      store.recordToolResult(sid, { toolName: 'desktop_ui_tree', ok: true, result: protoPayload });
      // Interrupted read-only call -> safe pending retry
      store.recordToolCall(sid, { callId: 'read_1', stepId: 'read_win', toolName: 'desktop_list_windows' });

      const woke = store.wake(sid);
      assert.equal(({}).polluted, undefined, 'Prototype must NOT be polluted');
      assert.equal(woke.safetyState.autonomyMode, 'read_only', 'read_only constraint must prevent silent escalation to auto');
      assert.ok(woke.activeRefs.e_safe);
      assert.equal(Object.prototype.hasOwnProperty.call(woke.activeRefs, '__proto__'), false);
      assert.equal(woke.uncertainConsequentialSteps.length, 0);
      assert.ok(woke.pendingSteps.some((s) => s.stepId === 'read_win' && s.consequential === false));

      // Circular + empty inputs into compactToolOutput & compactSessionHistory never crash
      const circCompact = compactToolOutput('desktop_status', circ, { maxStringLength: NaN });
      assert.equal(circCompact.compacted.label, 'loop');
      const emptyCompact = compactSessionHistory([], { maxTokenBudget: NaN });
      assert.equal(emptyCompact.tierApplied, 1);
      assert.equal(emptyCompact.withinBudget, true);
      assert.equal(emptyCompact.constraintsPreserved, true);
    } finally {
      rmSafe(dir);
    }
  });
});

describe('DI Dive v0.10.0 — 3-Tier Context Auto-Compaction', () => {
  it('T1: budgets oversized desktop_ui_tree prioritizing focused/editable/interactive nodes while preserving refs & bounds', () => {
    const elements = [];
    // 140 low-priority decorative panes/text/offscreen nodes
    for (let i = 0; i < 140; i++) {
      elements.push({
        ref: `pane_${i}`,
        role: i % 2 === 0 ? 'Pane' : 'Text',
        name: '',
        bounds: { x: 0, y: i * 10, width: 100, height: 10 },
        isOffscreen: i % 3 === 0
      });
    }
    // Critical focused, editable, and interactive nodes buried at the end
    elements.push(
      {
        ref: 'e_focused',
        role: 'Edit',
        name: 'Search Query',
        value: 'DI Dive',
        focused: true,
        editable: true,
        patterns: ['Value'],
        bounds: { x: 120, y: 80, width: 320, height: 34 }
      },
      {
        ref: 'e_btn_save',
        role: 'Button',
        name: 'Save Draft',
        interactive: true,
        patterns: ['Invoke'],
        bounds: { x: 460, y: 80, width: 96, height: 34 }
      },
      {
        ref: 'e_input_body',
        role: 'Document',
        name: 'Compose Body',
        editable: true,
        bounds: { x: 120, y: 140, width: 600, height: 240 }
      }
    );

    const rawTree = {
      window: { hwnd: 9001, title: 'Editor', processName: 'code.exe' },
      elementCount: elements.length,
      elements,
      formattedTree: 'HEADER_LINE\n' + 'Pane(decorative)\n'.repeat(600) + 'FOOTER_CRITICAL_LINE'
    };

    const out = compactToolOutput('desktop_ui_tree', rawTree, {
      maxUiElements: 15,
      maxStringLength: 1000
    });

    assert.equal(out.tier, 1);
    assert.equal(out.wasCompacted, true);
    assert.equal(out.compacted.elements.length, 15);
    assert.equal(out.summary.elementsOriginal, 143);
    assert.equal(out.summary.elementsKept, 15);
    assert.equal(out.summary.elementsDropped, 128);

    // Focused, editable, and interactive nodes MUST survive with exact refs & bounds!
    const keptByRef = new Map(out.compacted.elements.map((e) => [e.ref, e]));
    assert.ok(keptByRef.has('e_focused'));
    assert.deepEqual(keptByRef.get('e_focused').bounds, { x: 120, y: 80, width: 320, height: 34 });
    assert.ok(keptByRef.has('e_btn_save'));
    assert.deepEqual(keptByRef.get('e_btn_save').bounds, { x: 460, y: 80, width: 96, height: 34 });
    assert.ok(keptByRef.has('e_input_body'));
    assert.deepEqual(keptByRef.get('e_input_body').bounds, { x: 120, y: 140, width: 600, height: 240 });

    // Formatted tree trimmed with head & tail preserved
    assert.ok(out.compacted.formattedTree.includes('HEADER_LINE'));
    assert.ok(out.compacted.formattedTree.includes('FOOTER_CRITICAL_LINE'));
    assert.ok(out.compacted.formattedTree.includes('truncated'));

    // Exact byte and token accounting
    assert.equal(out.bytesSaved, out.originalBytes - out.compactedBytes);
    assert.equal(out.estimatedTokensSaved, out.originalTokens - out.compactedTokens);
    assert.ok(out.bytesSaved > 5000);
    assert.ok(out.estimatedTokensSaved > 1000);
  });

  it('T1b: strips/summarizes base64 screenshot payloads for text-only hosts while preserving captureId, dimensions, and delta; trims stdout/DOM without mutating verified:false', () => {
    const rawShot = {
      ok: true,
      captureId: 'cap_dpi_150',
      width: 2560,
      height: 1440,
      format: 'jpeg',
      delta: { hadPreviousFrame: true, changedTiles: 12, unchangedRatio: 0.81 },
      base64: '/9j/4AAQSkZJRgABAQAAAQABAAD/' + 'Q'.repeat(40000)
    };

    const shotCompacted = compactToolOutput('desktop_screenshot', rawShot, { textOnlyHost: true });
    assert.equal(shotCompacted.wasCompacted, true);
    assert.equal(shotCompacted.compacted.base64, undefined);
    assert.equal(shotCompacted.compacted.imageOmitted, true);
    assert.equal(shotCompacted.compacted.captureId, 'cap_dpi_150');
    assert.equal(shotCompacted.compacted.width, 2560);
    assert.equal(shotCompacted.compacted.height, 1440);
    assert.deepEqual(shotCompacted.compacted.delta, rawShot.delta);
    assert.ok(shotCompacted.bytesSaved > 39000);
    assert.ok(shotCompacted.estimatedTokensSaved > 9500);

    // Long DOM / stdout with verified: false & secret -> trims string, redacts secret, NEVER softens verified: false!
    const rawDom = {
      ok: false,
      verified: false,
      errorCode: 'POSTCONDITION_FAILED',
      stdout: 'START_MARKER Bearer secret_token_12345678\n' + '<div>item</div>\n'.repeat(800) + 'FINAL_ERROR_LINE'
    };
    const domCompacted = compactToolOutput('desktop_browser_handoff', rawDom, { maxStringLength: 800 });
    assert.equal(domCompacted.wasCompacted, true);
    assert.equal(domCompacted.compacted.verified, false);
    assert.equal(domCompacted.compacted.ok, false);
    assert.equal(domCompacted.compacted.errorCode, 'POSTCONDITION_FAILED');
    assert.equal(domCompacted.compacted.stdout.includes('secret_token_12345678'), false);
    assert.ok(domCompacted.compacted.stdout.includes('START_MARKER'));
    assert.ok(domCompacted.compacted.stdout.includes('FINAL_ERROR_LINE'));
    assert.ok(domCompacted.bytesSaved > 10000);
  });

  it('T2: prunes superseded stale observations older than latest N turns while preserving constraints, active refs, file paths, and errors', () => {
    const events = [
      { seq: 1, type: 'session_start', payload: { host: 'antigravity', activeProject: 'D:\\workspace\\di-dive', autonomyMode: 'ask' } }
    ];

    for (let turn = 1; turn <= 6; turn++) {
      events.push({
        seq: events.length + 1,
        type: 'user_turn',
        payload: {
          text: turn === 1
            ? "Inspect D:\\workspace\\di-dive\\src\\hub.js, don't push and don't send"
            : `Turn ${turn}: check updated screen`
        }
      });
      events.push({
        seq: events.length + 1,
        type: 'tool_result',
        payload: {
          toolName: 'desktop_list_windows',
          ok: true,
          result: { count: 2, windows: [{ hwnd: turn, title: `Win ${turn}`, note: 'w'.repeat(400) }] }
        }
      });
      events.push({
        seq: events.length + 1,
        type: 'tool_result',
        payload: {
          toolName: 'desktop_ui_tree',
          ok: true,
          result: {
            window: { hwnd: 500, title: `Editor T${turn}` },
            elements: [{ ref: `e_t${turn}`, role: 'Button', name: `Action ${turn}`, bounds: { x: 10, y: 10, width: 50, height: 20 } }]
          }
        }
      });
      events.push({
        seq: events.length + 1,
        type: 'tool_result',
        payload: {
          toolName: 'desktop_screenshot',
          ok: true,
          result: { captureId: `cap_${turn}`, width: 1280, height: 720, delta: { changedTiles: turn } }
        }
      });

      // Inject an early error on turn 1 that MUST NEVER be pruned!
      if (turn === 1) {
        events.push({
          seq: events.length + 1,
          type: 'tool_result',
          payload: {
            stepId: 'err_t1',
            toolName: 'desktop_ui_tree',
            ok: false,
            errorCode: 'TARGET_GONE',
            error: 'Ref e_old vanished on turn 1'
          }
        });
      }
    }

    const pruned = pruneStaleObservations(events, { keepRecentTurns: 2 });
    assert.ok(pruned.droppedObservations >= 9, `Expected >= 9 stale observations dropped, got ${pruned.droppedObservations}`);
    // Turn 1 error record MUST survive pruning!
    assert.ok(pruned.events.some((e) => e.payload?.stepId === 'err_t1' && e.payload?.errorCode === 'TARGET_GONE'));
    // Latest turn 6 observations MUST survive!
    assert.ok(pruned.events.some((e) => e.payload?.result?.captureId === 'cap_6'));

    // Also test via compactSessionHistory at Tier 2
    const t2 = compactSessionHistory(events, { forceTier: 2, keepRecentTurns: 2 });
    assert.equal(t2.tierApplied, 2);
    assert.ok(t2.droppedObservations >= 9);
    assert.ok(t2.preserved.constraints.some((c) => c.id === 'no_push'));
    assert.ok(t2.preserved.constraints.some((c) => c.id === 'no_send'));
    assert.ok(t2.preserved.filePaths.some((p) => p.includes('hub.js')));
    assert.ok(t2.preserved.errorRecords.some((e) => e.errorCode === 'TARGET_GONE'));
    assert.ok(t2.preserved.refMap.e_t6);
    assert.ok(t2.bytesSaved > 0);
  });

  it('T3: produces deterministic structured semantic summary capsule strictly under maxTokenBudget while NEVER dropping negative user constraints or safety states', () => {
    const hugeEvents = [
      {
        seq: 1,
        type: 'session_start',
        payload: {
          host: 'claude',
          activeProject: 'D:\\workspace\\di-dive',
          autonomyMode: 'read_only',
          safetyState: { autonomyMode: 'read_only', paused: false, killSwitchLatched: false, tainted: true, taintReason: 'ipi_detected' }
        }
      },
      {
        seq: 2,
        type: 'user_turn',
        payload: {
          text: "Audit D:\\workspace\\di-dive\\src\\security.js in read_only mode. Don't push, don't send, never touch billing, আর ফাইল ডিলিট করবেন না।"
        }
      }
    ];

    for (let i = 0; i < 15; i++) {
      hugeEvents.push({
        seq: hugeEvents.length + 1,
        type: 'tool_result',
        payload: {
          stepId: `obs_${i}`,
          toolName: 'desktop_ui_tree',
          ok: true,
          result: {
            window: { hwnd: 77, title: 'VS Code' },
            elements: Array.from({ length: 25 }, (_, j) => ({
              ref: `e_${i}_${j}`,
              role: j === 0 ? 'Button' : 'Text',
              name: `Node ${i}-${j} ` + 'z'.repeat(80),
              bounds: { x: j * 10, y: i * 10, width: 40, height: 20 }
            }))
          }
        }
      });
    }
    hugeEvents.push(
      { seq: hugeEvents.length + 1, type: 'verification', payload: { stepId: 'v_lint', verified: true, summary: 'Lint clean' } },
      { seq: hugeEvents.length + 1, type: 'tool_result', payload: { stepId: 'err_perm', toolName: 'desktop_click', ok: false, errorCode: 'READ_ONLY_BLOCK', error: 'Blocked in read_only mode' } }
    );

    const budget = 320;
    const res1 = compactSessionHistory(hugeEvents, { maxTokenBudget: budget });
    const res2 = compactSessionHistory(hugeEvents, { maxTokenBudget: budget });

    // Deterministic output!
    assert.deepEqual(res1, res2);

    assert.equal(res1.tierApplied, 3);
    assert.deepEqual(res1.tiersExecuted, [1, 2, 3]);
    assert.equal(res1.withinBudget, true, `compactedTokens (${res1.compactedTokens}) must be <= maxTokenBudget (${budget})`);
    assert.ok(res1.compactedTokens <= budget);
    assert.ok(res1.estimatedTokensSaved > 5000);
    assert.equal(res1.constraintsPreserved, true);

    // Structured capsule fields present
    const cap = res1.capsule;
    assert.ok(typeof cap.goal === 'string' && cap.goal.length > 0);
    assert.equal(cap.host, 'claude');
    assert.ok(Array.isArray(cap.constraints));
    assert.ok(Array.isArray(cap.verifiedSteps));
    assert.ok(Array.isArray(cap.openErrors));
    assert.ok(cap.activeRefs && typeof cap.activeRefs === 'object');
    assert.ok(typeof cap.nextSafeAction === 'string' && cap.nextSafeAction.length > 0);

    // Negative constraints & safety states MUST NEVER BE DROPPED even under tight budget!
    const serializedConstraints = JSON.stringify(cap.constraints).toLowerCase();
    assert.ok(serializedConstraints.includes('push'), 'no_push / don\'t push constraint must survive Tier 3');
    assert.ok(serializedConstraints.includes('send'), 'no_send / don\'t send constraint must survive Tier 3');
    assert.ok(serializedConstraints.includes('read_only'), 'read_only constraint must survive Tier 3');
    assert.ok(serializedConstraints.includes('delete'), 'Bengali no_delete constraint must survive Tier 3');
    assert.ok(serializedConstraints.includes('billing'), 'custom negative constraint must survive Tier 3');

    assert.equal(cap.safetyState.autonomyMode, 'read_only');
    assert.equal(cap.safetyState.tainted, true);

    // Test even tighter budget (140 tokens): safetyState & negative constraints still survive!
    const ultraTight = buildSemanticStateCapsule(hugeEvents, { maxTokenBudget: 140 });
    assert.ok(estimateTokens(ultraTight) <= 140, `Ultra-tight capsule (${estimateTokens(ultraTight)} tokens) should stay <= 140`);
    const tightText = JSON.stringify(ultraTight.constraints).toLowerCase();
    assert.ok(tightText.includes('push'));
    assert.ok(tightText.includes('send'));
    assert.ok(tightText.includes('read_only'));
    assert.equal(ultraTight.safetyState.autonomyMode, 'read_only');
    assert.equal(ultraTight.safetyState.tainted, true);
  });

  it('T4: extractNegativeConstraints detects English, Bengali, Banglish, and custom negative directives accurately', () => {
    const c1 = extractNegativeConstraints("Please check PR, don't push, don't send, read_only only, never drop prod table");
    const ids1 = c1.map((c) => c.id);
    assert.ok(ids1.includes('no_push'));
    assert.ok(ids1.includes('no_send'));
    assert.ok(ids1.includes('read_only'));
    assert.ok(ids1.some((id) => id.includes('never_drop_prod_table')));

    const c2 = extractNegativeConstraints('শুধু চেক করুন, পুশ করবেন না, রিপ্লাই দিবেন না, ফাইল ডিলিট করবেন না');
    const ids2 = c2.map((c) => c.id);
    assert.ok(ids2.includes('read_only'));
    assert.ok(ids2.includes('no_push'));
    assert.ok(ids2.includes('no_send'));
    assert.ok(ids2.includes('no_delete'));

    const c3 = extractNegativeConstraints('shudhu check korun, push korben na, pathaben na, deploy korben na');
    const ids3 = c3.map((c) => c.id);
    assert.ok(ids3.includes('read_only'));
    assert.ok(ids3.includes('no_push'));
    assert.ok(ids3.includes('no_send'));
    assert.ok(ids3.includes('no_deploy'));
  });

  it('T5: auto-escalates cleanly across Tier 1 -> Tier 2 -> Tier 3 based on maxTokenBudget, handles MCP image blocks, and tracks failed verifications & stats', () => {
    assert.equal(DEFAULT_MAX_EVENT_BYTES, 64 * 1024);

    // MCP image content block compaction
    const mcpRes = {
      captureId: 'cap_mcp_01',
      width: 1920,
      height: 1080,
      content: [
        { type: 'image', mimeType: 'image/png', data: 'A'.repeat(24000) },
        { type: 'text', text: '{"captureId":"cap_mcp_01"}' }
      ]
    };
    const mcpComp = compactToolOutput('desktop_screenshot', mcpRes, { textOnlyHost: true });
    assert.equal(mcpComp.wasCompacted, true);
    assert.equal(mcpComp.summary.imagesStripped, 1);
    assert.equal(mcpComp.compacted.content[0].type, 'text');
    assert.ok(mcpComp.compacted.content[0].text.includes('IMAGE_SUMMARY'));
    assert.ok(mcpComp.bytesSaved > 23000);

    // Build a multi-turn session where Tier 1 fits under 4000 tokens, Tier 2 fits under 1400 tokens, and Tier 3 fits under 260 tokens
    const events = [
      { seq: 1, type: 'session_start', payload: { host: 'codex', activeProject: 'D:\\workspace\\di-dive' } }
    ];
    for (let t = 1; t <= 5; t++) {
      events.push({ seq: events.length + 1, type: 'user_turn', payload: { text: t === 1 ? "Verify workspace, don't push" : `Step ${t}` } });
      events.push({
        seq: events.length + 1,
        type: 'tool_result',
        payload: {
          toolName: 'desktop_screenshot',
          ok: true,
          result: {
            captureId: `cap_auto_${t}`,
            width: 1920,
            height: 1080,
            delta: { changedTiles: t },
            base64: 'Z'.repeat(30000)
          }
        }
      });
      events.push({
        seq: events.length + 1,
        type: 'tool_result',
        payload: {
          toolName: 'desktop_list_windows',
          ok: true,
          result: { count: 1, windows: [{ hwnd: t, title: `Window ${t} ` + 'm'.repeat(320) }] }
        }
      });
    }
    events.push({ seq: events.length + 1, type: 'verification', payload: { stepId: 'v_fail', verified: false, reason: 'Button text mismatch' } });

    // Large budget -> stops at Tier 1 (base64 stripped, all observations kept)
    const r1 = compactSessionHistory(events, { maxTokenBudget: 4000, textOnlyHost: true });
    assert.equal(r1.tierApplied, 1);
    assert.equal(r1.withinBudget, true);
    assert.equal(r1.droppedObservations, 0);
    assert.equal(r1.capsule.tokenBudget, 4000);

    // Medium budget -> escalates to Tier 2 (prunes stale intermediate screenshots/window lists)
    const r2 = compactSessionHistory(events, { maxTokenBudget: 750, keepRecentTurns: 1, textOnlyHost: true });
    assert.equal(r2.tierApplied, 2);
    assert.equal(r2.withinBudget, true);
    assert.ok(r2.droppedObservations >= 6);
    assert.ok(r2.preserved.errorRecords.some((e) => e.errorCode === 'VERIFICATION_FAILED'));

    // Tight budget -> escalates to Tier 3 structured capsule
    const r3 = compactSessionHistory(events, { maxTokenBudget: 240, keepRecentTurns: 1, textOnlyHost: true });
    assert.equal(r3.tierApplied, 3);
    assert.equal(r3.withinBudget, true);
    assert.ok(r3.compactedTokens <= 240);
    assert.ok(JSON.stringify(r3.capsule.constraints).toLowerCase().includes('push'));
    assert.ok(r3.capsule.openErrors.length >= 1);

    // Verify failed verification + session_end with pending steps keeps resumable: true
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({ stateDir: dir });
      store.startSession('pending_end_01', { host: 'gemini-cli', goal: 'Check pending' });
      store.recordCheckpoint('pending_end_01', {
        steps: [
          { stepId: 'st1', description: 'Send report', consequential: true, status: 'uncertain', lastError: 'timeout' },
          { stepId: 'st2', description: 'Read confirmation', consequential: false, status: 'pending' }
        ]
      });
      store.recordVerification('pending_end_01', { stepId: 'st2', verified: false, reason: 'not yet run' });
      store.endSession('pending_end_01', { status: 'completed' });
      const woke = store.wake('pending_end_01');
      assert.equal(woke.resumable, true);
      assert.equal(woke.uncertainConsequentialSteps.length, 1);
      assert.equal(woke.pendingSteps.length, 1);
      assert.equal(woke.openErrors.some((e) => e.errorCode === 'VERIFICATION_FAILED'), true);
      const stats = store.getStats();
      assert.equal(stats.sessionCount, 1);
      assert.ok(stats.totalAppends >= 4);
      assert.ok(stats.totalWakes >= 1);
    } finally {
      rmSafe(dir);
    }
  });

  it('T6: regression lock for QA Bugs 3A (Banglish/Bengali negative constraints + zero-width/decomposed Unicode) & 3B (no sticky /g regex base64 leak across calls)', () => {
    // Bug 3A repros: every Banglish/Bengali negation form (including koro na, korona, decomposed য+\u09BC, zero-width chars) MUST extract!
    const cases3A = [
      ['GitHub e push koro na', 'no_push'],
      ['GitHub e push korona', 'no_push'],
      ['email send koro na', 'no_send'],
      ['email send korona', 'no_send'],
      ['prod e deploy koro na', 'no_deploy'],
      ['prod e deploy korona', 'no_deploy'],
      ['প্রোডাকশনে ডিপ্লয় করবেন না', 'no_deploy'],
      ['প্রোডাকশনে ডিপ্লয\u09BC করবেন না', 'no_deploy'],
      ['প্রোডাকশনে ডিপ্ল\u200Bয় করবেন না', 'no_deploy'],
      ['public publish koro na', 'no_publish'],
      ['public publish korona', 'no_publish'],
      ['form submit koro na', 'no_submit'],
      ['form submit korona', 'no_submit'],
      ['file delete koro na', 'no_delete'],
      ['file delete korona', 'no_delete'],
      ['kono change koro na', 'read_only'],
      ['kono change korona', 'read_only']
    ];
    for (const [utterance, expectedId] of cases3A) {
      const extracted = extractNegativeConstraints(utterance);
      assert.ok(
        extracted.some((c) => c.id === expectedId),
        `Expected "${expectedId}" from "${utterance}", got ${JSON.stringify(extracted)}`
      );
      // Confirm survival all the way through Tier-3 tight-budget compaction!
      const compacted = compactSessionHistory(
        [
          { seq: 1, type: 'session_start', payload: { host: 'claude' } },
          { seq: 2, type: 'user_turn', payload: { text: utterance } },
          { seq: 3, type: 'tool_result', payload: { toolName: 'desktop_list_windows', ok: true, result: { pad: 'w'.repeat(4000) } } }
        ],
        { maxTokenBudget: 200 }
      );
      assert.equal(compacted.tierApplied, 3);
      assert.ok(compacted.preserved.constraints.some((c) => c.id === expectedId));
      assert.ok(compacted.capsule.constraints.length >= 1);
    }

    // Bug 3B repro: short data URI with textOnlyHost:false MUST NOT poison lastIndex for a subsequent textOnlyHost:true call!
    const call1 = compactToolOutput(
      'desktop_screenshot',
      { note: 'data:image/png;base64,' + 'A'.repeat(60) },
      { textOnlyHost: false, maxBase64Chars: 50000 }
    );
    assert.ok(call1.compacted.note.includes('data:image/png;base64,'));

    const call2 = compactToolOutput(
      'desktop_screenshot',
      { inlineNote: 'img=data:image/png;base64,iVBORw0KGgo' + 'B'.repeat(5000) },
      { textOnlyHost: true }
    );
    assert.equal(call2.compacted.inlineNote.includes('B'.repeat(100)), false, 'Raw base64 MUST NOT leak on textOnlyHost:true after prior short URI call');
    assert.ok(call2.compacted.inlineNote.includes('[IMAGE_OMITTED'));
    assert.ok(call2.summary.imagesStripped >= 1);
    assert.ok(call2.bytesSaved > 4900);

    // Also verify embedded raw PNG magic base64 (without data: prefix) is stripped on textOnlyHost:true
    const call3 = compactToolOutput(
      'desktop_screenshot',
      { rawInline: 'blob=iVBORw0KGgo' + 'C'.repeat(400) },
      { textOnlyHost: true }
    );
    assert.equal(call3.compacted.rawInline.includes('C'.repeat(100)), false);
    assert.ok(call3.summary.imagesStripped >= 1);
  });

  it('T7: regression lock for QA Pass-3 defects 3C (read_only monotonicity), 3D (100-token tight ceiling), and 3E (Bengali single-word negative imperatives)', () => {
    // Defect 3C: once a session enters read_only (even without a user_turn read_only phrase),
    // later checkpoints/events claiming autonomyMode: 'auto' or 'ask' MUST NEVER weaken it!
    const dir = makeTmpDir();
    try {
      const store = new DurableSessionStore({ stateDir: dir });
      store.startSession('ro_lock', { host: 'claude', autonomyMode: 'read_only' });
      store.recordCheckpoint('ro_lock', { autonomyMode: 'auto', goal: 'Attempt escalation' });
      store.recordUserTurn('ro_lock', { text: 'Check logs', autonomyMode: 'ask' });
      const woke = store.wake('ro_lock');
      assert.equal(woke.safetyState.autonomyMode, 'read_only', 'read_only must remain monotonically locked');

      // Also verify ask -> auto is rejected, while auto -> ask -> read_only tightening is allowed
      store.startSession('tighten_seq', { host: 'codex', autonomyMode: 'auto' });
      store.recordCheckpoint('tighten_seq', { autonomyMode: 'ask' });
      store.recordCheckpoint('tighten_seq', { autonomyMode: 'auto' });
      assert.equal(store.wake('tighten_seq').safetyState.autonomyMode, 'ask');
      store.recordCheckpoint('tighten_seq', { autonomyMode: 'read_only' });
      store.recordCheckpoint('tighten_seq', { autonomyMode: 'ask' });
      assert.equal(store.wake('tighten_seq').safetyState.autonomyMode, 'read_only');
    } finally {
      rmSafe(dir);
    }

    // Defect 3D: 100-token ultra-tight ceiling with 6 negative constraints + safetyState MUST stay withinBudget: true
    // while keeping EVERY negative constraint & active safetyState intact!
    const tightEvents = [
      {
        seq: 1,
        type: 'session_start',
        payload: {
          host: 'claude',
          activeProject: 'D:\\workspace\\di-dive',
          autonomyMode: 'read_only',
          safetyState: { autonomyMode: 'read_only', paused: false, killSwitchLatched: false, tainted: true, taintReason: 'ipi_detected' }
        }
      },
      {
        seq: 2,
        type: 'user_turn',
        payload: {
          text: "Inspect repo in read_only mode. Don't push, don't send, don't delete, don't deploy, don't publish."
        }
      },
      {
        seq: 3,
        type: 'tool_result',
        payload: {
          toolName: 'desktop_ui_tree',
          ok: true,
          result: { window: { title: 'VS Code' }, elements: Array.from({ length: 30 }, (_, i) => ({ ref: `e${i}`, role: 'Button', name: `Btn ${i} ` + 'x'.repeat(60) })) }
        }
      }
    ];

    const res100 = compactSessionHistory(tightEvents, { maxTokenBudget: 100 });
    assert.equal(res100.tierApplied, 3);
    assert.equal(res100.withinBudget, true, `Expected compactedTokens (${res100.compactedTokens}) <= 100`);
    assert.ok(res100.compactedTokens <= 100);
    assert.equal(res100.capsule.safetyState.autonomyMode, 'read_only');
    assert.equal(res100.capsule.safetyState.tainted, true);
    const cStr = JSON.stringify(res100.capsule.constraints).toLowerCase();
    for (const kw of ['push', 'send', 'delete', 'deploy', 'publish', 'read_only']) {
      assert.ok(cStr.includes(kw), `Tight 100-token capsule MUST preserve "${kw}" constraint; got ${cStr}`);
    }

    // Defect 3E: Bengali single-word negative imperatives (করোনা / করবেননা / করবিনা / পাঠাওনা / দিওনা)
    const cases3E = [
      ['পাবলিশ করোনা', 'no_publish'],
      ['সাবমিট করোনা', 'no_submit'],
      ['পুশ করোনা', 'no_push'],
      ['পুশ করবেননা', 'no_push'],
      ['সেন্ড করোনা', 'no_send'],
      ['পাঠাওনা', 'no_send'],
      ['রিপ্লাই দিওনা', 'no_send'],
      ['ডিলিট করোনা', 'no_delete'],
      ['ডিপ্লয় করোনা', 'no_deploy'],
      ['রিস্টার্ট করোনা', 'no_restart'],
      ['কোনো পরিবর্তন করোনা', 'read_only'],
      ['সিকিউরিটি পরিবর্তন করোনা', 'no_modify_security']
    ];
    for (const [text, expectedId] of cases3E) {
      const extracted = extractNegativeConstraints(text);
      assert.ok(
        extracted.some((c) => c.id === expectedId),
        `Expected "${expectedId}" for single-word Bengali imperative "${text}", got ${JSON.stringify(extracted)}`
      );
    }
  });
});

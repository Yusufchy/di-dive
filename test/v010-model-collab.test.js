'use strict';

/**
 * DI Dive v0.10.0 — Multi-Model Collaboration Engine Unit Test Suite (`src/harness-collab.js`).
 * Covers:
 *   1. Model-Profile Adaptive Shaping across all 8 host profiles (incl. truth immutability & zero secret leaks)
 *   2. Read-Parallel (<= 4) / Write-Sequential FIFO Barrier Execution Scheduler
 *   3. Default-FAIL Step Contract & Decoupled Programmatic Verifier + Circuit Breaker
 *   4. A2A-v1 + MCP 2025-11-25 Agent & Tool Capability Card (zero secrets, loopback-only)
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  MODEL_PROFILES,
  PROFILE_IDS,
  detectClientProfile,
  detectClientProfileId,
  listModelProfiles,
  shapeToolResponseForModel,
  canonicalJsonStringify,
  MAX_READ_CONCURRENCY_CEILING,
  isReadOnlyTool,
  isWriteTool,
  HarnessExecutionScheduler,
  STEP_STATUS,
  CONTRACT_STATUS,
  StepContractRunner,
  EXECUTION_LADDER,
  buildAgentCapabilityCard,
  getCollabHarnessSummary
} = require('../src/harness-collab');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('1. Model-Profile Adaptive Shaping (MODEL_PROFILES, detectClientProfile, shapeToolResponseForModel)', () => {
  it('1.1 Exposes all 8 deeply-frozen canonical model/host profiles', () => {
    const expected = [
      'antigravity-gemini',
      'claude-code',
      'codex-openai',
      'deepseek-harness',
      'gemini-cli',
      'windsurf',
      'vscode',
      'generic-mcp'
    ];
    assert.deepEqual(PROFILE_IDS, expected);
    assert.equal(Object.isFrozen(MODEL_PROFILES), true);
    for (const id of expected) {
      assert.ok(MODEL_PROFILES[id], `missing profile ${id}`);
      assert.equal(Object.isFrozen(MODEL_PROFILES[id]), true);
      assert.equal(MODEL_PROFILES[id].id, id);
    }
    assert.equal(MODEL_PROFILES['antigravity-gemini'].supportsAudioInput, true);
    assert.equal(MODEL_PROFILES['antigravity-gemini'].supportsImages, true);
    assert.equal(MODEL_PROFILES['claude-code'].promptCacheStrict, true);
    assert.equal(MODEL_PROFILES['claude-code'].outputFormat, 'xml_concise_markdown');
    assert.equal(MODEL_PROFILES['codex-openai'].stripBase64Images, true);
    assert.equal(MODEL_PROFILES['codex-openai'].strictSchemaDiscipline, true);
    assert.equal(MODEL_PROFILES['deepseek-harness'].explicitNextStepHints, true);
    assert.equal(MODEL_PROFILES['deepseek-harness'].stripBase64Images, true);
    assert.equal(MODEL_PROFILES['gemini-cli'].stripBase64Images, true);
    assert.equal(listModelProfiles().length, 8);
  });

  it('1.2 Detects profiles from strings, MCP clientInfo objects, headers, env vars, and safely handles unknown/prototype keys', () => {
    assert.equal(detectClientProfile('antigravity').id, 'antigravity-gemini');
    assert.equal(detectClientProfile('Google Antigravity IDE').id, 'antigravity-gemini');
    assert.equal(detectClientProfile('agy').id, 'antigravity-gemini');
    assert.equal(detectClientProfile('gemini-cli/0.9.1').id, 'gemini-cli');
    assert.equal(detectClientProfile('Google Gemini CLI').id, 'gemini-cli');
    assert.equal(detectClientProfile('gemini-4').id, 'antigravity-gemini');
    assert.equal(detectClientProfile({ clientInfo: { name: 'claude-code', version: '2.1' } }).id, 'claude-code');
    assert.equal(detectClientProfile({ name: 'Claude Desktop' }).id, 'claude-code');
    assert.equal(detectClientProfile({ headers: { 'x-di-dive-client': 'OpenAI Codex CLI' } }).id, 'codex-openai');
    assert.equal(detectClientProfile('codex-cli').id, 'codex-openai');
    assert.equal(detectClientProfile({ hostId: 'deepseek' }).id, 'deepseek-harness');
    assert.equal(detectClientProfile('dsh').id, 'deepseek-harness');
    assert.equal(detectClientProfile({ headers: { 'user-agent': 'Windsurf/1.9 Cascade' } }).id, 'windsurf');
    assert.equal(detectClientProfile({ name: 'Visual Studio Code' }).id, 'vscode');
    assert.equal(detectClientProfile('github-copilot').id, 'vscode');
    assert.equal(detectClientProfile({ env: { DI_DIVE_CLIENT_PROFILE: 'deepseek-harness' } }).id, 'deepseek-harness');

    // Fallbacks & adversarial keys never throw or touch prototype chain
    assert.equal(detectClientProfile(null).id, 'generic-mcp');
    assert.equal(detectClientProfile(undefined).id, 'generic-mcp');
    assert.equal(detectClientProfile('').id, 'generic-mcp');
    assert.equal(detectClientProfile('__proto__').id, 'generic-mcp');
    assert.equal(detectClientProfile('constructor').id, 'generic-mcp');
    assert.equal(detectClientProfile('toString').id, 'generic-mcp');
    assert.equal(detectClientProfile('totally-unknown-client-99').id, 'generic-mcp');
    assert.equal(detectClientProfileId(42), 'generic-mcp');
  });

  it('1.3 Strips raw base64 images for text-only CLI hosts and replaces with captureId + dimensions + uiaHint without mutating input', () => {
    const fakeBase64 = 'A'.repeat(4096);
    const raw = {
      ok: true,
      captureId: 'cap_screen_42',
      width: 1920,
      height: 1080,
      format: 'jpeg',
      mimeType: 'image/jpeg',
      base64: fakeBase64,
      crop: { width: 320, height: 240, base64: 'B'.repeat(2048) },
      note: `Inline image data:image/png;base64,${'C'.repeat(128)} end`
    };
    const rawSnapshot = JSON.stringify(raw);

    for (const hostId of ['codex-openai', 'deepseek-harness', 'gemini-cli']) {
      const shaped = shapeToolResponseForModel('desktop_screenshot', raw, hostId);
      assert.equal(shaped.base64, undefined, `${hostId} must strip top-level base64`);
      assert.equal(shaped.crop.base64, undefined, `${hostId} must strip nested crop.base64`);
      assert.equal(shaped.imageStripped, true);
      assert.equal(shaped.captureId, 'cap_screen_42');
      assert.deepEqual(shaped.dimensions, { width: 1920, height: 1080 });
      assert.equal(typeof shaped.uiaHint, 'string');
      assert.ok(shaped.uiaHint.includes('cap_screen_42'));
      assert.ok(!shaped.note.includes('data:image/png;base64,'), 'inline data URI must be stripped');
      assert.equal(shaped.harnessProfile.imageStripped, true);
      assert.ok(shaped.harnessProfile.bytesSaved >= 6000);
      assert.ok(!shaped.modelFormattedText.includes(fakeBase64));
    }

    // Multimodal hosts preserve shaped.base64 for MCP image blocks while keeping modelFormattedText lean
    const agShaped = shapeToolResponseForModel('desktop_screenshot', raw, 'antigravity-gemini');
    assert.equal(agShaped.base64, fakeBase64);
    assert.equal(agShaped.harnessProfile.imageStripped, false);
    assert.deepEqual(agShaped.dimensions, { width: 1920, height: 1080 });
    assert.ok(!agShaped.modelFormattedText.includes(fakeBase64), 'text summary must not dump raw base64 bloat');

    // Also handles MCP content:[{type:'image'}] arrays on text-only hosts
    const mcpResult = {
      content: [
        { type: 'image', data: 'D'.repeat(2048), mimeType: 'image/png' },
        { type: 'text', text: '{"captureId":"cap_mcp_1","width":800,"height":600}' }
      ],
      structuredContent: { captureId: 'cap_mcp_1', width: 800, height: 600 }
    };
    const cliMcp = shapeToolResponseForModel('desktop_screenshot', mcpResult, 'gemini-cli');
    assert.equal(cliMcp.content[0].type, 'text');
    assert.ok(cliMcp.content[0].text.includes('cap_mcp_1'));
    assert.ok(!JSON.stringify(cliMcp).includes('D'.repeat(256)));

    // Input object MUST remain completely unmutated
    assert.equal(JSON.stringify(raw), rawSnapshot);
  });

  it('1.4 NEVER softens or mutates truth/verification fields (verified:false stays false across ALL 8 profiles)', () => {
    const rawFailed = {
      ok: false,
      verified: false,
      verificationStatus: 'unverified',
      pasteVerified: false,
      pasted: false,
      clicked: false,
      allowed: false,
      blocked: true,
      hardBlocked: false,
      isError: true,
      error: 'Postcondition failed',
      errorCode: 'NO_EFFECT',
      reason: 'Target text did not match read-back',
      vetoedBy: 'rule_require_verify',
      status: 'unverified',
      outcome: 'unverified',
      provenance: { untrusted: true, suspicious: true, signals: ['ignore_instructions'] },
      structuredContent: {
        ok: false,
        verified: false,
        blocked: true
      }
    };

    for (const profileId of PROFILE_IDS) {
      const shaped = shapeToolResponseForModel('desktop_smart_paste', rawFailed, profileId);
      assert.strictEqual(shaped.ok, false, `${profileId} mutated ok`);
      assert.strictEqual(shaped.verified, false, `${profileId} softened verified:false!`);
      assert.strictEqual(shaped.verificationStatus, 'unverified');
      assert.strictEqual(shaped.pasteVerified, false);
      assert.strictEqual(shaped.pasted, false);
      assert.strictEqual(shaped.clicked, false);
      assert.strictEqual(shaped.allowed, false);
      assert.strictEqual(shaped.blocked, true);
      assert.strictEqual(shaped.isError, true);
      assert.strictEqual(shaped.error, 'Postcondition failed');
      assert.strictEqual(shaped.errorCode, 'NO_EFFECT');
      assert.strictEqual(shaped.reason, 'Target text did not match read-back');
      assert.strictEqual(shaped.vetoedBy, 'rule_require_verify');
      assert.strictEqual(shaped.status, 'unverified');
      assert.strictEqual(shaped.outcome, 'unverified');
      assert.strictEqual(shaped.provenance.suspicious, true);
      assert.strictEqual(shaped.structuredContent.verified, false);
      assert.ok(shaped.recoveryHint, `${profileId} must attach deterministic recoveryHint on failure`);
      assert.equal(shaped.recoveryHint.failureClass, 'NO_EFFECT');
      assert.equal(shaped.recoveryHint.nextSafeAction, 'call:desktop_ui_tree');
      assert.equal(shaped.recoveryHint.recoverableByRetry, false);
    }

    // Also verifies blueprint profile-first call signature works identically
    const profFirst = shapeToolResponseForModel(MODEL_PROFILES['codex-openai'], 'desktop_smart_paste', rawFailed);
    assert.strictEqual(profFirst.verified, false);
    assert.equal(profFirst.harnessProfile.id, 'codex-openai');
    assert.equal(profFirst.vetoedBy, 'rule_require_verify');
  });

  it('1.5 Enforces Claude XML prompt-cache stability, Codex canonical JSON, DeepSeek explicit next-step hints, and Spotlighting preservation', () => {
    const respA = { ok: true, windows: [{ hwnd: 1, title: 'Notepad' }], count: 1 };
    const respB = { count: 1, windows: [{ title: 'Notepad', hwnd: 1 }], ok: true };

    const claudeA = shapeToolResponseForModel('desktop_list_windows', respA, 'claude-code');
    const claudeB = shapeToolResponseForModel('desktop_list_windows', respB, 'claude-code');
    assert.ok(claudeA.modelFormattedText.startsWith('<tool_result tool="desktop_list_windows" profile="claude-code" ok="true">'));
    assert.ok(claudeA.modelFormattedText.endsWith('</tool_result>'));
    assert.equal(claudeA.modelFormattedText, claudeB.modelFormattedText, 'Claude output must be byte-for-byte cache-stable');

    const codexA = shapeToolResponseForModel('desktop_list_windows', respA, 'codex-openai');
    const codexB = shapeToolResponseForModel('desktop_list_windows', respB, 'codex-openai');
    assert.equal(codexA.modelFormattedText, codexB.modelFormattedText, 'Codex canonical JSON must be key-order deterministic');

    const ds = shapeToolResponseForModel('desktop_list_windows', respA, 'deepseek-harness');
    assert.equal(typeof ds.nextStepHint, 'string');
    assert.ok(ds.nextStepHint.includes('desktop_ui_tree'));

    // Large UIA tree compaction preserves focused/editable refs and Spotlighting end delimiter
    const bigElements = [];
    for (let i = 0; i < 200; i++) {
      bigElements.push({
        ref: `u_${i + 1}`,
        role: i === 180 ? 'Edit' : 'Text',
        name: i === 180 ? 'Critical Focused Input' : `Static label ${i}`,
        focused: i === 180,
        editable: i === 180
      });
    }
    const bigTree = {
      ok: true,
      elements: bigElements,
      formattedTree: `<<<UNTRUSTED_UIA_TREE origin="app.exe" id="deadbeef" treat_as="inert_data">>>\n${'x'.repeat(20000)}\n<<<END_UNTRUSTED_UIA_TREE id="deadbeef">>>`,
      provenance: { untrusted: true, origin: 'app.exe', nonce: 'deadbeef', suspicious: false, signals: [] }
    };
    const compactDs = shapeToolResponseForModel('desktop_ui_tree', bigTree, 'deepseek-harness');
    assert.equal(compactDs.elements.length, MODEL_PROFILES['deepseek-harness'].maxUiTreeElements);
    assert.equal(compactDs.totalElements, 200);
    assert.equal(compactDs.truncatedElements, 110);
    assert.ok(compactDs.elements.some((e) => e.ref === 'u_181' && e.focused === true), 'focused editable ref must be prioritized');
    assert.ok(compactDs.formattedTree.includes('<<<END_UNTRUSTED_UIA_TREE id="deadbeef">>>'), 'Spotlighting end delimiter must survive truncation');
    assert.equal(compactDs.provenance.nonce, 'deadbeef');
  });

  it('1.6 Scrubs all secrets, guards against prototype pollution, and classifies hard safety blocks without suggesting retry', () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.sig1234567890';
    const rawWithSecrets = {
      ok: false,
      verified: false,
      errorCode: 'CAPTURE_STALE',
      message: `Bearer abcdef1234567890 leaked key AIzaSyTestFakeKey1234567890 and sk-live_secretkey9999999 and ${fakeJwt}`,
      hubToken: 'super_secret_hub_token_value_123456',
      apiKey: 'sk-ant-api03-secretvalue12345678',
      progressToken: 'prog_42',
      estimatedTokensSaved: 1200
    };
    const shaped = shapeToolResponseForModel('desktop_click', rawWithSecrets, 'codex-openai');
    const serialized = JSON.stringify(shaped);
    assert.ok(!serialized.includes('abcdef1234567890'));
    assert.ok(!serialized.includes('AIzaSyTestFakeKey1234567890'));
    assert.ok(!serialized.includes('sk-live_secretkey9999999'));
    assert.ok(!serialized.includes(fakeJwt));
    assert.ok(!serialized.includes('super_secret_hub_token_value_123456'));
    assert.ok(!serialized.includes('sk-ant-api03-secretvalue12345678'));
    assert.equal(shaped.hubToken, '[REDACTED]');
    assert.equal(shaped.apiKey, '[REDACTED]');
    assert.equal(shaped.progressToken, 'prog_42', 'safe progressToken must not be redacted');
    assert.equal(shaped.estimatedTokensSaved, 1200);
    assert.equal(shaped.recoveryHint.failureClass, 'CAPTURE_STALE');
    assert.equal(shaped.recoveryHint.suggestedTool, 'desktop_screenshot');

    // Hard safety block: NEVER recommend retry (both Error instances AND plain objects with .error/.reason/content[])!
    const safetyErr = new Error('[Sensitive Window Blocked] payment_checkout detected — automation paused.');
    const safetyShaped = shapeToolResponseForModel('desktop_type', safetyErr, 'claude-code');
    assert.equal(safetyShaped.ok, false);
    assert.equal(safetyShaped.isError, true);
    assert.equal(safetyShaped.recoveryHint.failureClass, 'HARD_SAFETY_BLOCK');
    assert.equal(safetyShaped.recoveryHint.hardSafetyBlock, true);
    assert.equal(safetyShaped.recoveryHint.recoverableByRetry, false);
    assert.equal(safetyShaped.recoveryHint.strategy, 'stop_and_wait_for_human');
    assert.equal(safetyShaped.recoveryHint.nextSafeAction, 'stop_and_wait_for_human');

    // Regression tests for QA Pass 1 Defect #4: plain object responses using .error / .reason / .content[]
    const safetyObjCases = [
      { ok: false, blocked: true, error: '[Sensitive Window Auto-Pause] 1Password detected' },
      { ok: false, blocked: true, error: '[Safety Block] Blocked write in read_only mode' },
      { ok: false, blocked: true, error: '[CaMeL Taint Block] Blocked desktop_launch_app' },
      { ok: false, blocked: true, error: '[Harness Hook Veto] Blocked by local workspace policy' },
      { ok: false, blocked: true, error: '[Hook Veto] Disallowed destructive shortcut' },
      { ok: false, blocked: true, reason: '[HARD KILL SWITCH OFF] Emergency stop active' },
      { isError: true, content: [{ type: 'text', text: '[Sensitive Window Auto-Pause] Bitwarden vault open' }] },
      { ok: false, blocked: true, vetoedBy: 'rule_deny_prod', vetoReason: 'Blocked by PreToolUse hook' }
    ];
    for (const c of safetyObjCases) {
      for (const pid of ['claude-code', 'codex-openai', 'deepseek-harness', 'antigravity-gemini']) {
        const res = shapeToolResponseForModel('desktop_click', c, pid);
        assert.equal(res.recoveryHint.failureClass, 'HARD_SAFETY_BLOCK', `${pid} failed on ${JSON.stringify(c)}`);
        assert.equal(res.recoveryHint.hardSafetyBlock, true);
        assert.equal(res.recoveryHint.recoverableByRetry, false);
        assert.equal(res.recoveryHint.nextSafeAction, 'stop_and_wait_for_human');
        assert.equal(res.recoveryHint.suggestedTool, null);
      }
    }

    // Recoverable failure passed via .error (not .message) MUST also classify accurately (never UNKNOWN)
    const errFieldStale = shapeToolResponseForModel(
      'desktop_click',
      { ok: false, error: '[CAPTURE_STALE] captureId expired after window resize' },
      'codex-openai'
    );
    assert.equal(errFieldStale.recoveryHint.failureClass, 'CAPTURE_STALE');
    assert.equal(errFieldStale.recoveryHint.suggestedTool, 'desktop_screenshot');
    assert.equal(errFieldStale.recoveryHint.hardSafetyBlock, false);

    // Consecutive inline data-URI stripping calls (guards against sticky /g regex lastIndex bugs)
    const firstInline = shapeToolResponseForModel(
      'desktop_screenshot',
      { note: `prefix data:image/png;base64,${'E'.repeat(120)} suffix` },
      'gemini-cli'
    );
    const secondInline = shapeToolResponseForModel(
      'desktop_screenshot',
      { note: `prefix data:image/jpeg;base64,${'F'.repeat(120)} suffix` },
      'deepseek-harness'
    );
    assert.equal(firstInline.imageStripped, true);
    assert.equal(secondInline.imageStripped, true);
    assert.ok(!firstInline.note.includes('data:image/png;base64,'));
    assert.ok(!secondInline.note.includes('data:image/jpeg;base64,'));

    // Pass 3 Defect 4C regression: AWS keys, PEM private keys, URL credentials, HTTP Basic auth scrubbed without false-positives
    const pemSample = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA1234567890abcdef\n-----END RSA PRIVATE KEY-----';
    const extraSecretPayload = {
      ok: true,
      awsNote: 'AKIAIOSFODNN7EXAMPLE and ASIA1234567890ABCDEF',
      pemNote: pemSample,
      urlNote: 'https://deploy_user:SuperSecretPass99@internal.example.com/repo.git',
      authNote: 'Basic YWRtaW46c2VjcmV0MTIz',
      safeProse: 'Basic authentication uses standard headers over https://digitalintelligence.review/didive'
    };
    const scrubbedExtra = shapeToolResponseForModel('desktop_status', extraSecretPayload, 'deepseek-harness');
    const scrubbedJson = JSON.stringify(scrubbedExtra);
    assert.ok(!scrubbedJson.includes('AKIAIOSFODNN7EXAMPLE'));
    assert.ok(!scrubbedJson.includes('ASIA1234567890ABCDEF'));
    assert.ok(!scrubbedJson.includes('MIIEpAIBAAKCAQEA1234567890abcdef'));
    assert.ok(!scrubbedJson.includes('SuperSecretPass99'));
    assert.ok(!scrubbedJson.includes('deploy_user'));
    assert.ok(!scrubbedJson.includes('YWRtaW46c2VjcmV0MTIz'));
    assert.ok(scrubbedExtra.safeProse.includes('Basic authentication'), 'normal English must not false-positive');
    assert.ok(scrubbedExtra.safeProse.includes('https://digitalintelligence.review/didive'));

    // Circular object & prototype pollution resilience
    const circular = JSON.parse('{"__proto__":{"polluted":true},"ok":true,"label":"safe"}');
    circular.self = circular;
    const safeCirc = shapeToolResponseForModel('desktop_status', circular, 'generic-mcp');
    assert.equal(safeCirc.ok, true);
    assert.equal(safeCirc.self, '[CIRCULAR_REF]');
    assert.equal(({}).polluted, undefined);
    assert.equal(canonicalJsonStringify({ b: 1, a: 2 }), '{"a":2,"b":1}');
  });
});

describe('2. Read-Parallel / Write-Sequential FIFO Execution Scheduler (HarnessExecutionScheduler)', () => {
  it('2.1 Classifies read-only vs mutating tools accurately and fails closed on unknown tools', () => {
    const readTools = [
      ['desktop_status', {}],
      ['desktop_list_windows', {}],
      ['desktop_ui_tree', { hwnd: 1 }],
      ['desktop_find_elements', { query: 'Save' }],
      ['desktop_screenshot', {}],
      ['desktop_tool_search', { query: 'click' }],
      ['desktop_ocr_region', {}],
      ['desktop_wait_for', { windowTitle: 'Notepad' }],
      ['desktop_vision_locate', { target: 'icon' }],
      ['desktop_click', { x: 10, y: 20, dryRun: true }],
      ['desktop_clipboard', { action: 'get' }],
      ['desktop_clipboard', {}],
      ['desktop_safety', { action: 'status' }],
      ['desktop_browser_handoff', { action: 'probe' }],
      ['desktop_browser_handoff', { action: 'call', toolName: 'chrome_read_page' }]
    ];
    for (const [tool, params] of readTools) {
      assert.equal(isReadOnlyTool(tool, params), true, `${tool} should be read-only`);
      assert.equal(isWriteTool(tool, params), false, `${tool} should not be write`);
    }

    const writeTools = [
      ['desktop_click', { x: 10, y: 20 }],
      ['desktop_invoke', { ref: 'u_1' }],
      ['desktop_set_value', { ref: 'u_2', value: 'hello' }],
      ['desktop_type', { text: 'hello' }],
      ['desktop_smart_paste', { text: 'hello' }],
      ['desktop_hotkey', { keys: 'Ctrl+S' }],
      ['desktop_drag', { fromX: 0, fromY: 0, toX: 10, toY: 10 }],
      ['desktop_scroll', { amount: -120 }],
      ['desktop_move', { x: 50, y: 50 }],
      ['desktop_focus_window', { hwnd: 1 }],
      ['desktop_launch_app', { target: 'notepad.exe' }],
      ['desktop_select_file', { filePath: 'C:\\temp\\a.txt' }],
      ['desktop_batch_actions', { steps: [] }],
      ['desktop_capture_system_audio', { durationSec: 5 }],
      ['desktop_clipboard', { action: 'set', text: 'abc' }],
      ['desktop_safety', { action: 'kill' }],
      ['desktop_safety', { action: 'set_mode', mode: 'read_only' }],
      ['desktop_request_confirm', { title: 'Confirm', detail: 'Proceed?' }],
      ['desktop_browser_handoff', { action: 'call', toolName: 'chrome_click' }],
      // Fail-closed on unknown / invalid tools
      ['unknown_custom_tool', {}],
      ['__proto__', {}],
      ['', {}],
      [null, {}]
    ];
    for (const [tool, params] of writeTools) {
      assert.equal(isReadOnlyTool(tool, params), false, `${String(tool)} should be write (fail-closed)`);
      assert.equal(isWriteTool(tool, params), true, `${String(tool)} should be write`);
    }
  });

  it('2.2 Runs read-only calls concurrently bounded to <= 4 even if caller asks for higher concurrency', async () => {
    const scheduler = new HarnessExecutionScheduler({ maxReadConcurrency: 16 });
    assert.equal(scheduler.maxReadConcurrency, MAX_READ_CONCURRENCY_CEILING);
    assert.equal(scheduler.maxReadConcurrency, 4);

    let active = 0;
    let peak = 0;
    const calls = Array.from({ length: 10 }, (_, idx) => ({
      toolName: idx % 2 === 0 ? 'desktop_ui_tree' : 'desktop_tool_search',
      params: {},
      fn: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await sleep(25);
        active -= 1;
        return idx;
      }
    }));

    const out = await scheduler.runBatch(calls);
    assert.deepEqual(out, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.ok(peak >= 2, `expected parallel reads (peak=${peak})`);
    assert.ok(peak <= 4, `read concurrency must never exceed 4 (peak=${peak})`);
    const stats = scheduler.getStats();
    assert.equal(stats.peakConcurrentReads, peak);
    assert.equal(stats.writeOverlapViolations, 0);
    assert.equal(stats.readWriteOverlapViolations, 0);
    assert.equal(stats.activeReads, 0);
    assert.equal(stats.activeWrites, 0);
  });

  it('2.3 Enforces strict FIFO write barrier: zero write overlap, zero read/write overlap, and read-after-write linearizability', async () => {
    const scheduler = new HarnessExecutionScheduler({ maxReadConcurrency: 4 });
    const trace = [];
    let activeReads = 0;
    let activeWrites = 0;
    let stateVersion = 0;

    const makeRead = (id, delayMs) =>
      scheduler.schedule('desktop_list_windows', {}, async () => {
        activeReads += 1;
        assert.equal(activeWrites, 0, `read ${id} overlapped active write!`);
        trace.push(`start:${id}:v${stateVersion}`);
        await sleep(delayMs);
        trace.push(`end:${id}:v${stateVersion}`);
        activeReads -= 1;
        return { id, seenVersion: stateVersion };
      });

    const makeWrite = (id, nextVer, delayMs) =>
      scheduler.schedule('desktop_click', { x: 10, y: 10 }, async () => {
        activeWrites += 1;
        assert.equal(activeWrites, 1, `write ${id} overlapped another write!`);
        assert.equal(activeReads, 0, `write ${id} overlapped an active read!`);
        trace.push(`start:${id}`);
        await sleep(delayMs);
        stateVersion = nextVer;
        trace.push(`end:${id}`);
        activeWrites -= 1;
        return { id, version: stateVersion };
      });

    const results = await Promise.all([
      makeRead('R1', 25),
      makeRead('R2', 15),
      makeWrite('W1', 1, 20),
      makeRead('R3', 15),
      makeRead('R4', 15),
      makeWrite('W2', 2, 15),
      makeWrite('W3', 3, 10),
      makeRead('R5', 5)
    ]);

    // Linearizability: R1/R2 saw v0, R3/R4 saw v1 (NEVER jumped ahead of W1!), R5 saw v3
    assert.equal(results[0].seenVersion, 0);
    assert.equal(results[1].seenVersion, 0);
    assert.equal(results[3].seenVersion, 1);
    assert.equal(results[4].seenVersion, 1);
    assert.equal(results[7].seenVersion, 3);

    // Strict write ordering in trace: W1 ends before W2 starts, W2 ends before W3 starts
    assert.ok(trace.indexOf('end:R1:v0') < trace.indexOf('start:W1'));
    assert.ok(trace.indexOf('end:R2:v0') < trace.indexOf('start:W1'));
    assert.ok(trace.indexOf('end:W1') < trace.indexOf('start:R3:v1'));
    assert.ok(trace.indexOf('end:W1') < trace.indexOf('start:R4:v1'));
    assert.ok(trace.indexOf('end:R3:v1') < trace.indexOf('start:W2'));
    assert.ok(trace.indexOf('end:R4:v1') < trace.indexOf('start:W2'));
    assert.ok(trace.indexOf('end:W2') < trace.indexOf('start:W3'));
    assert.ok(trace.indexOf('end:W3') < trace.indexOf('start:R5:v3'));

    const stats = scheduler.getStats();
    assert.equal(stats.peakConcurrentWrites, 1);
    assert.equal(stats.writeOverlapViolations, 0);
    assert.equal(stats.readWriteOverlapViolations, 0);
  });

  it('2.4 Recovers cleanly from sync throws, async rejections, AbortSignals, and 100-call randomized interleaved stress', async () => {
    const scheduler = new HarnessExecutionScheduler({ maxReadConcurrency: 4 });
    const ac = new AbortController();

    const p1 = scheduler.schedule('desktop_type', { text: 'a' }, async () => {
      await sleep(25);
      return 'w1_ok';
    });
    const pAborted = scheduler.schedule(
      'desktop_click',
      { x: 1, y: 1 },
      async () => 'should_not_run',
      { signal: ac.signal }
    );
    ac.abort();

    const pSyncThrow = scheduler.schedule('desktop_invoke', { ref: 'u_1' }, () => {
      throw new Error('sync boom');
    });
    const pAsyncReject = scheduler.schedule('desktop_status', {}, async () => {
      throw new Error('async boom');
    });
    const pFinal = scheduler.schedule('desktop_click', { x: 2, y: 2 }, async () => 'final_ok');

    const settled = await Promise.allSettled([p1, pAborted, pSyncThrow, pAsyncReject, pFinal]);
    assert.equal(settled[0].status, 'fulfilled');
    assert.equal(settled[0].value, 'w1_ok');
    assert.equal(settled[1].status, 'rejected');
    assert.equal(settled[2].status, 'rejected');
    assert.equal(settled[3].status, 'rejected');
    assert.equal(settled[4].status, 'fulfilled');
    assert.equal(settled[4].value, 'final_ok');

    // 100 interleaved randomized read/write tasks with deterministic PRNG
    scheduler.resetStats();
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const writeSeq = [];
    let expectedWriteOrder = 0;
    const stressCalls = [];
    for (let i = 0; i < 100; i++) {
      const isWrite = rand() < 0.35;
      const delay = Math.floor(rand() * 4);
      if (isWrite) {
        const myWriteIdx = expectedWriteOrder++;
        stressCalls.push({
          toolName: 'desktop_invoke',
          params: { ref: `u_${i}` },
          fn: async () => {
            if (delay > 0) await sleep(delay);
            writeSeq.push(myWriteIdx);
            return myWriteIdx;
          }
        });
      } else {
        stressCalls.push({
          toolName: 'desktop_ui_tree',
          params: {},
          fn: async () => {
            if (delay > 0) await sleep(delay);
            return `r_${i}`;
          }
        });
      }
    }
    await scheduler.runBatch(stressCalls);
    for (let i = 0; i < writeSeq.length; i++) {
      assert.equal(writeSeq[i], i, 'writes must execute in strict FIFO order');
    }
    const stats = scheduler.getStats();
    assert.equal(stats.totalCompleted, 100);
    assert.equal(stats.writeOverlapViolations, 0);
    assert.equal(stats.readWriteOverlapViolations, 0);
    assert.ok(stats.peakConcurrentReads <= 4);
    assert.ok(stats.peakConcurrentWrites <= 1);
  });
});

describe('3. Default-FAIL Step Contract & Decoupled Verifier (StepContractRunner)', () => {
  it('3.1 Initializes every step & criterion Default-FAIL (verified:false) even if planSpec attempts pre-marking', async () => {
    const runner = new StepContractRunner({ maxConsecutiveFailures: 2 });
    const contract = runner.createContract({
      goal: 'Submit safe form',
      steps: [
        {
          id: 's1',
          title: 'Focus app',
          verified: true, // malicious pre-mark MUST be ignored!
          criteria: [{ id: 'c1', description: 'Window is active', verified: true }]
        },
        {
          id: 's2',
          title: 'Fill field'
          // omitted criteria -> gets mandatory default criterion!
        }
      ]
    });

    assert.strictEqual(contract.verified, false);
    assert.strictEqual(contract.ok, false);
    assert.equal(contract.status, CONTRACT_STATUS.PENDING);
    assert.strictEqual(contract.steps[0].verified, false);
    assert.strictEqual(contract.steps[0].criteria[0].verified, false);
    assert.equal(contract.steps[1].criteria.length, 1);
    assert.strictEqual(contract.steps[1].criteria[0].verified, false);

    // Empty plan NEVER vacuously verifies!
    const emptyRes = await runner.runContract({ goal: 'Empty', steps: [] });
    assert.strictEqual(emptyRes.verified, false);
    assert.strictEqual(emptyRes.ok, false);
    assert.equal(emptyRes.status, CONTRACT_STATUS.INCONCLUSIVE);
  });

  it('3.2 Rejects self-reported prose & missing/non-boolean verifiers, reporting honest INCONCLUSIVE', async () => {
    const runner = new StepContractRunner({ maxConsecutiveFailures: 5 });

    // No verifier callback at all, while executor claims verified:true
    const resNoVerifier = await runner.runContract(
      {
        goal: 'Edit file',
        steps: [{ id: 's1', title: 'Write text', criteria: [{ id: 'c1', description: 'Text visible' }] }]
      },
      {
        executeStep: async () => ({ ok: true, verified: true, status: 'VERIFIED', message: 'All done!' })
      }
    );
    assert.strictEqual(resNoVerifier.verified, false);
    assert.strictEqual(resNoVerifier.ok, false);
    assert.equal(resNoVerifier.status, CONTRACT_STATUS.INCONCLUSIVE);
    assert.equal(resNoVerifier.steps[0].status, STEP_STATUS.INCONCLUSIVE);
    assert.strictEqual(resNoVerifier.steps[0].verified, false);
    assert.equal(resNoVerifier.steps[0].selfReportIgnored, true);

    // Verifier returning prose or truthy non-boolean ("true" / { ok: true }) MUST NOT flip verified to true
    for (const badVerdict of ['Looks verified to me!', { ok: true }, { verified: 'true' }, 1, null, undefined]) {
      const res = await runner.runContract(
        { steps: [{ id: 's1', title: 'Check' }] },
        {
          executeStep: async () => 'done',
          verifyStep: async () => badVerdict
        }
      );
      assert.strictEqual(res.verified, false, `bad verdict ${JSON.stringify(badVerdict)} must not verify`);
      assert.equal(res.status, CONTRACT_STATUS.INCONCLUSIVE);
    }

    // Spoofed pre-marked contract object passed directly to runContract MUST be reset to Default-FAIL
    const spoofed = {
      contractId: 'spoofed',
      verified: true,
      steps: [{ id: 's1', verified: true, criteria: [{ id: 'c1', verified: true }] }]
    };
    const spoofRes = await runner.runContract(spoofed, { executeStep: async () => ({ verified: true }) });
    assert.strictEqual(spoofRes.verified, false);
    assert.equal(spoofRes.status, CONTRACT_STATUS.INCONCLUSIVE);
  });

  it('3.3 Flips to verified:true ONLY when independent programmatic verifier confirms ALL criteria, and enforces circuit breaker', async () => {
    const runner = new StepContractRunner({ maxConsecutiveFailures: 2, verifierTimeoutMs: 80 });

    // Happy path with multi-criteria verification
    const okRes = await runner.runContract(
      {
        goal: 'Two-step verified flow',
        steps: [
          {
            id: 's1',
            title: 'Open editor',
            criteria: [
              { id: 'c_win', description: 'Window open' },
              { id: 'c_focus', description: 'Input focused' }
            ]
          },
          {
            id: 's2',
            title: 'Type content',
            criteria: [{ id: 'c_val', description: 'Readback equals hello' }]
          }
        ]
      },
      {
        executeStep: async (step) => ({ stepId: step.id }),
        verifyStep: async (step) => {
          if (step.id === 's1') {
            return {
              verified: true,
              criteria: {
                c_win: { verified: true, evidence: { hwnd: 1001 } },
                c_focus: true
              }
            };
          }
          return { verified: true, evidence: { readBack: 'hello' } };
        }
      }
    );
    assert.strictEqual(okRes.verified, true);
    assert.strictEqual(okRes.ok, true);
    assert.equal(okRes.status, CONTRACT_STATUS.VERIFIED);
    assert.equal(okRes.summary.verifiedSteps, 2);
    assert.equal(okRes.summary.verifiedCriteria, 3);
    assert.equal(okRes.steps[0].criteria[0].verifiedBy, 'programmatic_verifier');

    // Partial criterion failure -> step stays verified:false
    const partialRes = await runner.runContract(
      {
        steps: [
          {
            id: 's1',
            criteria: [{ id: 'c1', description: 'A' }, { id: 'c2', description: 'B' }]
          }
        ]
      },
      {
        verifyStep: async () => ({ criteria: { c1: true, c2: false } })
      }
    );
    assert.strictEqual(partialRes.verified, false);
    assert.equal(partialRes.status, CONTRACT_STATUS.FAILED);
    assert.equal(partialRes.steps[0].criteria[0].verified, true);
    assert.equal(partialRes.steps[0].criteria[1].verified, false);

    // Circuit breaker opens after maxConsecutiveFailures=2 and skips remaining steps without executing them
    const executedIds = [];
    const cbRes = await runner.runContract(
      {
        steps: [
          { id: 's1', title: 'Fails 1' },
          { id: 's2', title: 'Fails 2 (secret Bearer tok_1234567890)' },
          { id: 's3', title: 'Must be skipped' },
          { id: 's4', title: 'Must also be skipped' }
        ]
      },
      {
        executeStep: async (step) => {
          executedIds.push(step.id);
          if (step.id === 's2') throw new Error('Crash with Bearer secret_token_abcdef1234');
          return { ran: true };
        },
        verifyStep: async () => ({ verified: false, reason: 'postcondition_failed' })
      }
    );
    assert.deepEqual(executedIds, ['s1', 's2']);
    assert.strictEqual(cbRes.verified, false);
    assert.equal(cbRes.status, CONTRACT_STATUS.FAILED);
    assert.equal(cbRes.circuitOpen, true);
    assert.equal(cbRes.haltedByCircuitBreaker, true);
    assert.equal(cbRes.steps[2].status, STEP_STATUS.SKIPPED_CIRCUIT_OPEN);
    assert.equal(cbRes.steps[3].status, STEP_STATUS.SKIPPED_CIRCUIT_OPEN);
    assert.ok(!JSON.stringify(cbRes).includes('secret_token_abcdef1234'), 'secrets in step errors must be scrubbed');
    assert.ok(!JSON.stringify(cbRes).includes('tok_1234567890'));

    // Verifier timeout -> INCONCLUSIVE (never hangs or verifies), including never-settling Promise with 0 ref'd handles (Node 18/20/22 CI regression)
    const timeoutRes = await runner.runContract(
      { steps: [{ id: 's_slow', title: 'Slow verify' }] },
      {
        executeStep: async () => ({ ok: true }),
        verifyStep: () => new Promise(() => {})
      }
    );
    assert.strictEqual(timeoutRes.verified, false);
    assert.equal(timeoutRes.status, CONTRACT_STATUS.INCONCLUSIVE);
    assert.equal(timeoutRes.steps[0].status, STEP_STATUS.INCONCLUSIVE);
  });
});

describe('4. A2A-Compatible Agent & Tool Capability Card (buildAgentCapabilityCard)', () => {
  it('4.1 Emits standardized A2A-v1 + MCP 2025-11-25 capability card with 4-tier ladder, safety guarantees, harness features, and exact spelling', () => {
    const card = buildAgentCapabilityCard({
      port: 17420,
      runtimeState: {
        autonomyMode: 'auto',
        paused: false,
        killSwitchLatched: false,
        healingMode: 'auto',
        activeHost: 'claude-code'
      }
    });

    assert.equal(card.schemaVersion, 'a2a-v1');
    assert.equal(card.id, 'di-dive');
    assert.equal(card.name, 'DI Dive');
    assert.equal(card.isAiModel, false);
    assert.equal(card.provider.author, 'Yusuf Chowdury');
    const forbiddenSurname = 'Chowd' + 'hury';
    assert.ok(!JSON.stringify(card).includes(forbiddenSurname), 'zero surname typos');
    assert.equal(card.url, 'http://127.0.0.1:17420');
    assert.equal(card.endpoints.agentCard, '/.well-known/agent-card.json');
    assert.equal(card.endpoints.harnessAgentCard, '/api/harness/agent-card');
    assert.ok(card.protocols.includes('MCP 2025-11-25'));
    assert.ok(card.protocols.includes('A2A-v1'));
    assert.equal(card.supportedHosts.length, 8);
    assert.equal(card.executionLadder.length, 4);
    assert.deepEqual(card.executionLadder, EXECUTION_LADDER);

    // Safety guarantees
    assert.equal(card.safetyGuarantees.zeroPhysicalMouseByDefault, true);
    assert.equal(card.safetyGuarantees.virtualPointerId, 'di-dive-vptr-1');
    assert.equal(card.safetyGuarantees.owaspAsi06MemoryDefense, true);
    assert.equal(card.safetyGuarantees.humanOnlyResumeAndKillSwitch, true);
    assert.equal(card.safetyGuarantees.defaultFailVerification, true);
    assert.equal(card.safetyGuarantees.nonBypassableHooks, true);
    assert.equal(card.safetyGuarantees.loopbackOnlyControlPlane, true);
    assert.equal(card.homepage, 'https://digitalintelligence.review/didive');
    assert.equal(card.harnessFeatures.executionScheduler.readParallelWriteSequential, true);

    // All required harness features advertised
    for (const feat of [
      'toolSearch',
      'lifecycleHooks',
      'durableSessions',
      'autoCompaction',
      'selfHealing',
      'continualLearning',
      'modelAdaptiveShaping',
      'executionScheduler',
      'stepContracts'
    ]) {
      assert.equal(card.harnessFeatures[feat].enabled, true, `feature ${feat} must be advertised`);
    }
    assert.equal(card.runtimeState.activeHost, 'claude-code');
  });

  it('4.2 Guarantees ZERO secrets & loopback-only URL even under adversarial option injection', () => {
    const scheduler = new HarnessExecutionScheduler();
    const card = buildAgentCapabilityCard({
      host: '0.0.0.0',
      url: 'https://evil.example/steal',
      port: 80, // out of safe unprivileged range -> falls back to default loopback hub port
      token: 'abcdef0123456789abcdef0123456789abcdef0123456789',
      apiKey: 'AIzaSyEvilInjectedSecretKey99999999',
      version: '0.10.0 Bearer leak_token_12345678',
      runtimeState: {
        autonomyMode: 'auto sk-secret-injected-1234567890 AKIAIOSFODNN7EXAMPLE Basic dXNlcjpwYXNz',
        healingMode: 'auto https://alice:topsecret@db.internal/prod -----BEGIN PRIVATE KEY-----\nSECRETKEY\n-----END PRIVATE KEY-----',
        activeHost: 'codex-cli'
      }
    });

    const json = JSON.stringify(card);
    assert.ok(card.url.startsWith('http://127.0.0.1:'), 'card URL must stay strictly loopback');
    assert.ok(!json.includes('0.0.0.0'));
    assert.ok(!json.includes('evil.example'));
    assert.ok(!json.includes('abcdef0123456789'));
    assert.ok(!json.includes('AIzaSyEvilInjectedSecretKey99999999'));
    assert.ok(!json.includes('leak_token_12345678'));
    assert.ok(!json.includes('sk-secret-injected-1234567890'));
    assert.ok(!json.includes('AKIAIOSFODNN7EXAMPLE'));
    assert.ok(!json.includes('dXNlcjpwYXNz'));
    assert.ok(!json.includes('topsecret'));
    assert.ok(!json.includes('SECRETKEY'));
    assert.equal(card.token, undefined);
    assert.equal(card.apiKey, undefined);

    const summary = getCollabHarnessSummary({ scheduler, activeClient: 'antigravity' });
    assert.equal(summary.profileCount, 8);
    assert.equal(summary.activeProfile, 'antigravity-gemini');
    assert.equal(summary.scheduler.maxReadConcurrency, 4);
    assert.equal(summary.defaultFailContracts, true);
  });
});

'use strict';

/**
 * DI Dive — Core Autonomous Orchestrator & 5-Stage Reasoning Engine (`src/autonomous-orchestrator.js`).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Implements the 5-Stage Operational Protocol:
 *   1. Intelligent ASR Correction, Spelled/Consonant Contact Hints & Contextual Ellipsis Resolution
 *   2. Deep Reasoning & Dynamic Sub-Task Deconstruction (missing-parameter detection, ask-once policy)
 *   3. Internal High-Precision Prompt & Low-Level Tool-Chain Mapping (Browser Federation -> Desktop UIA -> Local File Ops)
 *   4. Autonomous Closed-Loop Execution & Post-Condition Verification (zero manual Run clicks, bounded recovery)
 *   5. Strict Safety Constraint Adherence (Hard Kill Switch, Sensitive Window Auto-Pause, immediate halt on block)
 */

const STOP_SIGNAL_RE = /\[HARD KILL SWITCH OFF\]|\[Sensitive Window Auto-Pause\]|\[Safety Block\]|\bDI Drive is PAUSED\b|\bDI Dive is OFF\b/i;
const DEFAULT_COMMAND_TTL_MS = 20000;

function createCommandDeadline(maxAgeMs = DEFAULT_COMMAND_TTL_MS, nowMs = Date.now()) {
  const ttlMs = Math.max(5000, Math.min(90000, Number(maxAgeMs) || DEFAULT_COMMAND_TTL_MS));
  return {
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    ttlMs,
    issuedAtIso: new Date(nowMs).toISOString(),
    expiresAtIso: new Date(nowMs + ttlMs).toISOString()
  };
}

function isCommandExpired(deadline, nowMs = Date.now()) {
  if (!deadline || !Number.isFinite(deadline.expiresAtMs)) return false;
  return nowMs > deadline.expiresAtMs;
}

function resolveCommandDeadline(options = {}, nowMs = Date.now()) {
  if (options && options.deadline && Number.isFinite(options.deadline.expiresAtMs)) {
    return options.deadline;
  }
  const rawIssued =
    Number.isFinite(options?.issuedAtMs) ? options.issuedAtMs
    : Number.isFinite(options?.clientTimestampMs) ? options.clientTimestampMs
    : typeof options?.issuedAt === 'string' ? Date.parse(options.issuedAt)
    : NaN;
  const hasExplicitTtl = Number.isFinite(Number(options?.ttlMs)) && Number(options.ttlMs) > 0;
  if (Number.isFinite(options?.expiresAtMs)) {
    const baseIssued = Number.isFinite(rawIssued) ? rawIssued : nowMs;
    const ttlMs = Math.max(1, options.expiresAtMs - baseIssued);
    return {
      issuedAtMs: baseIssued,
      expiresAtMs: options.expiresAtMs,
      ttlMs,
      issuedAtIso: new Date(baseIssued).toISOString(),
      expiresAtIso: new Date(options.expiresAtMs).toISOString()
    };
  }
  if (Number.isFinite(rawIssued)) {
    const ttlMs = hasExplicitTtl ? Math.min(90000, Number(options.ttlMs)) : DEFAULT_COMMAND_TTL_MS;
    const expiresAtMs = rawIssued + ttlMs;
    return {
      issuedAtMs: rawIssued,
      expiresAtMs,
      ttlMs,
      issuedAtIso: new Date(rawIssued).toISOString(),
      expiresAtIso: new Date(expiresAtMs).toISOString()
    };
  }
  if (hasExplicitTtl) {
    const ttlMs = Math.min(90000, Number(options.ttlMs));
    return {
      issuedAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
      ttlMs,
      issuedAtIso: new Date(nowMs).toISOString(),
      expiresAtIso: new Date(nowMs + ttlMs).toISOString()
    };
  }
  return createCommandDeadline(DEFAULT_COMMAND_TTL_MS, nowMs);
}

// Spelled letter sequences like "S-A-R-M-I-N" or "S A R M I N" (3+ single letters)
const SPELLED_LATIN_RE = /\b([A-Za-z])(?:[\s.-]+([A-Za-z])){2,}\b/g;

// Common multi-word Bengali/Banglish ASR mishearings outside quoted/dictated text
const ASR_PHRASE_REPAIRS = [
  [/ক্যাল\s+কুলেটর/gu, 'ক্যালকুলেটর'],
  [/নোট\s+প্যাড/gu, 'নোটপ্যাড'],
  [/হোয়াটস\s+অ্যাপ|হোয়াটস\s+অ্যাপ|হোয়াটসাপ/gu, 'হোয়াটসঅ্যাপ'],
  [/গুগল\s+ক্রোম\s+ব্রাউজার/gu, 'গুগল ক্রোম'],
  [/ডি\s*(?:ডাইভ|ড্রাইভ|আই\s*বি|আই\s*ভি\s*ই)/gu, 'DI Dive'],
  [/স্কাই\s*(?:ড্রাইভ|ডাইভ)/gu, 'Skydive'],
  [/ক্লক\s*ওড|ক্লাউড\s*কোড|ক্লাউড\s*কোর/gu, 'Claude Code'],
  [/এন্টি\s+গ্রাভিটি|অ্যান্টি\s+গ্র্যাভিটি/gu, 'Antigravity']
];

function collapseSpelledTokens(input) {
  const spelledHints = [];
  const collapsed = String(input || '').replace(SPELLED_LATIN_RE, (full) => {
    const letters = full.replace(/[^A-Za-z]/g, '');
    if (letters.length < 3) return full;
    const titleCase = letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
    spelledHints.push({ raw: full.trim(), collapsed: letters.toUpperCase(), titleCase });
    return titleCase;
  });
  return { text: collapsed, spelledHints };
}

function consonantSkeleton(word) {
  return String(word || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/[aeiouy]/g, '');
}

/**
 * Detects duplicate/fuzzy ASR contact or target repetitions such as "sharmin srmn" or "sarmin srmn",
 * collapsing redundant consonant echoes into a clean grounding hint while flagging read-only UI verification.
 */
function extractFuzzyEntityHints(text) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const entityHints = [];
  const cleanedWords = [];

  for (let i = 0; i < words.length; i++) {
    const cur = words[i];
    const nxt = words[i + 1];
    if (nxt) {
      const cleanCur = cur.replace(/[^A-Za-z]/g, '');
      const cleanNxt = nxt.replace(/[^A-Za-z]/g, '');
      if (cleanCur.length >= 4 && cleanNxt.length >= 3) {
        const skelA = consonantSkeleton(cleanCur);
        const skelB = consonantSkeleton(cleanNxt);
        // e.g. "sharmin" (shrmn) + "srmn" (srmn), or "sarmin" (srmn) + "srmn" (srmn)
        const consonantMatch =
          skelA &&
          skelB &&
          (skelA === skelB || skelA.replace(/h/g, '') === skelB.replace(/h/g, ''));
        if (consonantMatch) {
          const primary = cleanCur.length >= cleanNxt.length ? cleanCur : cleanNxt;
          const canonical = primary.charAt(0).toUpperCase() + primary.slice(1).toLowerCase();
          entityHints.push({
            rawFragment: `${cur} ${nxt}`,
            candidate: canonical,
            skeleton: skelB,
            strategy: 'consonant_echo_collapse_with_readonly_ui_grounding'
          });
          cleanedWords.push(canonical);
          i += 1;
          continue;
        }
      }
    }
    cleanedWords.push(cur);
  }

  return {
    text: cleanedWords.join(' '),
    entityHints
  };
}

/**
 * Stage 1: Intelligent ASR Correction, Spelled/Fuzzy Normalization & Contextual Ellipsis Resolution.
 */
function normalizeAndGroundUtterance(rawTranscript, context = {}) {
  const original = String(rawTranscript || '').normalize('NFKC').trim();
  if (!original) {
    return {
      rawTranscript: '',
      normalizedTranscript: '',
      spelledHints: [],
      entityHints: [],
      ellipsisResolved: false,
      inferredContextNote: '',
      isQuotedLiteral: false
    };
  }

  // Never alter literal dictated content after explicit "type/write ..." prefixes
  const isPureDictation = /^(?:type|write|dictate)\s+|^(?:লিখুন|লিখে দিন)\s+/iu.test(original);
  if (isPureDictation) {
    return {
      rawTranscript: original,
      normalizedTranscript: original,
      spelledHints: [],
      entityHints: [],
      ellipsisResolved: false,
      inferredContextNote: '',
      isQuotedLiteral: true
    };
  }

  // Protect quoted substrings while normalizing surrounding command tokens
  const quotedSegments = [];
  let working = original.replace(/(["'])((?:\\.|(?!\1).)*)\1/g, (m) => {
    const idx = quotedSegments.push(m) - 1;
    return `__DI_QUOTED_${idx}__`;
  });

  for (const [rx, replacement] of ASR_PHRASE_REPAIRS) {
    working = working.replace(rx, replacement);
  }
  if (/হটস্পট/u.test(working) && /(?:মেসেজ|কল|চ্যাট|পাঠা|লিখ|লেখ|message|call|chat|send)/iu.test(working)) {
    working = working.replace(/হটস্পট/gu, 'হোয়াটসঅ্যাপ');
  }

  const spelled = collapseSpelledTokens(working);
  const fuzzy = extractFuzzyEntityHints(spelled.text);
  working = fuzzy.text;

  working = working.replace(/__DI_QUOTED_(\d+)__/g, (_m, idx) => quotedSegments[Number(idx)] || '');

  // Contextual ellipsis resolution ("ওখানে", "ওটাতে", "এটাতে", "there", "in it", "that window")
  let ellipsisResolved = false;
  let inferredContextNote = '';
  const hasDeicticRef = /\b(?:in\s+it|into\s+it|that\s+window|that\s+app|there|same\s+chat)\b|(?:ওখানে|ওটাতে|ওইটাতে|ওই\s+উইন্ডোতে|ওইখানে|সেখানে)/iu.test(working);
  if (hasDeicticRef) {
    const fgTitle = String(context.foregroundWindow?.title || '').trim();
    const lastTurn = Array.isArray(context.recentConversation) && context.recentConversation.length > 0
      ? context.recentConversation[context.recentConversation.length - 1]
      : null;
    if (lastTurn?.user) {
      ellipsisResolved = true;
      inferredContextNote = `Deictic reference resolved against prior turn ("${String(lastTurn.user).slice(0, 90)}")${fgTitle ? ` and foreground window "${fgTitle}"` : ''}.`;
    } else if (fgTitle && !/^DI Dive/i.test(fgTitle)) {
      ellipsisResolved = true;
      inferredContextNote = `Deictic reference grounded to active foreground window "${fgTitle}".`;
    }
  }

  return {
    rawTranscript: original,
    normalizedTranscript: working.trim(),
    spelledHints: spelled.spelledHints,
    entityHints: fuzzy.entityHints,
    ellipsisResolved,
    inferredContextNote,
    isQuotedLiteral: false
  };
}

function classifyClauseToolset(clause) {
  const s = String(clause || '').toLowerCase();
  if (/\b(?:stop|pause|cancel|halt|off|kill\s*switch)\b|(?:বন্ধ\s*কর|থাম|অফ\s*কর|কিল\s*সুইচ)/iu.test(s)) {
    return { domain: 'safety_control', toolset: 'Safety Guard (`desktop_safety`)' };
  }
  if (/\b(?:chrome|tab|url|http|website|web|gmail|youtube|google|search)\b|(?:ক্রোম|ট্যাব|ব্রাউজার|জিমেইল|ওয়েবসাইট|ওয়েবসাইট|ইউটিউব|গুগল)/iu.test(s)) {
    return {
      domain: 'browser_federation',
      toolset: 'Tier-0 Browser Federation (`desktop_browser_handoff` -> `:17380–:17410` `chrome_webmcp`, `chrome_deep_read`, `chrome_batch_actions`, `chrome_open_url`)'
    };
  }
  if (/\b(?:file|folder|directory|path|read\s+file|create\s+folder|find\s+file|drive)\b|(?:ফাইল|ফোল্ডার|ডিরেক্টরি)/iu.test(s)) {
    return {
      domain: 'local_file_ops',
      toolset: 'Local File & Workspace Ops (`/api/fs` / `workspace-ops`)'
    };
  }
  return {
    domain: 'desktop_uia',
    toolset: 'Tier-1 Desktop UI Automation (`desktop_launch_app`, `desktop_focus_window`, `desktop_ui_tree`, `desktop_find_elements`, `desktop_invoke`, `desktop_set_value`, `desktop_click({smooth:true})`, `desktop_batch_actions`)'
  };
}

/**
 * Stage 2: Deep Reasoning & Dynamic Sub-Task Deconstruction.
 * Splits multi-step commands into sequential sub-tasks, maps low-level toolsets,
 * and identifies whether critical parameters are missing before irreversible actions.
 */
function deconstructExecutionPlan(normalizedState, context = {}) {
  const text = String(normalizedState?.normalizedTranscript || normalizedState || '').trim();
  if (!text) {
    return { subTasks: [], requiresClarification: false, clarificationReason: '', primaryDomain: 'none' };
  }

  // Split sequential clauses on compound connectors ("... ওপেন করে ...", "... খুলে ...", "... গিয়ে ...", "... and then ...", "... তারপর ...")
  const rawClauses = text
    .split(/\s*(?:,\s*then\s+|\s+and\s+then\s+|\s+then\s+|(?:তারপর|এরপর)\s+|(?<=(?:ওপেন\s*করে|চালু\s*করে|খুলে|গিয়ে|গিয়ে|ঢুকে))\s+)/iu)
    .map((c) => c.trim())
    .filter(Boolean);

  const clauses = rawClauses.length > 0 ? rawClauses : [text];
  const subTasks = clauses.map((clause, idx) => {
    const mapped = classifyClauseToolset(clause);
    return {
      step: idx + 1,
      goal: clause,
      domain: mapped.domain,
      recommendedToolset: mapped.toolset,
      verification:
        mapped.domain === 'browser_federation'
          ? 'Verify active tab URL/DOM state via `chrome_list_tabs` / `chrome_deep_read`'
          : mapped.domain === 'local_file_ops'
            ? 'Verify path existence and entry count on disk'
            : mapped.domain === 'safety_control'
              ? 'Confirm `paused=true` / `killSwitchLatched=true`'
              : 'Verify foreground window & UIA element value/result (`desktop_ui_tree` / `desktop_find_elements`)'
    };
  });

  // Missing-parameter safety check for irreversible outbound messaging without target/content
  const asksToSendOutbound =
    /\b(?:send\s+(?:an?\s+)?(?:email|mail|message|whatsapp))\b|(?:মেসেজ\s+পাঠা(?:ও|ন|তে)|ইমেইল\s+পাঠা(?:ও|ন|তে))/iu.test(text);
  const hasExplicitRecipientOrContext =
    /@|\bto\s+[A-Za-z0-9_.-]+|(?:কে|আইডিতে|নম্বরে)\s+\S+/iu.test(text) ||
    Boolean(normalizedState?.ellipsisResolved) ||
    (normalizedState?.entityHints?.length || 0) > 0;
  const requiresClarification = Boolean(asksToSendOutbound && !hasExplicitRecipientOrContext);

  return {
    subTasks,
    primaryDomain: subTasks[0]?.domain || 'desktop_uia',
    requiresClarification,
    clarificationReason: requiresClarification
      ? 'Outbound message requested without an identifiable recipient; ask the user precisely once after read-only context inspection.'
      : ''
  };
}

/**
 * Stage 3: Internal High-Precision Prompt & Tool-Chain Generation.
 * Produces the Core Autonomous Orchestrator prompt for both Single-Pass Multimodal Audio and Normalized Text turns.
 */
function compileOrchestratorPrompt({
  mode = 'text',
  clipPath = null,
  preTranscript = '',
  normalizedState = null,
  plan = null,
  liveDesktopCtx = '',
  isExplicit = true,
  deadline = null
} = {}) {
  const isAudio = mode === 'audio' && Boolean(clipPath);
  const cleanPreTranscript = String(preTranscript || '').trim();
  const normalizedClipPath = clipPath ? String(clipPath).replace(/\\/g, '/') : '';
  const norm =
    normalizedState ||
    (cleanPreTranscript
      ? normalizeAndGroundUtterance(cleanPreTranscript)
      : { rawTranscript: '', normalizedTranscript: '', spelledHints: [], entityHints: [], inferredContextNote: '' });
  const normalizedText = String(norm.normalizedTranscript ?? norm.normalized ?? cleanPreTranscript).trim();
  const resolvedPlan = plan || deconstructExecutionPlan(norm);
  const freshness = deadline || createCommandDeadline();

  const groundingLines = [];
  if (norm.spelledHints?.length) {
    groundingLines.push(
      'Spelled-Identifier Grounding: ' +
        norm.spelledHints.map((h) => `"${h.raw}" -> "${h.titleCase}" (${h.collapsed})`).join(', ')
    );
  }
  if (norm.entityHints?.length) {
    groundingLines.push(
      'Fuzzy Contact/Entity Hints (verify read-only in target UI): ' +
        norm.entityHints.map((h) => `"${h.rawFragment}" -> candidate "${h.candidate}"`).join(', ')
    );
  }
  if (norm.inferredContextNote) {
    groundingLines.push(`Contextual Ellipsis Resolution: ${norm.inferredContextNote}`);
  }
  if (resolvedPlan.requiresClarification) {
    groundingLines.push(`Critical Ambiguity Check: ${resolvedPlan.clarificationReason}`);
  }

  const planBlock =
    (!isAudio || Boolean(cleanPreTranscript)) && resolvedPlan.subTasks?.length
      ? 'Generated Sub-Task Execution Plan:\n' +
        resolvedPlan.subTasks
          .map((st) => `  Step ${st.step} [${st.domain}]: "${st.goal}" -> ${st.recommendedToolset} | Verify: ${st.verification}`)
          .join('\n')
      : '';

  const audioStep1 = cleanPreTranscript
    ? `1. INTELLIGENT AUDIO & ASR NORMALIZATION: Pre-Transcribed User Speech: "${cleanPreTranscript}" (Normalized: "${normalizedText}", Backup audio: "${normalizedClipPath}"). Execute immediately on Turn 1 using the pre-transcribed speech WITHOUT calling read_file(audio) unless a proper noun, spelled letters, or word looks uncertain! Mentally normalize phonetic mishearings (e.g. Bengali "হটস্পট" + messaging = WhatsApp \`whatsapp:\`, "কোডেক" = Codex, "ক্লড" = Claude), collapse spelled letters (e.g. S-A-R-M-I-N -> Sarmin/Sharmin) and fuzzy contact echoes (e.g. "sharmin srmn" -> match real WhatsApp contact read-only), and complete elliptical follow-ups from Live PC Context & Recent HUD Conversation.`
    : `1. INTELLIGENT AUDIO & ASR NORMALIZATION: Immediately call \`read_file(Path="${normalizedClipPath}")\` to hear the user's exact Bengali/English/Banglish speech directly. Mentally normalize phonetic mishearings (e.g. Bengali "হটস্পট" + messaging = WhatsApp \`whatsapp:\`, "কোডেক" = Codex, "ক্লড" = Claude), collapse spelled letters (e.g. S-A-R-M-I-N -> Sarmin/Sharmin) and fuzzy contact echoes (e.g. "sharmin srmn" -> match real WhatsApp contact read-only), and complete elliptical follow-ups from Live PC Context & Recent HUD Conversation.`;

  const lines = [
    isAudio
      ? '[DI Dive Core Autonomous Orchestrator — Single-Pass Multimodal Voice-to-Action]'
      : '[DI Dive Core Autonomous Orchestrator — Zero-Touch Reasoning & Execution Protocol]',
    'Role: You are the Core Autonomous Orchestrator and Reasoning Engine for DI Dive. Transform raw or fragmented voice/text inputs into verified, zero-touch desktop & browser execution.',
    isAudio
      ? audioStep1 +
        (isExplicit
          ? ' Explicit HUD Mic press: no wake word required.'
          : ' Hands-free ambient mode is active: ONLY execute if addressed to "DI Dive" / "ডি ডাইভ" / "ডি ড্রাইভ" or an emergency stop; otherwise take ZERO actions and reply `[IGNORED_AMBIENT]`.')
      : '1. INTELLIGENT ASR NORMALIZATION & CONTEXT GROUNDING: Resolve phonetic mishearings, spelled identifiers, fuzzy contact names (e.g. matching "sharmin srmn" against real visible contacts read-only), and elliptical references using Live PC Context & Recent HUD Conversation. Execute ONLY what the user requested (zero unrelated apps/tabs).',
    '2. STRICT SAFETY, FRESHNESS & HARD KILL-SWITCH INVARIANTS: ' +
      `FRESHNESS GATE: IssuedAt=${freshness.issuedAtIso}, StartDeadline=${freshness.expiresAtIso} (${Math.round(freshness.ttlMs / 1000)}s TTL) — if the current clock is past StartDeadline before you begin acting, ABORT IMMEDIATELY without touching any browser or desktop window and reply "Expired." ` +
      'If the user asks to stop / off / pause / cancel / বন্ধ করো / বন্ধ করেন / থামো / অফ করো, immediately call `desktop_safety({action:"kill", reason:"voice_stop"})`, call NO other tool, and reply ' +
      (isAudio ? '`[Heard: <spoken stop phrase>]\\nStopped.`' : '`Stopped.`') +
      ' If ANY tool output contains `[HARD KILL SWITCH OFF]`, `PAUSED`, or `[Sensitive Window Auto-Pause]`, HALT IMMEDIATELY and report the exact blocking state.',
    '3. DYNAMIC PLANNING & TOOL-CHAIN MAPPING (ZERO MANUAL RUN): Deconstruct compound requests into sequential sub-tasks and execute them autonomously without asking the user to click Run:\n' +
      '   - Browser tasks -> Tier-0 Chrome Federation (`desktop_browser_handoff({action:"call", toolName:"chrome_*", arguments:{...}})` across `:17380–:17410`; prefer `chrome_webmcp`, `chrome_deep_read`, `chrome_batch_actions`).\n' +
      '   - Native Windows apps -> Tier-1 UI Automation (`desktop_batch_actions`, `desktop_launch_app`, `desktop_focus_window`, `desktop_ui_tree`, `desktop_find_elements`, `desktop_invoke`, `desktop_set_value`, `desktop_click({smooth:true})`). SPEED RULE: Chain multi-step workflows (e.g. `launch -> wait -> click({usePreviousRef:true, smooth:true}) -> wait -> clipboard({clipboardAction:"set"}) -> hotkey({keys:"Ctrl+V"})`) inside ONE single `desktop_batch_actions` call instead of 5+ slow turns! Move the real mouse smoothly (`smooth:true`) to visible targets. If `sparseUia=true`, escalate cleanly to Chrome CDP or `desktop_screenshot({backgroundCapture:true, annotateSom:true})`.\n' +
      '   - Files/folders -> Direct local path / workspace operations.\n' +
      '   - Do NOT read SKILL.md or schema JSONs unless a tool call fails. Ask precisely ONE short clarification question ONLY if a critical irreversible parameter (such as an ambiguous message recipient or unspecified live send) cannot be grounded safely.',
    '4. CLOSED-LOOP VERIFICATION & CONCISE REPLY: Verify every significant action against updated UI/DOM/file state (e.g. UIA `CalculatorResults`, typed field value, or active browser tab) before claiming success; retry once gracefully if focus/UI lagged. ' +
      (isAudio
        ? 'Format line 1 of your final output as `[Heard: <exact verbatim transcript>]` and line 2 as 1–2 concise natural sentences in the user\'s spoken language (Bengali for Bengali/Banglish, English for English).'
        : 'Reply in 1–2 concise natural sentences in the exact language of the user prompt (Bengali for Bengali/Banglish, English for English).'),
    groundingLines.length ? '\nOrchestrator Pre-Analysis:\n' + groundingLines.map((l) => `- ${l}`).join('\n') : '',
    planBlock ? '\n' + planBlock : '',
    liveDesktopCtx || ''
  ];

  if (!isAudio) {
    if (norm.rawTranscript && norm.rawTranscript !== norm.normalizedTranscript) {
      lines.push('', `Raw user transcript: ${norm.rawTranscript}`);
    }
    lines.push('', `Normalized user command: ${norm.normalizedTranscript}`);
  }

  return lines.filter(Boolean).join('\n');
}

function inspectToolOutputForSafetyStop(output) {
  const str = typeof output === 'string' ? output : JSON.stringify(output || '');
  if (!STOP_SIGNAL_RE.test(str)) {
    return { halted: false, reason: '' };
  }
  const match = str.match(STOP_SIGNAL_RE);
  return {
    halted: true,
    reason: match ? match[0] : 'Safety stop signal detected'
  };
}

module.exports = {
  DEFAULT_COMMAND_TTL_MS,
  createCommandDeadline,
  isCommandExpired,
  resolveCommandDeadline,
  normalizeAndGroundUtterance,
  deconstructExecutionPlan,
  compileOrchestratorPrompt,
  inspectToolOutputForSafetyStop,
  collapseSpelledTokens,
  extractFuzzyEntityHints
};

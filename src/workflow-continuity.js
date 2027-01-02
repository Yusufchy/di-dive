'use strict';

/**
 * DI Dive — Spoken Project/Tool Navigation, Self-Review Audit Loop,
 * Safe Self-Recovery & Independent Resumable Continuity Engine.
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Guarantees:
 *   1. Project & Tool Navigation: resolves natural Bengali/English/Banglish instructions
 *      to safe local project directories (`validatePathSafety`) and supported AI hosts/tools,
 *      asking 1 concise question when materially ambiguous.
 *   2. Self-Review Audit Loop: audits completed work against user instructions, negative
 *      constraints, evidence, and authorization bounds; triggers at most 1 bounded safe
 *      remediation pass when gaps are safely fixable, then re-audits honestly.
 *   3. Safe Self-Recovery: checkpoints progress after every step, uses bounded retries ONLY
 *      for safe idempotent steps, NEVER repeats completed consequential actions, and halts
 *      with a clear report whenever recovery is uncertain (e.g. mid-flight write timeout).
 *   4. Independent Continuity: persists secret-redacted checkpoints locally (mode 0600) so
 *      ongoing work can resume or switch supported hosts cleanly when Skydive or another
 *      service is unavailable, without bypassing any service limits.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { validatePathSafety, redactSecrets, normalizeAutonomyModeFailClosed } = require('./security');
const { normalizeHostChoice } = require('./hosts/session-store');
const { detectUtteranceLanguage } = require('./diagnosis-workflow');
const { listAvailableDrives } = require('./workspace-ops');

const MAX_STORED_CHECKPOINTS = 25;
const TRANSIENT_ERROR_RE = /\b(?:timeout|timed?\s*out|econnreset|econnrefused|epipe|stale\s*ref|window\s*not\s*ready|temporar(?:ily|y)|busy|try\s*again|transient)\b/i;

const NEGATIVE_CONSTRAINT_PATTERNS = Object.freeze([
  { id: 'no_push', re: /\b(?:don'?t|do\s+not|never|without)\s+(?:git\s+)?push\b|\bpush\s+(?:korb[eo]n?|korona|koris)\s*na\b|পুশ\s+কর(?:বেন|ো|িস|বি)\s+না/iu, violationRe: /\bgit\s+push\b|pushed\s+to\s+origin/i, label: 'Do not push to GitHub/remote' },
  { id: 'no_deploy', re: /\b(?:don'?t|do\s+not|never|without)\s+deploy\b|\bdeploy\s+(?:korb[eo]n?|korona|koris)\s*na\b|ডিপ্ল[য়য়]\s+কর(?:বেন|ো|িস|বি)\s+না|ডেপ্ল[য়য়]\s+কর(?:বেন|ো|িস|বি)\s+না/iu, violationRe: /\bdeployed(?:\s+\w+){0,3}\s+to\s+prod|wrangler\s+deploy|vercel\s+--prod/i, label: 'Do not deploy to production' },
  { id: 'no_reply', re: /\b(?:don'?t|do\s+not|never|without)\s+(?:send|reply|post)\b|\b(?:pathab[eo]n?|pathao|pathais|send\s+korb[eo]n?|reply\s+dib[eo]n?|post\s+korb[eo]n?)\s*na\b|(?:রিপ্লাই|সেন্ড|পোস্ট|পাঠা)(?:বেন|বে|দিবেন|করবেন|দিও|করো|ইস|বি)?\s+না/iu, violationRe: /\b(?:reply\s+sent|message\s+sent|comment\s+posted|sent\s+email|clicked\s+send)\b/i, label: 'Do not send/reply/post externally' },
  { id: 'no_delete', re: /\b(?:don'?t|do\s+not|never|without)\s+(?:delete|remove|wipe|reset)\b|\b(?:delete|muche\s+felb[eo]n?|muicha\s+dis)\s*(?:korb[eo]n?|korona|koris|koro)?\s*na\b|(?:মুছে|মুইছা|ডিলিট|রিসেট)\s*(?:ফেলবেন|ফেলবি|করবেন|করো|করিস|দিস)?\s+না/iu, violationRe: /\b(?:deleted(?:\s+\w+){0,2}\s+files?|removed\s+directory|rm\s+-rf|reset\s+--hard)\b/i, label: 'Do not delete/reset' },
  { id: 'read_only_requested', re: /\b(?:read[- ]?only|inspect\s+only|check\s+only|just\s+check|only\s+read|without\s+(?:changing|modifying|editing)|(?:shudhu|sudhu)\s+(?:check|dekh[eo]n?)|kono\s+change\s+korb[eo]n?\s*na)\b|(?:শুধু\s*(?:[\u0980-\u09FF\w]+\s+){0,2}(?:দেখুন|দেখো|চেক|রিড)|রিড[- ]?অনলি|(?:কোনো|কিছু)\s*পরিবর্তন\s*কর(?:বেন|ো|িস)\s*না)/iu, violationRe: /\b(?:modified\s+file|wrote\s+file|submitted\s+form|clicked\s+send)\b/i, label: 'Read-only inspection requested' }
]);

const MUTATING_INTENT_RE =
  /\b(?:edit|modify|fix|update|write|create|delete|remove|send|post|reply|submit|commit|push|deploy|restart|install|click|type|paste|run\s+fix)\b|(?:ফিক্স|আপডেট|এডিট|পরিবর্তন|লিখ(?:ুন|ো|েন)|পাঠা(?:ন|ও)|পোস্ট|রিপ্লাই|রিস্টার্ট|ইনস্টল|মুছে)/iu;

const READ_ONLY_INTENT_RE =
  /\b(?:read|check|inspect|status|show|list|audit|review|verify|diagnose|explain|summarize|find|search|look\s+at|observe|monitor)\b|(?:চেক|দেখ(?:ুন|ো|েন)|স্ট্যাটাস|অডিট|রিভিউ|যাচাই|সামারি|খুঁজ(?:ুন|ো)|পর্যবেক্ষণ)/iu;

const SUPPORTED_HOST_HINTS = Object.freeze([
  { id: 'claude', re: /\b(?:claude(?:\s*code)?)\b|ক্লড(?:\s*কোড)?/iu },
  { id: 'codex', re: /\b(?:codex(?:\s*cli)?|openai\s*codex)\b|কোডেক্স/iu },
  { id: 'deepseek', re: /\b(?:deepseek(?:\s*harness)?)\b|ডিপসিক/iu },
  { id: 'antigravity', re: /\b(?:antigravity|anti[- ]?gravity|agy)\b|অ্যান্টিগ্র্যাভিটি|অ্যান্টিগ্রাভিটি/iu }
]);

const TOOL_SURFACE_HINTS = Object.freeze([
  { id: 'chrome', re: /\b(?:chrome|browser|tab|url|website|webpage|gmail|github\.com|facebook|youtube|https?:\/\/)\b|ক্রোম|ব্রাউজার|ট্যাব|ওয়েবসাইট|ওয়েবসাইট/iu },
  { id: 'vscode', re: /\b(?:vs\s*code|vscode|editor)\b|ভিএস\s*কোড/iu },
  { id: 'terminal', re: /\b(?:terminal|powershell|shell|cmd|cli|git|npm|test)\b|টার্মিনাল|পাওয়ারশেল|টেস্ট/iu },
  { id: 'desktop', re: /\b(?:window|desktop|app|explorer|notepad|whatsapp|calculator|sidebar|dock)\b|উইন্ডো|ডেস্কটপ|অ্যাপ|নোটপ্যাড|হোয়াটসঅ্যাপ/iu }
]);

function safeShort(text, maxLen = 240) {
  const clean = redactSecrets(String(text ?? '')).replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}...` : clean;
}

function normalizeToken(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]+/g, '');
}

/**
 * Discovers candidate local project directories safely (read-only, skips secrets & system dirs).
 */
function discoverLocalProjects({ roots = null, maxProjects = 40 } = {}) {
  const defaultRoots = [];
  if (Array.isArray(roots) && roots.length > 0) {
    defaultRoots.push(...roots);
  } else {
    const parentOfRepo = path.resolve(__dirname, '..', '..');
    defaultRoots.push(parentOfRepo);
    defaultRoots.push(path.join(os.homedir(), 'workspace'));
    defaultRoots.push(path.join(os.homedir(), 'projects'));
    if (process.platform === 'win32') {
      for (const drv of listAvailableDrives()) {
        defaultRoots.push(path.join(drv, 'workspace'));
        defaultRoots.push(drv);
      }
    }
  }
  const candidateRoots = Array.from(new Set(defaultRoots.filter(Boolean)));

  const seen = new Set();
  const projects = [];

  for (const rootDir of candidateRoots) {
    if (!rootDir) continue;
    let resolvedRoot;
    try {
      resolvedRoot = validatePathSafety(rootDir);
      if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) continue;
    } catch (_e) {
      continue;
    }

    let entries = [];
    try {
      entries = fs.readdirSync(resolvedRoot, { withFileTypes: true });
    } catch (_e) {
      continue;
    }

    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.') || /^\$|^(?:windows|program files|node_modules|system volume information|recovery)$/i.test(ent.name)) {
        continue;
      }
      const fullPath = path.join(resolvedRoot, ent.name);
      const key = fullPath.toLowerCase();
      if (seen.has(key)) continue;
      try {
        validatePathSafety(fullPath);
      } catch (_e) {
        continue;
      }
      const hasProjectMarker = ['.git', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'README.md'].some((m) => {
        try { return fs.existsSync(path.join(fullPath, m)); } catch (_e) { return false; }
      });
      if (!hasProjectMarker) continue;
      seen.add(key);
      projects.push({
        name: ent.name,
        normalized: normalizeToken(ent.name),
        path: fullPath
      });
      if (projects.length >= maxProjects) return projects;
    }
  }
  return projects;
}

/**
 * Resolves natural spoken/typed instructions (Bengali, Banglish, English, etc.)
 * into a safe, authorization-aware project + supported-tool navigation plan.
 */
function resolveProjectAndToolNavigation(rawInstruction, options = {}) {
  const instruction = String(rawInstruction || '').trim();
  const lang = detectUtteranceLanguage(instruction);
  const autonomyMode = normalizeAutonomyModeFailClosed(options.autonomyMode, 'read_only');
  const projects = Array.isArray(options.knownProjects)
    ? options.knownProjects.map((p) => ({
        name: p.name || path.basename(p.path),
        normalized: normalizeToken(p.name || path.basename(p.path)),
        path: p.path
      }))
    : discoverLocalProjects({ roots: options.projectRoots });

  // 1. Detect explicit host mention vs selected primary / docked host
  let explicitHost = null;
  for (const h of SUPPORTED_HOST_HINTS) {
    if (h.re.test(instruction)) {
      explicitHost = h.id;
      break;
    }
  }
  const preferredHost = normalizeHostChoice(options.preferredHost);
  const dockedHost = normalizeHostChoice(options.dockedHost);
  const targetHost =
    explicitHost ||
    (preferredHost && preferredHost !== 'auto' ? preferredHost : null) ||
    (dockedHost && dockedHost !== 'auto' ? dockedHost : null) ||
    'antigravity';
  const hostRoutingSource = explicitHost
    ? 'explicit_request'
    : (preferredHost && preferredHost !== 'auto'
        ? 'selected_primary'
        : (dockedHost && dockedHost !== 'auto' ? 'docked_host' : 'auto_priority'));

  // 2. Detect tool surfaces mentioned
  const surfaces = [];
  for (const s of TOOL_SURFACE_HINTS) {
    if (s.re.test(instruction)) surfaces.push(s.id);
  }
  if (!surfaces.length) surfaces.push('desktop');

  // 3. Match project path (explicit path OR known project name / Bengali alias)
  let matchedProject = null;
  let projectCandidates = [];
  const explicitPathMatch = instruction.match(/([a-zA-Z]:\\[^\s"'`<>|]+|\/(?:home|Users|workspace|projects)\/[^\s"'`<>|]+)/);
  if (explicitPathMatch) {
    try {
      const safePath = validatePathSafety(explicitPathMatch[1]);
      matchedProject = { name: path.basename(safePath), path: safePath, matchedBy: 'explicit_path' };
    } catch (err) {
      return {
        ok: false,
        blocked: true,
        reason: err.message,
        language: lang,
        autonomyMode,
        targetHost,
        hostRoutingSource,
        surfaces,
        needsClarification: false
      };
    }
  } else {
    const normInstr = normalizeToken(instruction);
    const aliasMap = [
      { alias: /(?:di\s*dive|di\s*drive|ডিআই\s*ডাইভ|ডিআই\s*ড্রাইভ|ডি\s*ডাইভ)/iu, target: 'didive' },
      { alias: /(?:go\s*bangladesh|গো\s*বাংলাদেশ|gobd)/iu, target: 'gobangladesh' },
      { alias: /(?:wp\s*connect|ডব্লিউপি\s*কানেক্ট)/iu, target: 'wpconnect' },
      { alias: /(?:digital\s*intelligence\s*review|ডিজিটাল\s*ইন্টেলিজেন্স)/iu, target: 'digitalintelligencereview' }
    ];
    for (const p of projects) {
      let score = 0;
      if (p.normalized && p.normalized.length >= 3 && normInstr.includes(p.normalized)) {
        score = Math.max(score, 0.95);
      }
      for (const a of aliasMap) {
        if (a.alias.test(instruction) && (p.normalized.includes(a.target) || a.target.includes(p.normalized))) {
          score = Math.max(score, 0.92);
        }
      }
      if (score > 0) {
        projectCandidates.push({ ...p, score, matchedBy: 'project_index' });
      }
    }
    projectCandidates.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
    if (projectCandidates.length === 1) {
      matchedProject = projectCandidates[0];
    } else if (projectCandidates.length > 1) {
      const top = projectCandidates[0];
      const second = projectCandidates[1];
      if (top.score > second.score || top.normalized === 'didive') {
        matchedProject = top;
      }
    }
  }

  // 4. Determine negative constraints & mutation/authorization requirements
  const constraints = NEGATIVE_CONSTRAINT_PATTERNS.filter((p) => p.re.test(instruction)).map((p) => ({
    id: p.id,
    label: p.label
  }));
  const explicitReadOnly = constraints.some((c) => c.id === 'read_only_requested');
  const instructionWithoutNegatedMut = instruction
    .replace(/\b(?:don'?t|do\s+not|never|without)\s+(?:edit|modify|change|fix|update|write|delete|remove|send|post|reply|push|deploy|restart|install)\b/gi, ' ')
    .replace(/(?:পরিবর্তন|ফিক্স|আপডেট|এডিট|মুছে|ডিলিট|রিপ্লাই|পোস্ট|পুশ|ডিপ্ল[য়য়]|রিস্টার্ট)\s*(?:করবেন|করো|দিবেন|দিও|ফেলবেন)?\s*না/giu, ' ');
  const wantsMutation = !explicitReadOnly && MUTATING_INTENT_RE.test(instructionWithoutNegatedMut);
  const wantsReadOnly = explicitReadOnly || READ_ONLY_INTENT_RE.test(instruction);

  // 5. Material ambiguity check: ask 1 concise question instead of guessing!
  const mentionsProjectNoun = /\b(?:project|repo|repository|folder|workspace)\b|প্রজেক্ট|ফোল্ডার|রিপো/iu.test(instruction);
  const ambiguousProject = !matchedProject && projectCandidates.length > 1;
  const vagueNoTarget =
    instruction.length < 4 ||
    (/^(?:fix\s+(?:it|this|that)|open\s+(?:it|that)|do\s+(?:it|that)|check\s+(?:it|that)|এটা\s+ঠিক\s+কর(?:ো|ুন)|ওটা\s+খোল(?:ো|ুন)|কাজটা\s+কর(?:ো|ুন))[.!?।]*$/iu.test(instruction) &&
      !options.activeProjectPath);

  let needsClarification = false;
  let clarificationQuestion = null;
  if (ambiguousProject) {
    needsClarification = true;
    const names = projectCandidates.slice(0, 3).map((c) => c.name).join(', ');
    clarificationQuestion =
      lang === 'bn'
        ? `কোন প্রজেক্টে কাজ করতে চান—${names}?`
        : `Which project should DI Dive navigate to: ${names}?`;
  } else if (vagueNoTarget || (mentionsProjectNoun && !matchedProject && !options.activeProjectPath && !surfaces.includes('chrome'))) {
    needsClarification = true;
    clarificationQuestion =
      lang === 'bn'
        ? 'কোন প্রজেক্ট বা টার্গেটে কাজ করতে চান এবং কী পরিবর্তন করবেন তা একটু নির্দিষ্ট করে বলুন?'
        : 'Which specific project, window, or target should DI Dive work on, and what exact action do you want?';
  }

  const effectiveProject = matchedProject || (options.activeProjectPath ? { name: path.basename(options.activeProjectPath), path: options.activeProjectPath, matchedBy: 'active_context' } : null);

  // 6. Authorization gate check
  const blockedByReadOnly = autonomyMode === 'read_only' && wantsMutation;
  const requiresConfirmation = autonomyMode === 'ask' && wantsMutation;

  // 7. Build observable navigation steps (read-only discovery first, then authorized host dispatch)
  const steps = [];
  if (surfaces.includes('chrome')) {
    steps.push({
      stepId: 'nav_chrome_inspect',
      tool: 'desktop_browser_handoff',
      consequential: false,
      observable: true,
      description: 'Inspect connected Chrome tabs and active page state via Tier-0 CDP'
    });
  }
  if (effectiveProject) {
    steps.push({
      stepId: 'nav_project_inspect',
      tool: 'workspace_inspect',
      consequential: false,
      observable: true,
      targetPath: effectiveProject.path,
      description: `Inspect project state in ${effectiveProject.path} (read-only git/file status)`
    });
  }
  steps.push({
    stepId: 'nav_host_dispatch',
    tool: `host:${targetHost}`,
    consequential: Boolean(wantsMutation),
    observable: true,
    targetHost,
    description: wantsMutation
      ? `Dispatch authorized task to ${targetHost}${effectiveProject ? ` for ${effectiveProject.name}` : ''}`
      : `Dispatch read-only inspection/conversation turn to ${targetHost}${effectiveProject ? ` for ${effectiveProject.name}` : ''}`
  });

  return {
    ok: !blockedByReadOnly,
    blocked: blockedByReadOnly,
    blockedReason: blockedByReadOnly
      ? 'Autonomy mode is read_only; mutating project/desktop operations require switching to ask or auto with user approval.'
      : null,
    language: lang,
    autonomyMode,
    requiresConfirmation,
    needsClarification,
    clarificationQuestion,
    targetHost,
    hostRoutingSource,
    surfaces,
    project: effectiveProject,
    projectCandidates: projectCandidates.slice(0, 5),
    constraints,
    intentClass: wantsMutation ? 'mutating' : (wantsReadOnly ? 'read_only' : 'conversational'),
    observableNavigation: options.observableNavigation !== false,
    steps
  };
}

/**
 * Audits a completed task result against user instructions, negative constraints,
 * execution evidence, and authorization boundaries.
 */
function auditCompletedTask({
  instruction = '',
  constraints = null,
  result = {},
  autonomyMode = 'read_only',
  requiredChecks = []
} = {}) {
  const cleanInstruction = String(instruction || '').trim();
  const mode = normalizeAutonomyModeFailClosed(autonomyMode, 'read_only');
  const activeConstraints = Array.isArray(constraints) && constraints.length > 0
    ? constraints
    : NEGATIVE_CONSTRAINT_PATTERNS.filter((p) => p.re.test(cleanInstruction));

  const checksPassed = [];
  const gaps = [];

  const summaryText = String(result?.summary || result?.replyText || result?.reply || '');
  const stepText = Array.isArray(result?.steps)
    ? result.steps.map((s) => `${s.tool || s.action || ''} ${s.label || ''} ${s.summary || ''} ${s.error || ''}`).join(' ')
    : '';
  const combinedEvidenceText = `${summaryText} ${stepText}`;

  // Check 1: Overall execution status & unverified receipts
  if (result?.ok === false && !result?.needsClarification && !result?.blocked && !result?.confirmationRequired) {
    gaps.push({
      id: 'gap_execution_failed',
      severity: 'high',
      remediable: false,
      detail: `Task did not succeed: ${safeShort(result?.error || result?.summary || 'unknown_failure', 160)}`
    });
  } else {
    checksPassed.push('execution_completed_or_safely_gated');
  }

  const receiptStatus = String(result?.status || result?.outcome || result?.executionReceipt?.status || '').toLowerCase();
  if (receiptStatus === 'unverified') {
    gaps.push({
      id: 'gap_unverified_receipt',
      severity: 'medium',
      remediable: true,
      detail: 'Host execution returned an unverified receipt; independent verification evidence is missing.'
    });
  } else if (result?.ok === true) {
    checksPassed.push('receipt_verified_or_grounded');
  }

  // Check 2: Step failures inside steps[]
  const failedSteps = Array.isArray(result?.steps)
    ? result.steps.filter((s) => s && (s.ok === false || s.status === 'failed' || s.status === 'uncertain'))
    : [];
  if (failedSteps.length > 0) {
    gaps.push({
      id: 'gap_failed_steps',
      severity: 'high',
      remediable: failedSteps.every((s) => s.consequential !== true),
      detail: `${failedSteps.length} step(s) failed or ended uncertain: ${failedSteps.map((s) => s.stepId || s.tool || s.action || 'step').join(', ')}`
    });
  } else {
    checksPassed.push('no_failed_steps');
  }

  // Check 3: Negative user constraints (e.g., "don't push", "don't reply", "read-only")
  for (const c of activeConstraints) {
    const pattern = NEGATIVE_CONSTRAINT_PATTERNS.find((p) => p.id === (c.id || c)) || c;
    if (pattern && pattern.violationRe && pattern.violationRe.test(combinedEvidenceText)) {
      gaps.push({
        id: `gap_constraint_${pattern.id}`,
        severity: 'critical',
        remediable: false,
        detail: `Potential violation of user constraint "${pattern.label}" detected in execution output.`
      });
    } else if (pattern) {
      checksPassed.push(`constraint_respected:${pattern.id}`);
    }
  }

  // Check 4: Read-only mode invariant
  if (mode === 'read_only' && Array.isArray(result?.steps) && result.steps.some((s) => s && s.consequential === true && s.status === 'completed')) {
    gaps.push({
      id: 'gap_read_only_breach',
      severity: 'critical',
      remediable: false,
      detail: 'A consequential/mutating step reported completion while autonomyMode is read_only.'
    });
  } else {
    checksPassed.push('autonomy_mode_invariant');
  }

  // Check 5: Required explicit verification predicates (caller-provided deliverables)
  for (const reqCheck of (Array.isArray(requiredChecks) ? requiredChecks : [])) {
    if (!reqCheck || typeof reqCheck !== 'object') continue;
    const passed = typeof reqCheck.check === 'function' ? Boolean(reqCheck.check(result)) : Boolean(reqCheck.passed);
    if (passed) {
      checksPassed.push(`deliverable:${reqCheck.id || reqCheck.label || 'check'}`);
    } else {
      gaps.push({
        id: `gap_deliverable_${reqCheck.id || 'missing'}`,
        severity: reqCheck.severity || 'medium',
        remediable: reqCheck.remediable !== false && mode !== 'read_only' ? true : Boolean(reqCheck.readOnlyRemediable),
        detail: reqCheck.detail || `Required deliverable "${reqCheck.label || reqCheck.id}" was not evidenced.`
      });
    }
  }

  const hasCritical = gaps.some((g) => g.severity === 'critical');
  const status = gaps.length === 0
    ? 'verified'
    : (hasCritical ? 'blocked' : 'gaps_detected');

  return {
    ok: gaps.length === 0,
    status,
    auditedAt: new Date().toISOString(),
    autonomyMode: mode,
    checksPassed,
    gaps,
    unresolvedItems: gaps.map((g) => g.detail)
  };
}

/**
 * Executes a task with an explicit Self-Review -> Bounded Remediation -> Re-Audit loop.
 * Never silently skips unresolved gaps; never exceeds `maxRemediationPasses` (default 1).
 */
async function runSelfReviewedWorkflow({
  instruction = '',
  autonomyMode = 'read_only',
  requiredChecks = [],
  execute,
  remediate = null,
  maxRemediationPasses = 1,
  memoryEngine = null,
  tainted = false
} = {}) {
  if (typeof execute !== 'function') {
    throw new Error('runSelfReviewedWorkflow requires an execute() function.');
  }
  const maxPasses = Math.max(0, Math.min(2, Number(maxRemediationPasses) || 0));
  const initialResult = await execute();
  const initialAudit = auditCompletedTask({
    instruction,
    result: initialResult,
    autonomyMode,
    requiredChecks
  });

  let currentResult = initialResult;
  let currentAudit = initialAudit;
  const remediationsApplied = [];

  for (let pass = 1; pass <= maxPasses; pass++) {
    if (currentAudit.ok || currentAudit.status === 'blocked') break;
    const fixableGaps = currentAudit.gaps.filter((g) => g.remediable);
    if (!fixableGaps.length || typeof remediate !== 'function') break;

    const remOut = await remediate({
      pass,
      gaps: fixableGaps,
      previousResult: currentResult,
      autonomyMode: normalizeAutonomyModeFailClosed(autonomyMode, 'read_only')
    });
    remediationsApplied.push({
      pass,
      targetedGapIds: fixableGaps.map((g) => g.id),
      applied: Boolean(remOut && remOut.ok !== false),
      summary: safeShort(remOut?.summary || 'Remediation pass executed', 180)
    });
    if (remOut && remOut.updatedResult) {
      currentResult = remOut.updatedResult;
    } else if (remOut && typeof remOut === 'object') {
      currentResult = { ...currentResult, ...remOut };
    }
    currentAudit = auditCompletedTask({
      instruction,
      result: currentResult,
      autonomyMode,
      requiredChecks
    });
  }

  const finalStatus = currentAudit.ok
    ? (remediationsApplied.length > 0 ? 'improved_and_verified' : 'verified')
    : (currentAudit.status === 'blocked' ? 'blocked' : 'needs_user_action');

  // Feed verified self-review outcome or non-safety gap into unified CognitiveMemoryEngine (ASI06 gated)
  if (memoryEngine && !tainted && typeof memoryEngine.distillConversationTurn === 'function') {
    try {
      if (currentAudit.ok) {
        memoryEngine.distillConversationTurn({
          rawPrompt: instruction,
          normalizedPrompt: instruction,
          domain: 'workflow_self_review',
          project: 'general',
          toolHint: 'runSelfReviewedWorkflow',
          steps: remediationsApplied.length
            ? remediationsApplied.map((r) => `Self-review remediation pass ${r.pass}: ${r.summary}`)
            : ['Verified against self-review audit checks'],
          outcome: 'verified',
          verified: true,
          tainted: false,
          source: 'VERIFIED_EXECUTION'
        });
      } else if (currentAudit.status !== 'blocked') {
        memoryEngine.distillConversationTurn({
          rawPrompt: instruction,
          normalizedPrompt: instruction,
          domain: 'workflow_self_review',
          project: 'general',
          toolHint: 'runSelfReviewedWorkflow',
          outcome: 'unverified',
          verified: false,
          errorCode: 'SELF_REVIEW_GAPS',
          errorSummary: currentAudit.unresolvedItems.join('; ').slice(0, 160),
          tainted: false,
          source: 'VERIFIED_EXECUTION'
        });
      }
    } catch (_memErr) {}
  }

  return {
    ok: currentAudit.ok,
    result: currentResult,
    selfReview: {
      status: finalStatus,
      initialGapsCount: initialAudit.gaps.length,
      remediationsApplied,
      checksPassed: currentAudit.checksPassed,
      remainingGaps: currentAudit.gaps,
      unresolvedItems: currentAudit.unresolvedItems,
      auditedAt: currentAudit.auditedAt
    }
  };
}

/**
 * Local secret-redacted Resumable Continuity Checkpoint Store (mode 0600).
 * Operates completely independently of Skydive / external cloud chat services.
 */
class ContinuityCheckpointStore {
  constructor(stateDir = null) {
    this._stateDir = stateDir ? path.resolve(stateDir) : null;
    this._filePath = this._stateDir ? path.join(this._stateDir, 'continuity-checkpoints.json') : null;
    this._checkpoints = new Map();
    this._load();
  }

  _load() {
    if (!this._filePath) return;
    try {
      if (!fs.existsSync(this._filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this._filePath, 'utf8'));
      const list = Array.isArray(raw?.checkpoints) ? raw.checkpoints : [];
      for (const cp of list) {
        if (cp && typeof cp.checkpointId === 'string') {
          this._checkpoints.set(cp.checkpointId, cp);
        }
      }
    } catch (_e) {}
  }

  _save() {
    if (!this._filePath) return;
    try {
      fs.mkdirSync(this._stateDir, { recursive: true });
      const list = Array.from(this._checkpoints.values())
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
        .slice(0, MAX_STORED_CHECKPOINTS);
      const tmp = `${this._filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), checkpoints: list }, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this._filePath);
    } catch (_e) {}
  }

  createCheckpoint({
    checkpointId = null,
    goal = '',
    projectPath = null,
    hostId = 'antigravity',
    autonomyMode = 'read_only',
    steps = []
  } = {}) {
    const id = String(checkpointId || `cp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`);
    const now = new Date().toISOString();
    const record = {
      checkpointId: id,
      goal: safeShort(goal, 300),
      projectPath: projectPath ? safeShort(projectPath, 260) : null,
      hostId: normalizeHostChoice(hostId) || 'antigravity',
      autonomyMode: normalizeAutonomyModeFailClosed(autonomyMode, 'read_only'),
      status: 'in_progress',
      createdAt: now,
      updatedAt: now,
      hostHistory: [{ hostId: normalizeHostChoice(hostId) || 'antigravity', at: now, reason: 'created' }],
      steps: (Array.isArray(steps) ? steps : []).map((s, idx) => ({
        stepId: String(s.stepId || `step_${idx + 1}`),
        description: safeShort(s.description || s.tool || `Step ${idx + 1}`, 180),
        consequential: Boolean(s.consequential),
        idempotent: s.consequential ? false : (s.idempotent !== false),
        maxRetries: s.consequential ? 0 : Math.max(0, Math.min(3, Number(s.maxRetries ?? 2))),
        status: 'pending',
        attempts: 0,
        lastError: null,
        evidence: null,
        completedAt: null
      })),
      haltReason: null,
      recoveryGuidance: null
    };
    this._checkpoints.set(id, record);
    this._save();
    return this._clone(record);
  }

  getCheckpoint(checkpointId) {
    const cp = this._checkpoints.get(String(checkpointId || ''));
    return cp ? this._clone(cp) : null;
  }

  listCheckpoints({ limit = 15 } = {}) {
    return Array.from(this._checkpoints.values())
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, Math.max(1, Number(limit) || 15))
      .map((cp) => this._clone(cp));
  }

  updateCheckpoint(checkpointId, updater) {
    const cp = this._checkpoints.get(String(checkpointId || ''));
    if (!cp) return null;
    if (typeof updater === 'function') updater(cp);
    cp.updatedAt = new Date().toISOString();
    this._save();
    return this._clone(cp);
  }

  /**
   * Cleanly transfers an active or paused task checkpoint to another supported host
   * (e.g. when Skydive / Codex is unavailable -> resume via Antigravity or Claude Code)
   * without repeating completed consequential steps or weakening authorization mode.
   */
  handoffHost(checkpointId, nextHostId, reason = 'user_host_switch') {
    const norm = normalizeHostChoice(nextHostId);
    if (!norm || norm === 'auto') {
      throw new Error(`Invalid target host for continuity handoff: "${nextHostId}".`);
    }
    const updated = this.updateCheckpoint(checkpointId, (cp) => {
      cp.hostId = norm;
      cp.hostHistory = Array.isArray(cp.hostHistory) ? cp.hostHistory : [];
      cp.hostHistory.push({ hostId: norm, at: new Date().toISOString(), reason: safeShort(reason, 120) });
    });
    if (!updated) {
      throw new Error(`Continuity checkpoint "${checkpointId}" not found.`);
    }
    return updated;
  }

  /**
   * Explicitly resolves an `uncertain` consequential step ONLY after human inspection confirms
   * whether the side effect already happened (`already_applied`) or did not happen (`safe_to_retry`).
   * Fail-closed: agents can NEVER bypass this without `verifiedByHuman === true`.
   */
  resolveUncertainStep(checkpointId, stepId, { outcome = '', verifiedByHuman = false, note = '' } = {}) {
    if (verifiedByHuman !== true) {
      throw Object.assign(
        new Error('[HUMAN_VERIFICATION_REQUIRED] Resolving an uncertain consequential checkpoint step requires explicit human verification.'),
        { errorCode: 'HUMAN_VERIFICATION_REQUIRED' }
      );
    }
    const cleanOutcome = String(outcome || '').trim().toLowerCase();
    if (cleanOutcome !== 'already_applied' && cleanOutcome !== 'safe_to_retry') {
      throw new Error('Parameter "outcome" must be "already_applied" or "safe_to_retry".');
    }
    const updated = this.updateCheckpoint(checkpointId, (cp) => {
      const target = (cp.steps || []).find((s) => s.stepId === String(stepId || ''));
      if (!target) {
        throw new Error(`Step "${stepId}" not found in checkpoint "${checkpointId}".`);
      }
      if (target.status !== 'uncertain') {
        throw new Error(`Step "${stepId}" is "${target.status}", not "uncertain".`);
      }
      const nowIso = new Date().toISOString();
      if (cleanOutcome === 'already_applied') {
        target.status = 'completed';
        target.lastError = null;
        target.evidence = safeShort(note || 'Human confirmed side effect already applied', 200);
        target.completedAt = nowIso;
      } else {
        target.status = 'pending';
        target.lastError = null;
        target.evidence = safeShort(note || 'Human confirmed side effect did not apply; safe to retry once', 200);
      }
      cp.status = 'in_progress';
      cp.haltReason = null;
      cp.recoveryGuidance = null;
    });
    if (!updated) {
      throw new Error(`Continuity checkpoint "${checkpointId}" not found.`);
    }
    return updated;
  }

  deleteCheckpoint(checkpointId) {
    const id = String(checkpointId || '');
    const existed = this._checkpoints.delete(id);
    if (existed) this._save();
    return { ok: existed, deleted: existed ? id : null };
  }

  pruneCompletedCheckpoints({ keepRecent = 10 } = {}) {
    const completed = Array.from(this._checkpoints.values())
      .filter((c) => c.status === 'completed')
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    const toRemove = completed.slice(Math.max(0, Number(keepRecent) || 0));
    for (const cp of toRemove) {
      this._checkpoints.delete(cp.checkpointId);
    }
    if (toRemove.length > 0) this._save();
    return { removed: toRemove.length };
  }

  _clone(cp) {
    return JSON.parse(JSON.stringify(cp));
  }
}

/**
 * Executes (or resumes) a multi-step workflow with safe self-recovery:
 *   - Preserves checkpoint progress after every step
 *   - NEVER repeats consequential steps already marked `completed` or `uncertain`
 *   - Uses bounded retries ONLY on safe non-consequential steps with transient errors
 *   - Stops cleanly with a clear report when recovery is uncertain or safety gates trip
 */
async function executeRecoverableWorkflow({
  checkpointStore = null,
  checkpointId = null,
  goal = '',
  projectPath = null,
  hostId = 'antigravity',
  autonomyMode = 'read_only',
  steps = [],
  runStep,
  isHalted = null,
  retryDelayMs = 15,
  memoryEngine = null,
  tainted = false
} = {}) {
  if (typeof runStep !== 'function') {
    throw new Error('executeRecoverableWorkflow requires a runStep(step, attempt) function.');
  }
  const store = checkpointStore || new ContinuityCheckpointStore(null);
  const mode = normalizeAutonomyModeFailClosed(autonomyMode, 'read_only');

  let cp = checkpointId ? store.getCheckpoint(checkpointId) : null;
  const isResuming = Boolean(cp);
  if (!cp) {
    cp = store.createCheckpoint({ checkpointId, goal, projectPath, hostId, autonomyMode: mode, steps });
  }

  const stepDefsById = new Map((Array.isArray(steps) ? steps : []).map((s, idx) => [String(s.stepId || `step_${idx + 1}`), s]));
  const executedThisRun = [];
  const skippedCompleted = [];
  const retriedSteps = [];
  let haltedStep = null;
  let haltReason = null;
  let recoveryUncertain = false;

  for (let i = 0; i < cp.steps.length; i++) {
    const rec = cp.steps[i];
    const def = stepDefsById.get(rec.stepId) || rec;

    // 1. Preserve completed progress — NEVER repeat completed steps (especially consequential ones!)
    if (rec.status === 'completed') {
      skippedCompleted.push({ stepId: rec.stepId, consequential: rec.consequential, reason: 'already_completed_in_checkpoint' });
      continue;
    }

    // 2. If a prior run left a consequential step UNCERTAIN (e.g. timed out mid-write), NEVER auto-repeat it!
    if (rec.status === 'uncertain' && rec.consequential) {
      recoveryUncertain = true;
      haltedStep = rec.stepId;
      haltReason = `Consequential step "${rec.stepId}" previously ended with an uncertain outcome (${rec.lastError || 'interrupted'}); automatic retry is forbidden to prevent duplicate side effects.`;
      store.updateCheckpoint(cp.checkpointId, (c) => {
        c.status = 'halted_uncertain';
        c.haltReason = haltReason;
        c.recoveryGuidance = 'Verify live target state manually before deciding whether to mark this step completed or retry.';
      });
      break;
    }

    // 3. Respect live pause / kill-switch / abort gates before every step
    const haltCheck = typeof isHalted === 'function' ? isHalted(rec) : null;
    if (haltCheck) {
      haltedStep = rec.stepId;
      haltReason = typeof haltCheck === 'string' ? haltCheck : 'Execution halted by user safety control (Kill Switch / Pause / Abort).';
      store.updateCheckpoint(cp.checkpointId, (c) => {
        c.status = 'paused_resumable';
        c.haltReason = haltReason;
        c.recoveryGuidance = 'Resume safely from this checkpoint once user re-enables DI Dive.';
      });
      break;
    }

    // 4. Enforce read_only fail-closed gate on consequential steps
    if (mode === 'read_only' && rec.consequential) {
      haltedStep = rec.stepId;
      haltReason = `Blocked consequential step "${rec.stepId}" because autonomyMode is read_only.`;
      store.updateCheckpoint(cp.checkpointId, (c) => {
        c.steps[i].status = 'blocked';
        c.steps[i].lastError = haltReason;
        c.status = 'blocked_authorization';
        c.haltReason = haltReason;
        c.recoveryGuidance = 'Switch autonomy mode with explicit user authorization to execute mutating steps.';
      });
      break;
    }

    const maxAttempts = rec.consequential ? 1 : (1 + Math.max(0, Math.min(3, Number(rec.maxRetries ?? 2))));
    let stepSucceeded = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      store.updateCheckpoint(cp.checkpointId, (c) => {
        c.steps[i].status = 'in_progress';
        c.steps[i].attempts += 1;
      });
      if (attempt > 1) {
        retriedSteps.push({ stepId: rec.stepId, attempt });
        if (retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs));
        }
      }

      try {
        const out = await runStep(def, attempt, store.getCheckpoint(cp.checkpointId));
        if (out && out.ok === false) {
          throw Object.assign(new Error(out.error || 'Step returned ok:false'), {
            transient: Boolean(out.transient),
            uncertain: Boolean(out.uncertain)
          });
        }
        store.updateCheckpoint(cp.checkpointId, (c) => {
          c.steps[i].status = 'completed';
          c.steps[i].lastError = null;
          c.steps[i].evidence = safeShort(out?.summary || out?.evidence || 'ok', 220);
          c.steps[i].completedAt = new Date().toISOString();
        });
        executedThisRun.push({ stepId: rec.stepId, attempts: attempt, consequential: rec.consequential, status: 'completed', output: out });
        stepSucceeded = true;
        break;
      } catch (err) {
        const msg = safeShort(err?.message || String(err), 200);
        const isTransient = Boolean(err?.transient) || TRANSIENT_ERROR_RE.test(msg);
        const isUncertain = Boolean(err?.uncertain) || (rec.consequential && isTransient);

        if (rec.consequential || isUncertain) {
          recoveryUncertain = isUncertain;
          haltedStep = rec.stepId;
          haltReason = isUncertain
            ? `Consequential step "${rec.stepId}" failed with uncertain side-effect state (${msg}). Stopped without retrying to avoid duplicate actions.`
            : `Consequential step "${rec.stepId}" failed (${msg}). Automatic retry disabled for consequential actions.`;
          store.updateCheckpoint(cp.checkpointId, (c) => {
            c.steps[i].status = isUncertain ? 'uncertain' : 'failed';
            c.steps[i].lastError = msg;
            c.status = isUncertain ? 'halted_uncertain' : 'failed_resumable';
            c.haltReason = haltReason;
            c.recoveryGuidance = isUncertain
              ? 'Inspect target app/site to verify whether the action applied before resuming.'
              : 'Fix the error and resume; completed prior steps will not be repeated.';
          });
          executedThisRun.push({ stepId: rec.stepId, attempts: attempt, consequential: rec.consequential, status: isUncertain ? 'uncertain' : 'failed', error: msg });
          break;
        }

        if (attempt < maxAttempts && isTransient) {
          store.updateCheckpoint(cp.checkpointId, (c) => {
            c.steps[i].lastError = msg;
          });
          continue;
        }

        haltedStep = rec.stepId;
        haltReason = `Step "${rec.stepId}" failed after ${attempt} attempt(s): ${msg}`;
        store.updateCheckpoint(cp.checkpointId, (c) => {
          c.steps[i].status = 'failed';
          c.steps[i].lastError = msg;
          c.status = 'failed_resumable';
          c.haltReason = haltReason;
          c.recoveryGuidance = 'Safe read-only retry budget exhausted; inspect the reported error and resume when ready.';
        });
        executedThisRun.push({ stepId: rec.stepId, attempts: attempt, consequential: false, status: 'failed', error: msg });
        break;
      }
    }

    if (!stepSucceeded) break;
    cp = store.getCheckpoint(cp.checkpointId);
  }

  const finalCp = store.updateCheckpoint(cp.checkpointId, (c) => {
    if (!haltedStep && c.steps.every((s) => s.status === 'completed')) {
      c.status = 'completed';
      c.haltReason = null;
      c.recoveryGuidance = null;
    }
  });

  // Closed-loop learning integration (strictly OWASP ASI06 non-tainted only)
  if (memoryEngine && !tainted && typeof memoryEngine.distillConversationTurn === 'function') {
    try {
      const completedOk = !haltedStep && finalCp.status === 'completed';
      if (completedOk) {
        memoryEngine.distillConversationTurn({
          rawPrompt: finalCp.goal || goal,
          normalizedPrompt: finalCp.goal || goal,
          domain: 'workflow_continuity',
          project: finalCp.projectPath ? path.basename(finalCp.projectPath) : 'general',
          appName: finalCp.hostId || hostId,
          toolHint: `workflow:${finalCp.hostId || hostId}`,
          steps: (finalCp.steps || []).map((s) => `${s.stepId}: ${s.description}`),
          outcome: 'verified',
          verified: true,
          tainted: false,
          source: 'VERIFIED_EXECUTION'
        });
      } else if (finalCp.status !== 'paused_resumable' && finalCp.status !== 'blocked_authorization') {
        memoryEngine.distillConversationTurn({
          rawPrompt: finalCp.goal || goal,
          normalizedPrompt: finalCp.goal || goal,
          domain: 'workflow_continuity',
          project: finalCp.projectPath ? path.basename(finalCp.projectPath) : 'general',
          appName: finalCp.hostId || hostId,
          toolHint: `workflow:${haltedStep || 'step'}`,
          outcome: recoveryUncertain ? 'unverified' : 'failed',
          verified: false,
          errorCode: recoveryUncertain ? 'CONSEQUENTIAL_STEP_UNCERTAIN' : 'WORKFLOW_STEP_FAILED',
          errorSummary: haltReason || 'Workflow step failed',
          tainted: false,
          source: 'VERIFIED_EXECUTION'
        });
      }
    } catch (_wfMemErr) {}
  }

  return {
    ok: !haltedStep && finalCp.status === 'completed',
    resumed: isResuming,
    checkpointId: finalCp.checkpointId,
    status: finalCp.status,
    hostId: finalCp.hostId,
    executedThisRun,
    skippedCompleted,
    retriedSteps,
    haltedStep,
    haltReason,
    recoveryUncertain,
    resumable: finalCp.status !== 'completed',
    neverRepeatSteps: finalCp.steps.filter((s) => s.consequential && (s.status === 'completed' || s.status === 'uncertain')).map((s) => s.stepId),
    checkpoint: finalCp
  };
}

module.exports = {
  discoverLocalProjects,
  resolveProjectAndToolNavigation,
  auditCompletedTask,
  runSelfReviewedWorkflow,
  ContinuityCheckpointStore,
  executeRecoverableWorkflow,
  NEGATIVE_CONSTRAINT_PATTERNS
};

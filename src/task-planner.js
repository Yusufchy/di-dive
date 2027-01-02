'use strict';

const crypto = require('node:crypto');

/**
 * DI Dive — Enterprise Sequential FIFO & Context-Aware Task-Merge Planner (`src/task-planner.js`).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Enforces how senior engineering teams handle multi-turn user instructions in English, Bengali, and Banglish:
 *   1. Strict Sequential FIFO Ordering ("আগের কাজ আগে, পরের কাজ পরে"):
 *      Earlier tasks complete and verify before subsequent independent tasks begin.
 *      Explicit deferred tasks ("এই সমস্ত কাজগুলো শেষ হইলে...", "after finishing previous tasks...")
 *      are pinned to the tail barrier so they never fire early.
 *   2. Context-Aware Delta-Update Merging ("আগেরটার সাথে পরেরটার আপডেট মিক্স করে করা"):
 *      When a follow-up utterance refines, amends, or updates constraints on an existing queued task
 *      (e.g. "পুরো নিউজটি ল্যান্ডিং পেজের মতো হবে", "also add the GitHub link, skip the Bangla link"),
 *      it merges cleanly into that queued task's unified specification instead of creating a duplicate run.
 *      If the amendment targets the currently running task, it inserts a priority-0 delta continuation
 *      immediately ahead of unrelated later tasks.
 *   3. Optimal Technology Tier Routing ("সবচেয়ে সহজ উপায় এবং সবচেয়ে বেস্ট টেকনোলজি"):
 *      Tags every task with the fastest deterministic tool tier:
 *      `local_workspace_cli` -> `tier0_chrome_cdp` -> `tier1_windows_uia` -> `tier2_delta_vision` -> `multi_team_swarm`.
 */

const STOP_RE =
  /^(?:(?:please\s+)?(?:stop|pause|halt|freeze|cancel(?:\s+all)?|abort|off|turn\s+off|kill(?:\s+switch)?|thamo|bondho\s+koro|off\s+koro)|বন্ধ\s*(?:কর(?:ো|ুন|েন)?|কইরা\s+দাও)|থাম(?:ো|ুন|েন)?|অফ\s*(?:কর(?:ো|ুন|েন)?|কইরা\s+দাও)|বাতিল\s*কর(?:ো|ুন|েন)?)[.!?।]*$/iu;

const AMENDMENT_MARKER_RE =
  /(?:^(?:also|and\s+also|plus|additionally|make\s+sure|in\s+that|on\s+that|for\s+that|update\s+that|change\s+that|instead(?:\s+of)?|don't\s+forget|do\s+not\s+save\s+draft|use\s+the\s+same|same\s+title|keep\s+the\s+title|plain\s+text|no\s+markdown|without\s+markdown|draft\s+only|(?:shudhu|sudhu)\s+draft)\b|\b(?:in\s+that\s+same|to\s+that\s+post|on\s+the\s+same\s+page|replace\s+it\s+with|plain\s+text|no\s+asterisks?|without\s+markdown|draft\s+only|(?:shudhu|sudhu)\s+draft|(?:publish|send|post|push|deploy)\s+korb[eo]n?\s*na|pathab[eo]n?\s*na)\b|(?:পুরো\s+নিউজটি|ওই\s*(?:পোস্ট|নিউজ|পেজ|কাজ|ইমেজ)|ওখানে|ওটাতে|এটাতে|এটার\s+সাথে|একইভাবে|সেম\s+(?:নিউজ|টাইটেল|ছবি|ডিটেইলস)|টাইটেল\s+সেইম|ড্রাফটে\s+সেভ\s+করেন\s+না|বাংলাটা\s+দরকার\s+নাই|ইংলিশ\s+নিউজটা\s+সব\s+জায়গায়|আরও\s+ডিটেইলসে|খুবই\s+ইনফরমেটিভ|প্লেন\s+টেক্সট|স্টার\s+মার্ক|শুধু\s+ড্রাফট|ড্রাফট\s+রাখবেন|পাবলিশ\s+করবেন\s+না))/iu;

const DEFERRED_TAIL_BARRIER_RE =
  /(?:\b(?:after\s+(?:all\s+)?(?:previous|earlier|those|these)\s+(?:tasks?|work|steps?)\s+(?:finish|complete|are\s+done)|once\s+everything\s+else\s+is\s+done|do\s+this\s+last|next\s+task\s+after)\b|(?:এই\s+সমস্ত\s+কাজ(?:গুলো)?\s+শেষ\s+হ(?:ই|লে|ওয়ার\s+পরে)|আগের\s+কাজ(?:গুলো)?\s+শেষ\s+হ(?:ওয়ার|বার)\s+পরে|আগে\s+.+\s+পরে\s+এটার?\s+কাজ|এটা\s+পরবর্তী\s+কাজ))/iu;

const EXPLICIT_NEW_STAGE_RE =
  /(?:^(?:next(?:\s+task)?|after\s+that|then\s+after\s+that|second\s+task|now\s+another\s+task)\b|^(?:এরপরে|পরবর্তী\s+কাজ|তারপরে\s+আরেকটা))/iu;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'will', 'have', 'make', 'just',
  'please', 'then', 'also', 'very', 'like', 'all', 'use', 'using', 'open', 'create', 'write', 'post', 'update',
  'আপনি', 'আমার', 'আমাদের', 'একটা', 'করে', 'করবেন', 'করুন', 'হবে', 'থেকে', 'জন্য', 'এবং', 'দিয়ে', 'দিয়ে',
  'এটা', 'ওটা', 'ওইটা', 'হয়ে', 'গেলে', 'পরে', 'আগে', 'খুব', 'খুবই', 'সব', 'কিছু', 'ভাবে', 'মতো', 'সহ'
]);

function extractContentTokens(text) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/[^\s)]+/g, (url) => {
      try {
        const u = new URL(url);
        return ` ${u.hostname.replace(/^www\./, '')} ${u.pathname.split('/').filter(Boolean).join(' ')} `;
      } catch (_e) {
        return ' ';
      }
    });
  const rawTokens = clean.match(/[\p{L}\p{M}\p{N}_.-]{2,}/gu) || [];
  const out = new Set();
  for (const tok of rawTokens) {
    if (!STOPWORDS.has(tok) && tok.length >= 2) {
      out.add(tok);
    }
  }
  return out;
}

function computeTokenOverlap(textA, textB) {
  const setA = extractContentTokens(textA);
  const setB = extractContentTokens(textB);
  if (!setA.size || !setB.size) return 0;
  let shared = 0;
  for (const tok of setA) {
    if (setB.has(tok)) shared += 1;
  }
  return shared / Math.min(setA.size, setB.size);
}

/**
 * Selects the fastest, lowest-cost deterministic execution route for a task.
 */
function selectOptimalTechRoute(prompt) {
  const text = String(prompt || '').toLowerCase();
  const multiPlatformCount = [
    /github/,
    /linkedin|লিঙ্কডইন/,
    /\bx\.com\b|\btwitter\b|এক্সে/,
    /facebook|ফেসবুক|ফেজবুক/,
    /instagram|ইনস্টাগ্রাম/,
    /hugging\s*face|হাগিং/,
    /zoombangla|inews|wordpress|wp-admin/
  ].filter((rx) => rx.test(text)).length;

  if (multiPlatformCount >= 3) {
    return {
      tier: 'multi_team_swarm',
      toolset: 'Tier-0 Federated Chrome CDP Batch + Parallel Domain Shards',
      rationale: 'Multi-platform workflow: batch per-origin browser/API operations in parallel shards after dependencies complete.'
    };
  }
  // OCR, Image Creation, Photocard, Banner, Thumbnail creation, Resize/Crop/Watermark, Design tools
  if (/(?:photoshop|canvas|\bocr\b|screenshot|স্ক্রিনশট|ছবি\s+তৈরি|ইমেজ\s+তৈরি|ডিজাইন|ফটোকার্ড|photocard|কোট\s+কার্ড|nano\s+banana|\bwatermark\b|\bresize\b.+\bphotos?\b|\bcrop\b.+\bscreenshot\b|create\s+(?:a\s+)?(?:1920x1080\s+)?(?:youtube\s+)?thumbnail|design\s+a\s+.+(?:image|banner)|generate\s+a\s+.+(?:banner|image)|\bcanva\b|\bfigma\b)/.test(text) &&
      !/(?:ক্যাপশন|caption|reel\s+caption|রিল\s+ক্যাপশন|audit\s+youtube\s+video\s+thumbnail)/.test(text) &&
      !/https?:\/\//.test(text)) {
    return {
      tier: 'tier2_delta_vision_media',
      toolset: 'Deterministic Pillow/Canvas Compositing + Tier-2 8x8 Delta Vision / OCR',
      rationale: 'Visual/design/OCR asset task: combine studio base asset or local OCR with crisp typography and readback verification.'
    };
  }
  // Local Dev, Git, CI/Deploy, Docker, SSH, PM2, Cloudflare Worker, Installer Staging, Video Render Pipeline, and Deterministic File/CSV/Excel/PDF processing
  if (/(?:\bgit\s+(?:clone|commit|push|status|branch|merge)|npm\s+(?:run|test|install)|node\s+--test|package\.json|\.(?:js|ts)\b|\b(?:deploy|docker|ssh|pm2|nginx|cloudflare\s+worker|wrangler|sha-256|checksums?)\b|প্রোডাকশনে\s+ডেপ্ল[য়য়]|ডেপ্ল[য়য়]\s+কর|stage\s+windows\s+installer|\b(?:uvp|ffmpeg|gemini\s*4\s*live)\b|extract\s+\d+\s+vertical|dubbed\s+audio\s+stems|(?:\b(?:extract\s+tables|rename\s+and\s+organize|compress\s+.+\s+archive|compare\s+.+\s+backup|parse\s+rows|move\s+.+\s+from\s+downloads)\b))/.test(text) &&
      !/https?:\/\//.test(text)) {
    return {
      tier: 'local_workspace_cli',
      toolset: 'Direct Workspace File/Git/CLI/Media Pipeline Execution',
      rationale: 'Codebase, deploy, local media render, or file-data pipeline: deterministic CLI execution is fastest and 100% lossless.'
    };
  }
  // Tier-0 Chrome CDP / WebMCP (URLs, Browsers, Social Media, YouTube Studio, Web Messaging: Gmail/Slack/Discord/Messenger)
  if (/(?:https?:\/\/|\b(?:chrome|browser|wp-admin|wordpress|zoombangla|inews|facebook|linkedin|github\.com|github\s+actions|x\.com|twitter|instagram|youtube|studio|shorts|auto-dub|gmail|slack|discord|messenger|playwright)\b|ক্রোম|ব্রাউজার|ওয়েবসাইট|পেইজ|পোস্ট|নিউজ|ফেসবুক|ফেজবুক|ইউটিউব|ইউটুব|ইনস্টাগ্রাম|লিঙ্কডইন|জিমেইল|স্ল্যাক|ডিসকর্ড|মেসেঞ্জার)/.test(text)) {
    return {
      tier: 'tier0_chrome_cdp',
      toolset: 'Tier-0 Federated Chrome CDP / WebMCP (`desktop_browser_handoff`)',
      rationale: 'Authenticated web workflow: <5 ms loopback Chrome CDP/REST execution with zero pixel guessing.'
    };
  }
  return {
    tier: 'tier1_windows_uia',
    toolset: 'Tier-1 Native Win64 UI Automation (`InvokePattern` / `ValuePattern` / `desktop_batch_actions`)',
    rationale: 'Native Windows desktop task: 10–35 ms OS UIA actuation with zero physical cursor hijacking.'
  };
}

/**
 * Splits a multi-order utterance when the user explicitly states "first do X, later/after that do Y"
 * while preserving single-topic multi-detail instructions intact.
 */
function splitOrderedUserStages(prompt) {
  const clean = String(prompt || '').trim();
  if (!clean) return [];

  // Numbered top-level tasks: "1. ... 2. ..." at start of lines
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2 && lines.every((l) => /^\d+[.)]\s+/.test(l))) {
    return lines.map((l) => l.replace(/^\d+[.)]\s+/, '').trim()).filter(Boolean);
  }

  // Explicit Bengali/English "first X, after finishing X then Y" split when separated clearly
  const explicitAfterMatch = clean.match(/^([\s\S]{12,}?)\s+(?:এটা\s+পরবর্তী\s+কাজ[,। ]+|তবে\s+আগের\s+কাজ(?:গুলো)?\s+শেষ\s+হ(?:ওয়ার|বার)\s+পরে\s+|after\s+finishing\s+that[, ]+then\s+)([\s\S]{8,})$/iu);
  if (explicitAfterMatch) {
    return [explicitAfterMatch[1].trim(), explicitAfterMatch[2].trim()];
  }

  return [clean];
}

/**
 * Combines an existing task prompt with a follow-up user amendment/refinement into one coherent specification.
 */
function mergeTaskPrompts(existingTask, amendmentText) {
  const base = String(existingTask.basePrompt || existingTask.prompt || '').trim();
  const delta = String(amendmentText || '').trim();
  const prevAmendments = Array.isArray(existingTask.amendments) ? existingTask.amendments.slice() : [];
  if (delta && !prevAmendments.includes(delta)) {
    prevAmendments.push(delta);
  }
  const mergedPrompt = [
    base,
    ...prevAmendments.map((item, idx) => `[Merged Update #${idx + 1} — Apply Together With Base Task, Overriding Conflicting Earlier Defaults]: ${item}`)
  ].join('\n');

  return {
    basePrompt: base,
    amendments: prevAmendments,
    prompt: mergedPrompt,
    route: selectOptimalTechRoute(mergedPrompt)
  };
}

/**
 * Classifies how a new user command relates to any active or queued tasks:
 *   - `stop`: emergency stop / cancel all
 *   - `merge_queued`: merges directly into a matching pending task in the queue
 *   - `amend_active`: queues a priority-0 delta continuation right after the in-flight active task
 *   - `enqueue_tail`: independent task (or explicit "after all previous tasks finish" barrier task) placed in FIFO order
 */
function classifyFollowUpRelation(promptText, queuedTasks = [], activeTask = null) {
  const clean = String(promptText || '').trim();
  if (!clean) return { action: 'ignore' };
  if (STOP_RE.test(clean)) return { action: 'stop' };

  const hasDeferredBarrier = DEFERRED_TAIL_BARRIER_RE.test(clean);
  const hasExplicitNewStage = EXPLICIT_NEW_STAGE_RE.test(clean);
  const hasAmendmentCue = AMENDMENT_MARKER_RE.test(clean);

  // Explicit "do this ONLY AFTER all previous tasks finish" never merges into earlier tasks; it goes to the FIFO tail barrier.
  if (hasDeferredBarrier && !hasAmendmentCue) {
    return { action: 'enqueue_tail', barrierAfterAllPrior: true };
  }

  const activeOverlap = activeTask ? computeTokenOverlap(clean, activeTask.prompt) : 0;

  // Check queued tasks (most recent matching task first) for amendment/refinement merge
  if (!hasExplicitNewStage && Array.isArray(queuedTasks) && queuedTasks.length > 0) {
    let bestIdx = -1;
    let bestScore = 0;
    let bestOverlap = 0;
    for (let i = queuedTasks.length - 1; i >= 0; i -= 1) {
      const candidate = queuedTasks[i];
      if (!candidate || candidate.status !== 'queued') continue;
      const overlap = computeTokenOverlap(clean, candidate.prompt);
      const anaphoricOnly = overlap === 0 && hasAmendmentCue && activeOverlap === 0 && i === queuedTasks.length - 1;
      const recencyBonus = (overlap > 0 || anaphoricOnly) && i === queuedTasks.length - 1 && hasAmendmentCue ? 0.25 : 0;
      const score = overlap + recencyBonus;
      if ((hasAmendmentCue && score >= 0.22) || overlap >= 0.45) {
        if (score > bestScore) {
          bestScore = score;
          bestOverlap = overlap;
          bestIdx = i;
        }
      }
    }
    const activeClearlyBetter = activeTask && !hasDeferredBarrier && activeOverlap >= 0.2 && activeOverlap > bestOverlap + 0.1;
    if (bestIdx !== -1 && !activeClearlyBetter && !(hasDeferredBarrier && bestIdx < queuedTasks.length - 1)) {
      return {
        action: 'merge_queued',
        targetIndex: bestIdx,
        targetTaskId: queuedTasks[bestIdx].taskId,
        similarity: Number(bestScore.toFixed(3))
      };
    }
  }

  // Check if the utterance is a direct refinement/update to the currently executing task
  if (!hasExplicitNewStage && !hasDeferredBarrier && activeTask) {
    if ((hasAmendmentCue && activeOverlap >= 0.15) || (hasAmendmentCue && clean.split(/\s+/).length <= 35) || activeOverlap >= 0.5) {
      return {
        action: 'amend_active',
        targetTaskId: activeTask.taskId,
        similarity: Number(activeOverlap.toFixed(3))
      };
    }
  }

  return {
    action: 'enqueue_tail',
    barrierAfterAllPrior: hasDeferredBarrier
  };
}

class TaskQueuePlanner {
  constructor({ executor = null, maxQueueSize = 32, onEvent = null } = {}) {
    this._executor = typeof executor === 'function' ? executor : null;
    this._maxQueueSize = Math.max(1, Number(maxQueueSize) || 32);
    this._onEvent = typeof onEvent === 'function' ? onEvent : null;
    this._activeTask = null;
    this._queue = [];
    this._history = [];
    this._draining = false;
  }

  setExecutor(fn) {
    this._executor = typeof fn === 'function' ? fn : null;
  }

  getSnapshot() {
    return {
      busy: Boolean(this._activeTask),
      activeTask: this._activeTask ? this._publicTask(this._activeTask) : null,
      queueDepth: this._queue.length,
      queuedTasks: this._queue.map((t, idx) => ({ ...this._publicTask(t), position: idx + 1 })),
      recentCompleted: this._history.slice(-10).map((t) => this._publicTask(t))
    };
  }

  _publicTask(task) {
    return {
      taskId: task.taskId,
      status: task.status,
      relation: task.relation,
      prompt: task.prompt,
      basePrompt: task.basePrompt,
      amendments: task.amendments || [],
      barrierAfterAllPrior: Boolean(task.barrierAfterAllPrior),
      route: task.route,
      createdAtMs: task.createdAtMs,
      updatedAtMs: task.updatedAtMs
    };
  }

  _emit(type, detail) {
    if (this._onEvent) {
      try {
        this._onEvent(type, detail);
      } catch (_e) {}
    }
  }

  clearAll(reason = 'cancelled') {
    const cancelled = this._queue.splice(0, this._queue.length);
    for (const item of cancelled) {
      item.status = 'cancelled';
      if (item._reject) {
        item._reject(new Error(`Queued task cancelled (${reason}).`));
      }
    }
    this._emit('QUEUE_CLEARED', { reason, cancelledCount: cancelled.length });
    return cancelled.length;
  }

  /**
   * Plans, merges, or enqueues a user request in strict FIFO / amendment-aware order.
   * If `awaitCompletion` is true, resolves with the execution result once this task (or the task it merged into) finishes.
   */
  submit(input = {}, { awaitCompletion = false } = {}) {
    const payload = typeof input === 'string'
      ? { prompt: input }
      : (input && typeof input === 'object' ? input : {});
    const rawPrompt = String(payload.prompt || '').trim();
    if (!rawPrompt) {
      return Promise.resolve({ ok: false, error: 'Empty task prompt.' });
    }

    const stages = splitOrderedUserStages(rawPrompt);
    if (stages.length > 1) {
      let lastOutcome = null;
      const stageResults = [];
      for (let stageIdx = 0; stageIdx < stages.length; stageIdx++) {
        const stagePrompt = stages[stageIdx];
        lastOutcome = this._submitSingle(
          { ...payload, prompt: stagePrompt },
          { awaitCompletion, forceEnqueueTail: stageIdx > 0 }
        );
        stageResults.push(lastOutcome);
      }
      if (awaitCompletion) {
        return Promise.all(stageResults).then((arr) => ({
          ok: arr.every((r) => r && r.ok !== false),
          decomposedStages: arr.length,
          results: arr,
          ...(arr[arr.length - 1] || {})
        }));
      }
      return lastOutcome;
    }

    return this._submitSingle(payload, { awaitCompletion });
  }

  _submitSingle(input, { awaitCompletion = false, forceEnqueueTail = false } = {}) {
    const prompt = String(input.prompt || '').trim();
    const relation = forceEnqueueTail
      ? { action: 'enqueue_tail', deferredBarrier: DEFERRED_TAIL_BARRIER_RE.test(prompt) }
      : classifyFollowUpRelation(prompt, this._queue, this._activeTask);

    if (relation.action === 'stop') {
      const dropped = this.clearAll('user_stop_command');
      const res = { ok: true, action: 'stopped', cancelledQueuedCount: dropped };
      return awaitCompletion ? Promise.resolve(res) : res;
    }

    // Case 1: Merge directly into an existing queued task before it starts executing!
    if (relation.action === 'merge_queued') {
      const target = this._queue[relation.targetIndex];
      const merged = mergeTaskPrompts(target, prompt);
      target.prompt = merged.prompt;
      target.basePrompt = merged.basePrompt;
      target.amendments = merged.amendments;
      target.route = merged.route;
      target.updatedAtMs = Date.now();
      target.payload = { ...target.payload, ...input, prompt: merged.prompt };
      this._emit('TASK_MERGED', {
        taskId: target.taskId,
        amendmentCount: target.amendments.length,
        route: target.route
      });

      const ack = {
        ok: true,
        action: 'merged',
        mergedIntoTaskId: target.taskId,
        taskId: target.taskId,
        amendmentCount: target.amendments.length,
        queueDepth: this._queue.length,
        route: target.route,
        task: this._publicTask(target)
      };
      if (!awaitCompletion) return ack;
      return target._completionPromise.then((execRes) => ({ ...ack, execution: execRes, ...execRes }));
    }

    if (this._queue.length >= this._maxQueueSize) {
      const errObj = { ok: false, error: `Task queue full (max ${this._maxQueueSize}).` };
      return awaitCompletion ? Promise.resolve(errObj) : errObj;
    }

    const now = Date.now();
    const taskId = String(input.taskId || input.correlationId || `task_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`);
    const effectivePrompt =
      relation.action === 'amend_active' && this._activeTask
        ? `[Follow-Up Update to Just-Executed Task "${this._activeTask.basePrompt.slice(0, 140)}"]: Apply this delta refinement cleanly without redoing already-completed work: ${prompt}`
        : prompt;

    let resolveDone;
    let rejectDone;
    const completionPromise = new Promise((res, rej) => {
      resolveDone = res;
      rejectDone = rej;
    });
    // Prevent unhandled rejection when awaitCompletion=false and clearAll() runs
    completionPromise.catch(() => {});

    const task = {
      taskId,
      status: 'queued',
      relation: relation.action,
      prompt: effectivePrompt,
      basePrompt: prompt,
      amendments: [],
      barrierAfterAllPrior: Boolean(relation.barrierAfterAllPrior),
      route: selectOptimalTechRoute(effectivePrompt),
      createdAtMs: now,
      updatedAtMs: now,
      payload: { ...input, prompt: effectivePrompt, correlationId: taskId },
      _resolve: resolveDone,
      _reject: rejectDone,
      _completionPromise: completionPromise
    };

    if (relation.action === 'amend_active') {
      // Insert immediately ahead of non-amendment tasks so the active task's refinement runs before later unrelated tasks
      let insertAt = 0;
      while (insertAt < this._queue.length && this._queue[insertAt].relation === 'amend_active') {
        insertAt += 1;
      }
      this._queue.splice(insertAt, 0, task);
    } else {
      // Strict FIFO order: earlier tasks always stay ahead of later tasks
      this._queue.push(task);
    }

    const willStartImmediately = !this._activeTask && !this._draining && Boolean(this._executor);
    this._emit('TASK_QUEUED', {
      taskId,
      relation: task.relation,
      queueDepth: this._queue.length,
      route: task.route,
      willStartImmediately
    });

    if (this._executor) {
      this._drain();
    }

    const ack = {
      ok: true,
      action: willStartImmediately ? 'started' : (relation.action === 'amend_active' ? 'amended_active' : 'queued'),
      taskId,
      position: Math.max(1, this._queue.indexOf(task) + 1),
      queueDepth: this._queue.length,
      route: task.route,
      task: this._publicTask(task)
    };

    if (!awaitCompletion) return ack;
    return completionPromise.then((execRes) => ({ ...execRes, plannerAction: ack.action, taskId, route: task.route }));
  }

  async _drain() {
    if (this._draining || !this._executor) return;
    this._draining = true;
    try {
      while (this._queue.length > 0) {
        const nextTask = this._queue.shift();
        if (!nextTask || nextTask.status === 'cancelled') continue;
        nextTask.status = 'running';
        nextTask.startedAtMs = Date.now();
        this._activeTask = nextTask;
        this._emit('TASK_STARTED', { taskId: nextTask.taskId, route: nextTask.route, remainingQueue: this._queue.length });
        try {
          // Refresh issuedAtMs at execution start so a legitimately queued task never trips the 20s voice wire-transport TTL!
          const execPayload = {
            ...nextTask.payload,
            prompt: nextTask.prompt,
            issuedAtMs: Date.now(),
            expiresAtMs: Date.now() + 60000
          };
          const result = await this._executor(execPayload, this._publicTask(nextTask));
          nextTask.status = result && result.ok === false ? 'failed' : 'completed';
          nextTask.completedAtMs = Date.now();
          this._history.push(nextTask);
          if (this._history.length > 40) this._history.shift();
          this._emit('TASK_FINISHED', { taskId: nextTask.taskId, status: nextTask.status });
          nextTask._resolve(result);
        } catch (err) {
          nextTask.status = 'failed';
          nextTask.completedAtMs = Date.now();
          this._history.push(nextTask);
          this._emit('TASK_FINISHED', { taskId: nextTask.taskId, status: 'failed', error: err?.message || String(err) });
          nextTask._resolve({ ok: false, error: err?.message || String(err) });
        } finally {
          this._activeTask = null;
        }
      }
    } finally {
      this._draining = false;
    }
  }
}

module.exports = {
  TaskQueuePlanner,
  classifyFollowUpRelation,
  mergeTaskPrompts,
  selectOptimalTechRoute,
  splitOrderedUserStages,
  computeTokenOverlap
};

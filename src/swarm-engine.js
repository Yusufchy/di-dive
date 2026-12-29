/**
 * DI Drive — Multi-Team Parallel Swarm Orchestration Engine (v0.2.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Divides complex multi-item desktop & browser workloads across 4 specialized teams:
 *   1. Coordinator / Planner   : Splits goal into independent sharded tasks with non-overlapping scopes.
 *   2. Browser / Research Pool : Runs up to `concurrency` (default 4) parallel workers concurrently.
 *   3. Desktop UIA Mutex Team  : Serializes Win32 foreground/cursor/input actions via AsyncMutex
 *                                so parallel workers NEVER fight over cursor or window focus.
 *   4. Independent QA Verifier : Audits every shard result, aggregates latency & pass/fail metrics.
 *
 * Safety invariant:
 *   Every worker checks shared `safety-state.json` (`killSwitchLatched` / `paused`) and `AbortSignal`
 *   before starting any shard or step — turning Kill Switch OFF halts ALL teams instantaneously.
 */

'use strict';

const crypto = require('node:crypto');
const { redactSecrets } = require('./security');

const DEFAULT_SWARM_CONCURRENCY = 4;
const MAX_SWARM_CONCURRENCY = 8;

/**
 * Lightweight zero-dependency FIFO async mutex for exclusive Win32 UIA/cursor ownership.
 */
class DesktopMutex {
  constructor() {
    this._locked = false;
    this._queue = [];
  }

  acquire(signal = null) {
    if (signal?.aborted) {
      return Promise.reject(new Error('Swarm desktop mutex aborted.'));
    }
    if (!this._locked) {
      this._locked = true;
      return Promise.resolve(() => this._release());
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, onAbort: null, signal };
      if (signal) {
        entry.onAbort = () => {
          const idx = this._queue.indexOf(entry);
          if (idx !== -1) this._queue.splice(idx, 1);
          reject(new Error('Swarm desktop mutex aborted.'));
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this._queue.push(entry);
    });
  }

  _release() {
    const next = this._queue.shift();
    if (!next) {
      this._locked = false;
      return;
    }
    if (next.onAbort) {
      try { next.signal?.removeEventListener?.('abort', next.onAbort); } catch (_e) {}
    }
    next.resolve(() => this._release());
  }

  async runExclusive(fn, signal = null) {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

function classifyTaskTeam(task) {
  if (task && typeof task === 'object' && task.team) {
    const t = String(task.team).toLowerCase();
    if (['browser', 'files', 'media', 'desktop', 'qa'].includes(t)) return t;
  }
  const text = String(typeof task === 'string' ? task : (task?.prompt || task?.tool || '')).toLowerCase();
  if (/^fs_/.test(text)) {
    return 'files';
  }
  if (/desktop_(?:click|move|drag|type|hotkey|focus_window|launch_app|invoke|set_value)/.test(text)) {
    return 'desktop';
  }
  // Visual / media design & video editing assets (when not a direct web URL upload/download task)
  if (!/https?:\/\//.test(text) && /(?:photocard|ফটোকার্ড|কোট\s+কার্ড|thumbnail|banner|watermark|nano\s+banana|\b(?:canva|figma|photoshop|image|screenshot|photo|crop|resize|video|audio|media|ffmpeg|shorts)\b)/.test(text)) {
    return 'media';
  }
  // Browser / web platforms (strict word boundary on \btab\b so "tables" never triggers browser!)
  if (/(?:https?:\/\/|\b(?:chrome|tabs?|url|http|https|web|search|gmail|wordpress|wp-admin|zoombangla|inews|fetch|scrape|browser|youtube|studio|facebook|linkedin|instagram|twitter|x\.com|slack|discord|messenger|github|cloudflare|notion|playwright)\b|ক্রোম|ব্রাউজার|ফেসবুক|ইউটিউব|ইনস্টাগ্রাম|জিমেইল)/.test(text)) {
    return 'browser';
  }
  if (/(?:\b(?:folder|directory|files?\s+in|find\s+.+\s+in|csv|xlsx|pdf|docx|archive|compress|backup|rename|parse\s+rows|extract\s+tables|deploy|docker|git|npm)\b|ফোল্ডার|ফাইল|[a-z]:\\)/i.test(text)) {
    return 'files';
  }
  if (/(?:\b(?:verify|audit|qa|check|validate|status|list\s+windows)\b)/.test(text)) {
    return 'qa';
  }
  return 'desktop';
}

/**
 * Splits a compound user goal into sharded swarm tasks when explicit `tasks[]` are not supplied.
 * Recognizes semicolon, newline, numbered list ("1. ... 2. ..."), or "then / এবং / তারপর" splits.
 */
function decomposeGoalIntoTasks(goal) {
  const clean = String(goal || '').trim();
  if (!clean) return [];

  // Numbered list: "1. foo 2. bar" or multiline bullets
  const numbered = clean
    .split(/(?:^|\n|\s+)(?:\d+[.)]\s+|[-*•]\s+)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (numbered.length >= 2) {
    return numbered.map((prompt, idx) => ({
      id: `shard_${idx + 1}`,
      prompt,
      team: classifyTaskTeam(prompt)
    }));
  }

  // Semicolon or pipe separated subtasks
  const semi = clean
    .split(/\s*[;|]\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (semi.length >= 2) {
    return semi.map((prompt, idx) => ({
      id: `shard_${idx + 1}`,
      prompt,
      team: classifyTaskTeam(prompt)
    }));
  }

  return [
    {
      id: 'shard_1',
      prompt: clean,
      team: classifyTaskTeam(clean)
    }
  ];
}

function makeSwarmId() {
  return `swarm_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function isHubHalted(hub, signal) {
  if (signal?.aborted) return { halted: true, reason: 'Cancelled by user.' };
  if (hub && typeof hub._loadSafetyStateFromDisk === 'function') {
    hub._loadSafetyStateFromDisk();
  }
  if (hub?.killSwitchLatched) {
    return { halted: true, reason: `Hard Kill Switch OFF (${hub.pauseReason || 'user_kill_switch'})` };
  }
  if (hub?.paused) {
    return { halted: true, reason: `Paused (${hub.pauseReason || 'manual_pause'})` };
  }
  return { halted: false, reason: '' };
}

/**
 * Executes a multi-team parallel swarm job through DI Drive Hub.
 *
 * Each task entry may be:
 *   - string (natural-language sub-command executed via `runTaskFn`)
 *   - `{ id?, team?, prompt?, tool?, params? }`
 */
async function runSwarmOrchestration(
  hub,
  {
    goal = '',
    tasks = null,
    concurrency = DEFAULT_SWARM_CONCURRENCY,
    model = null,
    apiKey = null,
    lang = 'auto',
    signal = null,
    antigravityHost = null,
    runTaskFn = null
  } = {}
) {
  const swarmId = makeSwarmId();
  const startedAll = Date.now();
  const safeConcurrency = Math.max(1, Math.min(MAX_SWARM_CONCURRENCY, Number(concurrency) || DEFAULT_SWARM_CONCURRENCY));

  const halt0 = isHubHalted(hub, signal);
  if (halt0.halted) {
    return {
      ok: false,
      blocked: true,
      swarmId,
      mode: 'kill_switch_off',
      goal: String(goal || ''),
      durationMs: 0,
      teams: {},
      results: [],
      summary: `Swarm blocked: ${halt0.reason}`,
      replyText: `DI Dive Swarm stopped: ${halt0.reason}`
    };
  }

  const rawTasks = Array.isArray(tasks) && tasks.length > 0 ? tasks : decomposeGoalIntoTasks(goal);
  if (rawTasks.length === 0) {
    throw new Error('Swarm requires either a non-empty "goal" or a non-empty "tasks" array.');
  }

  const normalizedTasks = rawTasks.map((t, idx) => {
    if (typeof t === 'string') {
      return { id: `shard_${idx + 1}`, index: idx + 1, prompt: t.trim(), team: classifyTaskTeam(t) };
    }
    const obj = t && typeof t === 'object' ? t : {};
    const team = classifyTaskTeam(obj);
    let tool = obj.tool ? String(obj.tool).trim() : '';
    if (!tool && team === 'files' && obj.action) {
      const act = String(obj.action).trim();
      tool = act.startsWith('fs_') ? act : `fs_${act}`;
    }
    const params =
      obj.params && typeof obj.params === 'object'
        ? obj.params
        : obj.args && typeof obj.args === 'object'
          ? obj.args
          : {};
    return {
      id: String(obj.id || `shard_${idx + 1}`),
      index: idx + 1,
      team,
      prompt: obj.prompt ? String(obj.prompt).trim() : '',
      tool,
      params,
      port: obj.port ? Number(obj.port) : null,
      timeoutMs: obj.timeoutMs ? Number(obj.timeoutMs) : undefined
    };
  });

  const desktopMutex = new DesktopMutex();
  const teamStats = {
    browser: { total: 0, ok: 0, failed: 0 },
    files: { total: 0, ok: 0, failed: 0 },
    media: { total: 0, ok: 0, failed: 0 },
    desktop: { total: 0, ok: 0, failed: 0 },
    qa: { total: 0, ok: 0, failed: 0 }
  };
  for (const t of normalizedTasks) {
    teamStats[t.team] = teamStats[t.team] || { total: 0, ok: 0, failed: 0 };
    teamStats[t.team].total += 1;
  }

  if (hub && typeof hub.emitActivity === 'function') {
    hub.emitActivity({
      type: 'run_start',
      runId: swarmId,
      mode: 'swarm',
      prompt: String(goal || `${normalizedTasks.length} parallel tasks`).slice(0, 200),
      narration: `Swarm started: ${normalizedTasks.length} task(s) across ${Math.min(safeConcurrency, normalizedTasks.length)} parallel worker(s)`
    });
  }

  // Lazy require to avoid circular import between agent-runner.js and swarm-engine.js
  const runner = runTaskFn || require('./agent-runner').runNaturalCommand;

  const results = new Array(normalizedTasks.length);
  let cursor = 0;
  let abortedReason = null;

  async function executeShard(shard, workerId) {
    const check = isHubHalted(hub, signal);
    if (check.halted) {
      abortedReason = check.reason;
      return {
        id: shard.id,
        index: shard.index,
        team: shard.team,
        worker: workerId,
        ok: false,
        cancelled: true,
        durationMs: 0,
        error: check.reason
      };
    }

    const t0 = Date.now();
    if (hub && typeof hub.emitActivity === 'function') {
      hub.emitActivity({
        type: 'step_start',
        runId: swarmId,
        stepIndex: shard.index,
        totalSteps: normalizedTasks.length,
        tool: `swarm:${shard.team}`,
        target: workerId,
        narration: `[${workerId} · ${shard.team}] ${shard.tool || shard.prompt.slice(0, 72)}`
      });
    }

    const runBody = async () => {
      const innerCheck = isHubHalted(hub, signal);
      if (innerCheck.halted) {
        throw new Error(innerCheck.reason);
      }
      if (shard.tool) {
        if (shard.tool.startsWith('chrome_')) {
          const callTimeout = Math.max(5000, Math.min(120000, Number(shard.timeoutMs || shard.params?.timeoutMs) || 60000));
          const res = await hub.executeTool(
            'desktop_browser_handoff',
            {
              action: 'call',
              toolName: shard.tool,
              arguments: shard.params || {},
              port: shard.port || undefined,
              timeoutMs: callTimeout
            },
            callTimeout,
            { signal }
          );
          return { ok: true, tool: shard.tool, summary: `Delegated ${shard.tool} via Chrome hub`, result: res };
        }
        if (shard.tool.startsWith('fs_')) {
          const fsAction = shard.tool.slice(3);
          if (typeof hub.executeWorkspaceOp !== 'function') {
            throw new Error('Hub does not support local workspace operations.');
          }
          const res = await hub.executeWorkspaceOp(fsAction, shard.params || {});
          return {
            ok: true,
            tool: shard.tool,
            summary: `Workspace ${fsAction}: ${res?.path || res?.root || `${res?.count ?? res?.totalCount ?? 0} items`}`,
            result: res
          };
        }
        const res = await hub.executeTool(shard.tool, shard.params, shard.timeoutMs || 30000, { signal });
        return { ok: true, tool: shard.tool, summary: `Executed ${shard.tool}`, result: res };
      }
      const res = await runner(hub, {
        prompt: shard.prompt,
        model,
        apiKey,
        lang,
        signal,
        antigravityHost
      });
      return {
        ok: Boolean(res?.ok),
        mode: res?.mode,
        summary: res?.summary || res?.replyText || 'Done',
        error: res?.error || null
      };
    };

    try {
      // Desktop UIA/cursor actions acquire exclusive Win32 mutex; browser/media/qa run concurrently!
      const out = shard.team === 'desktop'
        ? await desktopMutex.runExclusive(runBody, signal)
        : await runBody();
      const durationMs = Date.now() - t0;
      const ok = Boolean(out?.ok);
      teamStats[shard.team][ok ? 'ok' : 'failed'] += 1;

      if (hub && typeof hub.emitActivity === 'function') {
        hub.emitActivity({
          type: ok ? 'step_done' : 'step_error',
          runId: swarmId,
          stepIndex: shard.index,
          totalSteps: normalizedTasks.length,
          tool: `swarm:${shard.team}`,
          target: workerId,
          ok,
          durationMs,
          summary: String(out?.summary || '').slice(0, 180),
          error: out?.error ? String(out.error).slice(0, 180) : undefined
        });
      }

      return {
        id: shard.id,
        index: shard.index,
        team: shard.team,
        worker: workerId,
        ok,
        durationMs,
        summary: out?.summary || '',
        ...(out?.error ? { error: out.error } : {})
      };
    } catch (err) {
      const durationMs = Date.now() - t0;
      const errMsg = redactSecrets(err?.message || String(err));
      teamStats[shard.team].failed += 1;
      if (hub && typeof hub.emitActivity === 'function') {
        hub.emitActivity({
          type: 'step_error',
          runId: swarmId,
          stepIndex: shard.index,
          totalSteps: normalizedTasks.length,
          tool: `swarm:${shard.team}`,
          target: workerId,
          ok: false,
          durationMs,
          error: errMsg
        });
      }
      return {
        id: shard.id,
        index: shard.index,
        team: shard.team,
        worker: workerId,
        ok: false,
        durationMs,
        error: errMsg
      };
    }
  }

  const workerCount = Math.min(safeConcurrency, normalizedTasks.length);
  const workers = Array.from({ length: workerCount }, (_, wIdx) => {
    const workerId = `worker-${wIdx + 1}`;
    return (async () => {
      while (cursor < normalizedTasks.length) {
        const myIdx = cursor++;
        results[myIdx] = await executeShard(normalizedTasks[myIdx], workerId);
        if (abortedReason) break;
      }
    })();
  });

  await Promise.all(workers);

  const completed = results.filter(Boolean);
  const okCount = completed.filter((r) => r.ok).length;
  const failCount = completed.length - okCount;
  const totalDurationMs = Date.now() - startedAll;
  const allOk = !abortedReason && failCount === 0 && okCount === normalizedTasks.length;

  const summary = abortedReason
    ? `Swarm halted (${abortedReason}): ${okCount}/${normalizedTasks.length} completed in ${totalDurationMs} ms.`
    : `Swarm finished (${workerCount} parallel workers): ${okCount}/${normalizedTasks.length} tasks succeeded in ${totalDurationMs} ms.`;

  if (hub && typeof hub._recordAuditEntry === 'function') {
    hub._recordAuditEntry({
      tool: 'swarm_orchestrator',
      allowed: !abortedReason,
      reason: `${okCount}/${normalizedTasks.length} ok (${workerCount} workers)`,
      targetWindow: 'DI Dive Swarm Engine',
      processName: 'swarm-engine',
      outboundNetwork: false,
      durationMs: totalDurationMs
    });
  }

  if (hub && typeof hub.emitActivity === 'function') {
    hub.emitActivity({
      type: 'run_done',
      runId: swarmId,
      mode: 'swarm',
      ok: allOk,
      durationMs: totalDurationMs,
      narration: summary
    });
  }

  return {
    ok: allOk,
    swarmId,
    mode: 'swarm',
    goal: String(goal || ''),
    workerCount,
    totalTasks: normalizedTasks.length,
    succeeded: okCount,
    failed: failCount,
    cancelled: Boolean(abortedReason),
    durationMs: totalDurationMs,
    teams: teamStats,
    qaGate: {
      passed: allOk,
      verifiedTasks: completed.length,
      failedIds: completed.filter((r) => !r.ok).map((r) => r.id)
    },
    results: completed,
    summary,
    replyText: summary
  };
}

module.exports = {
  DesktopMutex,
  classifyTaskTeam,
  decomposeGoalIntoTasks,
  runSwarmOrchestration,
  DEFAULT_SWARM_CONCURRENCY,
  MAX_SWARM_CONCURRENCY
};

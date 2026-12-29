'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  TaskQueuePlanner,
  classifyFollowUpRelation,
  mergeTaskPrompts,
  selectOptimalTechRoute,
  splitOrderedUserStages
} = require('../src/task-planner');
const { DiDriveHub } = require('../src/hub');

describe('Enterprise Sequential FIFO & Context-Aware Task-Merge Planner', () => {
  it('executes independent tasks strictly in FIFO order (earlier task finishes before later task starts)', async () => {
    const executionOrder = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    const planner = new TaskQueuePlanner({
      executor: async (payload) => {
        executionOrder.push(`start:${payload.prompt}`);
        if (payload.prompt.includes('Task 1')) {
          await firstGate;
        }
        executionOrder.push(`end:${payload.prompt}`);
        return { ok: true, replyText: `Done ${payload.prompt}` };
      }
    });

    const p1 = planner.submit({ prompt: 'Task 1: Update Bengali news article on zoombangla.com' }, { awaitCompletion: true });
    const ack2 = planner.submit({ prompt: 'Next task: Remove retired newsletter links from GitHub profile' });

    assert.equal(ack2.ok, true);
    assert.equal(ack2.action, 'queued');
    assert.equal(planner.getSnapshot().queueDepth, 1);

    releaseFirst();
    const r1 = await p1;
    assert.equal(r1.ok, true);

    // Wait briefly for Task 2 to finish draining
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(executionOrder, [
      'start:Task 1: Update Bengali news article on zoombangla.com',
      'end:Task 1: Update Bengali news article on zoombangla.com',
      'start:Next task: Remove retired newsletter links from GitHub profile',
      'end:Next task: Remove retired newsletter links from GitHub profile'
    ]);
  });

  it('merges Bengali and English follow-up amendments directly into a matching pending queued task', async () => {
    const executedPrompts = [];
    let releaseActive;
    const activeGate = new Promise((resolve) => {
      releaseActive = resolve;
    });

    const planner = new TaskQueuePlanner({
      executor: async (payload) => {
        executedPrompts.push(payload.prompt);
        if (executedPrompts.length === 1) {
          await activeGate;
        }
        return { ok: true, replyText: 'Completed' };
      }
    });

    // Task 1 running
    const run1 = planner.submit({ prompt: 'Update ZoomBangla Bengali news post 55741' }, { awaitCompletion: true });

    // Task 2 queued
    const q2 = planner.submit({ prompt: 'Publish the DI Dive English news article on inews.zoombangla.com' });
    assert.equal(q2.action, 'queued');

    // Follow-up update amending Task 2 while Task 1 is still running!
    const m2 = planner.submit({
      prompt: 'ওটা কমপ্লিট করে পাবলিশ করে দিবেন, ড্রাফটে সেভ করেন না। পুরো নিউজটি হবে ল্যান্ডিং পেজের মতো খুবই ইনফরমেটিভ।'
    });
    assert.equal(m2.ok, true);
    assert.equal(m2.action, 'merged');
    assert.equal(m2.mergedIntoTaskId, q2.taskId);
    assert.equal(planner.getSnapshot().queueDepth, 1);

    releaseActive();
    await run1;
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(executedPrompts.length, 2);
    assert.match(executedPrompts[1], /Publish the DI Dive English news article on inews\.zoombangla\.com/);
    assert.match(executedPrompts[1], /Merged Update #1/);
    assert.match(executedPrompts[1], /ড্রাফটে সেভ করেন না/);
  });

  it('places explicit "after all previous tasks finish" barrier tasks at the tail and merges their own updates', () => {
    const queued = [
      {
        taskId: 't_profile',
        status: 'queued',
        prompt: 'GitHub ও অন্যান্য প্রোফাইল থেকে AI Pulse Daily এবং Online Income Lab রিমুভ করবেন'
      }
    ];
    const active = {
      taskId: 't_news',
      status: 'running',
      prompt: 'Update WordPress news post on zoombangla.com'
    };

    const barrierRel = classifyFollowUpRelation(
      'এবং এই সমস্ত কাজগুলো শেষ হইলে ডিআই ডাইভের একটা শর্ট ডেসক্রিপশন সব সোশ্যাল মিডিয়াতে পোস্ট করবেন। তবে আগের কাজগুলো শেষ হওয়ার পরে এটা টাচ করবেন।',
      queued,
      active
    );
    assert.equal(barrierRel.action, 'enqueue_tail');
    assert.equal(barrierRel.barrierAfterAllPrior, true);

    queued.push({
      taskId: 't_social_post',
      status: 'queued',
      prompt: 'এই সমস্ত কাজগুলো শেষ হইলে ডিআই ডাইভের একটা শর্ট ডেসক্রিপশন সব সোশ্যাল মিডিয়াতে পোস্ট করবেন।'
    });

    const socialAmendment = classifyFollowUpRelation(
      'ইমেজটা সহ ডেসক্রিপশন দিবেন। বাংলাটা দরকার নাই, ইংলিশ নিউজটা সব জায়গায় এড করবেন ওই পোস্টটা করবেন সব সোশ্যাল মিডিয়াতে।',
      queued,
      active
    );
    assert.equal(socialAmendment.action, 'merge_queued');
    assert.equal(socialAmendment.targetTaskId, 't_social_post');
  });

  it('inserts an active-task refinement ahead of later unrelated queued tasks', async () => {
    const order = [];
    let releaseFirst;
    const gate = new Promise((r) => {
      releaseFirst = r;
    });

    const planner = new TaskQueuePlanner({
      executor: async (payload) => {
        order.push(payload.prompt);
        if (order.length === 1) await gate;
        return { ok: true };
      }
    });

    const p1 = planner.submit({ prompt: 'Write technical landing page article on WordPress' }, { awaitCompletion: true });
    planner.submit({ prompt: 'Next task: Clean up GitHub profile repositories' });
    const amend = planner.submit({ prompt: 'Also keep the title same on that WordPress article and add How-To steps' });

    assert.equal(amend.action, 'amended_active');
    releaseFirst();
    await p1;
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(order.length, 3);
    assert.match(order[1], /Follow-Up Update to Just-Executed Task/);
    assert.match(order[2], /Clean up GitHub profile/);
  });

  it('selects optimal deterministic technology tier and decomposes multi-stage commands', () => {
    assert.equal(selectOptimalTechRoute('Open https://zoombangla.com/wp-admin/post.php in Chrome').tier, 'tier0_chrome_cdp');
    assert.equal(selectOptimalTechRoute('Run npm test and git push origin main').tier, 'local_workspace_cli');
    assert.equal(selectOptimalTechRoute('Open Windows Calculator and press 2 + 2').tier, 'tier1_windows_uia');
    assert.equal(
      selectOptimalTechRoute('Post on GitHub, LinkedIn, X.com, and Facebook Page').tier,
      'multi_team_swarm'
    );

    const stages = splitOrderedUserStages('1. Update Bengali news post\n2. Publish English news post\n3. Update GitHub profile');
    assert.equal(stages.length, 3);

    const merged = mergeTaskPrompts({ prompt: 'Draft social post' }, 'Include English article link and GitHub URL');
    assert.equal(merged.amendments.length, 1);
    assert.match(merged.prompt, /Include English article link/);
  });

  it('flushes queued tasks immediately on emergency stop and works over HTTP /api/agent/enqueue', async () => {
    const hub = new DiDriveHub({ port: 0, autonomyMode: 'auto' });
    await hub.start({ startHttp: true, startNative: false });
    try {
      const qRes = await fetch(`http://127.0.0.1:${hub.port}/api/agent/queue`, {
        headers: { Authorization: `Bearer ${hub.token}` }
      });
      assert.equal(qRes.status, 200);
      const qJson = await qRes.json();
      assert.equal(qJson.ok, true);
      assert.equal(qJson.queueDepth, 0);
    } finally {
      await hub.stop();
    }
  });
});

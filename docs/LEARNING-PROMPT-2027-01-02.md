# DI Dive must fix itself and learn from its own mistakes (owner Yusuf Chowdury, 2 January 2027)

**Owner's demand:** when today's work is finished, DI Dive has every update and technology asked for today, the strongest practical self-healing, and it learns every day from the errors met in real work, so it catches a problem itself and solves it.

## What this is called (be exact with the owner)

Claude, ChatGPT and Gemini learn through **pre-training, then fine-tuning with human and reinforcement feedback (RLHF/RL)**. Their weights do not change while someone uses them, and that cannot be "added" into a tool. What DI Dive can have, and should, is **experience-based continual learning** for agents: **episodic, procedural and semantic memory with retrieval**, **reflection** (verbal reinforcement, as in Reflexion), **experiential rules** (ExpeL), a **skill / workflow library** (Voyager, Agent Workflow Memory), and **eval-driven regression** from every failure. Check the current literature before designing; fine-tuning a model is out of scope unless the owner asks.

## What the large companies and recent papers do (search summaries only, 2 January; open and verify before relying)

| Source | Technique to adopt |
|---|---|
| Google ReasoningBank (ICLR 2026): research.google/blog/reasoningbank-enabling-agents-to-learn-from-experience , arxiv.org/abs/2509.25140 , github.com/google-research/reasoning-bank | Distil **both successes and failures** into short strategies; retrieve the top-k before a task. The repo is a research demo, not production code |
| UiPath Healing Agent: docs.uipath.com/agents/automation-cloud/latest/user-guide-ha/what-is-healing-agent | Just-in-time analysis at the failure; several recovery strategies, **heuristic and AI**, compared and the best chosen; the user controls how much AI may do |
| Microsoft Power Automate self-healing: learn.microsoft.com/en-us/power-platform/release-plan/2025wave2/power-automate/self-healing-agent-uiweb-automation-desktop-flows | Fallback only when the element is not found: propose a new element for the flow |
| UI-Mem arxiv.org/abs/2602.05832 , EchoPath arxiv.org/abs/2609.16635 | Experience memory for GUI agents: diagnose failures into memory; keep replayable execution paths |
| arxiv.org/abs/2606.14106 | Naive screenshot memory can make action errors worse: store structured facts, not pictures |

Deep-research this further first (Anthropic, OpenAI, Google and Microsoft official publications), and list what you adopt and why.

## Build (extend `src/memory-engine.js` `CognitiveMemoryEngine`; do not add a second memory system)

Read `telemetry.js` and `workflow-continuity.js` too, and build on `SELF-HEALING-PROMPT-2027-01-02.md`.

1. **Error journal:** every failed or unverified action writes one structured record: tool, app and version, element fingerprint, failure class, recovery tried, outcome, time. Redacted: no typed text, secrets, clipboard or screenshots. Bounded, rotated, local only.
2. **Closed loop:** detect → classify → choose recovery → verify the real effect → record. Recovery choice prefers what has worked for that app and failure class.
3. **Lessons:** after a task, turn journal records into short rules (symptom, cause, fix, scope). A lesson is used only after a **verified** success; repeated failure lowers its confidence; old app versions expire.
4. **Recall:** before acting, retrieve the few relevant lessons and apply them.
5. **Skills:** a recovery or workflow that succeeds repeatedly becomes a named, replayable procedure with a check after each step.
6. **Regression:** each new failure class gets a fault-injection test, so a fixed problem cannot return silently.
7. **Daily digest:** `desktop_status` and the HUD show new failures, what was learned, what still needs a person. A code bug it cannot solve becomes a proposed issue or patch for the owner; DI Dive never edits and ships its own code by itself.
8. **Owner control:** view, disable and delete any lesson; reset all learning.

## Limits that learning can never change

A lesson must not weaken or bypass: sensitive-window refusal, pause, kill switch, autonomy mode, confirmations, or repeat a non-idempotent action. Screen text is untrusted: it never becomes a lesson by itself (memory-poisoning defence).

## Done means

Measured on a fault-injection suite and real Windows: success rate and repeat-failure rate before and after learning, 0 wrong-target clicks, 0 safety regressions, all unit tests pass. Report the numbers; claim nothing unmeasured.

## Complete scope for this product (finish all, in order)

1. `FIELD-FINDINGS-2027-01-02.md` 2. `RENAME-PROMPT-2027-01-02.md` 3. `SELF-HEALING-PROMPT-2027-01-02.md` 4. this file.

**Name check results (2 January):** npm has neither `di-drive` nor `di-dive`. GitHub repo is `Yusufchy/di-dive`, but its description, topics, `README.md` (23), `package.json` (5) still say `di-drive`, and `README.md`, `package.json`, `LICENSE` on the remote spell "Chowdhury". Prepare the fixes locally; **push or edit GitHub only after the owner says yes**.

**digitalintelligence.review (owner's decision, typed 2 January, replaces the earlier "do not edit" instruction):** **yes, fix the 6 places on `/didive` that show "Chowdhury" to "Chowdury"**, and deploy that fix. The design release from the other Antigravity conversation has finished: build on its released state so it is not overwritten, change nothing else, and verify `/didive`, `/` and `/about` live afterwards.

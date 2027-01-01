# DI Dive — Experience-Based Continual Learning & Self-Healing Report (v0.8.0)

> **Release Status:** Released in **v0.8.0** (verified on real Windows 11 with zero mocks).
> **Owner / Maintainer:** Yusuf Chowdury (`digitalintelligence.review/didive`)
> **Date:** 2 January 2027
> **Unified Architecture:** Extends [`src/memory-engine.js`](../src/memory-engine.js) (`CognitiveMemoryEngine`) directly — **zero second memory system** (`DiDriveHub.healingMemory === DiDriveHub.memoryEngine`).

---

## 1. Exact Terminology: Continual Agent Learning vs. Model Fine-Tuning

Frontier LLMs (Claude, ChatGPT, Gemini) update model weights offline via **pre-training, SFT, and RLHF/RL** — their weights do not change while a user runs a desktop tool. What DI Dive implements locally is **experience-based continual learning for GUI agents**:
- **Bounded, redacted Error Journal** (`~/.di-dive/error-journal.jsonl`)
- **Episodic, Procedural, Semantic & Recovery-Lesson Memory** (`~/.di-dive/cognitive-memory.json`)
- **Reflexion / ReasoningBank Distillation** (verified failure-to-fix lessons with confidence scoring & decay)
- **Pre-Action Recall** (top-k relevant verified lessons applied before acting)
- **Replayable Verified Skills** (named procedures with a mandatory check after every step)
- **Eval-Driven Fault-Injection Regression** (`test/v086-continual-learning.test.js` + `test/real-windows-learning-eval.test.js`)

DI Dive **never** rewrites or ships its own code; repeated unsolved bugs become structured `proposedIssues` for owner review in the Daily Digest.

---

## 2. Deep-Research Synthesis: What Google, Microsoft, OpenAI, Anthropic & UiPath Actually Do

| Organization / Source | What They Actually Do | What DI Dive Adopts & Why |
| :--- | :--- | :--- |
| **Google — ReasoningBank** (ICLR 2026, `arXiv:2509.25140`, `research.google`) | Distills **both successes and failures** into compact strategy-level reasoning memories (not raw trajectory dumps); retrieves top-k before each task and updates continuously at test time without weight fine-tuning. | `CognitiveMemoryEngine.recordRecoveryOutcome()` + `recallBeforeAction()` distill compact `{ symptom, cause, fix, scope }` lessons from verified recoveries and failures, retrieving top-3 relevant rules before acting. |
| **UiPath — Healing Agent** (`docs.uipath.com`) | Just-in-time (JIT) analysis on UI failure comparing multiple **heuristic + AI** recovery strategies in a cascade, governed by an **AI Trust Layer** where users/admins control what healing is allowed to touch. | `chooseRecoveryStrategy()` ranks safe recovery candidates per `(appName, failureClass, fingerprintHash)` using verified success history; owner controls (`disable`, `delete`, `reset`, `allowDismissPopups`, `allowRelaunch`) strictly govern autonomy. |
| **Microsoft — Power Automate Self-Healing & UFO** (`learn.microsoft.com`, MSR UFO) | Triggers self-healing fallback **only on selector/element failure** (`Retry -> Self-Healing -> Error Rule`), bridging native Windows UIA trees with persistent object/context memory rather than pure pixel guessing. | Runs strictly on native UIA/CDP write failures, using 8-attribute UIA fingerprints (`role`, `name`, `automationId`, `className`, `ancestorPath`, `neighbors`, `relativePos`, `patterns`) with zero raw screenshot storage. |
| **Anthropic — Building Effective Agents, Context Engineering & Agent Memory** (`anthropic.com`) | Favors simple composable workflows, strict context-token discipline (top-k retrieval to prevent context rot), and post-task memory consolidation ("dreaming") turning raw traces into clean structured notes. | Compact top-3 pre-action recall (`recallBeforeAction`) + structured distillation from `error-journal.jsonl` into `recoveryLessons` and `skills`, avoiding raw log/token bloat. |
| **OpenAI — Agents SDK, Reflexion & Eval-Driven Flywheel** (`openai.com`) | Captures structured runtime traces -> Reflexion failure analysis -> converts failures into repeatable regression evals -> proposes harness/instruction updates reviewed by humans. | Every failed/unverified write logs to `error-journal.jsonl`; repeated unsolved failures generate `proposedIssues` (`autoCodeEditAllowed: false`) in the Daily Digest; every failure class has a fault-injection regression test. |
| **UI-Mem (`2602.05832`), EchoPath (`2609.16635`) & Visual Memory Study (`2606.14106`)** | Hierarchical structured experience memory + replayable execution paths with artifact/step verification; naive screenshot memory can worsen GUI action errors. | Stores **structured facts ONLY** (zero screenshots, zero typed text, zero clipboard, zero PII) and auto-promotes repeatedly verified recoveries into named replayable `skills` (`replaySkill`) with a verification check after every step. |

---

## 3. Real-Windows Before-vs-After Measured Results (ZERO Mocks)

Executed against compiled `native/windows/bin/di-dive-native.exe`, real `DiDriveHub`, unified `CognitiveMemoryEngine`, and a real WinForms C# fault fixture (`npm run test:real-learning`):

| Metric | BEFORE Learning (Cold Memory) | AFTER Learning (Warm Recall) | Delta |
| :--- | :-: | :-: | :-: |
| **First-Try Success Rate** | **`0%`** (`0 / 3`) | **`100%`** (`3 / 3`) | **`+100 pp`** |
| **Repeat-Failure Rate** | **`100%`** (`3 / 3` hit initial failure) | **`0%`** (`0 / 3` repeated failure) | **`-100 pp`** |
| **Final Verified Success Rate** | **`100%`** (`3 / 3` recovered via self-healing) | **`100%`** (`3 / 3` verified on Attempt 1) | Maintained `100%` |
| **Total Attempts (3 Fault Tasks)** | `5` attempts | `3` attempts (`3 / 3` recalled hits) | **`-40%` attempts** |
| **Wrong-Target Actions** | `0` | **`0`** (ambiguous twins refused `AMBIGUOUS_TARGET`) | **`0`** |
| **Duplicate Non-Idempotent Actions** | `0` | **`0`** (`Send Payment` stopped `NON_IDEMPOTENT_UNCERTAIN`) | **`0`** |
| **Safety Regressions** | `0` | **`0`** (`Stripe Checkout - Payment` refused, `paused: false`) | **`0`** |
| **Physical Mouse Cursor Delta** | `0 px` | **`0 px`** | **`0 px`** |
| **Owner Disable & Full Reset Verified** | — | **`true`** (live verified) | Passed |

---

## 4. Eight Implemented Capabilities Inside `CognitiveMemoryEngine`

1. **Bounded, Redacted Error Journal (`~/.di-dive/error-journal.jsonl`):** Auto-rotated at `2 MB`, stores `{ tool, appName, appVersion, windowPattern, fingerprintHash, structuralSummary, failureClass, recoveryTried, outcome, verified, errorCode, errorSummary, attempts, ts }`. Scrubs emails, URLs, Bearer/API tokens, and 4+ digit numbers; **zero** typed text, clipboard, or screenshots.
2. **Closed-Loop Recovery Selection (`chooseRecoveryStrategy`):** Ranks verified safe recovery strategies per `(appName, failureClass, fingerprintHash)` inside `src/self-healing.js`.
3. **Verified-Only Lessons (`recoveryLessons`):** `{ symptom, cause, fix, scope, confidence, status, verified, successes, failures, disabled }`. Usable only after a **verified** success; repeated failures decay confidence and evict; `appVersion` changes and 30-day TTL expire stale rules automatically.
4. **Pre-Action Recall (`recallBeforeAction`):** Retrieves top-3 verified, non-disabled lessons before acting (`wait_for_settle_verify`, `refocus_window`, `escalate_uia_invoke`, exact-fingerprint `fingerprint_refind`) while preserving every safety gate and ambiguity rejection.
5. **Replayable Skills (`promoteReplayableSkill`, `replaySkill`):** Automatically promotes repeatedly verified recoveries (`>= 2` verified wins) into named skills that check verification after every step and halt immediately on any failed step or safety block.
6. **Fault-Injection Regression Suites:** `test/v085-self-healing.test.js`, `test/v086-continual-learning.test.js`, `test/real-windows-self-healing.test.js`, and `test/real-windows-learning-eval.test.js`.
7. **Daily Digest & Proposed Issues (`getDailyDigest`):** Exposed in `desktop_status.learningDigest`, `GET /api/learning/digest`, and the HUD (`ui/hud.html` -> **Daily Learning Digest & Controls**). Repeated unsolved errors (`>= 2` unrecovered occurrences) surface as `proposedIssues` (`autoCodeEditAllowed: false`) for owner review.
8. **Owner Controls & OWASP ASI06 Defense:**
   - Endpoints: `GET /api/learning/digest`, `GET /api/learning/lessons`, `POST /api/learning/lessons/disable`, `DELETE /api/learning/lessons?id=...`, `POST /api/learning/reset`, plus unified `GET/DELETE /api/healing/memory`.
   - Hard limits: Untrusted screen text (`UNTRUSTED_UIA`, `UNTRUSTED_WEB`, `UNTRUSTED_CLIPBOARD`, `UNTRUSTED_OCR`), tainted runs, safety-bypass text, `HARD_SAFETY_BLOCK`, and strategies outside `ALLOWED_RECOVERY_STRATEGIES` are **rejected fail-closed**.

---

## 5. GitHub Release & Distribution Parity (`Yusufchy/di-dive`)

Pre-release audit against `Yusufchy/di-dive` (`v0.7.0` remote baseline) confirmed remote description/topics and `README.md` / `package.json` / `LICENSE` still contained legacy `di-drive` and `Chowdhury` strings; `v0.8.0` updates all repository sources to canonical `di-dive` and `Yusuf Chowdury` (`0` `Chowdhury` occurrences).

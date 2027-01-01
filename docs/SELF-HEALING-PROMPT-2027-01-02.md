# DI Dive: Self-Healing and Recovery as a core function (owner request, 2 January 2027)

Written by Claude Code. Do `FIELD-FINDINGS-2027-01-02.md` first, then this.

**Owner's words, in short:** while DI Dive works, it should notice a problem at once, recover by itself, and get better from it. Apply this to all its work.

**What "healing" means here:** DI Dive heals its own targeting, connection and engine at run time, and remembers what worked. It does not rewrite its own code, and it never heals past a safety block.

## 1. The loop, for every write action

Perceive → Resolve → Hit-test → Act → **Verify the effect** → on failure: **Classify** → **Recover** (bounded) → Verify again → **Record**.

- Accept an optional postcondition (element appears or goes, value equals, window opens). `verified: false` is never reported as success.
- Return the whole story in the result: `attempts`, `failureClass`, `strategyUsed`, `healed`, `evidence`.

## 2. Failure classes and recovery ladder

| Class | Recover by |
|---|---|
| Element moved, renamed or rebuilt (`TARGET_GONE`) | Re-find by fingerprint |
| Covered, popup or modal (`TARGET_MISMATCH`) | Report the blocker; dismiss only known harmless ones the caller allowed |
| Stale screenshot (`CAPTURE_STALE`) | Capture again, resolve again |
| No effect | Wait for load, check state, then try another UIA pattern or tier |
| Wrong window or focus lost | Restore the intended window, verify, retry |
| No background path | Escalate: UIA pattern → CDP → ask the caller; never take the physical mouse silently |
| App busy, not responding, crashed | Wait with backoff; report; relaunch only if asked |
| Native engine or CDP hub dies | Watchdog restart, restore session state, self-test |
| Stale or mismatched server | Detect version skew between stdio servers and the hub, say so, and tell the user how to reconnect (on 2 January a 0.7.0 stdio process stayed paused while the 0.8.0 hub was active) |

**Fingerprint:** role, name, automationId, class, ancestor path, neighbours, relative position, pattern set. Score candidates; **reject ambiguous matches**; never take "the first one".

## 3. Hard limits (tests must prove each)

- Sensitive windows (password, payment, UAC), pause and kill switch: **no retry, no auto-resume**. Resume stays human-only. Fix false global pauses as bugs, not by resuming.
- Never repeat a non-idempotent action (send, submit, pay, delete, publish) unless it is proven to have had no effect; if unknown, stop and ask.
- Retry budget (for example 3 attempts and a time limit) and a loop breaker on repeated same action and same state.
- Healing never lowers the hit-test or widens permissions.

## 4. Learning from failures

- Local healing memory per app and window: fingerprint → strategy that worked. Start as suggestion, promote after repeated verified success, expire on app update, easy to inspect and clear.
- Store no typed text, clipboard, screenshots or personal data. Nothing leaves the PC.
- Every new failure class becomes a fault-injection test. Code changes stay with a developer and the owner.

## 5. Research to read first, then adopt what fits

Check each paper yourself; I saw search summaries only, not the full texts. Search further for current work and official docs (UiPath healing, Playwright/Healenium locators).

- Error recovery benchmark for computer-use agents: https://arxiv.org/abs/2610.27645
- Inference-time self-improvement from failed runs: https://arxiv.org/abs/2606.31270
- Skill library with memory-aware recovery: https://arxiv.org/pdf/2601.21123
- Stop, recover and search; loop breaking: https://arxiv.org/html/2604.21375
- Action-effect verification: https://aclanthology.org/2026.acl-long.1335.pdf
- Self-healing locators in test automation (vendor article): https://www.keysight.com/blogs/en/tech/software-testing/2026-self-healing-test-automation-beyond-locator-patching

## 6. Proof

Real-Windows fault injection: button moved, renamed, covered, removed; surprise popup; slow load; app restart; engine killed; hub/stdio version skew; payment window (must stay refused). Report recovery rate, **wrong-target actions (must be 0)**, duplicate non-idempotent actions (must be 0), added latency on the success path.

Work plan first, then build. No commit, push or release without the owner. Report in `docs/SELF-HEALING-REPORT.md` and reply `SELF-HEALING-DONE`. Until released, presentations call this "next release".

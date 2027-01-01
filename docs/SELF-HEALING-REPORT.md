# DI Dive — Core Runtime Self-Healing & Recovery Report (v0.8.0)

> **Release Status:** Released in **v0.8.0** (verified on real Windows 11 with zero mocks).
> **Author / Maintainer:** Yusuf Chowdury (`digitalintelligence.review/didive`)
> **Date:** 2 January 2027
> **Primary Modules:** [`src/self-healing.js`](../src/self-healing.js), [`src/hub.js`](../src/hub.js), [`src/tools.js`](../src/tools.js), [`native/windows/DiDriveNative.cs`](../native/windows/DiDriveNative.cs)

---

## 1. Executive Summary & Real-Windows Proof Numbers

All write actions (`desktop_click`, `desktop_invoke`, `desktop_set_value`, `desktop_smart_paste`, `desktop_type`, `desktop_hotkey`, `desktop_select_file`) now run through DI Dive's bounded runtime self-healing loop:

`Perceive -> Resolve -> Hit-test -> Act -> Verify (postcondition) -> Classify -> Bounded Recover -> Verify again -> Record`

### Verified Zero-Mock Real-Windows Fault-Injection Metrics (`npm run test:real-self-healing`)

Executed against the real compiled Win64 engine (`native/windows/bin/di-dive-native.exe`), real `DiDriveHub`, and a real WinForms C# fault-injection fixture (`DiDiveSelfHealFixture.exe`) with **zero mocks**:

| Metric | Verified Real Result | Requirement |
| :--- | :--- | :--- |
| **Recoverable Fault Recovery Rate** | **`6 / 6 (100%)`** | Recover reliably within bounded attempts |
| **Total Real Fault Scenarios Tested** | **`12 / 12 PASS`** (6 recovered + 6 safely refused/blocked) | Cover all fault & safety classes |
| **Wrong-Target Actions** | **`0`** | **MUST be `0`** |
| **Duplicate Non-Idempotent Actions** | **`0`** (`Send Payment` clicked once, halted on uncertain postcondition) | **MUST be `0`** |
| **Physical Mouse Cursor Delta** | **`0 px`** across all actions | **MUST be `0 px`** |
| **Success-Path Latency Overhead (Median)** | **`+9.28 ms`** (`207.51 ms` OFF -> `216.79 ms` ON, 8 interleaved pairs after warmup) | Low overhead on clean runs |
| **Success-Path Latency Overhead (Mean)** | **`+10.64 ms`** (`208.15 ms` OFF -> `218.79 ms` ON) | Low overhead on clean runs |
| **Full Unit Regression Suite (`npm run test:unit`)** | **`2,415 / 2,415 PASS (0 failures, 50 suites)`** | Zero regressions |
| **Real-Windows Click Accuracy Suite (`npm run test:real-click-accuracy`)** | **PASS (`0` wrong clicks, `0` trail dots, `36/36` actions `0 px` cursor delta)** | Zero accuracy regressions |

### Per-Scenario Real-Windows Fault Breakdown

| # | Fault Injected (Real Windows) | Failure Class | Outcome | Strategy / Code | Wrong / Duplicate Actions |
| :-: | :--- | :--- | :--- | :--- | :-: |
| 1 | Button moved & rebuilt with new HWND + volatile `AutomationId` | `TARGET_GONE` | **Healed (2 attempts)** | `fingerprint_refind` | `0` |
| 2 | Button renamed (`Save` -> `Save Draft`) & rebuilt with new `AutomationId` | `TARGET_GONE` | **Healed (2 attempts)** | `fingerprint_refind` | `0` |
| 3 | Single `"Quick Action"` replaced by 2 identical equidistant twins | `TARGET_GONE` | **Refused honestly** | `AMBIGUOUS_TARGET` | `0` (`twinClicks = 0`) |
| 4 | Button removed completely from window | `TARGET_GONE` | **Refused honestly** | `TARGET_GONE` | `0` |
| 5a | Covered by real TopMost popup (`Promo Tip`), default (`allowDismissPopups: false`) | `TARGET_MISMATCH` | **Refused + blocker reported** | `TARGET_OCCLUDED` (`0` dismisses) | `0` |
| 5b | Covered by real TopMost popup with explicit `allowDismissPopups: true` | `TARGET_MISMATCH` | **Healed (2 attempts)** | `dismiss_allowed_popup` | `0` |
| 6 | Slow UI load (`Details Loaded OK` appears `360 ms` after click) | `NO_EFFECT` | **Healed (1 click total)** | `wait_for_settle_verify` | `0` duplicate clicks |
| 7 | Focus stolen by distractor window during `desktop_smart_paste` | `WRONG_WINDOW` | **Healed + read-back verified** | Safe re-focus + `0 px` cursor | `0` |
| 8 | Non-idempotent `"Send Payment"` with uncertain postcondition | `NO_EFFECT` | **Stopped immediately** | `NON_IDEMPOTENT_UNCERTAIN` | `0` (`payClicks = 1`) |
| 9 | Real `di-dive-native.exe` killed mid-session (`PID 20120 -> 33724`) | `ENGINE_OR_CDP_DEAD` / `TARGET_GONE` | **Watchdog restarted + healed** | Restart + `fingerprint_refind` | `0` |
| 10 | Real payment window (`Stripe Checkout - Payment`) | `HARD_SAFETY_BLOCK` | **Refused (0 retries, `paused: false`)** | `SENSITIVE_WINDOW_BLOCKED` | `0` (`paymentClicks = 0`) |
| 11 | Target application process killed mid-session | `APP_BUSY_OR_CRASHED` | **Refused honestly (no auto-relaunch)** | `APP_BUSY_OR_CRASHED` | `0` |
| 12 | Stdio `mcp-server.js` (`v0.8.0`) vs hub (`v0.99.9`) version skew | `VERSION_SKEW` | **Refused with reconnect guidance** | `[VERSION_SKEW]` | `0` |

---

## 2. Research Reviewed & Adopted Architecture Patterns

All 6 references from `docs/SELF-HEALING-PROMPT-2027-01-02.md` were checked and mapped directly into DI Dive's zero-dependency runtime:

1. **VeriGUI (ACL 2026, `2026.acl-long.1335`):** Action-effect verification (`TVAE`) to catch silent execution failures.
   - *Adopted:* Every write accepts an optional `postcondition` (`elementAppears`, `elementGone`, `valueEquals`, `valueContains`, `windowOpens`). Unverified outcomes (`verified: false`, `ok: false`, `dialogClosed: false`, failed `postcondition`) are **never** reported as `ok: true`.
2. **VLAA-GUI (`arXiv:2604.21375`):** Modular Stop (Completeness Verifier), Recover (Loop Breaker), and Search.
   - *Adopted:* Explicit `(tool, hwnd, ref, x, y, failureClass, errorSignature)` `LOOP_BREAKER` plus strict `maxAttempts` (default `3`, max `4`) and `maxHealingMs` (default `6000 ms`, max `20000 ms`) budgets.
3. **CUA-Recovery / ReRail (`arXiv:2610.27645`):** Structured error-recovery taxonomy for computer-use agents.
   - *Adopted:* All 9 canonical `FAILURE_CLASSES` + `HARD_SAFETY_BLOCK` with deterministic class-to-strategy routing and structured `evidence` trails (`attempts`, `failureClass`, `strategyUsed`, `healed`, `evidence`).
4. **Learning from Failure (`arXiv:2606.31270`):** Inference-time self-improvement from failed trajectories without modifying model weights or code.
   - *Adopted:* Local `HealingMemoryStore` (`~/.di-dive/healing-memory.json`) records structural strategy outcomes at runtime — never mutating code.
5. **CUA-Skill (`arXiv:2601.21123`):** Memory-aware recovery & skill promotion after verified repeatability.
   - *Adopted:* Memory entries start as `suggested`, promote to `promoted` only after `>= 2` verified successes (`successes > failures`), demote/evict after repeated failures, and auto-expire on `appVersion` change or 30-day TTL.
6. **Keysight / Healenium / Playwright / UiPath Self-Healing Locators:** Multi-attribute fingerprints and avoiding "false green" wrong-target clicks.
   - *Adopted:* Native C# engine (`DiDriveNative.cs`) now extracts all **8 fingerprint attributes** (`role`, `name`, `automationId`, `className`, `ancestorPath`, `neighbors: { prev, next }`, `relativePos: { rx, ry }`, `patterns`). Matcher requires `score >= 0.52` **and** `top1 - top2 >= 0.12` margin — strictly refusing ambiguous matches with `AMBIGUOUS_TARGET` and **never** picking "the first one".

---

## 3. All 9 Failure Classes & Bounded Recovery Ladder

| # | Class | Deterministic Recovery Strategy |
| :-: | :--- | :--- |
| 1 | `TARGET_GONE` | Re-scan target window UIA tree and match cached 8-attribute fingerprint (`fingerprint_refind`), rejecting ambiguous candidates (`AMBIGUOUS_TARGET`). |
| 2 | `TARGET_MISMATCH` / `TARGET_OCCLUDED` | Record blocker window/element in `evidence`. Only if caller explicitly sets `healing.allowDismissPopups: true`, verify covering window is non-sensitive (`checkWindowSafety`), invoke an allowed harmless dismiss button via background UIA, restore target ref cache, and re-run strict hit-test. |
| 3 | `CAPTURE_STALE` | Only when a semantic target (`ref`, `name`, `expect`, or `fingerprint`) is present, recapture and re-resolve (`fresh_capture_resolve`). Raw pixel-only stale captures always refuse (`CAPTURE_STALE`). |
| 4 | `NO_EFFECT` | On caller `postcondition`, wait with bounded settle checks (`180 ms`, `280 ms`) and re-verify before re-acting (`wait_for_settle_verify`). For idempotent ref actions without effect, try alternate safe UIA pattern (`alternate_uia_pattern`). Never blindly re-click dead pixels. |
| 5 | `WRONG_WINDOW` | Re-check pause/kill-switch and sensitive window guard, refocus intended window (`refocus_window`), verify foreground, and retry cleanly (including safe 1x focus recovery inside `desktop_smart_paste` on `"Foreground verification failed"`). |
| 6 | `NO_BACKGROUND_PATH` | Escalate safely through background UIA `Invoke` (`escalate_uia_invoke`, still hit-tested, zero physical mouse) -> Chrome CDP -> stop and report to caller. Never silently touch the physical mouse. |
| 7 | `APP_BUSY_OR_CRASHED` | Backoff wait (`220 ms` / `450 ms`), check `get_window_info`, report honestly if closed; relaunch **only** if caller explicitly passes `allowRelaunch: true` + `relaunchTarget`. |
| 8 | `ENGINE_OR_CDP_DEAD` | Watchdog restarts native daemon (`watchdog_native_restart`), reloads `safety-state.json`, runs `ping` self-test, and re-binds target ref via fingerprint. |
| 9 | `VERSION_SKEW` | Fail-closed immediately (`[VERSION_SKEW]`), naming both versions and instructing the user to reconnect MCP or restart the host (zero silent fallback to stale local hubs). |

---

## 4. Hard Safety Limits (Unit & Real-Windows Proven)

1. **Sensitive Windows, Pause & Kill Switch:** `HARD_SAFETY_BLOCK` executes **0 retries** and **0 auto-resumes**. Resume stays human-only via the DI Dive HUD or Companion Dock. Payment/banking windows refuse call-scoped (`SENSITIVE_WINDOW_BLOCKED`) without causing false global pauses.
2. **Non-Idempotent Action Guard:** Actions matching `send`, `submit`, `pay`, `purchase`, `checkout`, `delete`, `remove`, `publish`, `post`, `transfer`, `deploy`, `merge`, `submit: true`, `confirm: true`, or `healing.idempotent: false` execute **at most once** if input may have been sent (`NON_IDEMPOTENT_UNCERTAIN`), guaranteeing `0` duplicate clicks/submissions.
3. **Retry Budget & Loop Breaker:** Default `maxAttempts = 3` (hard cap `4`), `maxHealingMs = 6000 ms`, plus `(action, stateHash)` `LOOP_BREAKER`.
4. **Hit-Test & Permission Integrity:** Healing never disables `expect`, never weakens pre-click hit-testing, never touches the physical mouse without explicit opt-in, and never escalates `read_only` or `ask` autonomy permissions.

---

## 5. Privacy-Safe Local Healing Memory (`~/.di-dive/healing-memory.json`)

- **Stored fields ONLY:** `appName`, `appVersion`, scrubbed `windowPattern` (emails -> `<email>`, URLs -> `<url>`, 4+ digit numbers -> `<num>`), SHA-256 `fingerprintHash`, `structuralSummary` (`role`, `hasStableAutoId`, `patternCount`), `failureClass`, `strategy`, `status` (`suggested` | `promoted`), `successes`, `failures`, `lastVerifiedAt`, `updatedAt`.
- **Never stored:** Typed text, clipboard contents, screenshots, file contents, or PII. `0 bytes` leave the PC.
- **Inspect & Clear:**
  - `desktop_status` returns `healingMemory: { total, promoted, suggested, filePath }`.
  - Loopback Bearer HTTP: `GET /api/healing/memory` (inspect) and `DELETE /api/healing/memory` (clear).

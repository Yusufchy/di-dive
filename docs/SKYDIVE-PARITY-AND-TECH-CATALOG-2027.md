# DI Dive — 2027 Skydive & Frontier Desktop-Agent Parity Audit, Technology Catalog & Engineering Spec

> **Owner / Maintainer:** Yusuf Chowdury (`https://digitalintelligence.review/didive`)
> **Canonical Product / Package:** **DI Dive** (`di-dive`, GitHub `Yusufchy/di-dive`)
> **Audit Baseline:** `v0.8.0` (commit `606bdf6`, `2,422` unit tests, `12/12` real-Windows self-healing, `100%` warm-recall real-Windows learning, `0` runtime npm deps)
> **Target Release:** `v0.9.0` (Unified Continual Learning + Multi-Step Self-Healing + Bilingual Disambiguation + Skydive Parity)
> **Date:** 2 January 2027

---

## Executive Summary

DI Dive `v0.8.0` already **matches or surpasses** commercial closed-source desktop companions in several foundational areas: zero-physical-mouse background execution (Tier-0 Chrome Auto-CDP -> Tier-1 Win64 UIA -> Win32 -> Virtual Pointer), `0 px` cursor hijack, non-bypassable physical-input confirmation (`ConfirmHudForm`), OS hardware kill switches (`Ctrl+Alt+Shift+P` / Double-`Esc` / mouse takeover), CaMeL taint + Spotlighting + OWASP ASI06 defenses, and `100%` single-step fault recovery across `12/12` real-Windows scenarios (`+9.28 ms` median overhead).

However, a line-by-line source audit of `src/` (36 JS modules), `native/windows/DiDriveNative.cs` (`12,129` LOC), `native/macos/DiDriveMac.swift` (`3,751` LOC), `ui/hud.html` (`4,145` LOC), and `ui/companion-app.html` (`911` LOC) against **ChatGPT Skydive / Operator / Agents SDK**, **Anthropic Computer Use & Claude Code**, **Microsoft UFO²/UFO³ & Power Automate**, **UiPath Healing Agent**, and **Google ReasoningBank / Project Mariner** uncovered **27 concrete engineering gaps** across the five audited axes:

| Audit Axis | v0.8.0 Verdict | Top Blocking Gaps for `v0.9.0` |
| :--- | :--- | :--- |
| **(a) Continual Learning (Errors + Conversations)** | **Partial / Fragmented** | `L1` dual skill store (`skill-memory.json` still split from `CognitiveMemoryEngine`); `L2` zero learning from real user corrections/preferences; `L3` deterministic/Gemini/failed host turns never feed learning or error journal; `L4` `queryMemory()` ignores `recoveryLessons` & `skills`; `L5` `selfReview` passive (`runSelfReviewedWorkflow` unused); `L6` no periodic consolidation ("AutoDream"). |
| **(b) Self-Healing (9 Classes + Multi-Step)** | **Strong Single-Step / Weak Batch** | `H1` `desktop_batch_actions` calls `_dispatchTool` directly—bypassing `runWriteWithSelfHealing`, checkpoints, and ambiguity rejection (`matches[0]`); `H2` `drag`/`scroll`/`focus_window`/`browser_handoff` excluded; `H3` `_healingAlternatePattern` dead on `desktop_set_value`; `H4` `ENGINE_OR_CDP_DEAD` wastes an attempt & lacks CDP failover; `H5` `TARGET_MISMATCH` lacks safe non-popup refocus + cold Semantic Intent fallback. |
| **(c) Bengali / English / Banglish NLU** | **Strong Core / Banglish Gaps** | `N1` `resolveSelfCorrection()` only matches start-of-string (`^`), missing mid-sentence corrections; `N2` Romanized Banglish negations (`korbena`, `pathabena`, `shudhu draft`) completely missed; `N3` no preference/correction distillation; `N4` deterministic parser intercepts replies before pending-clarification resolution; `N5` colloquial Bangladeshi Bengali verb coverage. |
| **(d) Skydive UX & Control Parity** | **Close / Targeted Gaps** | `U1` `desktop_annotate` lacks arrows, callouts, spotlight dim, & multi-pin choreography; `U2` no Anthropic-style `zoom` magnified inspect action; `U3` turn-based voice lacks full-duplex mid-task barge-in; `U4` no global command-bar summon hotkey (`Ctrl+Shift+Space`); `U5` no UI/HTTP endpoints for Skill Replay ("Teach & Repeat") or Consolidate; `U6` no `recommend_only` healing governance toggle. |
| **(e) Global Release Stability** | **High / Hardening Needed** | `R1` add Node `24` + `build-sea.js --verify` + 100K stress gate to CI; `R2` Azure/Apple signing secrets remain external prereq; `R3` version-skew restart guidance; `R4` scrub remaining user-facing `"DI Drive"` strings in `hub.js`/`agent-runner.js`/`voice-live.js`; `R5` 6-manifest version parity; `R6` enforce strict `"Yusuf Chowdury"` spelling & safety invariants. |

---

## 1. 2027 Frontier Desktop-Agent Technology & Terminology Catalog

### 1.1 OpenAI — ChatGPT Skydive, Operator, CUA & Agents SDK
| Term / Capability | Technical Mechanism & Workflow | Relevance to DI Dive |
| :--- | :--- | :--- |
| **ChatGPT Skydive** | Native macOS/Windows desktop companion in ChatGPT desktop app processing continuous live screen video + microphone audio via GPT-6-class multimodal models; interprets voice **mid-sentence** and begins acting before speech ends. | Target UX benchmark; DI Dive matches local speed via zero-key Tier-0 CDP + Tier-1 UIA without streaming raw screen pixels to the cloud. |
| **Skydive On-Screen Annotations & Drawing** | Real-time click-through desktop overlays that highlight controls, point with arrows, draw callouts/shapes, and display step guidance directly over apps. | Upgrade `desktop_annotate` / `VisualOverlayForm` beyond `ring`/`box`/`banner` to include `arrow`, `callout`, `spotlight`, and multi-shape `shapes[]`. |
| **Human-in-the-Loop Instant Takeover & Watch Mode** | Moving the physical mouse or speaking verbally interrupts/redirects immediately; Double-`Esc` aborts; global hotkey (`Ctrl+Shift+Space`) summons companion; Watch Mode enforces heightened supervision on email/banking. | DI Dive surpasses with zero-physical-mouse default + hardware `Ctrl+Alt+Shift+P` + Double-`Esc` + `>80px` mouse takeover + call-scoped banking refusal; needs global summon hotkey & voice barge-in. |
| **Operator / CUA (`computer_use_preview`)** | Perception-action screenshot loop inside sandboxed browser/container with hard refusal boundaries on financial/credential actions and multimodal indirect prompt-injection (IPI) screen monitors. | DI Dive implements CaMeL taint (`evaluateCamelPolicy`), Spotlighting (`spotlightUntrustedText`), and Sensitive Window Auto-Pause locally. |
| **Agents SDK `needsApproval` & `onSafetyCheck`** | Programmatic `ComputerApprovalFunction` and `ComputerOnSafetyCheckFunction` hooks gating tool execution before side effects; failing/returning `false` halts execution fail-closed. | Mapped to DI Dive's `checkActionRisk(requireVerifiedApproval: true)` + `desktop_request_confirm` physical-input-only modal + `mcp-proxy.js` strict ASK ledger. |
| **Eval-Driven Reflexion Flywheel** | Captures structured runtime traces -> Reflexion root-cause analysis -> converts recurring failures into regression evals -> proposes human-reviewed harness/instruction updates (never silent self-rewriting code). | Adopted via `error-journal.jsonl` + `proposedIssues` (`autoCodeEditAllowed: false`) + real-Windows fault-injection suites. |

### 1.2 Anthropic — Computer Use API & Claude Code Architecture
| Term / Capability | Technical Mechanism & Workflow | Relevance to DI Dive |
| :--- | :--- | :--- |
| **Computer Use Toolset (`computer_toolset_20260801`)** | Unified desktop actions (`left/right/middle/double/triple_click`, `mouse_move`, `left_click_drag`, `scroll`, `type`, `key`, `hold_key`, `wait`, `screenshot`, **`zoom`**). | DI Dive covers all actions except first-class **`zoom`** magnified region capture and explicit `hold_key` duration support. |
| **`zoom` Precision Action** | Requests a magnified crop around target screen coordinates so vision models can accurately inspect tiny buttons/dense grids on 4K/HiDPI monitors without sending full-res screenshots every turn. | Add `zoomRegion` / `desktop_screenshot({ zoom: { x, y, radius, scale } })` returning DPI-exact `captureId` mapping. |
| **`CLAUDE.md` vs. Auto Memory (`MEMORY.md`)** | Two-tier guidance: explicit static project instructions (`CLAUDE.md`) vs. autonomous **Auto Memory** capturing user corrections, preferences, and recurring workflow habits from real conversations across sessions. | **Key Gap `L2`:** DI Dive has static seeds (`memory-seeds.json`) and error lessons, but lacks automatic distillation of real-conversation corrections/preferences. |
| **AutoDream / `/dream` Consolidation** | 4-phase background/idle memory consolidation modeled on REM sleep: **(1) Orient** -> **(2) Gather Signal** (parse session logs for corrections/resolved bugs) -> **(3) Consolidate** (merge duplicates, resolve contradictions, anchor dates) -> **(4) Prune & Index** (prevent context rot). | **Key Gap `L6`:** Add deterministic `consolidateMemory()` inside `CognitiveMemoryEngine` to promote repeated episodes into `procedural`/`skills`, merge duplicates, and resolve contradictory preferences. |
| **On-Demand Skills (`SKILL.md`)** | Modular procedural recipes loaded lazily by frontmatter trigger match so context tokens stay compact. | DI Dive has `skills[]` in `CognitiveMemoryEngine` + `replaySkill()`, currently under-wired to `queryMemory()` and HUD/HTTP APIs. |
| **Deterministic Lifecycle Hooks** | Shell/code hooks (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `UserPromptSubmit`, `Stop`) enforcing hard guardrails via exit codes (`exit 2` blocks) rather than relying on LLM compliance. | DI Dive enforces deterministic safety inside `DiDriveHub.executeTool()` and `mcp-proxy.js`; add deterministic post-turn learning & self-review hooks in `agent-runner.js`. |

### 1.3 Microsoft — UFO / UFO² / UFO³ & Power Automate Self-Healing
| Term / Capability | Technical Mechanism & Workflow | Relevance to DI Dive |
| :--- | :--- | :--- |
| **UFO² Desktop AgentOS (`HostAgent` + `AppAgent`)** | Hierarchical orchestration: `HostAgent` decomposes requests and delegates to app-scoped `AppAgents` over Windows UIA, Win32, and WinCOM. | Mirrors DI Dive's `HostSessionRouter` + `autonomous-orchestrator.js` + `swarm-engine.js` (`DesktopMutex`). |
| **UFO³ Agent Galaxy (`TaskConstellation` DAG + AIP)** | Directed Acyclic Graph task decomposition with cross-tool dependency barriers, MCP integration, and Agent Interaction Protocol. | Parallels DI Dive's `TaskQueuePlanner` FIFO + deferred tail barriers + `swarm-engine.js` parallel shards. |
| **Hybrid GUI–API Action Layer & Hybrid Control Detection** | Prefers native API/CLI/COM over GUI clicks; fuses Windows UIA tree with multimodal vision parsing only when controls lack accessibility metadata. | Core DI Dive 4-Tier Ladder (`local_workspace_cli` -> Tier-0 Chrome CDP -> Tier-1 Win64 UIA -> Tier-2 Delta Vision/OCR). |
| **Picture-in-Picture (PiP) Virtual Desktop Isolation** | Runs automation inside an isolated Windows Child Session (`wtsapi32.dll` + `mstscax.dll`) so user and agent operate concurrently with independent cursors/focus. | Implemented in `src/child-session.js` + `ChildSessionPipForm` (`DiDriveNative.cs:3240`), with documented Pro/Enterprise limits. |
| **Power Automate Self-Healing (`Retry -> Self-Healing -> Error Rule`)** | Invokes dynamic UI element re-identification strictly on selector/target failure, preserving clean-path speed and honoring explicit error rules. | Mirrors DI Dive's `runWriteWithSelfHealing()` (`+9.28 ms` median overhead); must extend into `desktop_batch_actions`. |

### 1.4 UiPath — Healing Agent
| Term / Capability | Technical Mechanism & Workflow | Relevance to DI Dive |
| :--- | :--- | :--- |
| **Just-in-Time (JIT) Multi-Strategy Recovery Cascade** | Intercepts UI target failure at runtime, inspects live DOM/UIA + visual state, and evaluates ranked deterministic + AI recovery strategies. | Adopted in `src/self-healing.js` + `CognitiveMemoryEngine.chooseRecoveryStrategy()`. |
| **Semantic Selectors (Intent-Based Fallback)** | Stores natural-language target intent at design time; zero overhead on healthy runs, activated on selector break to resolve renamed controls (e.g., `"Name"` -> `"First Name"`). | **Key Gap `H5`:** Synthesize cold semantic fingerprints from `{ name, expect, role }` when RefCache has no prior `ui_tree` entry. |
| **Dual-Mode Governance (`Self-Healing` vs. `Recommendation`)** | Admins/users configure whether the agent heals autonomously at runtime OR only logs structured fix recommendations (AI Trust Layer). | **Key Gap `U6`:** Add `healingMode: 'auto' | 'recommend_only' | 'off'` in `DiDriveHub` & HUD Settings. |
| **Obstructing UI Management** | Dismisses in-app popups (when authorized) OR minimizes/lowers unrelated non-sensitive external covering windows; combines with **Adaptive Smart Delays** and **CV Snapshot Fallback**. | **Key Gap `H5` & `H6`:** Add safe non-popup window refocus on occlusion + adaptive settle backoff `[180, 320, 500] ms`. |

### 1.5 Google — ReasoningBank, MaTTS & Project Mariner
| Term / Capability | Technical Mechanism & Workflow | Relevance to DI Dive |
| :--- | :--- | :--- |
| **ReasoningBank (ICLR 2026, `arXiv:2509.25140`)** | Closed-loop test-time agent memory distilling compact strategy-level reasoning memories from **BOTH successes and failures** (never raw dumps); retrieves top-k pre-task, self-judges outcome, writes back without weight updates. | Adopted for runtime errors; **Gaps `L2`, `L3`, `L4`** close the loop so **conversation successes, corrections, and failures** also distill into unified ReasoningBank rules. |
| **MaTTS (Memory-Aware Test-Time Scaling)** | Pairs test-time exploration/verification with ReasoningBank distillation so richer failure/success signals continuously sharpen strategy selection. | Connects DI Dive's `selfReview` (`auditCompletedTask`) + `runWriteWithSelfHealing` evidence trails into structured strategy confidence updates. |
| **Project Mariner & Teach-and-Repeat** | Human demonstrates a workflow once -> agent distills a reusable parameterized workflow -> replays with step-level verification and human pause/takeover controls. | **Key Gap `U5`:** Expose `CognitiveMemoryEngine.promoteReplayableSkill()` & `replaySkill()` via HTTP/MCP/HUD so users can save, inspect, and replay verified skills. |

### 1.6 Verified Academic Baselines Integrated in DI Dive
- **VeriGUI (ACL 2026, `2026.acl-long.1335`):** Trajectory/Action-Effect Verification (`verified: false` never succeeds).
- **VLAA-GUI (`arXiv:2604.21375`):** Completeness Verifier + `(action, stateHash)` Loop Breaker.
- **CUA-Recovery / ReRail (`arXiv:2610.27645`):** Structured 9-class failure taxonomy + deterministic strategy routing.
- **Learning from Failure (`arXiv:2606.31270`):** Inference-time failure distillation without weight/code mutation.
- **CUA-Skill (`arXiv:2601.21123`) & UI-Mem (`2602.05832`) / EchoPath (`2609.16635`):** Verified repeatability promotion + structured facts only (zero raw screenshot memory, avoiding visual-memory degradation from `2606.14106`).
- **CaMeL & Spotlighting / OWASP ASI06:** Untrusted surface isolation, taint propagation, and fail-closed memory admission.

---

## 2. Complete DI Dive v0.8.0 Function & Codebase Map

### 2.1 Core Node.js Runtime Modules (`src/`, 36 Files — Zero Runtime Dependencies)
| Module | Key Exported Functions / Classes | Frontier Capability Mapping |
| :--- | :--- | :--- |
| `src/hub.js` (`5,988` LOC) | `DiDriveHub`, `executeTool`, `_dispatchTool`, `_handleSmartPaste`, `_handleSelectFile`, `_handleCaptureSystemAudio`, `_handleOcrRegion`, `_handleRequestConfirm`, `_handleBatchActions`, `_handleWaitFor`, `_handleVisionLocate`, `_lookupCachedFingerprint`, `_getTargetAppMeta`, `getHealingMemoryStatus`, `getDailyLearningDigest`, 35+ Bearer loopback HTTP routes | Unified Local AgentOS Hub (MCP HTTP + SSE + Safety Mutex + Self-Healing + Telemetry + HUD/Companion server) |
| `src/self-healing.js` (`1,710` LOC) | `FAILURE_CLASSES` (9 + `HARD_SAFETY_BLOCK`), `WRITE_TOOLS_FOR_HEALING` (7), `isHardSafetyBlock`, `isNonIdempotentAction`, `classifyFailure`, `wasInputPotentiallySent`, `buildElementFingerprint` (8 attrs), `hashFingerprint`, `scoreFingerprintPair`, `matchFingerprintCandidates` (`>=0.52`, margin `>=0.12`), `evaluatePostcondition`, `runWriteWithSelfHealing`, `HealingMemoryStore` | VeriGUI + VLAA-GUI + CUA-Recovery + UiPath JIT Self-Healing Engine |
| `src/memory-engine.js` (`1,520` LOC) | `CognitiveMemoryEngine` (`recordErrorJournal`, `recordRecoveryOutcome`, `recallBeforeAction`, `chooseRecoveryStrategy`, `promoteReplayableSkill`, `replaySkill`, `getDailyDigest`, `inspectLearning`, `setLessonDisabled`, `deleteLearnedItem`, `resetAllLearning`, `admitMemoryWrite`, `recordVerifiedEpisode`, `queryMemory`), `tokenizeBilingual`, `inspectMemoryPoisoning`, `formatMemoryContextBlock` | Unified CoALA + ReasoningBank + OWASP ASI06 Memory & Continual Learning Engine |
| `src/memory-seeds.json` (`205` LOC) | Pre-seeded `semantic`, `procedural`, and `lessons` baseline from 1,000-scenario audit | Equivalent to baseline `CLAUDE.md` + domain playbooks |
| `src/security.js` (`876` LOC) | `AUTONOMY_MODES`, `normalizeAutonomyModeFailClosed`, `checkWindowSafety` (global pause for password/UAC; call refusal for banking), `classifyActionTier` (`tier_a/b/c`), `checkActionRisk` (`requireVerifiedApproval`), `detectPromptInjectionSignals`, `createProvenanceRecord`, `evaluateCamelPolicy`, `spotlightUntrustedText`, `validatePathSafety`, `redactSecrets`, `hardenTokenFileAcl` | OpenAI `onSafetyCheck`/`needsApproval` + CaMeL Taint + Spotlighting + Break-Glass Defense-in-Depth |
| `src/tools.js` (`1,268` LOC) | `TOOLS` (27 MCP tools with `POSTCONDITION_SCHEMA` & `HEALING_SCHEMA`), `TOOLSETS` (6 profiles), `normalizeParams`, `validateToolArgs` | Anthropic Computer Use / MCP 2025-11-25 Tool Catalog |
| `src/mcp-protocol.js` (`499` LOC) | `createMcpDispatcher`, `RESOURCES` (7 incl. `ui://di-dive/companion.html`), `PROMPTS` (5), `formatToolResult`, `notifications/progress` & `cancelled` | MCP 2025-11-25 / MCP Apps Standard |
| `src/mcp-server.js` (`792` LOC) | CLI (`install`, `uninstall`, `doctor`, `probe-mcp`, `hud`, `voice`, `build-native`, `prune-stale-native`), `checkRunningHubCompatibility` (`VERSION_SKEW`), `runDoctorReadOnly`, stdio MCP server | Zero-split-brain CLI & Multi-Client Stdio Entrypoint |
| `src/mcp-proxy.js` (`547` LOC) | `probeCompatibleSharedHub`, `createSharedHubProxy` (single-hub proxy, strict client `read_only`/`ask` non-escalation, single-use physical approval ledger) | Multi-Host Shared Hub Proxy |
| `src/mcp-probe.js` (`306` LOC) | `probeClientMcpConfig`, `probeAllConfiguredClients` (isolated temp-state live stdio verification across 8 hosts) | Real MCP Contract Verifier |
| `src/agent-runner.js` (`4,377` LOC) | `runNaturalCommand`, `runVoiceAudioCommand`, `parseDeterministicCommand`, `normalizeVoiceTranscript`, `correctVoice`, `transcribeAudioAutoLang`, `answerQuestion`, `runGuidedDemo`, `isCompoundMultiActionCommand` | Hybrid Deterministic + Local Subscription Host + Gemini Fallback Runner |
| `src/prompt-compiler.js` (`676` LOC) | `compileExecutionContract` (6-pass compiler), `resolveSelfCorrection`, `extractNegatedActions`, `classifyDomainAndProject`, `assessActionability` (`execute`/`confirm_required`/`clarify_required`/`blocked_safety`) | Compile-Then-Execute Bilingual Meta-Prompt & Disambiguation Engine |
| `src/autonomous-orchestrator.js` (`1,219` LOC) | `normalizeAndGroundUtterance`, `guardTranscriptCorrection`, `collapseSpelledTokens`, `extractFuzzyEntityHints`, `deconstructExecutionPlan`, `buildCapabilityManifest`, `compileOrchestratorPrompt`, `createCommandDeadline`, legacy `recordVerifiedSkill`/`loadSkillMemory`/`matchProceduralSkill` | 5-Stage Voice/Text Orchestrator & Freshness TTL Gate |
| `src/workflow-continuity.js` (`871` LOC) | `discoverLocalProjects`, `resolveProjectAndToolNavigation`, `auditCompletedTask`, `runSelfReviewedWorkflow`, `ContinuityCheckpointStore`, `executeRecoverableWorkflow` | Project Navigation + Self-Review + Host-Independent Checkpointing |
| `src/diagnosis-workflow.js` (`938` LOC) | `detectUtteranceLanguage`, `classifyProblemReport`, `analyzeDiagnosticEvidence`, `collectLocalSystemEvidenceReadOnly`, `planAuthorizedWorkflow`, `evaluateWorkflowAuthorization`, `executeAuthorizedWorkflow`, `HostContextStore` | Facts-vs-Hypotheses Diagnosis & Per-Host Context Preservation |
| `src/task-planner.js` (`507` LOC) | `TaskQueuePlanner`, `classifyFollowUpRelation`, `mergeTaskPrompts`, `selectOptimalTechRoute`, `splitOrderedUserStages` | Sequential FIFO + Delta Amendment Merge Planner |
| `src/swarm-engine.js` (`496` LOC) | `DesktopMutex`, `classifyTaskTeam`, `decomposeGoalIntoTasks`, `runSwarmOrchestration` | UFO³-style Multi-Team Parallel Orchestrator with Win32 Mutex |
| `src/chrome-federation.js` (`1,175` LOC) | `probeChromeHubs` (`:17380–:17410`), `callChromeTool`, `normalizeChromeToolArgs`, `mapDomRectToScreen`, `mapScreenPointToDom`, `tryAutoChromeCdp{Click,Scroll,Drag,Type,Hotkey,InspectEditable}`, `adviseBrowserHandoff` | Tier-0 Federated Chrome CDP/WebMCP Bridge |
| `src/cdp-direct.js` (`909` LOC) | `discoverCdpPortForProcess`, `SimpleCdpSession` (zero-dep RFC6455 WS), `cdpClick`, `cdpScroll`, `cdpDrag`, `cdpInsertText`, `cdpDispatchKey`, `cdpInspectActiveEditable`, `cdpEvaluate` | Tier-B.1 Direct Loopback Chromium/Electron CDP Driver |
| `src/capture-coords.js` (`148` LOC) | `imagePointToScreen`, `screenPointToImage`, `screenPointToAbsoluteMouse`, `minimumJerkProfile`, `computeStraightLineDurationMs`, `sampleStraightLineTrajectory` | Per-Monitor DPI v2 & Negative Multi-Monitor Math (`<=1 px`) |
| `src/child-session.js` (`87` LOC) | `getChildSessionStatus`, `launchChildSessionPip`, `stopChildSessionPip`, `CHILD_SESSION_LIMITS` | Microsoft UFO² / UiPath PiP Windows Child Session Isolation |
| `src/vision-fallback.js` (`421` LOC) | `locateElementWithVision`, `buildVisionPrompt`, `mapCropToScreenCoords` (`gemini-4-neon` / `gemini-helium`) | Tier-2 Selective Vision Grounding |
| `src/workspace-ops.js` (`531` LOC) | `listAvailableDrives`, `resolveUserFolder` (EN+BN), `listFolder`, `findFiles`, `readFileSnippet`, `createFolder`, `getWorkspaceOverview` | UFO² Hybrid API Fast-Path for Local Filesystem |
| `src/mail-intent.js` (`50` LOC) | `parseGmailIntent`, `assessGmailNavigation` (verified compose-only, never auto-sends) | Deterministic Draft-Safe Mail Fast-Path |
| `src/host-router.js` (`380` LOC) + `src/hosts/{antigravity,claude,codex,deepseek,session-store}.js` + `src/antigravity-host.js` (`1,220` LOC) | `HostSessionRouter`, strict no-silent-cross-host routing, fail-closed permission defaults (`DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS` opt-in off), session pinning, emergency stop | Multi-Host Local Subscription AI Router (Antigravity, Claude Code, Codex, DeepSeek) |
| `src/voice-engine.js` (`744` LOC) + `src/voice-live.js` (`1,051` LOC) + `src/voice-policy.js` + `src/stream-transcription.js` + `src/openai-live-transcription.js` + `src/provider-health.js` | Native WASAPI Python worker, local Whisper + Bengali ONNX detection, Gemini Live 1 Bidi WS, OpenAI Realtime STT, `classifyVoiceInput` (wake/TTL/stop), circuit-breaker provider health | Multilingual EN/BN/Banglish Voice Stack |
| `src/config.js` (`410` LOC), `src/native-bridge.js` (`502` LOC), `src/telemetry.js` (`337` LOC) | Dual `DI_DIVE_*`/`DI_DRIVE_*` env compatibility, conservative `~/.di-drive -> ~/.di-dive` migration, `NativeBridge` watchdog + hot-reload + deployment-mode detection, privacy-scrubbed local `LocalTelemetry` | Enterprise Lifecycle, Migration & Observability |

### 2.2 Native OS Engines & UI Surfaces
- **Windows Native Engine (`native/windows/DiDriveNative.cs`, `12,129` LOC, zero external SDK, `csc.exe`):**
  - **7 WinForms UI/OS Classes:** `ConfirmHudForm` (rejects `LLMHF_INJECTED`/`LLKHF_INJECTED`), `VisualOverlayForm` (`WS_EX_TRANSPARENT|TOPMOST|NOACTIVATE` + `WDA_EXCLUDEFROMCAPTURE` + virtual pointer reticle `di-dive-vptr-1`), `DockHoverTipForm`, `CompanionDockForm` (host-docked Skydive strip), `ChildSessionRdpHost` + `ChildSessionPipForm` (`mstscax.dll` PiP), `HotkeyWindow` (`Ctrl+Alt+Shift+P` + Double-`Esc`).
  - **31 JSON-RPC Handlers:** `ping`, `get_cursor_pos`, `probe_point`, `resolve_capture_point`, `inspect_focused_editable`, `notify`, `child_session`, `touch_allowlist`, `list_windows`, `get_active_window`, `focus_window`, `launch_app`, `ui_tree` (extracts all 8 fingerprint attributes), `find_elements`, `invoke`, `set_value`, `select_file_dialog`, `move`, `click` (TryGetClickablePoint + 3x3 hit-test + straight-line minimum-jerk + mouse takeover guard), `drag`, `type_text`, `hotkey`, `scroll`, `screenshot` (DWMWA bounds + `captureId` + 8x8 FNV-1a delta + SoM + `PrintWindow`), `annotate`, `virtual_pointer_move`, `clipboard` (rich snapshot/restore), `safety`, `dock_companion`, `capture_system_audio` (COM WASAPI loopback), `request_confirm`, `ocr_region` (WinRT `Windows.Media.Ocr`).
- **macOS Native Engine (`native/macos/DiDriveMac.swift`, `3,751` LOC, Universal2 `arm64`+`x86_64`):** Wire-compatible AXUIElement, CGEvent/CGEventTap, Vision OCR, ScreenCaptureKit capture/audio, Carbon `Ctrl+Opt+Shift+P` kill switch.
- **Command HUD (`ui/hud.html`, `4,145` LOC) & MCP App Side-Pane (`ui/companion-app.html`, `911` LOC):** Assistant voice/text bar, "Ask while working" live preview, Activity step timeline, Screen & Overlay preview (`Show Pointer in Recordings` human-only toggle), 27-tool console + Chrome Federation probe, Security & Audit disclosure table, Daily Learning Digest & Controls panel, Settings (Voice, Host selector, Permission mode, Diagnostics).

---

## 3. Skydive & Frontier Capability Parity Matrix

| Capability Domain | ChatGPT Skydive / OpenAI | Anthropic CU / Claude Code | MS UFO²/³ / Power Automate | UiPath Healing Agent | Google ReasoningBank / Mariner | DI Dive `v0.8.0` Status | Priority |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- | :-: |
| **Zero-Physical-Mouse Background Control** | No (shares cursor) | No | Partial (UIA/PiP) | Partial (Simulate/PiP) | Browser VM | **Surpasses** (4-tier CDP/UIA/Win32/VPtr, `0 px` delta) | Maintain |
| **OS Accessibility Tree + Hybrid API** | Vision stream | Screenshot | Native UIA + API | Modern UIA/DOM | DOM/Vision | **Surpasses** (Tier-0 CDP + Tier-1 Win64 UIA + Workspace CLI) | Maintain |
| **DPI & Multi-Monitor Click Accuracy** | Vision coords | Screenshot + `zoom` | UIA bounds | Selectors + Anchors | Browser coords | **Surpasses** (`captureId`, 3x3 hit-test, `<=1 px` 100-200% DPI) | Maintain |
| **Anthropic `zoom` Magnified Region Inspect** | Live stream | **Yes (`zoom`)** | No | CV crop | No | **Gap (`U2`)**: raw `region` exists, no `zoom` helper/scale | **P1** |
| **Single-Step Self-Healing (9 Classes)** | Model retries | Model retries | Retry->Heal->Rule | JIT Multi-Strategy | Re-plan | **Achieved** (`12/12` real-Windows, `0` wrong clicks) | Harden |
| **Multi-Step Batch Self-Healing + Checkpoints** | Session loop | Hooks + Resume | DAG + State | Workflow Recovery | Task state | **Gap (`H1`)**: `_handleBatchActions` bypasses healing & checkpoints | **P0** |
| **Healing Governance Mode (`auto`/`recommend`)** | Fixed | Hooks | Error Rule | **Dual-Mode Trust Layer** | Config | **Gap (`U6`)**: always-on heal, no `recommend_only` mode | **P1** |
| **Runtime Error Learning (Error Journal + Recall)** | Offline evals | Manual/Hooks | Limited | Insights | **ReasoningBank** | **Achieved** (`0% -> 100%` warm recall, `-40%` attempts) | Unify |
| **Real Conversation & Correction Auto-Learning** | Memory | **Auto Memory (`MEMORY.md`)** | Context memory | N/A | **Success+Failure** | **Gap (`L1–L4`)**: split skill file; zero correction/pref distillation | **P0** |
| **Memory Consolidation ("AutoDream")** | Cloud | **4-Phase `/dream`** | No | No | **ReasoningBank** | **Gap (`L6`)**: no dedup/contradiction/episode->skill pass | **P0** |
| **Teach-and-Repeat Skill Replay UI/API** | No | `SKILL.md` | Workflows | Studio | **Teach & Repeat** | **Partial (`U5`)**: backend `replaySkill` exists, no HTTP/HUD/MCP UX | **P1** |
| **Bilingual EN / BN / Banglish NLU & Self-Correction** | Multilingual LLM | Multilingual LLM | EN-first | EN-first | Multilingual | **Partial (`N1–N5`)**: Banglish negations & mid-sentence fixes missed | **P0** |
| **Skydive On-Screen Overlays (Arrow/Callout/Pin)** | **Draw/Point/Annotate** | No | No | Highlight | No | **Partial (`U1`)**: `ring`/`box`/`banner` only; no `arrow`/`callout`/`shapes[]` | **P1** |
| **Global Quick-Summon Hotkey** | **`Ctrl+Shift+Space`** | Terminal | Tray | Tray | Browser | **Gap (`U4`)**: only Kill Switch global; `Alt+M` HUD-local | **P1** |
| **Full-Duplex Live Voice Barge-In** | **Mid-sentence interrupt** | Text/Voice | Text | No | No | **Partial (`U3`)**: mouse/Esc abort works; voice barge-in turn-based | **P2** |
| **Non-Bypassable Safety / OWASP ASI06 / Privacy** | Cloud stream | Hooks + Sandbox | PiP | AI Trust Layer | Cloud VM | **Surpasses** (100% local, `ConfirmHudForm`, CaMeL, ASI06) | Maintain |

---

## 4. Deep 5-Axis Technical Audit (Code-Verified Findings)

### 4.1 Audit (a): Automatic Learning from BOTH Error Logs AND Real Conversations / Task Outcomes

**Finding:** DI Dive `v0.8.0` has a strong **runtime error-learning loop** inside `CognitiveMemoryEngine` (`src/memory-engine.js`) + `src/self-healing.js`, **but it does NOT yet automatically learn from real conversations, user self-corrections, or all task outcomes.** Seven concrete gaps were confirmed directly in source code:

1. **`L1` [P0] — Fragmented Dual Skill Store (`skill-memory.json` vs. `cognitive-memory.json`):**
   - `src/agent-runner.js:2814` and `3949` still call legacy `recordVerifiedSkill(hub.stateDir, ...)` in `src/autonomous-orchestrator.js:468`, writing to `~/.di-dive/skill-memory.json`—a separate file disconnected from `CognitiveMemoryEngine` (`~/.di-dive/cognitive-memory.json`).
   - Result: Skills learned from real user turns are invisible to `getDailyDigest()`, `/api/learning/lessons`, `replaySkill()`, HUD controls, and `resetAllLearning()`.
2. **`L2` [P0] — Zero Distillation of Real-Conversation Self-Corrections & User Preferences:**
   - `src/prompt-compiler.js:55` (`resolveSelfCorrection`) and `:122` (`extractNegatedActions`) detect user corrections (`"WhatsApp না, Telegram ওপেন করো"`, `"not Chrome, open Edge"`) and standing style/safety preferences (`"plain text, no asterisks"`, `"draft only, don't send"`), **but discard them when the turn ends**.
   - Explicit teaching/preference phrases (`"মনে রেখো..."`, `"always..."`, `"never..."`, `"from now on..."`, `"ভুল হয়েছে, X না Y"`) are never distilled into `CognitiveMemoryEngine` (`lessons` / `semantic`).
3. **`L3` [P0] — Deterministic Commands, Gemini Tool Loops & Failed Host Conversations Are Invisible to Learning & Error Journal:**
   - `runNaturalCommand` deterministic path (`src/agent-runner.js:1995-2387`) only appends to an ephemeral 8-turn RAM array (`hub._conversationMemory`)—zero writes to `recordVerifiedEpisode()` on success and zero writes to `recordErrorJournal()` on failure (`failedError`).
   - Gemini agent loop (`src/agent-runner.js:3009-3380`) never writes verified outcomes or errors into `CognitiveMemoryEngine`.
   - Failed or unverified host turns (`isHostUnverified` at `:2766`, `hostErr` catch at `:2941`, `isAgUnverified` at `:3902`) never log to `error-journal.jsonl`, so repeated conversational/host failures never surface in `proposedIssues` or Daily Digest.
   - Successful host turns (`:2823`) omit `project: executionContract.project`, hardcoding `'general'`.
4. **`L4` [P0] — Disconnected Recall Silos (`queryMemory()` Omits `recoveryLessons` & `skills`):**
   - `CognitiveMemoryEngine.queryMemory()` (`src/memory-engine.js:1345-1350`) builds `flatDocs` from `[semantic, procedural, lessons, episodic]` ONLY—completely excluding `recoveryLessons` and `skills`.
   - Conversely, `recallBeforeAction()` (`src/memory-engine.js:801`) queries ONLY `recoveryLessons`, never checking verified `skills` or conversation-distilled `lessons`.
5. **`L5` [P0] — `selfReview` (`auditCompletedTask`) Is Passive & Unwired:**
   - `runSelfReviewedWorkflow()` (`src/workflow-continuity.js:468`) is never imported or called in production code.
   - `auditCompletedTask()` (`src/agent-runner.js:2925`) computes `selfReview.gaps` only in the return JSON; detected gaps (unverified receipts, failed steps, constraint warnings) never log to `error-journal.jsonl` or trigger Reflexion lesson distillation.
6. **`L6` [P0] — No Automatic Memory Consolidation ("AutoDream" Cycle):**
   - Repeated verified `episodic` entries accumulate up to `TIER_CAPS.episodic = 200` and rotate out without ever consolidating recurring verified multi-step workflows into `procedural` playbooks or `skills`, deduplicating overlapping entries, or resolving superseded preferences.
7. **`L7` [P1] — Incomplete Daily Digest & HUD Learning Controls:**
   - `getDailyDigest()` (`src/memory-engine.js:1018`) and `ui/hud.html` (`#learningDigestPanel`) only expose runtime `recoveryLessons` and `skills`. Conversation-learned preferences/corrections, consolidated episodes, and conversation failures are not itemized, and there are no HTTP/HUD actions for `consolidate` or `replaySkill`.

### 4.2 Audit (b): Self-Healing Recovery Gaps Across All 9 Failure Classes & Multi-Step Workflows

| # | Failure Class | v0.8.0 Coverage | Verified Gaps Found in Source (`src/self-healing.js` & `src/hub.js`) |
| :-: | :--- | :--- | :--- |
| **1** | `TARGET_GONE` | 8-attr fingerprint refind + ambiguity reject (`AMBIGUOUS_TARGET`) | **`H5`:** If caller didn't run `ui_tree` first (`targetFp === null`), `TARGET_GONE` aborts immediately without synthesizing a cold Semantic Intent fingerprint from `{ name, expect, role }`. Also **`H1`:** `_handleBatchActions` (`hub.js:4286`) blindly picks `matches[0]` without ambiguity margin! |
| **2** | `TARGET_MISMATCH` / `TARGET_OCCLUDED` | Blocker evidence + opt-in `allowDismissPopups` | **`H5`:** Does not distinguish occlusion by an unrelated non-sensitive normal window (which can be healed via safe `refocus_window` without dismissing any popup!) vs. an in-app modal/TopMost popup. |
| **3** | `CAPTURE_STALE` | Recapture when semantic anchor present | **`H8`:** `self-healing.js:1416` swaps `captureId` on fresh screenshot but leaves old raw `(x, y)` pixels un-remapped if the window resized/moved; should prefer re-binding `ref` via `targetFp` when available. |
| **4** | `NO_EFFECT` | Wait `[180, 280] ms` on `postcondition` + `alternate_uia_pattern` | **`H3`:** `_healingAlternatePattern` set for `desktop_set_value` (`self-healing.js:1555`) is **never handled** in `hub.js` (only `desktop_click:2319` reads it!). **`H6`:** Fixed `180/280 ms` wait misses slower Electron/WebView2 async renders (`700–1200 ms`). |
| **5** | `WRONG_WINDOW` | Refocus + sensitive-window re-check | Clean on single tools; **bypassed inside `desktop_batch_actions` (`H1`)**. |
| **6** | `NO_BACKGROUND_PATH` | Escalates `desktop_click` -> UIA `Invoke` (zero physical mouse) | Does not try auto-CDP fallback on Chromium/Electron windows when `cdpPort` wasn't initially cached; **`desktop_scroll` and `desktop_drag` are excluded from `WRITE_TOOLS_FOR_HEALING` (`H2`)**. |
| **7** | `APP_BUSY_OR_CRASHED` | Backoff `220/450 ms` + `get_window_info` + opt-in `allowRelaunch` | Does not verify post-relaunch process readiness via `wait_for(windowTitle)` / re-bind `targetFp` before retrying the action. |
| **8** | `ENGINE_OR_CDP_DEAD` | Watchdog restarts `hub.native` + reloads `safety-state.json` + `ping` | **`H4`:** After native restart, `RefCache` is empty, wasting an extra retry on `TARGET_GONE` instead of immediately re-binding `targetFp`. Also lacks **CDP hub failover** (probing alternate online `:17380–:17410` hub or safe UIA fallback when a Chrome hub dies). |
| **9** | `VERSION_SKEW` | Fail-closed `[VERSION_SKEW]` with reconnect instructions | Verified solid (`12/12` test pass). |
| **Multi-Step** | `desktop_batch_actions` (`hub.js:4179-4430`) | Step loop + `verifyAfter` (`retryOnce`) | **`H1` [CRITICAL]:** Calls `this._dispatchTool()` directly—completely bypassing `runWriteWithSelfHealing`, `recallBeforeAction`, `error-journal.jsonl`, `ContinuityCheckpointStore` (`hub.continuityStore` unused in batch!), and `evaluatePostcondition()` (`H7` schema split between `verifyAfter` and `postcondition`). |

### 4.3 Audit (c): Natural Bengali / English / Banglish Instruction Understanding & Disambiguation

1. **`N1` [P0] — Mid-Sentence Self-Corrections Missed:** `resolveSelfCorrection()` (`src/prompt-compiler.js:55-115`) requires `^` anchors. Real spoken/typed commands like `"Chrome খোলো, না Chrome না, Edge খোলো"`, `"Open Notepad — actually not Notepad, open Calculator"`, or `"WhatsApp-এ না, Telegram-এ ড্রাফট করো"` fail to resolve `rejected` vs. `chosen`.
2. **`N2` [P0] — Romanized Banglish Negations & Draft Constraints Unrecognized:** Neither `NEGATION_CONSTRAINT_RULES` (`prompt-compiler.js:29`), `NEGATIVE_CONSTRAINT_PATTERNS` (`workflow-continuity.js:35`), `NEGATION_POLARITY_RE` (`autonomous-orchestrator.js:684`), nor `parseGmailIntent` (`mail-intent.js:8`) recognize Romanized Banglish negations (`korbena`, `korona`, `korben na`, `pathabena`, `pathao na`, `publish korbena`, `delete korona`, `push korbena`, `deploy korbena`, `shudhu draft`, `only draft rakho`). A user typing `"Gmail e reply pathabena, shudhu draft koro"` can miss `do_not_send` + `draft_only`!
3. **`N3` [P0] — No Standing User Preference / Correction Extractor:** No deterministic recognizer extracts explicit user rules (`"মনে রেখো..."`, `"always..."`, `"never..."`, `"from now on..."`, `"এখন থেকে..."`) or correction pairs (`"X না, Y"`, `"ভুল করেছো..."`) into structured ASI06-screened memory candidates.
4. **`N4` [P1] — Pending Clarification Order-of-Operations Bug:** In `runNaturalCommand` (`src/agent-runner.js:1951`), `parseDeterministicCommand()` runs **before** checking `contextStore.getPendingClarification(hostId)` (`:2417`). Short user clarification answers (e.g. `"Cancel"`, `"বাদ দাও"`, `"Chrome"`, `"Notepad"`) can be hijacked by deterministic commands instead of resolving or cancelling the pending question cleanly.
5. **`N5` [P1] — Colloquial Bangladeshi Bengali & Banglish Verbs/Entities:** Expand colloquial variants (`খুইলা দাও`, `বন্ধ কইরা দাও`, `পাঠাইস না`, `ডিলিট করিস না`, `মুইছা দিস না`, `আগে ... পরে ...`, `khulo`, `bondho koro`, `thamo`) and Banglish language detection (`detectUtteranceLanguage` returning `'bn'` or `'banglish'` metadata while preserving Bengali reply friendliness).

### 4.4 Audit (d): Skydive UX & Control Parity Gaps

1. **`U1` [P1] — Richer Skydive Visual Annotations:** Extend `desktop_annotate` schema (`src/tools.js`) & `VisualOverlayForm` (`native/windows/DiDriveNative.cs:1007, 10642`) with `kind: 'arrow' | 'callout' | 'spotlight'`, `fromX`/`fromY` -> `toX`/`toY`, and `shapes[]` array for multi-step numbered guidance pins (while preserving 100% `HTTRANSPARENT` click-through and `WDA_EXCLUDEFROMCAPTURE` default).
2. **`U2` [P1] — Anthropic-Style `zoom` Magnified Region Capture:** Add optional `zoom: { x, y, width?, height?, factor? }` to `desktop_screenshot` (or dedicated helper inside `_handleScreenshot`) producing a clean high-detail cropped image around `(x, y)` with exact `captureId` screen-space remapping (`<= 1 px` error across 100–200% DPI).
3. **`U3` [P2] — Full-Duplex Mid-Sentence Voice Barge-In:** Wire streaming partial-transcript stop/redirect hooks in `hub.js` (`/api/voice/native/command` + `voice-live.js`) so speaking `"stop"` / `"থামো"` / `"wait, not that"` while a run is executing immediately cancels `_activeRunAbort` without waiting for turn end.
4. **`U4` [P1] — Global Quick-Summon Hotkey (`Ctrl+Shift+Space`):** Register an opt-in configurable global summon hotkey alongside `Ctrl+Alt+Shift+P` in `HotkeyWindow` (`DiDriveNative.cs:3337`) that focuses/toggles the Companion Dock or HUD command input from any app.
5. **`U5` [P1] — "Teach & Repeat" Skill Replay & Memory Consolidation API/UI:** Expose `POST /api/learning/consolidate`, `POST /api/learning/skills/replay`, and `GET /api/learning/skills` in `src/hub.js`, plus a **Conversation Lessons & Replayable Skills** sub-table and **"Consolidate Now"** button in `ui/hud.html` (`#learningDigestPanel`).
6. **`U6` [P1] — UiPath-Style Healing Governance Mode:** Add `healingMode: 'auto' | 'recommend_only' | 'off'` (`POST /api/safety` / `desktop_safety`) so `recommend_only` diagnoses failures, records recommended strategy in `evidence` + Daily Digest, and performs `0` automatic recovery retries.
7. **`U7` [P2] — macOS Native Parity Backlog:** Port `probe_point`, `resolve_capture_point`, `inspect_focused_editable`, and 8-attribute AX fingerprint extraction into `native/macos/DiDriveMac.swift` in a dedicated macOS parity sprint.

### 4.5 Audit (e): Global Release Stability Requirements (`v0.8.0` -> `v0.9.0` -> `v1.0.0`)

**Verified Clean in `v0.8.0`:**
- Canonical rename (`di-dive`, `DI_DIVE_*` with 2-release `DI_DRIVE_*` fallback, conservative `~/.di-drive -> ~/.di-dive` migration preserving pause/kill-switch/stricter mode).
- Exact owner spelling (**Yusuf Chowdury**) across active code & packaging, guarded by `test/v083-field-findings.test.js`.
- All 4 host adapters (`antigravity-host.js`, `hosts/claude.js`, `hosts/codex.js`, `hosts/deepseek.js`) default to asking permissions; skipping requires explicit `DI_DIVE_ALLOW_DANGEROUS_SKIP_PERMISSIONS=1` and is blocked in `read_only`/`ask`.
- 9-asset coordinated Windows + macOS GitHub Release workflow (`release-cross-platform.yml`) with strict tag == `package.json` version gate, `build-sea.js --stage --bundle-node --verify-staged`, and strict `sha256sum -c --strict`.

**Required for `v0.9.0` Global Release Stability:**
- **`R1` CI Matrix & Stress Gate:** Update `.github/workflows/ci.yml` to test Node `['18', '20', '22', '24']`, run `node scripts/build-sea.js --verify`, and run deterministic smoke/stress checks (`node scripts/run-100k-stress-audit.js`).
- **`R2` Signing & SmartScreen/Gatekeeper Disclosure:** Until Azure Trusted Signing (`AZURE_*`) and Apple Developer ID/Notary (`APPLE_*`) secrets are provisioned, keep honest "Unsigned Community Preview" disclosure in release notes and `/didive` landing page; never fabricate signed status.
- **`R3` Zero-Split-Brain Upgrade & Sibling-Hub Protection:** Keep single-hub proxy attachment, `VERSION_SKEW` fail-closed diagnostics, and `di-dive prune-stale-native` strictly scoped so Antigravity/DeepSeek/Codex/Claude Chrome hubs (`:17380–:17410`) are never disrupted.
- **`R4` User-Facing Brand Hygiene (`DI Dive` vs. legacy `DI Drive`):** Replace remaining user-facing `"DI Drive"` messages in `src/hub.js` (`lines 1848, 1858, 4196`), `src/agent-runner.js` (`lines 697, 711, 800, 2248, 3000`), `src/voice-live.js` (`line 25`), and `src/mcp-protocol.js` while keeping internal compatibility aliases (`di-drive` bin, `didrive://` resources, `DI_DRIVE_*` env) intact for 2 releases.
- **`R5` 6-File Version Lockstep:** Bump `0.8.0 -> 0.9.0` atomically across `package.json`, `packaging/winget/*.yaml`, `packaging/homebrew/di-dive.rb`, `installer/windows/di-dive-setup.iss`, and `installer/windows/AppxManifest.xml`, verified by `build-sea.js --verify`.
- **`R6` Non-Negotiable Release Acceptance Gate:** `npm run test:unit` (0 failures), `node scripts/run-100k-stress-audit.js` (`>=100,000` real assertions, 0 failures), `test:real-click-accuracy`, `test:real-self-healing`, `test:real-learning`, `smoke:runtime`, `probe-mcp`, live `:17420` read-only demo, and `0` owner-name typos across both `Yusufchy/di-dive` and `digitalintelligence.review/didive`.

---

## 5. Prioritized `v0.9.0` Engineering Spec (Actionable Blueprint for `@parity-engineer`)

> **Hard Safety Invariants (NEVER WEAKEN):**
> 1. Zero weakening of `HARD_SAFETY_BLOCK`, sensitive windows (password/UAC global pause; banking/payment call refusal), human-only resume, pause/kill-switch, `read_only`/`ask` non-escalation, `ConfirmHudForm`, CaMeL taint, Spotlighting, pre-click hit-testing, `0 px` physical mouse default, or `NON_IDEMPOTENT_UNCERTAIN` guard.
> 2. OWASP ASI06 Fail-Closed Learning: NEVER admit untrusted surfaces (`UNTRUSTED_UIA`, `UNTRUSTED_WEB`, `UNTRUSTED_CLIPBOARD`, `UNTRUSTED_OCR`), tainted runs, prompt-injection patterns, safety-bypass rules, secrets, raw typed text, clipboard payloads, or screenshots into ANY memory tier.
> 3. Canonical naming: **DI Dive** / `di-dive`, owner **Yusuf Chowdury** (zero typos).

### P0 — Must-Implement Core Upgrades in `v0.9.0`

#### Spec P0.1 — Unified Automatic Continual Learning (Errors + Conversations + Outcomes + AutoDream)
- **Files:** `src/memory-engine.js`, `src/agent-runner.js`, `src/autonomous-orchestrator.js`, `src/hub.js`
- **Changes:**
  1. **Eliminate Split Skill Store (`L1`):** Route `agent-runner.js` verified skill writes directly into `hub.memoryEngine.promoteReplayableSkill(...)` / `admitMemoryWrite('procedural', ...)` (keeping `loadSkillMemory`/`recordVerifiedSkill` in `autonomous-orchestrator.js` as thin backward-compatible helpers if called standalone, while `DiDriveHub` uses `CognitiveMemoryEngine` exclusively).
  2. **Conversation Learning Extractor (`L2`):** Add `extractConversationLearnings({ rawPrompt, normalizedPrompt, selfCorrection, negatedActions, domain, project, outcome, selfReview, tainted })` + `CognitiveMemoryEngine.recordConversationOutcome(...)`:
     - Distills **user self-corrections** (`rejected -> chosen`, e.g., `"WhatsApp না, Telegram"` -> preference/disambiguation lesson scoped to `project`/`domain`, tagged `source: 'TRUSTED_USER'`).
     - Distills **explicit user rules/preferences** (`"always draft only"`, `"plain text, no asterisks"`, `"মনে রেখো..."`, `"from now on..."`) after passing `inspectMemoryPoisoning()` + `SAFETY_BYPASS_LESSON_RE` + `redactSecrets()` (explicitly blocking any rule that tries to disable safety/confirm/kill-switch/read_only!).
     - Records **verified task outcomes** from **ALL** execution modes in `agent-runner.js` (deterministic commands, local subscription host turns, and Gemini tool loops) with accurate `project: executionContract.project` & `domain: executionContract.domain`.
     - Logs **failed/unverified conversation turns & `selfReview.gaps`** (`L3`, `L5`) into `error-journal.jsonl` (category `CONVERSATION_FAILED` / `UNVERIFIED_RECEIPT` / `SELF_REVIEW_GAP`) so repeated host/workflow failures automatically generate `proposedIssues` (`autoCodeEditAllowed: false`) in the Daily Digest!
  3. **Cross-Silo Unified Retrieval (`L4`):** Update `CognitiveMemoryEngine.queryMemory()` to also score and return top verified non-disabled `recoveryLessons` and `skills` (included in `formatMemoryContextBlock()` as inert grounding context).
  4. **Deterministic 4-Phase Memory Consolidation (`L6` — AutoDream):** Add `CognitiveMemoryEngine.consolidateMemory({ nowMs, promoteEpisodeThreshold = 2 })`:
     - **Orient:** Prune expired/superseded entries (`pruneExpiredLearning`).
     - **Gather Signal:** Group verified `episodic` entries by normalized `(project, domain, intentSignature)` and scan recent `error-journal.jsonl` for repeated unrecovered patterns.
     - **Consolidate:** Auto-promote verified workflows repeated `>= 2` times into `procedural` playbooks / replayable `skills`; merge duplicates (summing `useCount`); resolve contradictory user preferences (newer verified `TRUSTED_USER` preference supersedes older conflicting rule in same scope).
     - **Prune & Index:** Enforce `TIER_CAPS`, redact any residual secret patterns, persist atomically, and return `{ merged, promotedSkills, resolvedContradictions, pruned }`.
     - Trigger automatically after every N verified runs (e.g., every 10 episodes) and expose via `POST /api/learning/consolidate`.
  5. **Expand Daily Digest (`L7`):** Include `conversationLearning` (`episodesRecorded`, `correctionsLearned`, `preferencesLearned`, `lastConsolidatedAt`) alongside `newFailures`, `learned` (`lessons`, `skills`), and `needsHuman` (`proposedIssues`).

#### Spec P0.2 — Multi-Step Self-Healing, Batch Checkpointing & Recovery Gap Closures
- **Files:** `src/self-healing.js`, `src/hub.js`, `src/workflow-continuity.js`, `src/tools.js`
- **Changes:**
  1. **Wire Self-Healing & Checkpoints into `desktop_batch_actions` (`H1`):**
     - Inside `DiDriveHub._handleBatchActions`, dispatch write steps (`WRITE_TOOLS_FOR_HEALING.has(mappedTool)`) through `runWriteWithSelfHealing()` (respecting `params.healing` & `hub.healingMode`, while holding the existing `_holdsDesktopMutex: true` lock so mutexes never deadlock!).
     - Replace blind `grounded?.matches?.[0]` (`hub.js:4286`) with ambiguity-checked matching (`matches.length === 1` OR `matchFingerprintCandidates` passing `minScore >= 0.52` and `margin >= 0.12`, refusing ambiguous twins with `AMBIGUOUS_TARGET`!).
     - Optionally create/update a `ContinuityCheckpointStore` record per multi-step batch (`checkpointId` returned in batch response; supports `resumeCheckpointId` to skip already-completed steps and never re-run completed/uncertain consequential steps!).
  2. **Expand `WRITE_TOOLS_FOR_HEALING` (`H2`):** Add `desktop_drag`, `desktop_scroll`, `desktop_focus_window`, and write-mode `desktop_browser_handoff` (never retrying non-idempotent Chrome writes when input may have been sent!).
  3. **Fix Dead `_healingAlternatePattern` on `desktop_set_value` (`H3`):** In `src/hub.js` `case 'desktop_set_value'`, when `_healingAlternatePattern === true`, attempt safe UIA focus + `type_text` / `smart_paste` fallback (only when `noPhysicalMouse` is respected and control is confirmed editable!).
  4. **Eliminate Wasted Attempt on `ENGINE_OR_CDP_DEAD` & Add CDP Failover (`H4`):**
     - Immediately after `watchdog_native_restart` succeeds, if `targetFp` exists, re-scan `ui_tree` and re-bind `currentParams.ref` inside the same recovery step!
     - If error indicates dead CDP/Chrome hub (`cdp.*closed|disconnected|econnrefused`), probe alternate online Chrome hubs (`probeChromeHubs`) and re-route or fall back cleanly to Tier-1 UIA (never physical mouse).
  5. **Safe Non-Popup Occlusion Refocus & Cold Semantic Intent Fallback (`H5`, `H6`, `H8`):**
     - On `TARGET_MISMATCH` / `TARGET_OCCLUDED`: if `blockerWin` is a separate, non-sensitive, non-dialog top-level window (and `allowDismissPopups` is false), safely refocus `currentParams.hwnd` (`refocus_occluded_target`, re-verifying `checkWindowSafety` on both windows — NEVER dismissing popups unless `allowDismissPopups: true`!).
     - On `TARGET_GONE` when `targetFp` is null but `params.name` or `params.expect?.name` is present, synthesize a cold semantic fingerprint `{ role: params.expect?.role || '', name: params.name || params.expect?.name }` and run `matchFingerprintCandidates` (strictly preserving `minScore` + `minMargin` ambiguity rejection).
     - On `NO_EFFECT` with `postcondition`, use adaptive bounded settle waits `[180, 320, 500] ms` capped by remaining `maxHealingMs`.
     - On `CAPTURE_STALE`, prefer re-binding `ref` via `targetFp` when available instead of reusing raw `(x, y)` pixels across a resized window.
  6. **Unify `verifyAfter` and `postcondition` (`H7`):** Support `screenChanged` / `minChangedTiles` in `evaluatePostcondition()` and support `valueEquals` / `valueContains` / `elementAppears` / `elementGone` / `windowOpens` in batch `verifyAfter`.

#### Spec P0.3 — Natural Bengali / English / Banglish NLU & Disambiguation Upgrade
- **Files:** `src/prompt-compiler.js`, `src/workflow-continuity.js`, `src/autonomous-orchestrator.js`, `src/agent-runner.js`, `src/task-planner.js`, `src/mail-intent.js`, `src/diagnosis-workflow.js`
- **Changes:**
  1. **Mid-Sentence Self-Correction Parser (`N1`):** Extend `resolveSelfCorrection()` to detect mid-sentence pivots in Bengali, English, and Banglish (`"..., না X না, Y"`, `"X-এ না, Y-এ"`, `"..., actually not X, Y"`, `"..., sorry, Y instead"`, `"X na, Y"`), extracting `rejected`, `chosen`, `excludedTargets`, and clean `resolvedText`.
  2. **Romanized Banglish Negation & Draft Rules (`N2`, `N5`):** Add Banglish patterns to `NEGATION_CONSTRAINT_RULES`, `NEGATIVE_CONSTRAINT_PATTERNS`, `NEGATION_POLARITY_RE`, `AMENDMENT_MARKER_RE`, and `parseGmailIntent`:
     - `do_not_send`: `/(?:pathab[eo]n?|pathao|send\s+korb[eo]n?|reply\s+dib[eo]n?)\s*na/i`
     - `do_not_publish`: `/(?:publish|post|public)\s+korb[eo]n?\s*na/i`
     - `do_not_delete`: `/(?:delete|muche\s+felb[eo]n?)\s*(?:korb[eo]n?|koro)?\s*na/i`
     - `do_not_push` / `do_not_deploy_prod`: `/(?:push|deploy)\s+korb[eo]n?\s*na/i`
     - `draft_only`: `/(?:shudhu|sudhu|only)\s+draft(?:\s+(?:koro|korun|rakho|rakhun|save))?/i`
     - Colloquial Bengali forms (`পাঠাইস না`, `ডিলিট করিস না`, `মুইছা ফেলবি না`, `পাবলিশ করিস না`).
  3. **Pending-Clarification Priority Gate (`N4`):** Check active `HostContextStore.getPendingClarification()` **before** deterministic command hijacking when the user sends a concise disambiguating answer or cancel phrase (`"cancel"`, `"বাদ দাও"`, `"Calculator"`, `"DI Dive"`), while still letting Hard Kill Switch (`stop`/`off`/`থামো`) win unconditionally!

### P1 — High-Value Skydive Parity & Governance Upgrades in `v0.9.0`

1. **Healing Governance Mode (`U6`):** Add `healingMode` (`'auto' | 'recommend_only' | 'off'`, default `'auto'`) to `DiDriveHub`, `desktop_safety`, `POST /api/safety`, and `ui/hud.html`. In `recommend_only`, `runWriteWithSelfHealing` classifies failure, queries learned/candidate strategy, records `recommendedStrategy` in evidence & Daily Digest, and executes `0` automatic retries.
2. **Rich Skydive Overlays (`U1`):** Extend `desktop_annotate` (`src/tools.js`) & `VisualOverlayForm` (`native/windows/DiDriveNative.cs`) with `kind: 'arrow' | 'callout'`, `fromX`/`fromY`/`toX`/`toY`, and optional `shapes[]` array for multi-pin guidance—keeping `HTTRANSPARENT` click-through and `WDA_EXCLUDEFROMCAPTURE` default intact.
3. **Anthropic-Style `zoom` Screenshot Option (`U2`):** Support `zoom: { x, y, width?, height?, scale? }` on `desktop_screenshot` (mapping to physical region crop around `(x, y)` with `captureId` screen-space transform) so vision/human inspection gets crisp HiDPI close-ups with exact click coordinates.
4. **Learning Consolidation & Replayable Skills Endpoints + HUD Controls (`U5`):**
   - `POST /api/learning/consolidate` -> triggers `memoryEngine.consolidateMemory()` and returns consolidation summary.
   - `POST /api/learning/skills/replay` -> safely replays a verified skill through `hub.executeTool()` (respecting all pause/kill-switch/autonomy/sensitive-window gates!).
   - `ui/hud.html` (`#learningDigestPanel`): show Conversation Lessons + Replayable Skills counts, add **"Consolidate Now"** button, and display `healingMode` selector.
5. **User-Facing Brand Consistency (`R4`):** Update user-facing `"DI Drive"` text in `hub.js`, `agent-runner.js`, and `voice-live.js` to `"DI Dive"` while preserving all backward-compatible env/bin/resource aliases.

### P2 — Post-`v0.9.0` Roadmap & External Prerequisites
- **Full-Duplex Mid-Sentence Voice Barge-In (`U3`):** Real-time VAD/partial-transcript interrupt into active host turns.
- **Global Quick-Summon Hotkey (`U4`):** Configurable `Ctrl+Shift+Space` companion bar toggle in `HotkeyWindow`.
- **macOS Native Feature Parity (`U7`):** 8-attribute AX fingerprints, `probe_point`, `resolve_capture_point`, and `inspect_focused_editable` in `DiDriveMac.swift`.
- **Signed Release Certificates & Public Registries (`R2`):** Provision Azure Trusted Signing + Apple Developer ID/Notary secrets, then submit signed manifests to `microsoft/winget-pkgs` and `Homebrew/homebrew-cask`.

---

## 6. Required Verification Matrix for `v0.9.0`

| Gate | Target Verification | Pass Bar |
| :--- | :--- | :--- |
| **Unit & New Feature Tests** | `npm run test:unit` (incl. new `test/v087-*.test.js` covering `L1–L7`, `H1–H8`, `N1–N5`, `U1/U2/U5/U6`) | **100% PASS (`0` failures)** |
| **100,000+ Multi-Methodology Stress Suite** | `node scripts/run-100k-stress-audit.js` + `test/stress-100k-matrix.test.js` | **`>= 100,000` real assertions, `0` failures** |
| **Real-Windows Zero-Mock Suites** | `test:real-click-accuracy`, `test:real-self-healing`, `test:real-learning` | **`0` wrong clicks, `0` duplicate non-idempotent, `0 px` cursor delta** |
| **Packaging & Staging Integrity** | `node scripts/build-sea.js --verify` + staged `--bundle-node --verify-staged` | **100% PASS, 6-file version parity** |
| **Live Hub & MCP Probing** | `npm run smoke:runtime`, `npm run probe-mcp`, live `:17420` read-only demo | **100% PASS, `:17380` Antigravity untouched** |
| **Brand & Owner Spelling Guard** | Repo-wide + live `digitalintelligence.review/didive` check | **Canonical `di-dive` / `DI Dive`, exact `"Yusuf Chowdury"`, `0` typos** |

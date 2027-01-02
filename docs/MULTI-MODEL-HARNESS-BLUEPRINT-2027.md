# DI Dive (`di-dive`) v0.10.0 — Multi-Model Collaboration Harness Blueprint (2027)
## Official Architecture & Implementation Specification for a Model-Agnostic MCP Execution Harness & Multi-Model Collaboration Sidecar

- **Canonical Product Name:** **DI Dive** (`di-dive`)
- **Exact Architectural Designation:** **Model-Agnostic MCP Execution Harness & Multi-Model Collaboration Sidecar**
- **Target Release:** `v0.10.0` (built over DI Dive `v0.9.0` zero-dependency Node.js `>= 18` / Node `24` + Win64 Native C# Daemon `di-dive-native.exe`)
- **Publisher / Owner:** Digital Intelligence Review (`https://digitalintelligence.review/didive`) · Created by **Yusuf Chowdury**
- **Research Grounding (150 Unique Web-Verified Tools, Labs, Frameworks, Gateways & Standards — Zero Overlap):**
  - **Part 1 (`#1`–`#63`):** [HARNESS-RESEARCH-PART1-AI-LABS-AGENTS.md](./HARNESS-RESEARCH-PART1-AI-LABS-AGENTS.md) — 63 frontier AI labs, coding harnesses, computer-use agents, memory planes & orchestration protocols
  - **Part 2 (`#64`–`#150`):** [HARNESS-RESEARCH-PART2-TOOLS-PLATFORMS.md](./HARNESS-RESEARCH-PART2-TOOLS-PLATFORMS.md) — 87 browser/GUI automation tools, vision grounding models/benchmarks, microVM sandboxes, durable execution engines, MCP gateways, enterprise platforms, observability/eval harnesses & production SaaS MCP servers
- **Runtime Constraint:** **ZERO external runtime npm dependencies** (`package.json` runtime deps = `0`), 100% pure Node.js standard library (`node:fs`, `node:path`, `node:crypto`, `node:os`, `node:http`), preserving instant `npx` / SEA distribution and zero supply-chain bloat.

---

## 1. Strategic Identity: Why DI Dive Is a Harness Sidecar, Not an AI Model

Across all **150 verified systems** surveyed in Parts 1 & 2, the defining architectural consensus of 2026–2027 is:

> **`Production Agent = Frontier Model ("Brain") + Deterministic Execution Harness ("Hands, Memory & Control Plane")`**

Every frontier lab (Anthropic Claude Code/Managed Agents `#1–#2`, OpenAI Codex App Server/Skydive `#3–#5`, Google Antigravity/Gemini CLI/ADK/A2A `#6–#9`, DeepSeek Harness/Cordis `#19`, Moonshot Kimi Swarm `#20`, AWS Bedrock AgentCore `#122`) has converged on **Brain/Hands Decoupling**. Models compete rapidly on reasoning quality, latency, and price; the **execution harness** owns the hard deterministic engineering that models cannot reliably perform inside a prompt:

1. **Zero-Cursor-Hijack Grounded OS & Browser Actuation** (Tier-0 Chrome CDP `<5 ms` -> Tier-1 Win64 UIA `10–35 ms` -> Tier-1.5 Atomic Smart Paste / `#32770` File Dialog / Offline WinRT OCR -> Tier-2 8x8 FNV-1a Delta Screenshot + Set-of-Marks + Selective Vision Crop).
2. **Progressive Tool Discovery & Prompt-Cache Prefix Stability** (inspired by Anthropic Tool Search `#1`, Manus KV-Cache Prefix Design `#52`, Cloudflare Code Mode `#96`, Composio Tool Router `#107`, Apify MCP `#76`).
3. **Deterministic Fail-Closed Policy Hooks Outside the LLM Prompt** (inspired by Claude Code Hooks `#1`, Gemini CLI Policy Engine `#7`, Meta Llama Stack Safety Shields `#14`, Stacklok ToolHive Cedar Policy `#118`, NVIDIA NeMo Guardrails `#139`).
4. **Event-Sourced Durable Sessions, Crash-Safe `wake(sessionId)` & 3-Tier Auto-Compaction** (inspired by OpenHands Event-Stream `#33`, Temporal `#103`, Restate `#104`, Inngest `#105`, Playwright MCP `--output-mode file` `#64`, Mastra Observational Memory `#62`, Letta `#54`).
5. **Model-Profile Adaptive Shaping, Concurrency Discipline, Default-FAIL Verification & Twin Protocols (`MCP 2025-11-25` + `A2A-v1`)** (inspired by Aider `#32`, OmniParser v2 `#87`, OSWorld 2.0 `#88`, UK AISI Inspect AI `#136`, Factory PPAV `#41`, Restate `#104`, Google A2A `#9`, IBM BeeAI `#127`).

**DI Dive (`di-dive`) is NOT an AI model.** It is the universal local **Model-Agnostic MCP Execution Harness & Multi-Model Collaboration Sidecar** that plugs simultaneously into **Google Antigravity (Gemini)**, **Claude Code / Claude Desktop**, **OpenAI Codex CLI**, **DeepSeek Harness**, **Gemini CLI**, **Windsurf**, **VS Code**, and **any MCP `2025-11-25` / A2A-v1 host** — upgrading *every* connected model with enterprise-grade local Windows/macOS & Chrome control without vendor lock-in.

---

## 2. Unified DI Dive v0.10.0 System Architecture

### 2.1 High-Level Component Topology

```mermaid
flowchart TB
    subgraph Brains["Connected AI Brains / MCP & A2A Hosts (Zero Lock-In)"]
        AGY["Google Antigravity IDE\n(antigravity-gemini)"]
        CLD["Claude Code / Desktop\n(claude-code)"]
        CDX["OpenAI Codex CLI\n(codex-openai)"]
        DSH["DeepSeek Harness / Cordis\n(deepseek-harness)"]
        GCL["Gemini CLI / Windsurf / VS Code / Generic MCP\n(gemini-cli · windsurf · vscode · generic-mcp)"]
    end

    subgraph Protocol["Transport & Discovery Plane"]
        STDIO["src/mcp-server.js\n(stdio JSON-RPC 2.0)"]
        HTTP["src/hub.js\n(Loopback Streamable HTTP /mcp + Bearer API)"]
        PROTO["src/mcp-protocol.js\n(MCP 2025-11-25 · Spotlighting · Annotations)"]
        CARD["GET /.well-known/agent-card.json\n& /api/harness/agent-card (A2A-v1)"]
    end

    subgraph Harness["v0.10.0 Multi-Model Collaboration Harness (4 Zero-Dep Modules)"]
        M1["1. src/harness-tool-search.js\nToolSearchIndex · desktop_tool_search\n7-Tool Immutable Cache Prefix · EN/BN/Banglish"]
        M2["2. src/harness-hooks.js\nLifecycleHookEngine (~/.di-dive/hooks.json)\n5 Events · Narrow-Only · Anti-RCE · Anti-ReDoS"]
        M3["3. src/harness-session.js\nDurableSessionStore (~/.di-dive/sessions/*.jsonl)\nwake(sessionId) · 3-Tier Auto-Compaction"]
        M4["4. src/harness-collab.js\nMODEL_PROFILES · shapeToolResponseForModel\nHarnessExecutionScheduler · StepContractRunner"]
    end

    subgraph Safety["Non-Bypassable Core Safety & Learning Substrate (v0.9.0)"]
        SEC["src/security.js\nGates 0–3: Kill-Switch · Pause · Autonomy · CaMeL\nSensitive Windows · Path Safety · Secret Redaction"]
        HEAL["src/self-healing.js\n8-Attr Fingerprints · Postcondition Verification\nBounded Recovery · Non-Idempotent Guard"]
        MEM["src/memory-engine.js\n3-Tier CoALA Memory · AutoDream · OWASP ASI06"]
        CONT["src/workflow-continuity.js\nNegative Constraints · Checkpoints · Self-Review"]
    end

    subgraph Hands["4-Tier Grounded Execution Hands (Zero Physical Mouse Default)"]
        T0["Tier-0: Chrome CDP Federation\n(:17380–:17410 & Direct CDP · <5 ms)"]
        T1["Tier-1: Win64 Native UIA Daemon\n(di-dive-native.exe · 10–35 ms · Virtual Pointer)"]
        T2["Tier-2: 8x8 Delta Screenshot + SoM\n+ Local WinRT OCR + Selective Vision Crop"]
        HUD["ui/hud.html\nMulti-Model Harness Control Panel (DOM-Safe)"]
    end

    AGY & CLD & CDX & DSH & GCL --> STDIO
    AGY & CLD & CDX & DSH & GCL --> HTTP
    GCL -. Discovery .-> CARD
    STDIO & HTTP --> PROTO
    PROTO --> M1
    PROTO --> M4
    M4 --> SEC
    SEC --> M2
    M2 --> HEAL
    HEAL --> T0 & T1 & T2
    HEAL --> MEM
    M2 --> M3
    M3 --> CONT
    M3 --> M4
    HTTP --> HUD
```

### 2.2 Non-Bypassable Execution & Safety Order (`executeTool` Sequence)

A cardinal architectural law of DI Dive v0.10.0 is **monotonic safety**: none of the 4 new harness modules can ever weaken, skip, or override existing v0.9.0 safety boundaries.

```mermaid
sequenceDiagram
    autonumber
    participant Host as Connected AI Host (Gemini/Claude/Codex/DeepSeek)
    participant Proto as mcp-protocol.js + tools.js (28 Tools)
    participant Sched as HarnessExecutionScheduler (harness-collab)
    participant Gates as Core Safety Gates 0-3 (security.js + hub.js)
    participant Hooks as LifecycleHookEngine (harness-hooks)
    participant Exec as Self-Healing + 4-Tier Hands (CDP/UIA/Vision)
    participant Sess as DurableSessionStore + 3-Tier Compactor (harness-session)
    participant Shape as shapeToolResponseForModel (harness-collab)

    Host->>Proto: tools/call (or desktop_tool_search)
    Proto->>Proto: normalizeParams + validateToolArgs (additionalProperties: false)
    Proto->>Sched: classify read-only (parallel <= 4) vs write (FIFO barrier)
    Sched->>Gates: Gate 0 (Kill-Switch/Pause) -> Gate 1 (Autonomy/Risk) -> Gate 2 (CaMeL) -> Gate 3 (Sensitive Window)
    alt Core Safety Gate Refuses
        Gates-->>Host: Hard Fail-Closed Refusal (Hooks NEVER override)
    else Core Safety Gates Pass
        Gates->>Hooks: evaluate("PreToolUse", context) [narrow-only: deny/warn/annotate/require_postcondition/audit_tag]
        alt PreToolUse Hook Vetoes
            Hooks-->>Sess: append tool_call + vetoed tool_result (secret-redacted)
            Hooks-->>Host: Deterministic Hook Veto Error
        else Allowed
            Hooks->>Sess: append tool_call (idempotent/consequential metadata)
            Hooks->>Exec: dispatch (with any enforcedPostcondition merged)
            alt Execution Succeeds
                Exec->>Hooks: evaluate("PostToolUse", context + result)
                Hooks->>Sess: append tool_result + compactToolOutput()
                Sess->>Shape: shapeToolResponseForModel(profile, toolName, result)
                Shape-->>Host: Compact, truth-preserving, host-adapted response
            else Execution Fails
                Exec->>Hooks: evaluate("OnFailure", context + error)
                Hooks->>Sess: append error tool_result (redacted)
                Sess->>Shape: shape error with deterministic nextSafeAction hint
                Shape-->>Host: Honest error (verified:false preserved)
            end
        end
    end
```

---

## 3. Concrete Specifications for the 4 Zero-Dependency Harness Modules

### Module 1: `src/harness-tool-search.js` — Deferred Tool Discovery & Compact Token-Saving Schemas

- **Research Lineage:** Anthropic Claude Code Tool Search & Prompt Caching (`#1`), Manus KV-Cache Prefix Stability (`#52`), Cloudflare Code Mode (`#96`), Composio Tool Router (`#107`), Apify Dynamic MCP Discovery (`#76`), Playwright MCP Token Audits (`#64`), GitHub MCP Toolsets (`#148`).
- **Problem Solved:** DI Dive now ships **28 MCP tools** (`27` existing `desktop_*` tools + new `desktop_tool_search`). Loading all 28 full JSON schemas upfront consumes **`21,023` measured prompt tokens** per session (and grows further when users mount Linear, Notion, Figma, Supabase, Stripe, or Zapier MCP servers alongside DI Dive). Compacting to the immutable 7-tool core prefix + 21 deferred index shrinks baseline context to **`7,283` tokens (saving `13,740` tokens / `65.4%`)**, while targeted `desktop_tool_search` queries save up to **`94.4%`** (`1,181` returned tokens vs `21,023`). Mutating the tool list mid-session also busts Anthropic/OpenAI/Gemini prompt-cache prefixes.

#### 3.1 Exported API Surface & Data Contracts
- **Immutable Prompt-Cache-Safe Core Prefix (`CORE_TOOL_NAMES` / `getCoreToolNames()`):**
  ```js
  // Exact 7-tool immutable prefix (order NEVER mutates mid-session):
  [
    'desktop_status',
    'desktop_tool_search',
    'desktop_ui_tree',
    'desktop_click',
    'desktop_smart_paste',
    'desktop_browser_handoff',
    'desktop_safety'
  ]
  ```
- **Categories & Multilingual Indexing (`TOOL_CATEGORIES`, `CATEGORY_ALIASES`, `TOOL_METADATA`):**
  - Indexes all 28 DI Dive tools across categories (`core`, `discovery`, `perception`, `uia`, `input`, `vision`, `window`, `system`, `browser`, `safety`, `workflow`, `audio`, `clipboard`, `files`) with rich **English, Bengali (`bn-BD`), and Banglish** synonym tables (e.g., `"ক্লিক"`, `"স্ক্রিনশট"`, `"পেস্ট"`, `"নিরাপত্তা"`, `"খোলো"`, `"likho"`, `"chobi"`, `"bandho"`, `"file select"`).
  - Precomputes per-tool `riskTier` (`tier_a` | `tier_b` | `tier_c`), `readOnly` boolean, `mutating` boolean, compact parameter summary (`summarizeToolSchema`), and deterministic `estimatedTokens` (`estimateTokens`).
- **MCP `2025-11-25` Schema (`getToolSearchDefinition()`):**
  - Tool Name: `desktop_tool_search`
  - Annotations: `{ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
  - `inputSchema`: `additionalProperties: false`, supporting:
    - `query` (`string`, max 512 chars — natural-language EN/BN/Banglish intent or tool keyword)
    - `category` (`string` — optional category/alias filter)
    - `toolNames` (`string[]`, max 50 — exact deferred schema hydration lookup by tool name)
    - `readOnlyOnly` (`boolean` — filter strictly to non-mutating perception/discovery tools)
    - `includeSchema` (`boolean`, default `false` — return full `inputSchema` only on demand!)
    - `maxResults` (`integer`, 1..50, default `6`)
- **Primary Class & Functional Exports:**
  - `ToolSearchIndex`: `.search(params)` / `.searchTools(params)`, `.buildCompactCatalog(opts)`, `.appendHydratedTools(prevCatalog, toolNames)`, `.getTool(name)`, `.getToolSchema(name)`, `.getToolSummary(name)`, `.listCategories()`, `.getStats()` / `.getStatus()`.
  - Functional helpers: `searchTools(params, toolsOrIndex)`, `buildCompactToolCatalog(toolsOrOpts, opts)`, `getDefaultToolSearchIndex()`.
  - Return contract for `searchTools(...)`: includes `{ ok, query, matches, totalCatalogTools, fullCatalogTokens, returnedTokens, estimatedTokensSaved, savingsPct, coreToolNames }`.
- **Prompt-Cache Prefix Invariance Verifier (`checkPrefixStability(prevCatalog, nextCatalog)`):**
  - Verifies that `nextCatalog` preserves the exact tool names, order, and canonical SHA-256 schema hash of every tool present in `prevCatalog` (strictly append-only hydration — never mutating, reordering, or deleting earlier core declarations mid-session!). Returns `{ stable, prefixLength, mutations, prevPrefixHash, nextPrefixHash }`.

---

### Module 2: `src/harness-hooks.js` — Deterministic Lifecycle Hook Plane (`~/.di-dive/hooks.json`)

- **Research Lineage:** Anthropic Claude Code ~25 Lifecycle Hooks (`#1`), Google Gemini CLI Hooks + TOML Policy Engine (`#7`), Meta Llama Stack Safety Shields (`#14`), Cline/Kiro/Continue/Tabnine Policy Rules (`#30`, `#40`, `#43`, `#44`), Stacklok ToolHive Cedar Policy Engine (`#118`), NVIDIA NeMo Guardrails (`#139`), Hammerspoon Event Hooks (`#85`).
- **Problem Solved:** System prompts are probabilistic and susceptible to Indirect Prompt Injection (IPI) or model drift. Security-conscious developers and enterprises need a **code-level, deterministic local policy plane** (`~/.di-dive/hooks.json`) that intercepts tool calls before/after execution and on failure without editing DI Dive source code.

#### 3.2 Exported API Surface & Security Invariants
- **5 Canonical Lifecycle Events (`HOOK_EVENTS` / `LIFECYCLE_EVENTS`):**
  1. `SessionStart` — Fires when a host session initializes or wakes.
  2. `PreToolUse` — Fires **AFTER** core Gates 0–3 pass and **BEFORE** tool dispatch (can veto/deny, warn, annotate, require postcondition, or audit-tag).
  3. `PostToolUse` — Fires after successful tool execution (can warn, annotate, audit-tag, or inspect verification outcome).
  4. `OnFailure` — Fires on any execution/verification failure (can warn, annotate, or tag failure triage without re-triggering blocked safety gates).
  5. `SessionEnd` — Fires when a session closes cleanly (summary audit tagging).
- **Safe Declarative Rule Schema (`~/.di-dive/hooks.json`, `HOOKS_SCHEMA_VERSION = 1`, `HOOKS_SCHEMA_ID = 'di-dive-hooks-v1'`):**
  - Strictly allow-listed keys (`ALLOWED_RULE_KEYS`): `{ id, event, enabled, toolPattern, windowPattern, action, reason, tag, postcondition, description, timeoutMs }`.
  - Strictly allow-listed **narrow-only actions** (`ALLOWED_HOOK_ACTIONS`):
    - `'deny'` (veto tool execution with redacted reason)
    - `'warn'` (attach non-blocking warning trace)
    - `'annotate'` (attach structured metadata annotation)
    - `'require_postcondition'` (inject validated closed-loop postcondition check)
    - `'audit_tag'` (attach audit/compliance tag to audit trail & session event)
- **Hard Security Invariants (FAIL-CLOSED, OWASP ASI06):**
  1. **Monotonic Narrowing (`checkCoreSafetyLocks`):** If core safety is already latched/blocked (`killSwitchLatched`, `paused`, `sensitiveWindowBlocked`, `autonomyBlocked`, `hitTestRefused`, `nonIdempotentBlocked`, `physicalMouseBlocked`), `evaluate()` ALWAYS returns `allowed: false` regardless of any hook rule or handler!
  2. **Zero-RCE Guarantee (`FORBIDDEN_EXEC_KEYS`):** Rejects any config key attempting command/shell/script execution (`command`, `cmd`, `shell`, `exec`, `spawn`, `script`, `code`, `eval`, `function`, `module`, `require`, `url`, `webhook`, `fetch`, etc.). Programmatic JS handlers are allowed ONLY via explicit in-process `registerHandler()` API (never deserialized from JSON) and run under bounded timeout (`10ms <= timeoutMs <= 3000ms`, default `1000ms`) with exception isolation so a buggy handler never crashes the hub.
  3. **Zero Safety-Bypass / Prompt-Injection Rules (`FORBIDDEN_BYPASS_KEYS`, `SAFETY_BYPASS_PATTERNS`, `detectHookSecurityViolation`):** Rejects rules trying to disable kill-switch, pause, sensitive-window blocks, `read_only`/`ask` modes, hit-testing, or containing Indirect Prompt Injection directives or prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
  4. **Anti-ReDoS Protection (`analyzeRegexSafety`, `validateSafePattern`):** Enforces pattern length ceiling (`<= 160` chars), match input truncation (`<= 512` chars), max group depth (`<= 4`), max alternation branches (`<= 16`), max unbounded quantifiers (`<= 3`), forbidden nested quantifiers / backreferences / lookbehinds, and allowed flags (`i`, `u` only).
  5. **Atomic Persistence & Privacy-Safe Telemetry (`LifecycleHookEngine`):**
     - Methods: `loadFromDisk()`, `saveToDisk()` (atomic `tmp + rename`, max `512 KB`, max `200` rules, mode `0600`), `registerRule(rule)`, `registerHandler(event, fn)`, `removeRule(id)`, `setRuleEnabled(id, enabled)`, `listRules()`, `getTelemetry()`, `getStatus()`, `evaluate(event, context)`.
     - Return contract of `evaluate(...)`: `{ event, allowed, vetoedBy, vetoReason, warnings, annotations, enforcedPostcondition, tags, durationMs, hookTrace }`.
     - Telemetry counters (`totalEvaluations`, `totalDenies`, `totalWarnings`, `byEvent`, `lastEvaluatedAt`) contain ZERO secrets (`redactSecrets`).

---

### Module 3: `src/harness-session.js` — Append-Only Durable Event-Sourced Session Log + 3-Tier Auto-Compaction

- **Research Lineage:** OpenHands Event-Stream (`#33`), Claude Managed Agents Session Log (`#2`), Temporal Durable Execution (`#103`), Restate Virtual Objects (`#104`), Inngest (`#105`), Fly.io Sprites (`#99`), Playwright MCP Token Compaction (`#64`), Mastra Observational Memory (`#62`), Letta Virtual Context (`#54`), Langfuse Hierarchical Traces (`#132`).
- **Problem Solved:** Long multi-step desktop sessions face two catastrophic production failure modes: (a) **crash/context-reset amnesia** causing either total progress loss or dangerous duplicate execution of consequential actions (e.g., double-sending an email or double-submitting a form), and (b) **multi-turn observation bloat** where repeated `desktop_ui_tree` dumps and base64 screenshots flood the LLM context window and push negative user constraints (`don't push`, `don't send`, `read_only`) out of attention.

#### 3.3 Exported API Surface & Guarantees
1. **`DurableSessionStore` (`~/.di-dive/sessions/<sessionId>.jsonl`):**
   - **8 Strictly Typed Append-Only Event Types (`SESSION_EVENT_TYPES`):**
     `session_start`, `user_turn`, `tool_call`, `tool_result`, `compaction`, `checkpoint`, `verification`, `session_end`.
   - **Path-Traversal Immunity (`validateSessionId`, `sanitizeSessionId`, `generateSessionId`):** Strict allow-listed characters; rejects `..`, `/`, `\`, `:`, `%2e`, `%2f`, null bytes, and verifies resolved path remains strictly inside `sessionsDir`.
   - **Deep Sanitization (`sanitizeForPersistence`):** Deeply strips secrets (`redactSecrets` + `SECRET_KEY_RE`), raw base64 images/audio (`BASE64_KEY_RE`, `DATA_URI_BASE64_RE`, `STANDALONE_BASE64_RE`), raw clipboard contents (`CLIPBOARD_KEY_RE`), and PII (emails, SSNs, phone numbers, Luhn-valid card numbers) BEFORE writing any byte to disk.
   - **Bounded Storage & Safe Retention:** Max `25` retained sessions (`DEFAULT_MAX_SESSIONS`), max `2 MB` per session (`DEFAULT_MAX_SESSION_BYTES`), max `64 KB` per event (`DEFAULT_MAX_EVENT_BYTES`), with safe archival/rotation and sequence/hash chaining (`seq`, `prevHash`, `hash`).
   - **Crash-Safe Deterministic `wake(sessionId)` Replay:**
     - Replays the append-only JSONL stream from byte 0 (tolerating a partial truncated final line if the OS crashed mid-write!) and reconstructs exact active state:
       `{ sessionId, host, activeProject, activeConstraints, completedConsequentialSteps, uncertainConsequentialSteps, pendingSteps, lastCompactedSummary, eventCount, resumable, status }`.
     - Guarantees completed or uncertain consequential steps (`send`, `submit`, `pay`, `delete`, `publish`, `push`, `deploy`) are explicitly surfaced so resuming a session NEVER silently duplicates them.
   - **Session Management:** `startSession`, `recordUserTurn`, `recordToolCall`, `recordToolResult`, `recordCompaction`, `recordCheckpoint`, `recordVerification`, `endSession`, `readEvents`, `wake`, `listSessions`, `deleteSession`, `getStats`.

2. **3-Tier Auto-Compaction (`compactToolOutput`, `pruneStaleObservations`, `buildSemanticStateCapsule`, `compactSessionHistory`):**
   - **Tier 1 — Large Output Budgeting (`compactToolOutput(toolName, rawResult, opts)`):**
     - Caps oversized `desktop_ui_tree` arrays (`DEFAULT_MAX_UI_ELEMENTS = 60`), scoring & prioritizing **focused, editable, and interactive** nodes while preserving exact `ref` (`u_1`, `u_2`...) and physical pixel `bounds`.
     - Strips raw base64 image blobs for text-only hosts while preserving `{ captureId, width, height, format, delta, changedTiles }`.
     - Cleanly trims oversized stdout/DOM strings (`DEFAULT_MAX_STRING_LENGTH = 4000`) while reporting exact `bytesSaved` and `estimatedTokensSaved`.
   - **Tier 2 — Stale Observation Pruning (`pruneStaleObservations(events, opts)`):**
     - Drops superseded intermediate observations from `STALE_OBSERVATION_TOOLS` (`desktop_screenshot`, `desktop_ui_tree`, `desktop_list_windows`, `desktop_find_elements`) older than the latest `N` turns (`DEFAULT_KEEP_RECENT_TURNS`), while unconditionally preserving **every active negative constraint, active ref map, touched file path, verification record, and error entry**.
   - **Tier 3 — Structured Semantic State Capsule (`buildSemanticStateCapsule` / `compactSessionHistory`):**
     - Emits a deterministic, bounded state capsule (`{ goal, host, constraints, verifiedSteps, openErrors, activeRefs, nextSafeAction, tokenBudget }`) strictly under `maxTokenBudget` (`DEFAULT_MAX_TOKEN_BUDGET`).
     - **Non-Negotiable Constraint Preservation (`extractNegativeConstraints`):** Bilingual EN/BN/Banglish negative user constraints (`don't push`, `don't deploy`, `don't send/reply`, `don't delete`, `read_only`) and stricter safety states are **IMMORTAL** — compaction NEVER drops or softens them, even under extreme token pressure!

---

### Module 4: `src/harness-collab.js` — Multi-Model Collaboration Engine, Concurrency Scheduler, Default-FAIL Contracts & A2A Capability Card

- **Research Lineage:** Aider Model-Adapted Formats (`#32`), Amp Worker/Oracle (`#36`), Roo Code Dual-Model Profiles (`#31`), DeepSeek Cordis (`#19`), Microsoft OmniParser v2 (`#87`), Kimi K2.5 PARL (`#20`), Restate Serialized-Write/Parallel-Read (`#104`), OSWorld 2.0 (`#88`), UK AISI Inspect AI (`#136`), Factory PPAV (`#41`), Google A2A `/.well-known/agent-card.json` (`#9`), IBM BeeAI (`#127`), MCP `2025-11-25` (`#63`).
- **Problem Solved:** Different AI hosts have dramatically different strengths and wire constraints (Antigravity Gemini handles native multimodal images + audio; Claude Code demands strict prompt-cache stability and ultra-clean concise markdown/structured output; OpenAI Codex wants strict JSON schemas without raw base64 noise; DeepSeek Harness benefits from compact JSON + deterministic `nextSafeAction` recovery hints). Meanwhile, naive parallel tool loops cause desktop race conditions, naive multi-step plans self-report unverified completion, and external A2A orchestrators need a machine-readable capability card.

#### 3.4 Exported API Surface & Guarantees
1. **Model-Profile Adaptive Shaping (`MODEL_PROFILES`, `PROFILE_IDS`, `detectClientProfile`, `detectClientProfileId`, `listModelProfiles`, `shapeToolResponseForModel`, `canonicalJsonStringify`):**
   - **8 First-Class Profiles:**
     `antigravity-gemini`, `claude-code`, `codex-openai`, `deepseek-harness`, `gemini-cli`, `windsurf`, `vscode`, `generic-mcp`.
   - Detects active client cleanly from MCP `initialize.clientInfo`, HTTP headers, host router IDs, or environment hints.
   - Adapts output density and strips raw base64 images for text-only CLI hosts (replacing with `{ captureId, dimensions: { width, height }, uiaHint }`), appends deterministic recovery hints on errors, scrubs secrets deeply, and preserves Spotlighting provenance delimiters when truncating.
   - **Truth-Immutability Guarantee (`TRUTH_PRESERVED_FIELDS`):** Shaping **NEVER** mutates, removes, or softens factual/verification/safety fields (`ok`, `verified`, `allowed`, `blocked`, `error`, `errorCode`, `reason`, `vetoedBy`, `paused`, `killSwitchLatched`, `autonomyMode`, `provenance`). `verified: false` stays `verified: false` across all 8 profiles!

2. **Read-Parallel / Write-Sequential Execution Scheduler (`HarnessExecutionScheduler`, `isReadOnlyTool`, `isWriteTool`, `READ_ONLY_PERCEPTION_TOOLS`, `MAX_READ_CONCURRENCY_CEILING = 4`):**
   - Classifies every tool call accurately (honoring dynamic read-only exceptions like `desktop_click({ dryRun: true })`, `desktop_clipboard({ action: 'get' })`, `desktop_tool_search`, and read-only `desktop_browser_handoff`).
   - Executes concurrent read-only perception calls (`desktop_list_windows`, `desktop_ui_tree`, `desktop_find_elements`, `desktop_screenshot`, `desktop_status`, `desktop_tool_search`, `desktop_ocr_region`) **in parallel** up to bounded concurrency (`<= 4`).
   - Executes ALL mutating write tools **strictly sequentially through a FIFO barrier** — zero write interleaving, zero focus/cursor/clipboard race conditions!
   - Exposes `schedule()`, `enqueue()`, `runBatch()`, `getStats()`, `resetStats()`.

3. **Default-FAIL Step Contract & Decoupled Verifier (`StepContractRunner`, `STEP_STATUS`, `CONTRACT_STATUS`):**
   - `createContract(spec)` initializes every planned step with `verified: false` and `status: 'pending'` (explicit **Default-FAIL**).
   - `runStep()` / `runContract()` executes the action and **ONLY** flips `verified: true` (`status: 'verified'`) if an **independent programmatic verifier callback** explicitly returns `{ verified: true }`! Model prose or self-asserted `ok: true` without programmatic verification NEVER marks a step `verified: true` — missing verifier yields honest `'inconclusive'`, failed verification yields `'failed'`.
   - Enforces circuit-breaker caps (`maxConsecutiveFailures`) so runaway failing loops halt cleanly instead of thrashing desktop state.

4. **A2A-Compatible Agent & Tool Capability Card (`buildAgentCapabilityCard`, `getCollabHarnessSummary`, `EXECUTION_LADDER`, `A2A_SKILLS`):**
   - Emits a clean, zero-secret JSON capability manifest served at **`GET /.well-known/agent-card.json`** and **`GET /api/harness/agent-card`**:
     - Protocol bindings: **`MCP 2025-11-25`** + **`A2A-v1`**
     - Service identity: `DI Dive` (`di-dive`), owner `Yusuf Chowdury`, homepage `https://digitalintelligence.review/didive`
     - Supported AI hosts (`8` profiles)
     - 4-Tier Execution Ladder (`Tier-0 Chrome CDP` -> `Tier-1 Windows UIA / macOS AX` -> `Tier-1.5 Smart Paste / Dialog / OCR` -> `Tier-2 Delta Screenshot / SoM / Selective Vision`)
     - Explicit Safety Guarantees (`zeroPhysicalMouseDefault`, `owaspAsi06MemoryDefense`, `humanOnlyResume`, `loopbackOnlyBoundary`, `failClosedAutonomy`, `nonBypassableHooks`)
     - Harness Capabilities (`toolSearch`, `lifecycleHooks`, `durableSessions`, `autoCompaction`, `selfHealing`, `continualLearning`, `readParallelWriteSequential`, `defaultFailContracts`)
     - Deep-sanitized (`sanitizeValueDeep` + `redactSecrets`) — guaranteed **zero tokens, keys, or host secrets**.

---

## 4. Integration Wiring Contract for DI Dive v0.10.0 (`@harness-integrator`)

Every wiring touchpoint preserves 100% backward compatibility for all 27 existing tools and all 2,431+ existing unit tests:

| Target File | Exact Integration Change | Backward-Compatibility & Safety Invariant |
| :--- | :--- | :--- |
| `src/tools.js` | Append `getToolSearchDefinition()` (`desktop_tool_search`) to `TOOLS` (`27 -> 28` tools) and include in `TOOLSETS.core` | All 27 existing schemas unchanged; `additionalProperties: false` preserved on all 28 tools |
| `src/security.js` | **Strictly 1-line addition:** add `'desktop_tool_search'` to `READ_ONLY_TOOLS` | Zero other edits; `read_only`, `ask`, pause, kill-switch, sensitive-window & CaMeL guards 100% untouched |
| `src/mcp-protocol.js` | Capture `initialize.params.clientInfo` so connected host profile (`detectClientProfile`) flows into `executeTool` opts; pass `desktop_tool_search` cleanly | Existing `tools/list`, `tools/call`, `resources/read`, `prompts/get` JSON-RPC wire shapes 100% preserved |
| `src/hub.js` | Instantiate `ToolSearchIndex`, `LifecycleHookEngine`, `DurableSessionStore`, `HarnessExecutionScheduler`; wire `desktop_tool_search` dispatch; run `PreToolUse` AFTER Gates 0–3, append session events, run `PostToolUse`/`OnFailure`, apply optional `shapeToolResponseForModel` when client profile is known; expose Bearer HTTP routes (`/api/harness/status`, `/api/harness/agent-card`, `/.well-known/agent-card.json`, `GET/POST/DELETE /api/harness/hooks`, `GET/DELETE /api/harness/sessions`, `POST /api/harness/sessions/wake`); expose compact `harness` summary in `desktop_status` | Hooks NEVER bypass Gates 0–3; `/.well-known/agent-card.json` is strictly loopback read-only with zero secrets; existing result shapes preserved so zero existing tests break |
| `src/agent-runner.js` | Wire `compactSessionHistory` into long multi-step turns to keep context bounded under token budget | Never drops active negative user constraints (`don't push`, `don't send`, `read_only`) |
| `ui/hud.html` | Add **"Multi-Model Harness Control"** panel (strictly DOM-safe `textContent` / `createElement`, ZERO `innerHTML`) showing active host profile, `desktop_tool_search` token savings, active Lifecycle Hooks, and resumable Durable Sessions | Zero XSS surface; degrades gracefully if hub has zero hooks/sessions |
| `scripts/build-sea.js` | Register `src/harness-tool-search.js`, `src/harness-hooks.js`, `src/harness-session.js`, `src/harness-collab.js` in `REQUIRED_SOURCE_PATHS` | `node scripts/build-sea.js --verify` and `--stage --bundle-node --verify-staged` pass cleanly |
| `package.json` | Add `test/v010-*.test.js` to `test:unit` script (do NOT bump `version` here — `@release-publisher` owns `0.9.0 -> 0.10.0`) | `npm run test:unit` runs all v0.1–v0.10 unit suites cleanly |

---

## 5. Verification, 1,000x-Per-Feature Iterative QA & Release Acceptance Gate

To meet the owner's strict mandate (*test every feature 1,000 times, fix every problem surfaced in every pass, and re-test until zero failures remain*), DI Dive v0.10.0 requires:

1. **Per-Module Unit Suites (100% Pass):**
   - `test/v010-tool-search.test.js`
   - `test/v010-hooks.test.js`
   - `test/v010-session-compact.test.js`
   - `test/v010-model-collab.test.js`
   - `test/v010-harness-integration.test.js` (full loopback HTTP + MCP E2E)
2. **1,000x-Per-Feature Real Functional/Fuzz/Adversarial Stress Suite (`scripts/run-v010-harness-1000x.js` + `test/v010-harness-1000x.test.js` — ZERO Fake Loops):**
   - Feature 1: Deferred Tool Search & Cache Prefix Invariance (`>= 1,000` real cases — EN/BN/Banglish queries, fuzzing, schema/token invariants)
   - Feature 2: Deterministic Lifecycle Hooks (`>= 1,000` real cases — all 5 events, ReDoS fuzzing, RCE key rejection, safety-bypass rejection, OWASP ASI06)
   - Feature 3: Durable Session Log & Crash-Safe `wake(sessionId)` (`>= 1,000` real cases — append/replay, truncated tail recovery, path-traversal, secret/PII redaction, duplicate consequential step prevention)
   - Feature 4: 3-Tier Context Auto-Compaction (`>= 1,000` real cases — massive UIA trees, base64 stripping, negative-constraint immortality, token budget ceilings)
   - Feature 5: Multi-Model Adaptive Shaping across all 8 profiles (`>= 1,000` real cases — `TRUTH_PRESERVED_FIELDS` / `verified: false` immutability, secret scrubbing)
   - Feature 6: Read-Parallel / Write-Sequential Concurrency Scheduler (`>= 1,000` real cases — interleaved concurrent reads + serial FIFO writes proving zero write overlaps/races)
   - Feature 7: Default-FAIL Step Contracts, Decoupled Verifier & A2A Capability Card (`>= 1,000` real cases — zero unverified completion, circuit breaker, zero secret leakage)
   - Feature 8: End-to-End Self-Healing + Continual Learning + OWASP ASI06 Interaction With Hooks & Durable Sessions (`>= 2,000` real cases)
3. **Master 125,000+ Stress Audit (`scripts/run-100k-stress-audit.js`):**
   - Add Domain 9 (`D9_MULTI_MODEL_HARNESS`, `>= 12,000` real cases) bringing total verified cases from `113,200` to **`>= 125,000` real cases** with `0` failures across 2 distinct random seeds.
4. **Independent Read-Only Verification & Real-Windows Zero-Mock Suites (`@real-verifier-v010`):**
   - `npm run test:unit` (2 consecutive runs, 0 flakiness)
   - `npm run test:real-click-accuracy`, `npm run test:real-self-healing`, `npm run test:real-learning`
   - `node scripts/build-sea.js --verify` + isolated temp-dir `--stage --bundle-node --verify-staged`
   - Isolated real-hub E2E probe of `desktop_tool_search`, `/api/harness/status`, `/api/harness/agent-card`, `/.well-known/agent-card.json`, `/api/harness/hooks`, `/api/harness/sessions`
   - Hygiene gate: `0` surname-misspelling occurrences anywhere in the repository (strictly **`Yusuf Chowdury`**), canonical **`DI Dive` / `di-dive`**, zero weakened safety invariants.

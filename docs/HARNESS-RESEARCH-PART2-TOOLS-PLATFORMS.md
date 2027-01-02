# DI Dive v0.10.0 — Global Harness Research Dossier (Part 2 of 2)
## Browser & Desktop Automation Tools, Vision Grounding, Sandboxes, Durable Execution, MCP Gateways, Enterprise Agent Platforms, Eval/Observability Harnesses & SaaS MCP Servers (Entries #64–#150)

- **Product:** DI Dive (`di-dive`) — *Model-Agnostic MCP Execution Harness & Multi-Model Collaboration Sidecar*
- **Owner:** Yusuf Chowdury
- **Companion Document:** [HARNESS-RESEARCH-PART1-AI-LABS-AGENTS.md](./HARNESS-RESEARCH-PART1-AI-LABS-AGENTS.md) (Entries #1–#63: Frontier AI Labs, Coding Agents, Computer-Use Agents & Multi-Agent Protocols)
- **Synthesis Blueprint:** [MULTI-MODEL-HARNESS-BLUEPRINT-2027.md](./MULTI-MODEL-HARNESS-BLUEPRINT-2027.md)
- **Coverage in Part 2:** **87 distinct real, web-verified tools, platforms, runtimes, gateways, benchmarks, and standards** (numbered `#64`–`#150`, continuing seamlessly from Part 1's `#1`–`#63`), zero overlap with Part 1, bringing Part 1 + Part 2 to **150 unique verified tools & organizations**.
- **Research Discipline:** Every entry below was verified via live 2025–2026/2027 web sources (zero unverified memory guesswork) and evaluated through a single engineering lens: *how a non-model external execution harness like **DI Dive** collaborates deterministically, safely, and token-efficiently with EVERY connected AI model (Gemini / Antigravity, Claude Code / Claude Desktop, OpenAI Codex, DeepSeek Harness, Gemini CLI, Windsurf, VS Code).*

---

## Executive Taxonomy of Part 2 Patterns Mapped to DI Dive v0.10.0

| Ecosystem Layer | Verified Part 2 Entries | Count | Direct Design Impact on DI Dive v0.10.0 |
| :--- | :--- | :---: | :--- |
| **1. Browser & Web Agent Frameworks + Cloud Browsers** | `#64`–`#76` | 13 | Tier-0 Chrome CDP federation, accessibility-tree token budgeting, file/handle offloading, self-healing cached locators |
| **2. Desktop GUI Automation, Agentic RPA, OS Scripting & Vision Grounding** | `#77`–`#92` | 16 | Zero-cursor background UIA-first control, JIT selector healing, selective visual crop fallback, high-DPI micro-target precision |
| **3. Agent Sandboxes, MicroVMs, Edge Code-Mode & Durable Execution** | `#93`–`#106` | 14 | Code-Mode / Deferred Tool Discovery (~85–99% schema token savings), append-only event journaling & crash-safe `wake(sessionId)` |
| **4. MCP Gateways, Tool Routers, Registries & Workflow iPaaS** | `#107`–`#121` | 15 | `desktop_tool_search` progressive discovery, fail-closed policy hooks (`~/.di-dive/hooks.json`), scoped OAuth/Bearer hygiene |
| **5. Enterprise Agent Platforms & Systems of Record** | `#122`–`#128` | 7 | A2A `/.well-known/agent-card.json` discovery, identity/audit system-of-record separation, modular runtime vs harness layers |
| **6. Observability, Evaluation, Red-Teaming & Runtime Guardrails** | `#129`–`#140` | 12 | Default-FAIL decoupled step verification, OpenTelemetry-style span/hook traces, CI red-teaming & anti-ReDoS/IPI rails |
| **7. Production SaaS MCP Servers & Agent Identity Layers** | `#141`–`#150` | 10 | MCP `2025-11-25` structured outputs, read/write scope separation, human-in-the-loop confirmation on destructive writes |
| **Part 2 Total** | **`#64`–`#150`** | **87** | **Unified into 4 zero-dependency Node.js modules in DI Dive v0.10.0** |

---

## Section 1: Browser & Web Agent Automation Frameworks & Cloud Browsers (#64–#76)

### 64. Playwright MCP (`@playwright/mcp`) — Microsoft
- **Layer:** Official Browser MCP Server (Accessibility-Tree Automation)
- **Verified Harness & Collaboration Terms:** Accessibility Tree (`AXTree`) Snapshots, Ephemeral Ref Tokens (`[ref=e5]`), Out-of-Process File Offloading (`--output-mode file`), Scoped Locators (`interestingOnly: true`), Depth Limiting, Static Tool-Schema Overhead (~4,000–7,000 tokens upfront; 12K–50K+ tokens per complex page snapshot).
- **Verified Mechanics:** Bypasses raw HTML DOM soup and expensive continuous screenshots by emitting structured semantic accessibility trees with deterministic short references (`ref=e5`). Recent releases introduced `--output-mode file` to combat multi-turn context poisoning where 12–15 chronological snapshots exhaust LLM context windows, and spawned CLI+Skills comparisons for ultra-low-token loops.
- **DI Dive Collaboration Pattern:** DI Dive already uses `u_1, u_2, ...` UIA refs in `desktop_ui_tree`; v0.10.0 directly adopts Playwright MCP's hard-won token lessons via **3-Tier Auto-Compaction** (`src/harness-session.js`) — Tier 1 caps oversized UIA trees (prioritizing interactive/editable/focused nodes while preserving refs and bounds) and Tier 2 prunes superseded older `desktop_ui_tree`/`desktop_screenshot` observations while keeping active constraints and refs intact.

### 65. Puppeteer & WebDriver BiDi — Chrome DevTools / Google
- **Layer:** Low-Level Browser Control Protocol & Node.js Library
- **Verified Harness & Collaboration Terms:** Chrome DevTools Protocol (CDP), WebDriver BiDi (W3C Bi-Directional Browser Automation Standard), Event-Driven Browser Multiplexing, MCP Server Bridging.
- **Verified Mechanics:** Foundation library driving Chromium/Firefox via CDP and modern W3C WebDriver BiDi for low-latency, bidirectional DOM/input/network control without OS cursor interference.
- **DI Dive Collaboration Pattern:** Validates DI Dive's **Tier-0 Chrome CDP Federation** (`src/chrome-federation.js`, `src/cdp-direct.js`) which delegates browser automation directly to loopback VionixAI Chrome Extension hubs (`:17380`–`:17410`) or direct CDP ports (`Input.dispatchMouseEvent`, `Input.insertText`) so AI models never hijack the user's physical Windows mouse.

### 66. Browser-Use — Browser-Use Inc.
- **Layer:** Open-Source Autonomous Browser Agent Framework (Python)
- **Verified Harness & Collaboration Terms:** Goal-Driven Observe-Think-Act Browser Loop, Hybrid DOM/Accessibility + Vision Grounding, Function-Calling Action Space, Pluggable Cloud Browser Backend.
- **Verified Mechanics:** Gives any tool-calling LLM an open-ended autonomous browser loop over Playwright/CDP, pairing numbered DOM element indices with visual overlays so models navigate arbitrary websites from natural-language goals.
- **DI Dive Collaboration Pattern:** Demonstrates why **Brain/Hands Decoupling** matters: Browser-Use embeds the LLM reasoning loop inside the browser tool, whereas DI Dive deliberately stays **non-model** — exposing clean MCP primitives (`desktop_ui_tree`, `desktop_click`, `desktop_browser_handoff`, `desktop_tool_search`) so Gemini, Claude, Codex, and DeepSeek each bring their own reasoning brain without lock-in.

### 67. Browserbase — Browserbase Inc.
- **Layer:** Managed Cloud Headless Browser Infrastructure
- **Verified Harness & Collaboration Terms:** Serverless Headless Session Fleet, Session Recording & Replay, Proxy/Stealth Anti-Detect Isolation, Remote CDP Session Persistence.
- **Verified Mechanics:** Provides enterprise-grade remote browser infrastructure decoupled from agent frameworks, handling session lifecycles, live debugging inspectors, and anti-bot reliability at scale.
- **DI Dive Collaboration Pattern:** Mirrors DI Dive's separation between the **local persistent daemon + execution hub** (`src/hub.js` + `di-dive-native.exe`) and the **ephemeral AI host sessions** connecting over stdio/Streamable HTTP, reinforced in v0.10.0 by `DurableSessionStore` (`src/harness-session.js`) so host crashes never orphan execution state.

### 68. Stagehand — Browserbase
- **Layer:** Hybrid Deterministic + AI Browser SDK (TypeScript / Python)
- **Verified Harness & Collaboration Terms:** Semantic Primitives (`act()`, `observe()`, `extract()`), Hybrid Accessibility-Tree Trimming, Action Caching & Self-Healing Locators, Selective AI Fallback.
- **Verified Mechanics:** Bridges deterministic Playwright code with AI adaptability: developers run deterministic actions first, cache resolved element locators locally to eliminate repeated LLM calls and token burn, and invoke AI DOM/vision recovery ONLY when the target page layout mutates.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **UIA-first + bounded runtime self-healing + continual learning** (`src/self-healing.js`, `src/memory-engine.js`) and informs v0.10.0 **Model-Profile Adaptive Shaping** (`src/harness-collab.js`) so repeated observations stay minimal and cache-friendly across Claude Code, Codex, Gemini, and DeepSeek.

### 69. Steel.dev (Steel Browser) — Steel
- **Layer:** Open-Source Browser Session Infrastructure & API
- **Verified Harness & Collaboration Terms:** Stateful Browser Sessions, High-Concurrency Session API, Credential/Cookie Persistence, Framework-Agnostic CDP Endpoints.
- **Verified Mechanics:** Open-source developer-first browser session API emphasizing explicit session lifecycles, long-lived authenticated browser contexts, and raw programmatic access decoupled from any single LLM framework.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **framework-agnostic execution sidecar** philosophy and explicit session lifecycle events (`SessionStart` / `SessionEnd` hooks in `src/harness-hooks.js` and `DurableSessionStore` in `src/harness-session.js`).

### 70. Skyvern — Skyvern AI
- **Layer:** Vision-First Workflow & Enterprise Web Agent Platform
- **Verified Harness & Collaboration Terms:** Vision-First Hybrid Navigation, Dynamic Form/Portal Reasoning, Repeatable Workflow Graph Execution, Visual Resilience Across Unfamiliar UIs.
- **Verified Mechanics:** Automates messy enterprise and government web portals (invoices, multi-page forms, legacy apps) using computer vision + LLM reasoning rather than brittle hardcoded CSS/XPath selectors.
- **DI Dive Collaboration Pattern:** Demonstrates the value of DI Dive's **4-Tier Escalation Ladder** (Tier-0 CDP -> Tier-1 Windows UIA -> Tier-2 Selective `Gemini 4 Neon`/`Helium` visual crop grounding -> Tier-3 Skydive overlay + bounded recovery) combined with **Default-FAIL Step Contracts** (`src/harness-collab.js`) so multi-step workflows never claim unverified success.

### 71. Hyperbrowser — Hyperbrowser Inc.
- **Layer:** Cloud Browser Sessions & Agent Sandbox Infrastructure
- **Verified Harness & Collaboration Terms:** Ephemeral Cloud Browser Sandboxes, Managed Session Isolation, Multi-Agent Browser Fleet API, MCP-Compatible Remote Browsers.
- **Verified Mechanics:** Offers fast-boot cloud browser sessions engineered for parallel autonomous agents and secure web scraping without local resource contention.
- **DI Dive Collaboration Pattern:** Informs DI Dive's **Read-Parallel / Write-Sequential Execution Scheduler** (`HarnessExecutionScheduler` in `src/harness-collab.js`): read-only perception calls across windows/tabs can run concurrently (bounded `<= 4`), while local desktop write mutations serialize cleanly behind a FIFO barrier.

### 72. Browserless — Browserless.io
- **Layer:** Managed & Self-Hosted Headless Browser Cluster
- **Verified Harness & Collaboration Terms:** Pooled Chromium Workers, Concurrency Queuing, WebSocket CDP Multiplexing, Resource Budgeting.
- **Verified Mechanics:** Long-standing headless Chrome/Playwright/Puppeteer infrastructure providing queue-managed browser sessions, timeout enforcement, and memory isolation.
- **DI Dive Collaboration Pattern:** Highlights deterministic concurrency caps and strict call timeouts — reflected in DI Dive's bounded hook timeouts (`<= 3000ms`), FIFO write lock, and bounded self-healing budgets (`maxAttempts`, `maxHealingMs`).

### 73. Anchor Browser — Anchor Browser
- **Layer:** Managed AI-Agent Cloud Browser Infrastructure
- **Verified Harness & Collaboration Terms:** Persistent Authenticated Profiles, Built-In MFA/Session Continuity, Managed Proxy & Isolation, Native Browser MCP Server.
- **Verified Mechanics:** Cloud browser platform built specifically for AI agents with persistent browser profiles, session state management, and native MCP server bindings for accessibility-tree inspection.
- **DI Dive Collaboration Pattern:** Validates exposing browser/desktop capabilities over a clean **MCP 2025-11-25** interface with strict read/write hygiene and explicit sensitive-surface boundaries (DI Dive hard-pauses on password managers, UAC, and banking/payment surfaces rather than automating credentials blindly).

### 74. Lightpanda — Lightpanda.io
- **Layer:** AI-Native Zig Headless Browser Engine
- **Verified Harness & Collaboration Terms:** Zero-GUI Headless Engine (Built in Zig), Low-Memory JS Execution, Machine-First DOM Processing, High-Density Agent Throughput.
- **Verified Mechanics:** Written from scratch in Zig specifically for machines/AI agents rather than human rendering; strips heavyweight Chromium graphical compositing for drastically lower memory footprint and faster page execution.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **zero-bloat runtime discipline** (pure zero-dependency Node.js + lean native Win64 C# daemon, zero Electron runtime overhead, zero `node_modules` supply chain).

### 75. Firecrawl & Firecrawl MCP — Mendable / Firecrawl
- **Layer:** LLM-Ready Web Crawling, Markdown Extraction & MCP Server
- **Verified Harness & Collaboration Terms:** Clean Markdown Distillation, Site Mapping & Structured Extraction, Token-Minimized Content Payloads, MCP Server Endpoint.
- **Verified Mechanics:** Converts messy multi-page websites into compact, LLM-optimized Markdown and structured JSON schemas via API and native MCP server, slashing token consumption compared to raw DOM fetches.
- **DI Dive Collaboration Pattern:** Directly informs DI Dive's **`compactToolOutput` Tier-1 output budgeting** (`src/harness-session.js`) and **Model-Profile Adaptive Shaping** (`src/harness-collab.js`): strip noisy layout scaffolding and base64 bloat before returning tool payloads to LLMs, saving thousands of tokens per turn.

### 76. Apify & Apify MCP — Apify Technologies
- **Layer:** Cloud Scraping Actors Marketplace & Dynamic MCP Server
- **Verified Harness & Collaboration Terms:** Dynamic Actor Discovery (`search -> select -> run`), Structured Dataset Ingestion, Pay-Per-Event Cloud Actors, Progressive Tool Exposure over MCP.
- **Verified Mechanics:** Exposes thousands of pre-built web extraction "Actors" through an MCP server where an AI client dynamically discovers the right actor on demand rather than loading thousands of actor schemas into prompt context upfront.
- **DI Dive Collaboration Pattern:** Prime real-world proof of **Progressive Tool Discovery** — the exact pattern DI Dive implements in `src/harness-tool-search.js` (`desktop_tool_search`) so hosts load a small immutable core prefix and pull specialized tool schemas on demand.

---

## Section 2: Desktop GUI Automation, Agentic RPA, OS Scripting & Vision Grounding (#77–#92)

### 77. UiPath Healing Agent & Maestro — UiPath
- **Layer:** Enterprise Agentic RPA, Self-Healing UI Execution & Multi-Agent Orchestrator
- **Verified Harness & Collaboration Terms:** Just-in-Time (JIT) Runtime Selector Analysis, Unified Target Fallback + Semantic Anchor Matching, Cascading UI Recovery (Popup Clearing -> Smart Delay -> Dynamic Selector Shift), Governance Modes (`auto` vs Studio recommendations), UiPath Maestro Cross-Agent Orchestration.
- **Verified Mechanics:** Attacks the >50% RPA maintenance bottleneck caused by shifting DOM IDs and UI redesigns. When a selector fails at runtime, Healing Agent inspects live application state, compares semantic anchors/inner text/relative geometry against historical element metadata, clears obstructing popups, and either heals autonomously or logs Studio recommendations.
- **DI Dive Collaboration Pattern:** DI Dive v0.9.0 already implements 8-attribute element fingerprints, `healingMode: auto | recommend_only | off`, and bounded recovery in `src/self-healing.js`. In v0.10.0, **Lifecycle Hooks (`OnFailure`, `PostToolUse`)** in `src/harness-hooks.js` and **Append-Only Session Logs** in `src/harness-session.js` allow external AI hosts to observe, tag, or enforce postconditions around every recovery attempt without weakening safety gates.

### 78. Microsoft Power Automate (Desktop + Computer Use) — Microsoft
- **Layer:** Windows Desktop RPA & Visual Computer-Use Automation
- **Verified Harness & Collaboration Terms:** Desktop Flows + Visual Computer Use, Windows Native UIA + Visual Fallback, Dataverse Governance & Audit Trails, Cloud-to-Desktop Hybrid Triggers.
- **Verified Mechanics:** Combines deterministic Windows desktop flows with multimodal "Computer Use" visual interaction for legacy desktop and web apps lacking APIs, governed centrally via Microsoft Dataverse.
- **DI Dive Collaboration Pattern:** Confirms why **Windows-native UIA + DPI-aware visual fallback** is essential for real Windows 11 apps, while DI Dive differentiates by staying **100% local, zero-cloud-lock-in, zero physical cursor takeover**, and interoperable with non-Microsoft models (Claude, Codex, Gemini, DeepSeek).

### 79. Automation Anywhere (Automation 360 / Agentic Process Automation) — Automation Anywhere
- **Layer:** Cloud-Native Enterprise Agentic RPA & Document Automation
- **Verified Harness & Collaboration Terms:** Cloud Control Room, Cognitive Document Processing, Agentic Process Automation (APA), FedRAMP / Enterprise Audit Governance.
- **Verified Mechanics:** Bridges screen-level deterministic RPA bots with generative AI reasoning and unstructured document extraction inside centrally audited cloud workspaces.
- **DI Dive Collaboration Pattern:** Highlights enterprise auditability and strict fail-closed governance — reflected in DI Dive's `didrive://audit`, secret redaction (`redactSecrets`), and fail-closed `PreToolUse` hook engine (`src/harness-hooks.js`).

### 80. Sema4.ai (formerly Robocorp) — Sema4.ai
- **Layer:** Python-Native Enterprise AI Agent & Action Server Platform
- **Verified Harness & Collaboration Terms:** Action Server (MCP-Compatible Tool Packaging), Python/Robot Framework Heritage, API-First with UI Fallback, Contextual Exception Reasoning.
- **Verified Mechanics:** Evolved from open-source Python RPA (Robocorp) into an enterprise AI agent platform exposing typed Python actions via MCP so reasoning models can choose APIs or UI actions cleanly and handle exceptions contextually.
- **DI Dive Collaboration Pattern:** Validates packaging deterministic desktop/browser operations as clean, typed, schema-validated **MCP Actions** (`additionalProperties: false`) rather than brittle monolithic macro scripts.

### 81. SS&C Blue Prism (Next Generation Agentic RPA) — SS&C Technologies
- **Layer:** Heavily Governed Enterprise Digital Workers & Visual Object Models
- **Verified Harness & Collaboration Terms:** Reusable Visual Object Layer ("Universal API" over Legacy UIs), Strict Human-in-the-Loop Compliance Gates, Structured Exception Routing, Cognitive Decision Nodes.
- **Verified Mechanics:** Treats deterministic UI automation as a tightly governed execution substrate ("universal API") beneath cognitive decision layers in regulated finance/healthcare environments, maintaining strict human sign-off on high-impact transitions.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **hard safety boundaries**: physical-input-only confirmation (`desktop_request_confirm`), human-only kill-switch/pause resume, and non-bypassable `PreToolUse` policy invariants where hooks can ONLY narrow permissions, never widen them.

### 82. Cua (`trycua/cua` — Cua Driver, Cua Spaces & Cua Bench) — TryCua
- **Layer:** Open-Source Computer-Use 2.0 Infrastructure & Background Desktop Driver
- **Verified Harness & Collaboration Terms:** Background Desktop Automation Without Hijacking Physical Cursor, Accessibility Tree + Vision Hybrid Driver via CLI & MCP, Encrypted Authenticated State Teleportation, Cua Bench Evaluation Suite.
- **Verified Mechanics:** Open-source cross-OS computer-use monorepo providing a background desktop driver exposed via CLI/MCP so AI agents inspect accessibility trees and act on native apps without seizing the user's physical mouse, plus `Cua Bench` for reproducible computer-use scoring.
- **DI Dive Collaboration Pattern:** Direct architectural validation of DI Dive's **Zero-Physical-Mouse default**, virtual pointer overlay (`di-dive-vptr-1`), and dual MCP + CLI ergonomics; informs DI Dive's v0.10.0 **1,000x-per-feature harness stress suite** and model-agnostic MCP collaboration layer.

### 83. Lume (`trycua/lume`) — TryCua
- **Layer:** Local Apple Silicon macOS/Linux Virtualization CLI & MCP Server
- **Verified Harness & Collaboration Terms:** `Virtualization.Framework` Native Micro-Overhead VMs, Unattended Setup (VNC + OCR), Clone/Snapshot/Discard Lifecycle, Built-In VM-Management MCP Server.
- **Verified Mechanics:** Allows coding agents (e.g., Claude Code) to spin up, snapshot, test inside, and discard isolated macOS/Linux VMs directly via MCP without risking the host environment.
- **DI Dive Collaboration Pattern:** Inspires clean **isolation-aware capability advertising** in DI Dive's A2A Agent Card (`buildAgentCapabilityCard` in `src/harness-collab.js`) alongside DI Dive's existing Windows `child_session` isolation support (`src/child-session.js`).

### 84. Raycast (Raycast AI Extensions & MCP) — Raycast Technologies
- **Layer:** macOS Command Center, Extension Runtime & Local AI/MCP Host
- **Verified Harness & Collaboration Terms:** Instant Command Palette Discovery, Typed Extension Manifests, Multi-Model AI Command Routing, Local MCP Tool Integration.
- **Verified Mechanics:** Turns OS-level productivity into a fast, keyboard-first command palette where users and AI commands invoke structured local extensions and MCP servers across multiple LLM providers.
- **DI Dive Collaboration Pattern:** Validates **instant natural-language/keyword tool discovery** (`desktop_tool_search` with EN/BN/Banglish synonyms in `src/harness-tool-search.js`) and seamless multi-host command routing (`src/host-router.js` + `src/harness-collab.js`).

### 85. Hammerspoon — Open-Source (macOS)
- **Layer:** Event-Driven macOS Lua System Automation Engine
- **Verified Harness & Collaboration Terms:** OS Event Hooks (Window Focus, Hotkeys, USB, Audio, Screen), Zero-Overhead Local Scripting Bridge, Native Accessibility (`hs.axuielement`) Bindings.
- **Verified Mechanics:** Bridges macOS low-level OS events and accessibility APIs to lightweight user-defined Lua hooks that react deterministically to system transitions.
- **DI Dive Collaboration Pattern:** Demonstrates the power of **deterministic local event hooks** — directly echoed in DI Dive's `src/harness-hooks.js` (`SessionStart`, `PreToolUse`, `PostToolUse`, `OnFailure`, `SessionEnd`) with strict anti-RCE declarative JSON rules (unlike arbitrary Lua/shell execution).

### 86. AutoHotkey v2 — Open-Source (Windows)
- **Layer:** Windows Native Macro, Hotkey, Win32 Message & GUI Scripting Engine
- **Verified Harness & Collaboration Terms:** Win32 `SendInput` / `PostMessage` / `ControlSend`, Object-Oriented v2 Scripting, Global Keyboard Hooks, Window Matching (`ahk_exe`, `ahk_class`).
- **Verified Mechanics:** Gold-standard Windows automation tool supporting deterministic hotkeys, background Win32 window messaging, and native dialog manipulation.
- **DI Dive Collaboration Pattern:** Underscores why DI Dive's compiled Win64 C# daemon (`di-dive-native.exe`) combines Win32 `PostMessage`/`WM_MOUSEWHEEL`, UIA patterns, and OS global kill-switch hotkeys (`Ctrl+Alt+Shift+P`), while wrapping them in fail-closed MCP security gates that raw AutoHotkey scripts lack.

### 87. Microsoft OmniParser v2 & OmniTool — Microsoft Research
- **Layer:** Pure-Vision UI Screen Parsing & Model-Agnostic Computer-Use Harness
- **Verified Harness & Collaboration Terms:** Fine-Tuned YOLO Interactive Element Detector + Functional Icon Captioning (Florence-2), Pixel-to-Structured-Element Tokenization, OmniTool Model-Agnostic Plug-In (GPT-4o, o3-mini, DeepSeek-R1, Qwen-2.5-VL), ~60% Latency Reduction in v2.
- **Verified Mechanics:** Acts as a model-agnostic "eyes" layer converting raw screenshots into numbered bounding boxes + semantic icon captions so *any* reasoning LLM (including text-strong models like DeepSeek-R1) can click and type reliably inside a controlled Windows VM.
- **DI Dive Collaboration Pattern:** Directly informs DI Dive's **Model-Profile Adaptive Shaping** (`src/harness-collab.js`) for text-first/CLI models like DeepSeek Harness and Codex: instead of dumping huge raw base64 screenshots into text-only hosts, DI Dive replaces raw blobs with structured `captureId` + dimensions + UIA/SoM semantic hints while keeping multimodal payloads available for vision-native hosts like Antigravity/Gemini.

### 88. OSWorld & OSWorld 2.0 — HKU NLP / Salesforce Research / Open-Source
- **Layer:** Real-OS Multi-Step Computer-Use Execution Benchmark
- **Verified Harness & Collaboration Terms:** Real OS VM Evaluation (Ubuntu/Windows/macOS), Programmatic Post-Execution State Evaluators (Not LLM Self-Report!), Long-Horizon Multi-App Trajectories (Hundreds of Tool Calls), Dynamic/Streaming UI Challenges in OSWorld 2.0.
- **Verified Mechanics:** Industry-standard benchmark testing autonomous agents on real desktop applications using deterministic, programmatic OS-state verification scripts (checking actual files, app configs, DB rows, and UI state) rather than trusting an agent's prose claim of success.
- **DI Dive Collaboration Pattern:** Direct inspiration for DI Dive's **Default-FAIL Step Contract & Decoupled Verifier** (`StepContractRunner` in `src/harness-collab.js`): every planned criterion starts `verified: false` and can ONLY transition to `verified: true` via an independent programmatic verifier callback, never model self-report.

### 89. ShowUI — NUS Show Lab / Microsoft
- **Layer:** Lightweight 2B Vision-Language-Action (VLA) GUI Model
- **Verified Harness & Collaboration Terms:** UI-Guided Visual Token Selection (Connected UI Graph Pruning -> 33% Compute Reduction, 1.4x Speedup), Interleaved Vision-Language-Action Streaming, Zero-Shot ScreenSpot Grounding (~75.1%).
- **Verified Mechanics:** Treats GUI screenshots as structured visual graphs to discard redundant static background tokens during attention, proving that pruning unchanged visual regions dramatically improves latency and grounding accuracy.
- **DI Dive Collaboration Pattern:** Validates DI Dive's **8x8 tile FNV-1a delta diff + `deltaOnly` dirty-rect cropping** (`desktop_screenshot`) and **Tier-1/Tier-2 visual observation compaction** (`src/harness-session.js`) so multi-turn agent loops never re-pay for redundant unchanged pixels.

### 90. Aguvis — Unified Pure-Vision GUI Agent
- **Layer:** Two-Stage Pure-Vision GUI Grounding & Reasoning Framework
- **Verified Harness & Collaboration Terms:** Grounding/Planning Decoupling (Two-Stage Pipeline), Inner Monologue Reasoning Loops, Pure-Pixel Cross-Platform Execution.
- **Verified Mechanics:** Separates low-level coordinate grounding from high-level task planning, demonstrating higher reliability when execution perception and multi-step planning are cleanly modularized.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's core identity as the **deterministic grounding & execution layer ("Hands + Eyes")** while external frontier models (`Gemini`, `Claude`, `Codex`, `DeepSeek`) provide the **planning brain**.

### 91. SeeClick & ScreenSpot — NJU / Open-Source
- **Layer:** GUI Grounding Pre-Training Model & General Cross-Platform Grounding Benchmark
- **Verified Harness & Collaboration Terms:** GUI Grounding Pre-Training, Automated Grounding Data Curation, ScreenSpot Cross-Platform Benchmark (Web / Desktop / Mobile).
- **Verified Mechanics:** Established that general multimodal LLMs struggle with pixel-exact clicking without explicit GUI grounding alignment, introducing the widely adopted ScreenSpot evaluation suite.
- **DI Dive Collaboration Pattern:** Confirms why DI Dive never trusts blind raw-pixel guesses from LLMs — enforcing live UIA re-resolution, `TryGetClickablePoint` + 3x3 hit-testing, `expect:{name,role,hwnd}` pre-click verification, and `captureId` staleness checks before sending any input.

### 92. Aria-UI & ScreenSpot-Pro — HKU / Multimodal Research Ecosystem
- **Layer:** Pure-Vision GUI Grounding MLLM & High-Resolution Professional Software Benchmark
- **Verified Harness & Collaboration Terms:** Text-Image Interleaved Action History, Scalable Synthetic Grounding Instructions, ScreenSpot-Pro (4K Dense Pro Apps: VS Code, Photoshop, Blender, CAD across 23 apps; baseline MLLMs <19% accuracy without hierarchical zoom/search such as ScreenSeekeR ~48.1%).
- **Verified Mechanics:** Demonstrated both the power of action-history-conditioned grounding (Aria-UI) and the severe failure rate (<19%) of single-shot vision grounding on dense 4K professional apps (ScreenSpot-Pro), motivating cascaded zoom/crop grounding.
- **DI Dive Collaboration Pattern:** Validates DI Dive's **Anthropic-style `desktop_screenshot({ zoom })` magnification**, `desktop_click({ dryRun: true })` crosshair crop verification, and **UIA-first targeting** on dense Windows apps (VS Code, Explorer, Office, WinForms/WPF) where pure vision fails.

---

## Section 3: Agent Sandboxes, MicroVMs, Edge Code-Mode & Durable Execution (#93–#106)

### 93. E2B (Code Interpreter & E2B Desktop Sandbox) — E2B
- **Layer:** Firecracker MicroVM Agent Execution & Virtual Desktop Sandbox
- **Verified Harness & Collaboration Terms:** Hardware-Isolated Firecracker MicroVMs, E2B Desktop Virtual GUI Sandbox, Memory-Preserving Pause/Resume Checkpoints, BYOC & Open-Source Apache-2.0 (`E2B Embed`).
- **Verified Mechanics:** Gives each AI agent session a dedicated hardware-virtualized microVM kernel (code interpreter or full Linux desktop) with memory-preserving pause/resume so long-running agents survive idle waits without burning compute or leaking host state.
- **DI Dive Collaboration Pattern:** Informs DI Dive's **pause/resume durability** (`DurableSessionStore.wake(sessionId)` in `src/harness-session.js`) and strict process/state boundary isolation (`src/child-session.js`, loopback Bearer auth, sensitive path blocks).

### 94. Modal Sandboxes — Modal Labs
- **Layer:** Serverless Container / gVisor Compute Sandboxes (GPU-Native)
- **Verified Harness & Collaboration Terms:** gVisor User-Space Kernel Isolation, Ephemeral `Sandbox.create().exec()` Lifecycle, Filesystem Directory Snapshots, Serverless GPU Colocation.
- **Verified Mechanics:** Lets agents spin up isolated sandboxes programmatically alongside GPU compute with fast filesystem snapshots for reproducible tool execution.
- **DI Dive Collaboration Pattern:** Highlights deterministic snapshot/checkpoint boundaries before and after risky operations — mirrored by DI Dive's atomic checkpointing (`tmp + rename`) and `checkpoint` event records in `DurableSessionStore`.

### 95. Daytona — Daytona Platforms
- **Layer:** Multi-OS Agent Sandbox & Workspace Engine (Linux / Windows / macOS / GPU)
- **Verified Harness & Collaboration Terms:** Cross-OS Sandboxes (OCI Containers + Full VMs incl. Windows & macOS Desktops), Per-Sandbox Outbound Firewalls, Custom-Region Self-Hosting.
- **Verified Mechanics:** Provides programmable isolated workspaces across Linux, Windows, and macOS with per-sandbox network egress firewalls so agents cannot exfiltrate local secrets.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **zero-outbound-network default** (100% local loopback execution except explicit opt-in `desktop_vision_locate`), audited `outboundNetwork` flags, and strict sensitive-path blocking.

### 96. Cloudflare Agents, Code Mode & Workers MCP — Cloudflare
- **Layer:** Edge Stateful Agent Runtime & Token-Ultra-Efficient MCP Pattern
- **Verified Harness & Collaboration Terms:** **Code Mode MCP** (`search` + `execute` collapsing 1M+ tokens of API schemas into **~1,000 tokens** — up to **99.9% context savings**), Stateful Edge Agents SDK, Dynamic Worker Loaders (V8 Isolate Sandboxes), Server-Side Payload Filtering.
- **Verified Mechanics:** Solved the single biggest scaling failure of naive MCP: dumping massive tool catalogs into prompt context blows up token budgets and degrades tool selection. By exposing compact discovery (`search`) and filtering large outputs server-side before returning to the LLM, agents operate across giant toolsets in ~1,000 tokens.
- **DI Dive Collaboration Pattern:** Core architectural pillar for **`src/harness-tool-search.js`** (`desktop_tool_search`, `ToolSearchIndex`, `buildCompactToolCatalog`, `estimatedTokensSaved`, and prompt-cache-stable core tool prefix) and server-side payload compaction in **`src/harness-session.js`**.

### 97. Vercel AI SDK & Vercel Sandbox — Vercel
- **Layer:** Multi-Provider Agent Orchestration SDK & Isolated Execution Sandbox
- **Verified Harness & Collaboration Terms:** Provider-Agnostic `generateText` / `streamText` Tool Loops, Structured Tool Definitions, `@cloudflare/codemode/ai` Interop, Isolated Ephemeral Vercel Sandboxes.
- **Verified Mechanics:** Standardizes model invocation, tool calling, streaming, and sandboxed code execution across OpenAI, Anthropic, Google, and open-weight models through one typed interface.
- **DI Dive Collaboration Pattern:** Shows how model-agnostic orchestration expects **strict JSON Schema discipline** (`additionalProperties: false`), clean structured outputs (`structuredContent`), and provider-aware payload shaping (`src/harness-collab.js`).

### 98. Docker MCP Gateway & Docker Sandboxes (`cagent`) — Docker Inc.
- **Layer:** Containerized MCP Security Gateway & Agent Sandbox Runtime
- **Verified Harness & Collaboration Terms:** Isolated Container-Per-MCP-Server Execution, Cryptographically Signed MCP Images + SBOM Verification, Centralized Secret Injection, Multi-Agent Containerized `cagent` Workflows.
- **Verified Mechanics:** Mitigates supply-chain and host-compromise risks of community MCP servers by running each server inside an isolated container with signed provenance and mediated host access.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **zero-third-party-npm-dependency supply-chain posture** (0 external runtime packages), signed/hashed cross-platform installers (`SHA256SUMS`), and strict **anti-RCE declarative hooks** in `src/harness-hooks.js` (never executing arbitrary shell strings from untrusted `hooks.json`).

### 99. Fly.io Sprites (`sprites.dev`) — Fly.io
- **Layer:** Stateful Hardware-Isolated MicroVM Computers for AI Agents
- **Verified Harness & Collaboration Terms:** Instant MicroVM Checkpoint & Restore, Persistent Linux Filesystem/Process State Across Sleep/Wake, Active-CPU-Only Billing, Agent Virtual Desktop Support.
- **Verified Mechanics:** Treats an agent environment as a durable, checkpointable computer ("Sprite") that sleeps cleanly while waiting for human input or LLM tokens and wakes with intact state.
- **DI Dive Collaboration Pattern:** Mirrors DI Dive's **crash-safe `wake(sessionId)`** architecture (`src/harness-session.js`): when a host IDE restarts or an LLM session compacts/resets, DI Dive deterministically replays its append-only JSONL session journal to restore active project, negative constraints, and completed consequential steps without re-executing them.

### 100. Runloop (Devboxes) — Runloop AI
- **Layer:** VM-Powered Agent Devboxes with Credential-Hiding Gateways
- **Verified Harness & Collaboration Terms:** Snapshottable Devboxes, Explicit Outbound Network Policies, Credential-Hiding Proxy Gateways (Zero Raw Secrets Inside Agent Context).
- **Verified Mechanics:** Keeps API tokens and credentials outside the agent's visible environment via a proxy boundary so even a prompt-injected agent cannot read or exfiltrate raw secrets.
- **DI Dive Collaboration Pattern:** Directly aligns with DI Dive's **deep secret redaction** (`redactSecrets` across hooks, session logs, memory, and shaped model outputs), NTFS ACL-protected loopback Bearer tokens, and strict `SENSITIVE_PATH_PATTERNS` blocking `.env`, `.ssh`, `.aws`, and `.codex/auth.json`.

### 101. Blaxel (Baseten Sandboxes) — Blaxel / Baseten
- **Layer:** Millisecond-Resume Stateful MicroVM Agent Cloud
- **Verified Harness & Collaboration Terms:** Sub-Second Standby-to-Active Resume, Scale-to-Zero Idle Persistence, Full Filesystem & Process State Retention.
- **Verified Mechanics:** Eliminates cold-start penalties for multi-turn autonomous agents by maintaining warm standby microVM state across tool pauses.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **always-warm persistent native daemon + singleton local hub** (`:17420`), avoiding multi-second cold spawns on every MCP tool call while adding lightweight append-only session persistence (`<= 2 MB/session`).

### 102. Scrapybara (Capy) — Scrapybara
- **Layer:** Cloud Virtual Desktops & Autonomous Agent-Swarm Infrastructure
- **Verified Harness & Collaboration Terms:** Remote Virtual Desktop API ("Computers for Agents"), Multi-Agent Swarm Scaling (Capy), Vision + Shell + Browser Unified Control Surface.
- **Verified Mechanics:** Provides programmable cloud virtual machines engineered specifically for computer-use agents and parallel autonomous software engineering swarms.
- **DI Dive Collaboration Pattern:** Demonstrates that computer-use harnesses must expose clean programmatic status, session inventories, and capability cards (`GET /api/harness/status`, `GET /api/harness/sessions`, `GET /.well-known/agent-card.json`) to integrate into larger multi-agent swarms.

### 103. Temporal (Durable Execution for AI Agents) — Temporal Technologies
- **Layer:** Distributed Event-Sourced Durable Execution Engine
- **Verified Harness & Collaboration Terms:** Append-Only Event History Journaling, Deterministic Workflow Replay (`Workflow` vs side-effecting `Activity`), Idempotent Step Memoization, Multi-Day Crash-Safe Resume.
- **Verified Mechanics:** Journals every LLM call and tool execution ("Activity") in an append-only history log so if a worker crashes at step 40 of 50, replaying the event history reconstructs exact state and resumes at step 41 without duplicating completed side effects or re-burning tokens.
- **DI Dive Collaboration Pattern:** **Primary blueprint for `DurableSessionStore` in `src/harness-session.js`**: append-only JSONL event log (`session_start`, `user_turn`, `tool_call`, `tool_result`, `compaction`, `checkpoint`, `verification`, `session_end`) + deterministic `wake(sessionId)` replay that explicitly tracks `completedConsequentialSteps` so DI Dive NEVER double-sends an email, form, or payment after a crash.

### 104. Restate — Restate.dev
- **Layer:** Lightweight Single-Binary Durable Stateful Runtime & Virtual Objects
- **Verified Harness & Collaboration Terms:** Per-Session Keyed Virtual Objects, Low-Overhead Step Journaling, Serialized Per-Key Mutating Calls + Concurrent Read Queries, Multi-SDK Agent Integration.
- **Verified Mechanics:** Combines durable execution journaling with keyed Virtual Objects where concurrent mutations to the same state key are serialized automatically while read-only state lookups remain fast and unblocked.
- **DI Dive Collaboration Pattern:** Direct blueprint for combining **`DurableSessionStore`** (`src/harness-session.js`) with **`HarnessExecutionScheduler`** (`src/harness-collab.js`) — concurrent read-only perception calls (`<= 4` parallel) alongside strictly serialized FIFO desktop writes!

### 105. Inngest & AgentKit — Inngest
- **Layer:** Event-Driven Durable Execution & Multi-Agent Step Memoization
- **Verified Harness & Collaboration Terms:** `step.run()` Automatic Checkpoint Memoization, Event-Triggered Agent Routing, Human-in-the-Loop `step.waitForEvent()`, Zero Separate Cluster Overhead.
- **Verified Mechanics:** Embeds durable step checkpointing and event-driven pause/resume directly inside existing application codebases without requiring heavy distributed-cluster infrastructure.
- **DI Dive Collaboration Pattern:** Validates embedding lightweight, zero-dependency durable session journaling (`~/.di-dive/sessions/<sessionId>.jsonl`) directly inside DI Dive's local Node.js hub rather than requiring Redis, SQLite, or external queues.

### 106. Trigger.dev — Trigger.dev
- **Layer:** TypeScript-First Long-Running Background Agent Execution Platform
- **Verified Harness & Collaboration Terms:** Zero-Timeout Background Agent Execution, Real-Time Frontend Progress Streaming, Versioned Hot-Swappable Prompts, Built-In Task Evals.
- **Verified Mechanics:** Runs long-lived TypeScript agent loops beyond serverless timeout limits with live streaming progress events and integrated evaluation hooks.
- **DI Dive Collaboration Pattern:** Aligns with DI Dive's MCP `notifications/progress`, SSE `/api/events` HUD live activity stream, and v0.10.0 HUD **Multi-Model Harness Control** panel displaying real-time session/hook/compaction telemetry.

---

## Section 4: MCP Gateways, Tool Routers, Registries & Workflow iPaaS Platforms (#107–#121)

### 107. Composio (Tool Router & Managed OAuth) — Composio
- **Layer:** Developer Agent Tool Router & Multi-Tenant Integration Platform
- **Verified Harness & Collaboration Terms:** Dynamic **Tool Router** (Context-Window Protection Across 1,500+ Toolkits), Type-Safe Action Schemas, Managed Per-User OAuth, Cross-Framework Adapters (LangChain, LlamaIndex, Vercel AI SDK, MCP).
- **Verified Mechanics:** Solves both tool sprawl (via dynamic Tool Router filtering which tools enter an LLM's active schema window) and multi-tenant SaaS auth across 1,500+ integrations.
- **DI Dive Collaboration Pattern:** Directly reinforces **`src/harness-tool-search.js`**: dynamic intent-scored tool routing (`searchTools`) paired with exact `estimatedTokensSaved` reporting and immutable core-tool prefix preservation.

### 108. Arcade.dev — Arcade Software
- **Layer:** Authorization-Aware MCP-Native Agent Action Runtime
- **Verified Harness & Collaboration Terms:** User-As-Executing-Entity Auth Model, Just-in-Time Scoped Authorization, MCP-Native Tool Runtime, Per-Action Least-Privilege Gating.
- **Verified Mechanics:** Treats the human user (not an over-privileged bot service account) as the authorized principal for every tool call, enforcing fine-grained scoped authorization before executing side-effecting actions.
- **DI Dive Collaboration Pattern:** Mirrors DI Dive's **`ask` / `read_only` / `auto` fail-closed autonomy gates**, physical-input-only `desktop_request_confirm`, and fail-closed `PreToolUse` hook veto plane (`src/harness-hooks.js`).

### 109. Zapier MCP — Zapier
- **Layer:** Hosted Workflow-to-MCP Gateway (10,000+ App Ecosystem)
- **Verified Harness & Collaboration Terms:** Natural-Language-to-App MCP Bridge, Hosted Action Endpoints, Pre-Authorized User Connections, Quota-Aware Task Execution.
- **Verified Mechanics:** Exposes Zapier's 10,000+ SaaS integrations as callable MCP tools for hosts like Claude Desktop and Cursor so agents trigger cloud actions without custom API glue.
- **DI Dive Collaboration Pattern:** Demonstrates how **local desktop execution (DI Dive)** complements **cloud SaaS MCPs (Zapier)** cleanly inside the same host (Claude/Antigravity/Codex), requiring DI Dive to keep its own tool schema footprint tiny via `desktop_tool_search` so users can mount 5–10 MCP servers simultaneously without context bloat!

### 110. Make.com (Make MCP Server & AI Scenarios) — Celonis / Make
- **Layer:** Visual Workflow Automation Platform with Native MCP Server
- **Verified Harness & Collaboration Terms:** Deterministic Scenario-as-MCP-Tool Exposure, Structured Input/Output Contracts, Hybrid Deterministic-Flow + LLM Invocation.
- **Verified Mechanics:** Turns deterministic multi-step visual automation scenarios into single reliable MCP tool calls, keeping complex branching outside the fragile LLM prompt loop.
- **DI Dive Collaboration Pattern:** Validates DI Dive's `desktop_batch_actions` (multi-step atomic macro in 1 MCP round-trip) paired with v0.10.0 `StepContractRunner` (`src/harness-collab.js`) for deterministic verified execution.

### 111. n8n (AI Agent Workflows & Native MCP Server/Client) — n8n GmbH
- **Layer:** Self-Hosted / Fair-Code AI Workflow & Dual MCP Server/Client Engine
- **Verified Harness & Collaboration Terms:** Bidirectional MCP (Both MCP Server Exposure & MCP Client Consumption), Dynamic Workflow Graph Inspection & Validation, Self-Hosted Local Execution, Code + AI Hybrid Nodes.
- **Verified Mechanics:** Widely adopted by technical teams for self-hosted automation; supports exposing workflows via MCP AND consuming external MCP tools inside agent nodes, including pre-execution graph validation.
- **DI Dive Collaboration Pattern:** Shows that DI Dive's Streamable HTTP `/mcp` + A2A Agent Card (`/.well-known/agent-card.json`) enables workflow orchestrators like n8n to invoke DI Dive safely as a local Windows execution sidecar alongside frontier coding IDEs.

### 112. Activepieces — Activepieces
- **Layer:** Open-Source MIT Workflow Automation & Built-In MCP Server
- **Verified Harness & Collaboration Terms:** MIT-Licensed Modular Pieces, Built-In Per-Project MCP Endpoints, Self-Hosted Governance, Type-Safe Action Definitions.
- **Verified Mechanics:** Open-source Zapier alternative exposing community and enterprise automation "pieces" over built-in MCP endpoints with clean self-hosted deployment.
- **DI Dive Collaboration Pattern:** Reinforces MIT open-source transparency, clean modular tool registries, and zero vendor lock-in.

### 113. Pipedream (Pipedream Connect & Hosted MCP) — Pipedream
- **Layer:** Developer Embedded iPaaS, Managed OAuth 2.1 & Hosted MCP (`mcp.pipedream.com`)
- **Verified Harness & Collaboration Terms:** Hosted Multi-App MCP Endpoint, Managed OAuth 2.1 Token Vault, Code-Level Node.js/Python Execution Steps, Embedded SaaS Agent Tooling.
- **Verified Mechanics:** Enables developers to attach thousands of OAuth-2.1-protected APIs to AI agents through one hosted MCP interface with granular per-user scopes.
- **DI Dive Collaboration Pattern:** Confirms the industry shift toward **OAuth 2.1 / scoped Bearer auth** and strict credential isolation between the AI model and the execution layer.

### 114. Workato (Workato Enterprise MCP & Genie) — Workato
- **Layer:** Enterprise iPaaS, Governance-First MCP & Orchestration Suite
- **Verified Harness & Collaboration Terms:** Enterprise Role-Based Access Control (RBAC) for MCP, Audited Multi-System Recipes, Human-in-the-Loop Approval Policies, Compliance-Hardened Connectors.
- **Verified Mechanics:** Brings IT governance, RBAC, audit logging, and approval workflows to enterprise MCP tool exposure across ERP/CRM/HRIS systems.
- **DI Dive Collaboration Pattern:** Inspires DI Dive's **`~/.di-dive/hooks.json` deterministic policy plane** (`src/harness-hooks.js`), letting security-conscious users/admins enforce declarative `deny`, `warn`, `require_postcondition`, and `audit_tag` rules per tool/window pattern without touching core code.

### 115. Upstash Context7 (`upstash/context7`) — Upstash
- **Layer:** Live Version-Specific Library Documentation MCP Server
- **Verified Harness & Collaboration Terms:** Just-in-Time Documentation Retrieval, Version-Pinned Code Examples, Anti-Hallucination Context Injection, Dual MCP + CLI Distribution.
- **Verified Mechanics:** Solves stale training-data hallucinations in coding agents (Claude Code, Cursor, Codex, Antigravity) by dynamically fetching concise, version-accurate docs only when requested.
- **DI Dive Collaboration Pattern:** Exemplifies **pull-on-demand context** instead of bloated upfront system prompts — identical in spirit to DI Dive's deferred `desktop_tool_search` (`includeSchema: true` only when needed) and targeted `desktop_find_elements`.

### 116. Smithery — Smithery AI
- **Layer:** Community MCP Server Hub, Discovery Index & Managed Config Ecosystem
- **Verified Harness & Collaboration Terms:** Centralized MCP Server Discovery Metadata, Standardized Client Install Schemas, Proxy/Hosting Lifecycle Lessons (2025–2026 proxy consolidation toward local/first-party remote MCP).
- **Verified Mechanics:** Pioneered community MCP discovery and one-click client wiring; its late-2025/2026 operational shift away from centralized third-party proxies underscored why local-first direct MCP servers (like DI Dive) must remain self-contained and zero-dependency.
- **DI Dive Collaboration Pattern:** Validates DI Dive's **self-contained local daemon + one-click `install-hosts` / `probe-mcp`** (8/8 MCP hosts locally wired with zero third-party proxy dependency!).

### 117. Glama — Glama
- **Layer:** Automated MCP Server Registry, Security Scanner & Inspection Gateway
- **Verified Harness & Collaboration Terms:** Automated MCP Schema & Security Scoring, Tool-Poisoning & Vulnerability Audits, Live MCP Inspector, Standardized Registry Metadata (`mcpName`).
- **Verified Mechanics:** Catalogs, tests, and security-scores thousands of public MCP servers for schema validity, prompt-injection exposure, and reliability.
- **DI Dive Collaboration Pattern:** Validates DI Dive's strict `mcpName` (`io.github.Yusufchy/di-dive`), `additionalProperties: false` schema hygiene on every tool (including new `desktop_tool_search`), Spotlighting provenance framing, and OWASP ASI06 testing.

### 118. Stacklok ToolHive (`thv`) — Stacklok
- **Layer:** Enterprise MCP Runtime, Container Sandbox & Cedar Policy Engine
- **Verified Harness & Collaboration Terms:** Declarative Fine-Grained Policy Evaluation (Cedar Policy Language), Container-Isolated MCP Hosting, Kubernetes Operator + Local CLI (`thv`), Centralized Audit & Tool Filtering.
- **Verified Mechanics:** Runs MCP servers inside locked-down sandboxes fronted by a deterministic policy engine (Cedar) that evaluates allow/deny policies on every MCP tool invocation before execution reaches the backend.
- **DI Dive Collaboration Pattern:** **Direct architectural ancestor of DI Dive's `src/harness-hooks.js` (`LifecycleHookEngine`)**: deterministic, declarative, fail-closed rule evaluation (`~/.di-dive/hooks.json`) enforcing `PreToolUse` vetoes, `require_postcondition`, and `audit_tag` with strict anti-ReDoS validation and zero arbitrary code execution from config!

### 119. LiteLLM MCP Gateway — BerriAI / LiteLLM
- **Layer:** Unified Multi-Model LLM Proxy & Centralized MCP Tool Gateway
- **Verified Harness & Collaboration Terms:** Fixed Gateway Endpoint Proxying Multi-Server Tools, Virtual Key & Team-Scoped Tool Governance, `mcp_registry.json`, Multi-Transport Bridging (Streamable HTTP, SSE, stdio).
- **Verified Mechanics:** Extends LiteLLM's multi-provider model router with a built-in MCP Gateway so organizations route Gemini, Claude, OpenAI, and DeepSeek traffic through unified cost/key/tool policies.
- **DI Dive Collaboration Pattern:** Reinforces why DI Dive's **single local hub (`src/hub.js`)** supports BOTH stdio (`src/mcp-server.js`) and Streamable HTTP (`POST /mcp`) identically via shared `src/mcp-protocol.js`, serving all 8 AI hosts simultaneously with unified safety and session governance.

### 120. Kong AI Gateway (MCP Support) — Kong Inc.
- **Layer:** Enterprise API Management & Native MCP Traffic Governance Gateway
- **Verified Harness & Collaboration Terms:** Native MCP Protocol Version Mapping, Stateless Request Governance, Per-Tool Rate Limiting & Request Authorization, Enterprise Telemetry & Logging.
- **Verified Mechanics:** Applies battle-tested enterprise API gateway controls (auth, rate limits, ACLs, audit logs) directly to MCP `tools/call` traffic without requiring ad-hoc proxy scripts.
- **DI Dive Collaboration Pattern:** Validates DI Dive's strict **loopback Bearer auth, Origin/Host header guard, per-tool risk gating, and deterministic `PreToolUse` / `PostToolUse` hook interception** right inside `executeTool()`.

### 121. Portkey AI Gateway — Portkey
- **Layer:** Multi-Model AI Control Plane, Semantic Caching & Guardrail Gateway
- **Verified Harness & Collaboration Terms:** Multi-Model Fallback Routing, Semantic Prompt/Response Caching, Runtime Input/Output Guardrails, Unified Latency & Cost Telemetry.
- **Verified Mechanics:** Acts as a resilient control plane sitting between applications and diverse LLM providers, applying caching, fallback routing, and guardrails consistently regardless of underlying model.
- **DI Dive Collaboration Pattern:** Informs **`src/harness-tool-search.js` `checkPrefixStability()`** (protecting prompt-cache hit rates across Anthropic/OpenAI/Gemini hosts by enforcing append-only immutable core tool prefixes) and **`src/harness-collab.js` `MODEL_PROFILES`** (uniform reliability across diverse model hosts).

---

## Section 5: Enterprise Agent Platforms & Systems of Record (#122–#128)

### 122. AWS Bedrock AgentCore — Amazon Web Services
- **Layer:** Hyperscaler Modular Agent Infrastructure & Execution Runtime
- **Verified Harness & Collaboration Terms:** Decoupled Modular Primitives — **AgentCore Harness** (managed agent loop), **AgentCore Runtime** (serverless isolated execution), **AgentCore Memory**, **AgentCore Gateway** (MCP/API tool unification), Framework-Agnostic Support (LangGraph, CrewAI, LlamaIndex, Strands).
- **Verified Mechanics:** Launched broadly in late 2025 as AWS's recognition that production agents require distinct, composable infrastructure planes — **Runtime, Gateway, Memory, Harness, and Governance** — decoupled from whichever model or agent SDK a team picks.
- **DI Dive Collaboration Pattern:** Directly validates DI Dive v0.10.0's modular 4-plane harness decomposition (`harness-tool-search.js` = Discovery/Gateway, `harness-hooks.js` = Policy/Lifecycle, `harness-session.js` = Durable Session/Compaction, `harness-collab.js` = Multi-Model Execution & A2A Collaboration) cleanly layered over existing `memory-engine.js`, `self-healing.js`, and `security.js`.

### 123. Salesforce Agentforce & Atlas Reasoning Engine — Salesforce
- **Layer:** Enterprise CRM Agent Suite & Verified Reasoning Engine
- **Verified Harness & Collaboration Terms:** Atlas Plan-Act-Check Reasoning Engine, Data 360 Grounding, Guardrailed Flow Execution, Deterministic Action Verification Before Customer-Facing Output.
- **Verified Mechanics:** Pairs multi-step planning (Atlas) with explicit grounding checks and deterministic execution actions (Salesforce Flows / MuleSoft) so customer-facing agents stay inside corporate policy rails.
- **DI Dive Collaboration Pattern:** Reinforces **Plan -> Act -> Independently Verify** (`StepContractRunner` in `src/harness-collab.js` + `postcondition` verification in `src/self-healing.js`) rather than unverified single-shot execution.

### 124. ServiceNow AI Agent Orchestrator (Now Assist) — ServiceNow
- **Layer:** Enterprise IT Operations & Cross-System Workflow Agent Orchestrator
- **Verified Harness & Collaboration Terms:** Multi-Agent Ticket Triage & Incident Remediation, Cross-System Tool Invocation, Audit-Logged Escalation & Human Handoff, Governance Controls.
- **Verified Mechanics:** Coordinates specialized ITSM/operations agents across enterprise ticketing, CMDB, and remediation tools with strict escalation when automated remediation hits uncertainty.
- **DI Dive Collaboration Pattern:** Validates DI Dive's **honest `INCONCLUSIVE` / `FAILED` reporting** and circuit-breaker escalation (`maxConsecutiveFailures` in `StepContractRunner`, `needsHuman` in `memory-engine.js`) whenever a step cannot be programmatically verified.

### 125. SAP Joule & Joule Studio — SAP SE
- **Layer:** Enterprise ERP Generative AI Copilot & Multi-Agent Studio
- **Verified Harness & Collaboration Terms:** Domain-Specialized Business Agents (Finance/Supply Chain/HR), Cross-Cloud A2A Federation (bridging AWS/Microsoft agents to SAP via secure identity tokens), SAP MCP Tool Servers.
- **Verified Mechanics:** Connects enterprise ERP workflows to external cloud and custom agents through standardized **A2A** and **MCP** interfaces backed by strict identity propagation.
- **DI Dive Collaboration Pattern:** Validates exposing DI Dive via BOTH **MCP `2025-11-25`** (tool protocol) AND an **A2A-v1 Agent Capability Card** (`/.well-known/agent-card.json` & `/api/harness/agent-card`) with zero leaked secrets.

### 126. Oracle AI Agent Studio (Fusion Cloud / OCI AI Agents) — Oracle Corporation
- **Layer:** Enterprise SaaS & Cloud Infrastructure Agent Authoring Studio
- **Verified Harness & Collaboration Terms:** System-of-Record Embedded Agents, Pre-Deployment Agent Testing & Guardrail Binding, OCI Native Data/Tool Governance.
- **Verified Mechanics:** Provides enterprise lifecycle tooling to author, test, bind permissions, and deploy agents directly beside Oracle Fusion Cloud & OCI data systems.
- **DI Dive Collaboration Pattern:** Reinforces exposing clean lifecycle introspection and management APIs (`/api/harness/status`, `/api/harness/hooks`, `/api/harness/sessions`) + visual HUD controls (`ui/hud.html`) so users inspect and govern live agent harness state transparently.

### 127. IBM watsonx Orchestrate & BeeAI Framework (ACP -> A2A) — IBM / Linux Foundation
- **Layer:** Open-Source Multi-Agent Interoperability Framework & Enterprise Orchestrator
- **Verified Harness & Collaboration Terms:** **ACP (Agent Communication Protocol) Merged into Linux Foundation A2A**, Dual MCP + A2A Native Support, Model-Agnostic Local & Cloud LLM Orchestration (Granite, Llama, frontier APIs), Python/TypeScript Production SDK.
- **Verified Mechanics:** IBM Research donated BeeAI and merged ACP into the Linux Foundation's **A2A** standard, cementing **MCP (agent-to-tool) + A2A (agent-to-agent)** as the universal twin-protocol enterprise architecture of 2026–2027.
- **DI Dive Collaboration Pattern:** Confirms DI Dive v0.10.0's exact protocol positioning in `buildAgentCapabilityCard()`: **`MCP 2025-11-25` + `A2A-v1`**, acting as a universal model-agnostic local execution sidecar discoverable by any A2A or MCP host.

### 128. Workday Illuminate & Agent System of Record (ASOR) — Workday
- **Layer:** Enterprise Agent Identity, Permission & Governance System of Record
- **Verified Harness & Collaboration Terms:** **Agent System of Record (ASOR)**, Authoritative Agent Identity & Role Inventory, Cross-Vendor Agent Governance (MCP endpoints + Microsoft/Foundry federation), Centralized Compliance & Audit Logging.
- **Verified Mechanics:** Recognizes that once enterprises deploy dozens of agents from multiple vendors, they need a dedicated System of Record tracking *which* agents exist, *what* permissions they hold, and *every* audited action they took.
- **DI Dive Collaboration Pattern:** Directly inspires DI Dive's **transparent local governance plane**: `GET /api/harness/status`, `GET /api/harness/hooks`, `GET /api/harness/sessions`, `didrive://audit`, and the HUD **Multi-Model Harness Control** panel giving the PC owner complete single-pane authority over every connected AI model.

---

## Section 6: Observability, Evaluation, Red-Teaming & Runtime Guardrail Harnesses (#129–#140)

### 129. Datadog LLM Observability & AI Agents Monitoring — Datadog
- **Layer:** Enterprise APM-Integrated Agent & LLM Telemetry Platform
- **Verified Harness & Collaboration Terms:** Unified Agent Trace Spans (LLM + Tool + Infra), Token/Cost Attribution, Managed Quality/Safety Evaluators, Real-Time Anomaly Alerting.
- **Verified Mechanics:** Correlates multi-step agent tool calls, token burn, and latency spikes directly alongside host/infrastructure metrics in enterprise APM workflows.
- **DI Dive Collaboration Pattern:** Informs DI Dive's privacy-first local telemetry counters (`totalEvaluations`, `totalDenies`, `totalWarnings`, `estimatedTokensSaved`, `bytesSaved`, P50/P95 latency) surfaced locally via `/api/harness/status` and `desktop_status` with zero cloud telemetry exfiltration.

### 130. Sentry AI Agent & MCP Span Tracing — Sentry (Functional Software)
- **Layer:** Developer-First Error Tracking, Agent Trace & MCP Boundary Observability
- **Verified Harness & Collaboration Terms:** Unified Multi-Step Agent Run Traces, **MCP Client-Server Boundary Payload Tracing**, Sub-Agent Handoff Linking, Runtime Exception-to-Code Correlation.
- **Verified Mechanics:** Extended APM/error monitoring to trace multi-step AI agent loops and inspect exact MCP request/response spans to catch tool poisoning, over-privileged calls, and execution crashes.
- **DI Dive Collaboration Pattern:** Directly inspires DI Dive's structured **`hookTrace`**, **`tool_call` / `tool_result` JSONL session spans**, and sanitized error diagnostics (`src/harness-hooks.js`, `src/harness-session.js`) so every failure is reproducibly traceable without leaking secrets.

### 131. Braintrust — Braintrust Data
- **Layer:** Eval-First CI/CD Quality Gate & Agent Experimentation Platform
- **Verified Harness & Collaboration Terms:** Golden Dataset Regression Gates, CI/CD Automated Scoring, Experiment Diffing, Online/Offline Grader Pipelines.
- **Verified Mechanics:** Treats evaluations as first-class CI gates blocking regressions before prompt, tool, or harness changes reach production.
- **DI Dive Collaboration Pattern:** Aligns with DI Dive's **zero-mock real-Windows evaluation suites** (`test:real-click-accuracy`, `test:real-self-healing`, `test:real-learning`) and v0.10.0's **>= 1,000-iteration-per-feature harness stress suite + >= 125,000-case master stress gate**.

### 132. Langfuse — Langfuse GmbH
- **Layer:** MIT Open-Source Self-Hosted LLM Engineering, Tracing & Evaluation Platform
- **Verified Harness & Collaboration Terms:** Hierarchical Session -> Trace -> Span -> Generation Model, Prompt Versioning, User & Programmatic Scoring, 100% Self-Hosted Data Privacy.
- **Verified Mechanics:** Leading open-source (MIT) observability platform giving engineering teams full local/self-hosted control over multi-turn session traces, token metrics, and evaluation scores.
- **DI Dive Collaboration Pattern:** Mirrors DI Dive's **local-first, MIT-licensed, privacy-preserving session trace hierarchy** (`session_start` -> `user_turn` -> `tool_call` -> `tool_result` -> `verification` -> `session_end`) stored locally under `~/.di-dive/sessions/`.

### 133. Arize Phoenix — Arize AI
- **Layer:** OpenTelemetry / OpenInference Local-First Tracing & Eval Workbench
- **Verified Harness & Collaboration Terms:** **OpenInference** Semantic Tracing over OpenTelemetry, Local-First Debugging, Drift & Hallucination Evaluation, Zero Vendor Lock-In Traces.
- **Verified Mechanics:** Open-source tracing and evaluation engine built on OpenTelemetry/OpenInference standards for local debugging of multi-step agents and retrieval pipelines.
- **DI Dive Collaboration Pattern:** Validates emitting clean, standardized, structured trace objects (`durationMs`, `hookTrace`, `estimatedTokensSaved`, `verified`) that remain locally inspectable and trivially exportable to OpenTelemetry tooling.

### 134. Promptfoo — Promptfoo Inc.
- **Layer:** CLI-Driven Red-Teaming, Security Regression & Eval Harness
- **Verified Harness & Collaboration Terms:** Declarative YAML Eval Suites, Automated Adversarial Red-Teaming (Prompt Injection, Jailbreaks, PII Leaks), CI/CD Regression Blocking, Code-Agnostic Testing.
- **Verified Mechanics:** Lightweight CLI harness widely used in CI/CD to systematically fuzz agents against Indirect Prompt Injection (IPI), secret exfiltration, and regression failures before shipping.
- **DI Dive Collaboration Pattern:** Directly inspires DI Dive's **adversarial security fuzzing** in `test/v010-hooks.test.js`, `test/v010-session-compact.test.js`, and `scripts/run-v010-harness-1000x.js` (testing ReDoS payloads, path traversal, prompt-injection hook rules, safety-bypass attempts, and secret leaks across >= 1,000 iterations per feature).

### 135. Weights & Biases Weave — Weights & Biases
- **Layer:** MLOps-to-AgentOps Trace Lineage & Evaluation Toolkit
- **Verified Harness & Collaboration Terms:** Call-Tree Lineage Tracking, Model/Prompt Version Attribution, Multi-Step Agent Evaluation Leaderboards, Experiment Reproducibility.
- **Verified Mechanics:** Tracks exact inputs, outputs, versions, and grader outcomes across complex multi-model agent runs so teams can compare model behavior objectively.
- **DI Dive Collaboration Pattern:** Reinforces tagging every session and trace with exact **host/model profile metadata** (`antigravity-gemini`, `claude-code`, `codex-openai`, `deepseek-harness`, etc.) so DI Dive adapts output formatting cleanly and exposes per-host diagnostics.

### 136. UK AISI Inspect AI — UK AI Security Institute
- **Layer:** Open-Source Frontier Agent Safety & Capability Evaluation Harness
- **Verified Harness & Collaboration Terms:** Sandboxed Agent Capability & Safety Evals, Programmatic Scorers (Decoupled From Tested Model), Reproducible Multi-Turn Eval Transcripts, Standardized Cyber/Autonomy Safety Suites.
- **Verified Mechanics:** Open-source government safety-institute evaluation framework proving that rigorous agent evaluation requires **strict separation between the executing agent and the deterministic scorer** plus complete machine-readable event transcripts.
- **DI Dive Collaboration Pattern:** Core philosophical validation of DI Dive's **Default-FAIL `StepContractRunner`** (`src/harness-collab.js`) — an executing model can NEVER mark its own step `verified: true`; only an independent programmatic verifier callback can flip verification status!

### 137. DeepEval — Confident AI
- **Layer:** Open-Source "Pytest for LLMs & Agents" Evaluation Framework
- **Verified Harness & Collaboration Terms:** Unit-Test-Style Agent Assertions, **Tool-Selection & Tool-Path Accuracy Metrics**, Hallucination/Faithfulness Scoring, Continuous Agentic Trace Grading.
- **Verified Mechanics:** Treats agent behavior as unit-testable software assertions — verifying not just final text but whether the agent selected the right tool, respected constraints, and followed valid call sequences.
- **DI Dive Collaboration Pattern:** Mirrors DI Dive's built-in `node --test` zero-dependency test architecture (`2,431+` existing unit tests + new `test/v010-*.test.js` suites) asserting exact tool discovery rankings, scheduler ordering invariants, hook veto decisions, and compaction constraint preservation.

### 138. Helicone — Helicone AI
- **Layer:** Lightweight Proxy-Based LLM Logging, Token Tracking & Caching
- **Verified Harness & Collaboration Terms:** Minimal-Overhead Proxy Telemetry, Exact Token & Cost Accounting, Response/Prefix Cache Visibility, Low-Friction Integration.
- **Verified Mechanics:** Demonstrates that developer adoption of observability depends on **near-zero latency overhead** and immediate visibility into token consumption and cache efficiency.
- **DI Dive Collaboration Pattern:** Reflected in DI Dive's sub-millisecond hook evaluation, explicit `estimatedTokensSaved` / `bytesSaved` metrics in `src/harness-tool-search.js` and `src/harness-session.js`, and `checkPrefixStability()` for prompt-cache visibility.

### 139. NVIDIA NeMo Guardrails — NVIDIA
- **Layer:** Open-Source Programmable Runtime Guardrail Toolkit
- **Verified Harness & Collaboration Terms:** Programmable **Input Rails**, **Dialog Rails**, **Retrieval Rails**, and **Output Rails**, Prompt-Injection Interception, Deterministic Policy Enforcement Around Non-Deterministic Models.
- **Verified Mechanics:** Wraps probabilistic LLMs inside deterministic programmable rails that intercept untrusted inputs, constrain allowed actions, and scrub sensitive outputs at runtime.
- **DI Dive Collaboration Pattern:** Exact runtime rail topology adopted in DI Dive v0.10.0: **Input/Pre-Action Rail** (`security.js` Gates 0–3 + `PreToolUse` hooks) -> **Execution** -> **Output/Post-Action Rail** (`PostToolUse`/`OnFailure` hooks + `redactSecrets` + `compactToolOutput` + `shapeToolResponseForModel`).

### 140. OpenTelemetry GenAI Semantic Conventions & Weaver — CNCF / OpenTelemetry
- **Layer:** Vendor-Neutral AI Agent Telemetry Schema Standard
- **Verified Harness & Collaboration Terms:** Standardized `gen_ai.*` Span/Metric/Event Namespace, Tool-Call & Agent-Turn Semantic Conventions, OpenTelemetry Weaver Schema Validation.
- **Verified Mechanics:** Establishes vendor-neutral field semantics for LLM calls, token usage, latency, and agent tool invocations across heterogeneous frameworks and models.
- **DI Dive Collaboration Pattern:** Ensures DI Dive's JSONL session events (`session_start`, `user_turn`, `tool_call`, `tool_result`, `compaction`, `checkpoint`, `verification`, `session_end`) and `hookTrace` objects follow clean, predictable, vendor-neutral event schemas compatible with modern OTel collectors.

---

## Section 7: Production SaaS MCP Servers & Agent Identity Layers (#141–#150)

### 141. Linear MCP Server (`mcp.linear.app`) — Linear Orbit
- **Layer:** Production Remote Issue-Tracking & Engineering Workflow MCP Server
- **Verified Harness & Collaboration Terms:** Remote Streamable HTTP MCP Endpoint, Structured Issue/Project Schemas, Agent-to-Ticket Closed-Loop Updates, Scoped Workspace Auth.
- **Verified Mechanics:** Acts as the task-tracking nervous system for coding agents (Claude Code, Cursor, Antigravity, Codex), enabling structured reading/updating of issues and roadmaps over MCP.
- **DI Dive Collaboration Pattern:** Exemplifies clean, terse structured tool responses (`structuredContent` + concise text) that preserve context budget during multi-hour coding sessions.

### 142. Notion MCP Server — Notion Labs
- **Layer:** Production Enterprise Knowledge & PRD MCP Server
- **Verified Harness & Collaboration Terms:** Structured Document Retrieval, Workspace Permission Scoping, Context Grounding from Live PRDs & Playbooks, Streamable HTTP + OAuth.
- **Verified Mechanics:** Connects AI hosts directly to live organizational docs/specs without copy-pasting entire wikis into prompts.
- **DI Dive Collaboration Pattern:** Highlights the necessity of **large-text budgeting and Spotlighting** when ingesting external documents or desktop windows (`compactToolOutput` + `spotlightUntrustedText` IPI framing).

### 143. Figma MCP Server (Dev Mode & Code Connect) — Figma
- **Layer:** Structured Design-System-to-Code MCP Server
- **Verified Harness & Collaboration Terms:** Structured Frame/Layout/Token Extraction (Replacing Pixel Guesswork), Component Code-Connect Mapping, Variable/Style Provenance.
- **Verified Mechanics:** Rather than forcing vision models to guess spacing and hex colors from a flat screenshot, Figma MCP returns exact structured layout trees, design tokens, and component bindings.
- **DI Dive Collaboration Pattern:** **Exact design-world twin of DI Dive's UIA-First principle**: return exact structured Windows UIA trees (roles, automationIds, states, exact physical pixel bounds, supported patterns) first, and invoke vision only when semantic trees are absent!

### 144. Canva MCP Server — Canva
- **Layer:** Remote Creative Asset & Design-Automation MCP Server
- **Verified Harness & Collaboration Terms:** Programmatic Design Generation via MCP, Remote OAuth-Protected Asset Actions, Multi-Server Creative Pipeline Integration.
- **Verified Mechanics:** Exposes Canva template and asset operations as standardized MCP tools usable alongside engineering/data MCP servers.
- **DI Dive Collaboration Pattern:** Confirms that real users run DI Dive alongside multiple remote creative/SaaS MCP servers inside a single AI host — making **compact tool discovery (`desktop_tool_search`)** and **bounded payload compaction** critical to avoid starving sibling MCP servers of context tokens.

### 145. Stripe Agent Toolkit & Remote MCP (`mcp.stripe.com`) — Stripe
- **Layer:** Financial Transaction & Agentic Commerce MCP Server / SDK
- **Verified Harness & Collaboration Terms:** Hosted Remote MCP (`mcp.stripe.com`) with **OAuth 2.1 Dynamic Client Registration**, Read vs Write Token Separation, Mandatory Human-in-the-Loop Confirmation on Irreversible Financial Actions (Refunds/Charges).
- **Verified Mechanics:** Industry gold standard for high-stakes financial agent tooling: enforces strict OAuth 2.1 scopes and isolates read-only billing inspection from destructive/irreversible monetary writes requiring explicit human sign-off.
- **DI Dive Collaboration Pattern:** Direct benchmark for DI Dive's **non-idempotent action protection** (zero duplicate retries on send/pay/submit/delete), **call-scoped banking/payment refusal**, and **`desktop_request_confirm` physical-input-only human sign-off**.

### 146. Supabase MCP Server — Supabase
- **Layer:** Postgres Database, Schema Migration & Edge Function MCP Server
- **Verified Harness & Collaboration Terms:** Read-Only vs Read-Write Mode Scoping, Direct Schema Introspection, Safe Migration Guards, Remote Streamable HTTP Transport.
- **Verified Mechanics:** Lets agents inspect live Postgres schemas and execute scoped queries/migrations via MCP, strongly advocating read-only tokens for exploration and explicit gating for schema mutations.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's strict **read-only vs write classification** (`READ_ONLY_TOOLS` incl. `desktop_tool_search`, `isReadOnlyTool` / `isWriteTool`), **read-parallel / write-sequential scheduler**, and fail-closed `read_only` autonomy default.

### 147. Atlassian Remote MCP Server (Jira & Confluence) — Atlassian
- **Layer:** Enterprise Project & Documentation Remote MCP Server
- **Verified Harness & Collaboration Terms:** Per-User Identity Token Mapping (Zero Shared Admin Keys), Scoped Remote Enterprise MCP, Cross-Tool Audit Attribution.
- **Verified Mechanics:** Enforces strict per-user OAuth token delegation so every AI-driven Jira ticket change or Confluence edit maps back to an accountable human identity rather than an unbounded admin key.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **zero-shared-credential local boundary** and **accountable local audit trail** (`didrive://audit`, `~/.di-dive/sessions/*.jsonl`) attributing every action to its originating host profile and safety state.

### 148. GitHub MCP Server — GitHub
- **Layer:** Official Source Control, Issues, PR & Actions MCP Server
- **Verified Harness & Collaboration Terms:** Granular Toolset Filtering (Read Issues / Draft PRs vs Destructive Repo Ops), Gateway Policy Wrapping, Streamable HTTP + Scoped PAT/OAuth, High-Volume Schema Footprint Motivating Progressive Toolsets.
- **Verified Mechanics:** One of the most widely deployed MCP servers globally; its large tool catalog pushed the entire ecosystem toward **toolset filtering** and **policy gateways** (blocking destructive repository actions while allowing read/PR workflows).
- **DI Dive Collaboration Pattern:** Mirrors DI Dive's `TOOLSETS` + v0.10.0 **`desktop_tool_search` progressive discovery** (`src/harness-tool-search.js`) and **`LifecycleHookEngine` destructive-action veto rules** (`src/harness-hooks.js`).

### 149. Slack MCP Server — Slack / MCP Ecosystem
- **Layer:** Real-Time Team Messaging & Human-in-the-Loop MCP Server
- **Verified Harness & Collaboration Terms:** Channel/Thread Context Retrieval, Real-Time Human Escalation, Untrusted External Message Surface Requiring IPI Sanitization.
- **Verified Mechanics:** Bridges autonomous agents with live human workspaces for reading threads, posting alerts, and taking real-time human instructions.
- **DI Dive Collaboration Pattern:** Highlights why external messaging surfaces (Slack, WhatsApp, Gmail, Teams) are both **high-risk non-idempotent outbound surfaces** (`no_reply` negative constraint!) and **untrusted IPI surfaces** — reinforcing DI Dive's **Tier-3 compaction negative-constraint preservation** (`don't send`, `don't push`, `read_only` NEVER dropped during compaction!).

### 150. Auth0 for AI Agents — Okta / Auth0
- **Layer:** Enterprise Agent Identity, Scoped Delegation & Credential Vault Layer
- **Verified Harness & Collaboration Terms:** Machine-to-Machine (M2M) vs User-Delegated OAuth 2.1, Short-Lived Scoped Tokens, Asynchronous Human Consent / Step-Up Authentication, Zero Unbounded Privilege Inheritance.
- **Verified Mechanics:** Provides identity primitives ensuring AI agents operate with short-lived, narrowly scoped, human-consented tokens rather than inheriting unrestricted user credentials.
- **DI Dive Collaboration Pattern:** Reinforces DI Dive's **single-use verified physical approval grants** in `ask` mode, **strict fail-closed autonomy normalization** (`normalizeAutonomyModeFailClosed` defaulting to `read_only`), and **non-bypassable security invariants** across all 4 new v0.10.0 harness modules.

---

## Cross-Ecosystem Convergence Synthesis (What All 87 Part-2 Platforms Prove for DI Dive v0.10.0)

1. **Tool Schema & Observation Bloat Is the #1 Production Bottleneck** (*Playwright MCP, Cloudflare Code Mode, Composio Tool Router, Apify MCP, Firecrawl MCP, GitHub MCP, ShowUI*):
   - Loading dozens of verbose schemas and appending raw multi-turn UIA trees + base64 screenshots destroys context windows and prompt-cache hit rates.
   - **DI Dive v0.10.0 Answer:** `src/harness-tool-search.js` (immutable prompt-cache-safe core prefix + deferred `desktop_tool_search` with EN/BN/Banglish synonyms) + `src/harness-session.js` (3-tier auto-compaction capping UIA trees, pruning stale observations, and emitting compact structured state capsules while NEVER dropping negative user constraints).
2. **Deterministic Policy Hooks Must Sit Outside the LLM Prompt** (*Stacklok ToolHive, NVIDIA NeMo Guardrails, Kong AI Gateway, Workato, Hammerspoon, SS&C Blue Prism*):
   - System prompts cannot be trusted as security boundaries against Indirect Prompt Injection or accidental destructive actions.
   - **DI Dive v0.10.0 Answer:** `src/harness-hooks.js` (`~/.di-dive/hooks.json` with 5 lifecycle events, declarative anti-ReDoS/anti-RCE rules, bounded timeouts, and strict fail-closed narrowing: hooks can ONLY restrict/observe, NEVER bypass DI Dive Gates 0–3).
3. **Production Agents Require Event-Sourced Durability & Crash-Safe Resume** (*Temporal, Restate, Inngest, Trigger.dev, Fly.io Sprites, E2B, Langfuse*):
   - Ephemeral in-memory loops lose progress on host crash/context reset or dangerously double-execute consequential writes.
   - **DI Dive v0.10.0 Answer:** `src/harness-session.js` (`DurableSessionStore` append-only JSONL event log under `~/.di-dive/sessions/<sessionId>.jsonl`, deep secret redaction, path-traversal protection, and deterministic `wake(sessionId)` replay preventing duplicate consequential actions).
4. **Universal Interoperability Demands Model-Aware Shaping, Concurrency Discipline, Default-FAIL Verification & Twin Protocols (`MCP + A2A`)** (*OmniParser v2, OSWorld 2.0, UK AISI Inspect AI, AWS Bedrock AgentCore, IBM BeeAI/A2A, Restate, Workday ASOR, Sentry MCP Tracing*):
   - Every AI host has distinct context/multimodal ergonomics (Antigravity/Gemini vs Claude Code vs Codex vs DeepSeek Harness), read perception should parallelize while writes serialize, completion must be verified programmatically (Default-FAIL), and discovery requires `/.well-known/agent-card.json`.
   - **DI Dive v0.10.0 Answer:** `src/harness-collab.js` (`MODEL_PROFILES` + `shapeToolResponseForModel`, `HarnessExecutionScheduler` read-parallel/write-sequential FIFO barrier, `StepContractRunner` Default-FAIL decoupled verifier, and `buildAgentCapabilityCard` emitting `MCP 2025-11-25` + `A2A-v1` with zero secrets).

<p align="center">
  <a href="https://digitalintelligence.review/didive">
    <img src="docs/assets/di-dive-banner.png" alt="DI Dive — Open-Source ChatGPT Skydive Alternative & Local Windows MCP Engine by Digital Intelligence Review" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://digitalintelligence.review/didive"><img src="https://img.shields.io/badge/Interactive%20Simulator%20%26%20Docs-digitalintelligence.review%2Fdidive-2563eb.svg" alt="Interactive Simulator and Docs" /></a>
  <a href="https://digitalintelligence.review"><img src="https://img.shields.io/badge/Published%20by-Digital%20Intelligence%20Review-0f172a.svg" alt="Digital Intelligence Review" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0284c7.svg" alt="MIT License" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-%3E%3D18%20%C2%B7%200%20Deps-16a34a.svg" alt="Node.js >= 18, Zero Dependencies" /></a>
  <a href="docs/ARCHITECTURE.md"><img src="https://img.shields.io/badge/MCP-2025--11--25%20%2B%20A2A--v1-4f46e5.svg" alt="MCP 2025-11-25 and A2A-v1" /></a>
  <a href="docs/V010-REAL-VERIFICATION.md"><img src="https://img.shields.io/badge/Tests-125%2C900%20Stress%20%2B%202%2C586%20Unit%20(0%20Fail)-15803d.svg" alt="125,900 Stress Cases and 2,586 Unit Tests Passing" /></a>
  <a href="https://github.com/Yusufchy/di-dive/releases/tag/v0.10.0"><img src="https://img.shields.io/badge/Release-v0.10.0%20Windows%20%26%20macOS-0284c7.svg" alt="DI Dive v0.10.0 Installers for Windows and macOS" /></a>
</p>

<p align="center">
  <a href="https://github.com/Yusufchy/di-dive/releases/latest"><strong>Download 1-Click Installer (Windows .exe &amp; macOS .dmg)</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://digitalintelligence.review/didive"><strong>Interactive Simulator &amp; Docs (digitalintelligence.review/didive)</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#a-to-z-install--usage-guide"><strong>60-Second Install</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#28-native-desktop-mcp-2025-11-25-tools"><strong>28 MCP Tools</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#frequently-asked-questions"><strong>FAQ</strong></a>
</p>

---

# DI Dive (`di-dive`) — Open-Source ChatGPT Skydive Alternative

**DI Dive** (`di-dive`) is a local-first Windows 10/11 desktop, Chrome CDP, and voice automation MCP `2025-11-25` server published by **[Digital Intelligence Review](https://digitalintelligence.review)** and **developed by [Yusuf Chowdury](https://digitalintelligence.review/about#yusuf-chowdury)** ([GitHub `@Yusufchy`](https://github.com/Yusufchy) · [LinkedIn](https://www.linkedin.com/in/yusufchy/)). Instead of streaming continuous desktop video to a single proprietary chat app, DI Dive connects **Claude Code**, **OpenAI Codex CLI**, **Google Antigravity IDE**, **Gemini CLI**, **DeepSeek Harness**, **Windsurf**, and **VS Code** directly to native Win64 UI Automation (UIA) trees and 4 federated Chrome bridges on `127.0.0.1`.

---

## Why Developers Choose DI Dive Over OpenAI ChatGPT Skydive

ChatGPT Skydive locks computer use inside ChatGPT Desktop and streams live screen frames to external cloud servers. **DI Dive** executes directly against OS and browser object trees on localhost — cutting token burn by `~90%` across leading models tracked in **[DIR AI Model Pricing & Research (`digitalintelligence.review/ai-models`)](https://digitalintelligence.review/ai-models)**.

| Engineering Dimension | **DI Dive (`di-dive`, MIT Open Source)** | **OpenAI ChatGPT Skydive** |
| :--- | :--- | :--- |
| **AI Host & Browser Support** | **All local coding agents** (Claude Code, OpenAI Codex, Antigravity, Gemini CLI, DeepSeek, Windsurf, VS Code) + **4 Chrome bridges (`:17380–:17410`)** simultaneously | Locked to ChatGPT Desktop |
| **Speed & Determinism** | **`<5 ms` Chrome CDP** + **`10–35 ms` native Win64 UIA** (`InvokePattern`, `ValuePattern`, `TogglePattern`) with **zero cursor hijack** | Cloud video streaming + pixel-coordinate guessing |
| **Token Efficiency** | **`~90%` fewer tokens** — 8×8 FNV-1a tile delta-diff crops dirty regions; vision runs only when UIA has no semantic nodes | Continuous full-screen video and audio token stream |
| **Screen Privacy** | **`100%` local loopback (`127.0.0.1:17420`)** — `0 bytes` leave localhost for Tier-0 CDP and Tier-1 UIA tasks | Streams desktop frames to cloud infrastructure |
| **Extra API Key Cost** | **`$0` extra API key cost** — routes through already signed-in local coding hosts and local STT; cloud vision is opt-in | Requires paid subscription tier |
| **Safety & Kill Switch** | **`6`-layer fail-closed local safety** + OS hardware kill switch (`Ctrl+Alt+Shift+P` / Double-`Esc`), mouse-takeover abort (`> 80 px`), and `<<<UNTRUSTED_...>>>` Spotlighting | Cloud-managed policy guardrails |
| **Open Source & Audit** | **`100%` MIT open-source (`v0.10.0`)**, `0` runtime npm dependencies, **`28` MCP Tools**, **`125,900` deterministic stress/security cases (incl. `12,700` 1,000x-per-feature harness cases) + `2,586` automated Node unit tests (`0` failures)** + zero-mock real-Windows desktop suites ([`docs/V010-REAL-VERIFICATION.md`](docs/V010-REAL-VERIFICATION.md), [`docs/HARNESS-1000X-AUDIT-REPORT.md`](docs/HARNESS-1000X-AUDIT-REPORT.md)) | Closed-source proprietary binary |
| **Multi-Model Collaboration Harness (`v0.10.0`)** | **Model-Agnostic MCP Execution Harness & Multi-Model Collaboration Sidecar** synthesized from **`150` verified tools/platforms**: Deferred Tool Search (`desktop_tool_search`, saves `65.4%` baseline / up to `95.9%` per query), Deterministic Lifecycle Hooks (`~/.di-dive/hooks.json`), Append-Only Hash-Chained Durable Sessions (`wake(sessionId)`) + 3-Tier Auto-Compaction, Read-Parallel (`<=4`)/Write-Sequential FIFO Scheduler, 8 Model Profiles, Default-FAIL Verifier & `/.well-known/agent-card.json` (`A2A-v1`), Core Multi-Step Self-Healing (`6/6` faults recovered), and Unified Dual-Source Continual Learning (`AutoDream`, `0% -> 100%` first-try success) | Single-vendor cloud session without multi-model harness or local continual memory |

---

## 4-Tier Hybrid Architecture

DI Dive resolves every step at the fastest, zero-cloud tier available before escalating:

```mermaid
flowchart TB
    subgraph Hosts["Local AI Coding Hosts & Dive Deck HUD"]
        AGY["Google Antigravity / Gemini CLI"]
        CLD["Claude Code"]
        CDX["OpenAI Codex CLI"]
        DSH["DeepSeek Harness"]
        IDE["Windsurf / VS Code"]
        HUD["DI Dive HUD & Companion\nhttp://127.0.0.1:17420/hud"]
    end

    subgraph Hub["DI Dive MCP 2025-11-25 Hub (Zero-Dependency Node.js)"]
        MCP["src/mcp-server.js (stdio) + src/hub.js (Loopback HTTP /mcp)"]
        SEC["6-Layer Safety Gate (Kill Switch · Auto-Pause · Risk Modes · Spotlighting · Bearer ACL)"]
        T0["Tier 0: 4 Federated Chrome CDP / WebMCP Bridges (:17380-:17410, <5 ms)"]
        T2["Tier 2: 8x8 FNV-1a Tile Delta Diff + Set-of-Marks + Opt-In Vision"]
    end

    subgraph Native["Win64 Native Engine (di-dive-native.exe)"]
        T1["Tier 1: Windows UIA Semantic Tree + Invoke / Value / Toggle (10-35 ms)"]
        T3["Tier 3: Click-Through Overlay + Straight-Line Minimum-Jerk Input (Zero Trail)"]
        KIL["OS Hardware Kill Switch (Ctrl+Alt+Shift+P · Double-Esc) + Mouse-Takeover Abort"]
    end

    AGY & CLD & CDX & DSH & IDE --> MCP
    HUD --> MCP
    MCP --> SEC
    SEC --> T0 & T1 & T2 & T3
    T1 & T3 --- KIL
```

Explore the interactive tier walkthrough live at **[digitalintelligence.review/didive](https://digitalintelligence.review/didive)**.

---

## A-to-Z Install & Usage Guide

### Option A: 1-Click Installers (Windows 10/11 & macOS — Recommended)

Download directly from **[GitHub Releases](https://github.com/Yusufchy/di-dive/releases/latest)** or **[digitalintelligence.review/didive](https://digitalintelligence.review/didive)**:

| Platform | Direct Stable 1-Click Download | Package Manager Status | Native Engine |
| :--- | :--- | :--- | :--- |
| **Windows 10 / 11 (x64)** | [`DI-Dive-Setup-x64.exe` (Zero-UAC, Bundled Node.js & `DI-Dive.exe`)](https://github.com/Yusufchy/di-dive/releases/latest/download/DI-Dive-Setup-x64.exe) | Pending public registry publication (manifests in [`packaging/winget/`](packaging/winget/)): `winget install DigitalIntelligenceReview.DIDive` | Win64 UIA · WASAPI Loopback · WinRT Local OCR · Chrome CDP |
| **macOS 13+ (Universal2)** | [`DI-Dive-Universal.dmg` (Apple Silicon + Intel, Bundled Node.js)](https://github.com/Yusufchy/di-dive/releases/latest/download/DI-Dive-Universal.dmg) | Pending public registry publication (manifests in [`packaging/homebrew/`](packaging/homebrew/)): `brew install --cask di-dive` | `AXUIElement` · `ScreenCaptureKit` · `CGEvent` · Apple Vision OCR |

> **Unsigned Community Preview Notice:** Release installers are built and SHA-256 verified automatically by `.github/workflows/release-cross-platform.yml` on `windows-latest` and `macos-15-intel` runners with bundled Node.js runtimes (zero Node.js prerequisite on clean PCs). **Current binaries are unsigned community previews** until Azure Trusted Signing and Apple Developer ID / Notarization secrets are added to repository secrets — Windows SmartScreen or macOS Gatekeeper may display an unknown-publisher prompt on first launch. Verify downloads against `SHA256SUMS-windows.txt` and `SHA256SUMS-macos.txt` published alongside each release.

### Option B: Developer Source Install (60 Seconds)

#### 1. Prerequisites
- **Windows 10 or Windows 11 (x64)** (compiles `di-dive-native.exe` with built-in `.NET Framework 4.x csc.exe` — no Visual Studio or C++ SDK download) or **macOS 13+** (`swiftc`)
- **Node.js `>= 18.0.0`** (`0` external runtime npm packages)

### 2. Clone, Build & Register Detected AI Hosts
```powershell
git clone https://github.com/Yusufchy/di-dive.git
cd di-dive
npm run build:native && npm run install-hosts
```

### 3. Launch, Diagnose & Verify
```powershell
npm run hud               # Open Dive Deck HUD & Companion at http://127.0.0.1:17420/hud
npm run doctor            # Verify Win64 native binary, MCP server, safety gates & Chrome bridges
npm run test:audit-1000   # Run the 1,107-test 5-pillar production audit matrix
npm run test:unit         # Run full 2,586-test unit + harness + security suite (0 physical cursor movement)
npm run test:v010-1000x   # Run 12,700-case 1,000x-per-feature v0.10.0 harness audit
npm run test:stress-100k  # Run 125,900-case master multi-methodology stress audit (Domains D1–D9)
npm run uninstall-hosts   # Remove di-dive (and legacy di-drive) MCP entries cleanly (preserves all other servers)
```

### 4. Host Configuration Snippets

`npm run install-hosts` writes backups, migrates any legacy `di-drive` entries atomically to `di-dive` without duplicating servers, and wires detected hosts automatically. Replace `<PATH_TO_DI_DIVE>` with your local clone path (for example `D:/di-dive`) if configuring manually. *(A legacy `di-drive` CLI alias and `DI_DRIVE_*` env fallback remain supported for two releases.)*

#### Google Antigravity IDE (`~/.gemini/config/mcp_config.json`) & Gemini CLI (`~/.gemini/settings.json`)
```json
{
  "mcpServers": {
    "di-dive": {
      "command": "node",
      "args": ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
    }
  }
}
```

#### Claude Code (`~/.claude.json`)
```json
{
  "mcpServers": {
    "di-dive": {
      "type": "stdio",
      "command": "node",
      "args": ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
    }
  }
}
```

#### OpenAI Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.di-dive]
command = "node"
args = ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
startup_timeout_sec = 30
```

#### DeepSeek Harness (`~/.dsh/profiles/desktop/cordis.patch.yml`)
```yaml
- insert:
    - id: mcp-di-dive
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: di-dive
        transport: stdio
        command: "node"
        args:
          - "<PATH_TO_DI_DIVE>/src/mcp-server.js"
```

#### Windsurf (`~/.codeium/windsurf/mcp_config.json`)
```json
{
  "mcpServers": {
    "di-dive": {
      "command": "node",
      "args": ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
    }
  }
}
```

#### VS Code (`%APPDATA%\Code\User\mcp.json`)
```json
{
  "servers": {
    "di-dive": {
      "type": "stdio",
      "command": "node",
      "args": ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
    }
  }
}
```

---

## 28 Native Desktop MCP 2025-11-25 Tools

| # | Tool | Tier | Mode | Capability |
| ---: | :--- | :---: | :---: | :--- |
| 1 | `desktop_status` | Core | Read | Health, pause/kill-switch latch, autonomy mode, active window, and Chrome bridges. |
| 2 | `desktop_list_windows` | Tier 1 | Read | Enumerate visible windows (`hwnd`, title, process, PID, DPI bounds, state). |
| 3 | `desktop_focus_window` | Tier 1 | Write | Focus, restore, maximize, minimize, snap (`left`/`right`/`center`), or close windows. |
| 4 | `desktop_launch_app` | Tier 1 | Write | Launch applications or files with dangerous-binary and shell-injection screening. |
| 5 | `desktop_ui_tree` | Tier 1 | Read | DPI-accurate Windows UIA tree (`u_1`, `u_2`, ...) with roles, values, and Spotlighting. |
| 6 | `desktop_find_elements` | Tier 1 | Read | Query UIA controls by name, role/controlType (`role="Edit"` includes editable `ComboBox` & `ValuePattern` `Document` inputs), or `automationId`. |
| 7 | `desktop_invoke` | Tier 1 | Write | Zero-cursor-hijack UIA `InvokePattern`, `TogglePattern`, `SelectionItemPattern`, or `SetFocus` with honest post-click verification. |
| 8 | `desktop_set_value` | Tier 1 | Write | Instant UIA `ValuePattern` text entry with Win32 Edit support and read-back verification. |
| 9 | `desktop_click` | Tier 1 | R/W | Pre-click hit-tested click by live UIA `ref`, `{captureId, x, y}`, or `(x, y)` with `expect` guard, read-only `dryRun: true` crosshair probe, straight-line minimum-jerk pointer (zero trail), and honest post-click verification. |
| 10 | `desktop_move` | Tier 1 | Write | Straight-line minimum-jerk pointer glide (120–250 ms, zero trail) for virtual or opted-in physical cursor. |
| 11 | `desktop_drag` | Tier 1 | Write | Click-and-drag between live re-resolved UIA refs, `{captureId}` pixels, or screen coordinates with occlusion & hit-test checks. |
| 12 | `desktop_type` | Tier 1 | Write | Unicode-safe background-first text entry (`CDP` / `ValuePattern` / Win32 Edit) or `SendInput` with explicit `focus: true`. |
| 13 | `desktop_hotkey` | Tier 1 | Write | Hardware-scancode multi-key shortcuts (`Ctrl+C`, `Enter`, `Alt+Tab`) with high-risk chord gating. |
| 14 | `desktop_scroll` | Tier 1 | Write | Background-first wheel scrolling (`CDP` → `UIA ScrollPattern` → Win32 `WM_MOUSEWHEEL`) with `{captureId}` and occlusion checks. |
| 15 | `desktop_screenshot` | Tier 2 | Read | `DWMWA_EXTENDED_FRAME_BOUNDS` window/screen capture returning a `captureId` for exact image-pixel clicks, 8×8 tile delta diff, and Set-of-Marks. |
| 16 | `desktop_vision_locate` | Tier 2 | Read | Opt-in cropped dirty-rect vision grounding (`<= 1024 px`) for GPU/Canvas apps. |
| 17 | `desktop_annotate` | Tier 3 | Visual | Click-through transparent overlay drawing target rings and labels without focus theft. |
| 18 | `desktop_clipboard` | Tier 1 | R/W | Read/write clipboard text with Spotlighting and prompt-injection screening. |
| 19 | `desktop_wait_for` | Tier 1/2 | Read | Bounded wait for a window title, UIA node, or tile-delta screen change. |
| 20 | `desktop_batch_actions` | Tier 1 | Write | Atomic multi-step desktop chains in one MCP round-trip. |
| 21 | `desktop_safety` | Core | Control | Pause/resume actuation, set autonomy mode (`auto`/`ask`/`read_only`), or reset kill switch. |
| 22 | `desktop_browser_handoff` | Tier 0 | R/W | Probe and invoke the 4 federated Chrome CDP/WebMCP hubs (`:17380–:17410`) with auto parameter normalization & dynamic DPI coordinate mapping. |
| 23 | `desktop_smart_paste` | Tier 1.5 | Write | Atomic Unicode rich-editor paste (Facebook Lexical, WhatsApp, Gmail, VS Code) with automatic previous-clipboard backup & restore. |
| 24 | `desktop_select_file` | Tier 1.5 | Write | Native Win32 `#32770` Open/Save file dialog automation with sensitive-path hard block. |
| 25 | `desktop_capture_system_audio` | Tier 1.5 | Write | Opt-in bounded (`1–60s`) WASAPI Loopback `16 kHz` mono WAV capture for voice notes & system audio (sensitive-window blocked). |
| 26 | `desktop_ocr_region` | Tier 1.5 | Read | Offline CPU-only Windows WinRT Local OCR (`Windows.Media.Ocr`) / macOS Vision OCR with Spotlighting & CaMeL taint scanning (`$0` cloud cost). |
| 27 | `desktop_request_confirm` | Core | Read | Non-bypassable `WS_EX_TOPMOST` physical-input-only Confirm HUD gate rejecting synthetic `LLMHF_INJECTED` / `LLKHF_INJECTED` input. |
| 28 | `desktop_tool_search` | Core | Read | Progressive deferred tool discovery (EN/BN/Banglish synonyms, risk tier, category) saving `65.4%` baseline / up to `95.9%` per-query schema tokens while preserving prompt-cache prefix invariance. |

---

## 6-Layer Local Safety & 128,486-Check Verification Audit

1. **OS Hardware Kill Switch (`Ctrl+Alt+Shift+P` & Double-`Esc`):** Win32 `RegisterHotKey` inside `di-dive-native.exe` halts desktop and federated Chrome writes immediately across processes (`~/.di-dive/safety-state.json`).
2. **Physical Mouse-Takeover Abort:** Moving the physical mouse `> 80 px` off an active trajectory aborts pointer motion and latches safety pause.
3. **Sensitive-Window Auto-Pause:** Automatically blocks password managers (`1Password`, `Bitwarden`, `KeePass`, `LastPass`, `Dashlane`, `Proton Pass`), Windows UAC/Security (`consent.exe`, `CredentialUIBroker`), Lock Screen, and payment/crypto windows.
4. **Autonomy Modes (`read_only` · `ask` · `auto`):** Zero writes in `read_only`, explicit approval per write in `ask`, and destructive-action gating in `auto`.
5. **Spotlighting & Prompt-Injection Defense:** Wraps untrusted UIA, window, file, and clipboard text inside `<<<UNTRUSTED_...>>>` boundaries and flags instruction-override patterns.
6. **Loopback Boundary & Redacted Audit Log:** Binds strictly to `127.0.0.1:17420` with per-user 256-bit Bearer ACL (`~/.di-dive/token`), `Host`/`Origin` guards, and secret-scrubbed `~/.di-dive/audit.jsonl`.

Audit specification & evidence: [`docs/V010-REAL-VERIFICATION.md`](docs/V010-REAL-VERIFICATION.md) · [`docs/HARNESS-1000X-AUDIT-REPORT.md`](docs/HARNESS-1000X-AUDIT-REPORT.md) · [`docs/MULTI-MODEL-HARNESS-BLUEPRINT-2027.md`](docs/MULTI-MODEL-HARNESS-BLUEPRINT-2027.md) · [`docs/HARNESS-RESEARCH-PART1-AI-LABS-AGENTS.md`](docs/HARNESS-RESEARCH-PART1-AI-LABS-AGENTS.md) · [`docs/HARNESS-RESEARCH-PART2-TOOLS-PLATFORMS.md`](docs/HARNESS-RESEARCH-PART2-TOOLS-PLATFORMS.md) · [`docs/STRESS-100K-REPORT.md`](docs/STRESS-100K-REPORT.md) · [`SECURITY.md`](SECURITY.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Frequently Asked Questions

<details>
<summary><strong>DI Dive vs. ChatGPT Skydive: How does DI Dive avoid cloud screen streaming and cursor hijack?</strong></summary>
<br />
OpenAI ChatGPT Skydive streams desktop video frames to a proprietary cloud model and clicks estimated screen coordinates inside a single vendor app. <strong>DI Dive</strong> runs a compiled Win64 UI Automation engine (<code>di-dive-native.exe</code>) and 4 federated Chrome CDP bridges locally on <code>127.0.0.1</code>. Buttons, inputs, and browser tabs are actuated directly through semantic patterns (<code>InvokePattern</code>, <code>ValuePattern</code>, <code>TogglePattern</code>, and CDP) in <code>&lt;5–35 ms</code> without moving your physical mouse cursor or streaming screen video off your PC.
</details>

<details>
<summary><strong>Zero-API-Key Local Host Routing: Do I need a separate paid API key to use DI Dive?</strong></summary>
<br />
No. All 28 MCP tools, Tier-0 Chrome CDP bridges, Tier-1 Windows UIA inspection/actuation, 8×8 tile delta screenshots, click-through overlays, and Dive Deck HUD routing through your already signed-in local AI coding host (Claude Code, OpenAI Codex CLI, Google Antigravity IDE, Gemini CLI, DeepSeek Harness, Windsurf, or VS Code) work at <strong>$0 extra API key cost</strong>. Supplying a cloud key is strictly optional for standalone cropped-region vision grounding (<code>desktop_vision_locate</code>) or cloud voice transcription.
</details>

<details>
<summary><strong>Security &amp; Hardware Kill Switch: How do I pause automation instantly or protect password managers?</strong></summary>
<br />
Press <code>Ctrl+Alt+Shift+P</code>, tap <code>Esc</code> twice, or move your physical mouse more than <code>80 px</code> at any moment to trip the OS-level break-glass kill switch in <code>di-dive-native.exe</code> and persist a cross-process pause latch across both Windows UIA and all 4 Chrome bridges. Password managers (1Password, Bitwarden, KeePass, LastPass, Dashlane, Proton Pass), Windows UAC prompts, Lock Screen, and payment windows trigger automatic fail-closed pause with zero frame capture.
</details>

<details>
<summary><strong>What happened to the old <code>di-drive</code> name?</strong></summary>
<br />
<strong>DI Dive</strong> (<a href="https://digitalintelligence.review/didive">digitalintelligence.review/didive</a>) uses <code>di-dive</code> as its canonical package, CLI, MCP server key, and <code>DI_DIVE_*</code> environment prefix. Upgrading via <code>npm run install-hosts</code> automatically migrates existing <code>di-drive</code> MCP configs, permission rules, and <code>~/.di-drive</code> safety state once without losing settings; the legacy <code>di-drive</code> bin alias and <code>DI_DRIVE_*</code> env fallback remain supported for two releases.
</details>

---

## Published by Digital Intelligence Review & Author

- **Publisher:** [**Digital Intelligence Review (`digitalintelligence.review`)**](https://digitalintelligence.review) — independent engineering benchmarks, AI systems architecture, and open-source developer tooling.
- **Official Product Page & Live Simulator:** [**digitalintelligence.review/didive**](https://digitalintelligence.review/didive)
- **Model Token & Pricing Research:** [**DIR AI Model Pricing & Research (`digitalintelligence.review/ai-models`)**](https://digitalintelligence.review/ai-models)
- **Tier-0 Companion Chrome Bridge:** [**Gemini Antigravity in Chrome**](https://github.com/Yusufchy/gemini-antigravity-chrome)
- **Developed by [Yusuf Chowdury](https://digitalintelligence.review/about#yusuf-chowdury):** [Author Profile](https://digitalintelligence.review/about#yusuf-chowdury) · [GitHub `@Yusufchy`](https://github.com/Yusufchy) · [LinkedIn](https://www.linkedin.com/in/yusufchy/)
- **License:** [MIT License](LICENSE)

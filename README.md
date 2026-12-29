# DI Dive

[![Digital Intelligence Review](https://img.shields.io/badge/Digital%20Intelligence%20Review-Official%20Release-0f172a.svg)](https://digitalintelligence.review/didive)
[![Product Docs & Simulator](https://img.shields.io/badge/Docs%20%26%20Live%20Simulator-digitalintelligence.review%2Fdidive-2563eb.svg)](https://digitalintelligence.review/didive)
[![License: MIT](https://img.shields.io/badge/License-MIT-0284c7.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-16a34a.svg)](package.json)
[![Runtime Dependencies: 0](https://img.shields.io/badge/Dependencies-0-0d9488.svg)](package.json)
[![MCP: 2025-11-25](https://img.shields.io/badge/MCP-2025--11--25-4f46e5.svg)](docs/ARCHITECTURE.md)
[![Audit Matrix: 1,207 Passing](https://img.shields.io/badge/Tests-1%2C207%20Passing-15803d.svg)](test/thousand-audit-matrix.test.js)

**DI Dive** is an open-source, local-first 4-tier Windows desktop, Chrome CDP, and voice automation engine published by **[Digital Intelligence Review](https://digitalintelligence.review)** ([product page & interactive architecture simulator](https://digitalintelligence.review/didive)) and **developed by [Yusuf Chowdhury](https://digitalintelligence.review/about#yusuf-chowdury)** ([GitHub](https://github.com/Yusufchy) · [LinkedIn](https://www.linkedin.com/in/yusufchy/)).

It connects **Google Antigravity IDE**, **Gemini CLI**, **Claude Code**, **OpenAI Codex CLI**, **DeepSeek Harness**, **Windsurf**, and **VS Code** to deterministic Windows UI Automation (UIA), 4 federated Chrome CDP bridges (`:17380–:17410`), selective delta-diff vision, and multilingual voice control over MCP `2025-11-25`. *(The CLI binary and MCP server key remain `di-drive` for drop-in compatibility.)*

---

## Why DI Dive Outperforms OpenAI ChatGPT Skydive

OpenAI ChatGPT Skydive locks desktop control inside a single proprietary chat client and relies on continuous cloud screen streaming and visual coordinate clicks. **DI Dive** operates directly on OS and browser object trees on `127.0.0.1` with zero cloud video streaming.

| Engineering Dimension | **DI Dive (MIT Open Source)** | **OpenAI ChatGPT Skydive** |
| :--- | :--- | :--- |
| **AI Host & Browser Support** | Connects **all local AI coding agents** (Antigravity, Gemini CLI, Claude Code, Codex CLI, DeepSeek Harness, Windsurf, VS Code) + **4 Chrome extension bridges (`:17380–:17410`) simultaneously** | Locked exclusively to ChatGPT Desktop |
| **Control Speed & Determinism** | **`<5 ms` Chrome CDP/WebMCP** + **`10–35 ms` native Win64 UIA** (`InvokePattern`, `ValuePattern`, `TogglePattern`) with **zero cursor hijack** | Cloud video frame streaming + pixel-coordinate guessing |
| **Token Consumption** | **`~90%` fewer tokens** — 8×8 FNV-1a tile delta-diff crops dirty regions; vision runs only when UIA exposes no semantic nodes | Continuous full-screen video and audio token burn |
| **Screen Privacy** | **`100%` local screen privacy** — binds strictly to `127.0.0.1:17420`; `0 bytes` leave localhost for Tier-0 CDP and Tier-1 UIA workflows | Streams live desktop video frames to external cloud servers |
| **Extra API Key Cost** | **`$0` extra API key cost** — routes through already signed-in local coding agents and local/native STT; cloud vision/voice is strictly opt-in | Requires paid subscription tier |
| **Safety & Kill Switch** | **`6`-layer fail-closed local safety** + OS hardware kill switch (`Ctrl+Alt+Shift+P` / Double-`Esc`), mouse-takeover abort (`> 80 px`), cross-process latch, and `<<<UNTRUSTED_...>>>` Spotlighting | Cloud-side policy guardrails |
| **License & Verification** | **`100%` MIT open-source**, `0` runtime npm dependencies, verified by **`1,207` automated tests** ([`test/thousand-audit-matrix.test.js`](test/thousand-audit-matrix.test.js)) | Closed-source proprietary binary |

---

## 4-Tier Hybrid Architecture

DI Dive resolves every action at the fastest, lowest-token tier available before escalating:

```mermaid
flowchart TB
    subgraph Hosts["Local AI Coding Hosts & Dive Deck HUD"]
        AGY["Antigravity IDE / Gemini CLI"]
        CLD["Claude Code"]
        CDX["OpenAI Codex CLI"]
        DSH["DeepSeek Harness"]
        IDE["Windsurf / VS Code"]
        HUD["DI Dive HUD & Companion Dock\nhttp://127.0.0.1:17420/hud"]
    end

    subgraph Hub["DI Dive MCP 2025-11-25 Hub (Zero-Dependency Node.js)"]
        MCP["src/mcp-server.js (stdio) + src/hub.js (Loopback HTTP /mcp)"]
        SEC["6-Layer Safety Gate (Kill Switch · Auto-Pause · Risk Modes · Spotlighting · Bearer ACL)"]
        T0["Tier 0: 4 Federated Chrome CDP / WebMCP Bridges (:17380-:17410, <5 ms)"]
        T2["Tier 2: 8x8 FNV-1a Tile Delta Diff + Set-of-Marks + Opt-In Vision"]
    end

    subgraph Native["Win64 Native Engine (di-drive-native.exe)"]
        T1["Tier 1: Windows UIA Semantic Tree + Invoke / Value / Toggle (10-35 ms)"]
        T3["Tier 3: Click-Through Overlay + 60fps Dirty-Rect Cubic-Bezier Input"]
        KIL["OS Hardware Kill Switch (Ctrl+Alt+Shift+P · Double-Esc) + Mouse-Takeover Abort"]
    end

    AGY & CLD & CDX & DSH & IDE --> MCP
    HUD --> MCP
    MCP --> SEC
    SEC --> T0 & T1 & T2 & T3
    T1 & T3 --- KIL
```

---

## A-to-Z Install & Usage Guide

### 1. Prerequisites
- **Windows 10 or Windows 11 (x64)** (uses built-in `.NET Framework 4.x csc.exe` — no Visual Studio or C++ workload required)
- **Node.js `>= 18.0.0`** (`0` external npm packages required)

### 2. Clone, Build & Register All Detected AI Hosts
```powershell
git clone https://github.com/Yusufchy/di-dive.git
cd di-dive
npm run build:native && npm run install-hosts
```

### 3. Run, Diagnose & Verify
```powershell
npm run hud               # Launch Dive Deck HUD & Companion at http://127.0.0.1:17420/hud
npm run doctor            # Verify Win64 native engine, MCP server, safety gates & Chrome bridges
npm run test:audit-1000   # Execute the 1,107-case 5-pillar production audit matrix
npm run test:unit         # Execute full 1,207-test unit + audit suite (0 physical cursor movement)
npm run uninstall-hosts   # Cleanly remove di-drive MCP entries while preserving other servers
```

### 4. Host Configuration Snippets

`npm run install-hosts` writes non-destructive `.bak-di-drive` backups and registers detected clients automatically. Manual configuration snippets (`<PATH_TO_DI_DIVE>` = your local clone path, e.g. `D:/di-dive`):

#### Google Antigravity IDE (`~/.gemini/config/mcp_config.json`) & Gemini CLI (`~/.gemini/settings.json`)
```json
{
  "mcpServers": {
    "di-drive": {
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
    "di-drive": {
      "type": "stdio",
      "command": "node",
      "args": ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
    }
  }
}
```

#### OpenAI Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.di-drive]
command = "node"
args = ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
startup_timeout_sec = 30
```

#### DeepSeek Harness (`~/.dsh/profiles/desktop/cordis.patch.yml`)
```yaml
- insert:
    - id: mcp-di-drive
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: di-drive
        transport: stdio
        command: "node"
        args:
          - "<PATH_TO_DI_DIVE>/src/mcp-server.js"
```

#### Windsurf (`~/.codeium/windsurf/mcp_config.json`)
```json
{
  "mcpServers": {
    "di-drive": {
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
    "di-drive": {
      "type": "stdio",
      "command": "node",
      "args": ["<PATH_TO_DI_DIVE>/src/mcp-server.js"]
    }
  }
}
```

---

## 22 Native Desktop MCP 2025-11-25 Tools (`desktop_*`)

| # | Tool | Tier | Mode | Purpose |
| ---: | :--- | :---: | :---: | :--- |
| 1 | `desktop_status` | Core | Read | Health, kill-switch/pause state, autonomy mode, active window, UIA efficiency, and Chrome bridge status. |
| 2 | `desktop_list_windows` | Tier 1 | Read | List visible top-level windows (`hwnd`, title, process, PID, DPI bounds, window state). |
| 3 | `desktop_focus_window` | Tier 1 | Write | Focus, restore, maximize, minimize, snap (`left`/`right`/`center`), or close a window. |
| 4 | `desktop_launch_app` | Tier 1 | Write | Launch an application or file with dangerous-binary and shell-injection screening. |
| 5 | `desktop_ui_tree` | Tier 1 | Read | DPI-accurate Windows UIA tree with short refs (`u_1`, `u_2`, ...), roles, values, and Spotlighted bounds. |
| 6 | `desktop_find_elements` | Tier 1 | Read | Query the UIA tree by name, role/controlType, `automationId`, or substring. |
| 7 | `desktop_invoke` | Tier 1 | Write | Zero-cursor-hijack UIA `InvokePattern`, `TogglePattern`, or `SelectionItemPattern` execution. |
| 8 | `desktop_set_value` | Tier 1 | Write | Direct UIA `ValuePattern` text entry with Unicode `SendInput` fallback. |
| 9 | `desktop_click` | Tier 1 | Write | Click by UIA `ref` or `(x, y)` with 60fps cubic-Bezier glide or instant dispatch. |
| 10 | `desktop_move` | Tier 1 | Write | Smooth pointer movement with physical mouse-takeover abort (`> 80 px`). |
| 11 | `desktop_drag` | Tier 1 | Write | Click-and-drag between UIA refs or screen coordinates. |
| 12 | `desktop_type` | Tier 1 | Write | Unicode-safe Win32 `SendInput` keystroke entry with optional clear and Enter. |
| 13 | `desktop_hotkey` | Tier 1 | Write | Multi-key shortcut dispatch (`Ctrl+C`, `Ctrl+Shift+S`, `Alt+Tab`) with high-risk chord gating. |
| 14 | `desktop_scroll` | Tier 1 | Write | Directional wheel scrolling at a target coordinate or UIA ref. |
| 15 | `desktop_screenshot` | Tier 2 | Read | DPI-aware capture (`PrintWindow` background-safe) with 8×8 FNV-1a tile delta diff and Set-of-Marks badges. |
| 16 | `desktop_vision_locate` | Tier 2 | Read | Opt-in cropped dirty-rect vision grounding (`<= 1024 px`) for custom GPU/Canvas surfaces. |
| 17 | `desktop_annotate` | Tier 3 | Visual | Click-through transparent overlay rendering target rings, boxes, and captions without stealing focus. |
| 18 | `desktop_clipboard` | Tier 1 | R/W | Read/write Windows clipboard text with Spotlighting and indirect prompt-injection scanning. |
| 19 | `desktop_wait_for` | Tier 1/2 | Read | Bounded wait for a window title, UIA element, or tile-delta visual change. |
| 20 | `desktop_batch_actions` | Tier 1 | Write | Atomic multi-step desktop chains in a single MCP round-trip. |
| 21 | `desktop_safety` | Core | Control | Pause/resume actuation, switch autonomy mode (`auto`/`ask`/`read_only`), or reset the kill-switch latch. |
| 22 | `desktop_browser_handoff` | Tier 0 | R/W | Probe and invoke the 4 federated Chrome CDP/WebMCP extension hubs (`:17380–:17410`). |

---

## 6-Layer Local Safety & 1,207-Test Audit Matrix

1. **OS Hardware Kill Switch (`Ctrl+Alt+Shift+P` & Double-`Esc`):** Registered via Win32 `RegisterHotKey` in `di-drive-native.exe`; halts desktop and federated Chrome mutations immediately across processes (`~/.di-drive/safety-state.json`).
2. **Physical Mouse-Takeover Guard:** Aborts pointer motion and latches pause the instant human cursor movement deviates `> 80 px`.
3. **Sensitive-Window Auto-Pause:** Fail-closed block on password managers (`1Password`, `Bitwarden`, `KeePass`, `LastPass`, `Dashlane`, `Proton Pass`), Windows UAC/Security (`consent.exe`, `CredentialUIBroker`), Lock Screen, and payment/crypto windows.
4. **Autonomy Modes (`read_only` · `ask` · `auto`):** Enforces zero writes in `read_only`, explicit confirmation per write in `ask`, and destructive-command gating in `auto`.
5. **Spotlighting & Indirect Prompt-Injection Defense:** Frames untrusted UIA, window, file, and clipboard text inside `<<<UNTRUSTED_...>>>` boundaries and flags override attempts.
6. **Loopback-Only Boundary & Redacted Audit Log:** Binds strictly to `127.0.0.1:17420` with per-user 256-bit Bearer ACL (`~/.di-drive/token`), `Host`/`Origin` validation, and secret-scrubbed `~/.di-drive/audit.jsonl`.

Full audit breakdown: [`test/thousand-audit-matrix.test.js`](test/thousand-audit-matrix.test.js) · [`docs/THOUSAND_TEST_AUDIT_REPORT.md`](docs/THOUSAND_TEST_AUDIT_REPORT.md) · [`SECURITY.md`](SECURITY.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Credits & Digital Intelligence Review Ecosystem

- **Official Product Page & Interactive Simulator:** [digitalintelligence.review/didive](https://digitalintelligence.review/didive)
- **Publication & Research Platform:** [Digital Intelligence Review](https://digitalintelligence.review)
- **Tier-0 Companion Browser Bridge:** [Gemini Antigravity in Chrome](https://github.com/Yusufchy/gemini-antigravity-chrome)
- **Developed by Yusuf Chowdhury:**
  - **Author Profile:** [digitalintelligence.review/about#yusuf-chowdury](https://digitalintelligence.review/about#yusuf-chowdury)
  - **GitHub:** [github.com/Yusufchy](https://github.com/Yusufchy)
  - **LinkedIn:** [linkedin.com/in/yusufchy](https://www.linkedin.com/in/yusufchy/)
- **License:** [MIT](LICENSE)

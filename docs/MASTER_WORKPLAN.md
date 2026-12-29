# DI Drive — Master Engineering Workplan & Competitive Research

> **Project:** `DI Drive` (by **Digital Intelligence Review** / **VionixAI**)
> **Date:** December 26, 2026
> **Goal:** Build an open-source, ultra-fast, local-first PC desktop automation & live voice-companion engine that rivals and surpasses proprietary cloud video computer-use tools (such as OpenAI Skydive) across **Google Antigravity**, **Claude Code**, **OpenAI Codex CLI**, and **DeepSeek Harness**.

---

## 1. Deep Research: OpenAI Skydive vs. Open-Source Frontier (Dec 2026)

### How OpenAI Skydive Works
- Launched Dec 14, 2026 (macOS) and Dec 18, 2026 (Windows) inside the ChatGPT desktop app.
- Replaces legacy slow screenshot-polling loops (*Screenshot → LLM → Click → Screenshot*) with **continuous desktop video streaming** + **raw audio token streaming** into proprietary GPT-6 models (achieving 17×–26× faster execution than legacy pure-vision loops).
- **Key Limitations of Skydive:**
  1. **Vendor Lock-In:** Works only inside ChatGPT (Pro / Business Premium). Cannot connect to Antigravity, Claude Code, Codex CLI, or DeepSeek Harness projects.
  2. **Pixel-Only Perception:** Even fast video still guesses coordinates visually instead of reading deterministic OS/Browser object graphs.
  3. **Cloud Screen Streaming:** Streams continuous desktop video off-machine.

### Best Open-Source Desktop Agent Architectures Audited
| Repository | Core Innovation Adopted into DI Drive |
| :--- | :--- |
| `CursorTouch/Windows-MCP` | Native Windows UI Automation (UIA) tree over MCP — deterministic refs, ~90% fewer tokens than screenshots |
| `munimtechnologies/munim-computer-use` | Accessibility-first fast lookups (~10–25 ms), background-friendly patterns, visual agent pointer indicator |
| `microsoft/UFO` (`UFO²` / `UFO³`) | Hybrid OS control combining UIA + Win32 + app-aware routing |
| `microsoft/OmniParser` (v2) | Set-of-Marks (SoM) numbered bounding boxes over UI screenshots for visual grounding fallback |
| `VionixAI Chrome Extensions (v2.3.4)` | Proven 46-tool Chrome CDP/WebMCP bridge, MCP 2025-11-25, Multi-CaMeL taint defense, Spotlighting, local privacy telemetry |

---

## 2. Why DI Drive's 4-Tier Hybrid Movement Engine Beats Video-Only Loops

Instead of streaming 1080p/4K video to the cloud for every button click, DI Drive escalates perception **only as high as needed**:

1. **Tier 0 — Federated Browser Fast-Path (`chrome_*`, `< 5 ms`):**
   - Automatically detects running VionixAI Chrome Extension hubs (`:17380` Antigravity, `:17390` DeepSeek, `:17400` Codex, `:17410` Claude).
   - Routes web tasks directly to Chrome DevTools Protocol (CDP), WebMCP, Shadow DOM piercing, and zero-prompt SHA-256 downloads instead of clicking browser pixels.
2. **Tier 1 — Native Windows UIA Semantic Tree + Direct Patterns (`10–35 ms`, ~90% fewer tokens):**
   - Persistent Win64 C# native daemon (`di-drive-native.exe`, zero-SDK compilation via Windows built-in `.NET 4.x csc.exe` + `UIAutomationClient.dll`).
   - Extracts clean interactive element refs (`u_1`, `u_2`, ...) with exact physical DPI-aware bounding boxes, roles, values, and states.
   - Executes **direct `InvokePattern`, `ValuePattern`, `TogglePattern`, `SelectionItemPattern`** whenever supported (instant, zero cursor-hijack!), falling back to DPI-exact `SendInput` cubic-Bézier cursor motion when needed.
3. **Tier 2 — Delta Tile-Hash Screen Capture + Set-of-Marks + Selective Vision Fallback (`Gemini 4 Neon` / `Gemini Helium`):**
   - Captures screen or target window (`BitBlt` / `PrintWindow` `PW_RENDERFULLCONTENT`) and computes an **8×8 grid FNV-1a tile hash diff** against the previous frame.
   - Reports exact `changeRatio` and `dirtyRect` so agents skip redundant full-frame reads and crop only changed regions (`<= 1024px`) for **`Gemini 4 Neon`** (`gemini-4-neon`) or **`Gemini Helium`** (`gemini-helium`) visual grounding when UIA has no semantic nodes (e.g., Canvas, Adobe, custom games, WebGL).
   - Optionally overlays numbered **Set-of-Marks (SoM)** badges matching UIA refs directly on captured images.
4. **Tier 3 — Skydive-Grade Live Visual Overlay + Break-Glass Safety:**
   - Click-through `WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW` transparent overlay draws glowing focus rings, boxes, and captions on screen **without stealing focus**.
   - Hardware global hotkey (`Ctrl+Alt+Shift+P` + double-`Esc`) + physical mouse-takeover abort + Sensitive-Window Auto-Pause (password managers, UAC, banking).
5. **Tier 4 — Real-Time Voice & Command HUD (`Gemini Live 1`):**
   - Built-in local Web HUD (`http://127.0.0.1:17420/hud`) with live screen preview, kill-switch toggle, autonomy mode (`Auto` / `Ask` / `Read-Only`), Chrome federation status, and **`Gemini Live 1` (`gemini-live-1`)** real-time voice-to-desktop tool loop.

---

## 3. Continuous Execution Roadmap (Zero-Stop Workflow)

| Phase | Scope | Deliverables | Verification Gate |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Foundation, Research & Prompt Chain | `package.json`, `docs/MASTER_WORKPLAN.md`, `docs/ARCHITECTURE.md`, `docs/PROMPT_CHAIN.md`, `SECURITY.md`, `LICENSE` | Clean structure + architecture review |
| **Phase 2** | Native Win64 UIA/Capture/Overlay Daemon | `native/windows/DiDriveNative.cs`, `native/windows/build.js` | Zero-error `csc.exe` compile + live UIA tree + delta capture + real overlay render |
| **Phase 3** | MCP 2025-11-25 Hub, Security & Routing | `src/config.js`, `src/security.js`, `src/telemetry.js`, `src/tools.js`, `src/native-bridge.js`, `src/chrome-federation.js`, `src/vision-fallback.js`, `src/mcp-protocol.js`, `src/hub.js`, `src/mcp-server.js` | All unit tests PASS (`100%`) |
| **Phase 4** | Live Voice Companion, HUD & 4-Host Installer | `src/voice-live.js`, `ui/hud.html`, `scripts/install.js`, `scripts/uninstall.js`, `skills/di-drive-control/SKILL.md` | `di-drive doctor` + HTTP HUD + MCP stdio verified |
| **Phase 5** | Full Live Windows E2E & GitHub Prep | `test/unit.test.js`, `test/e2e-windows.test.js`, `README.md`, `git init` + initial commit | `npm test` (`0` failures on live Windows desktop) |
| **Phase 6 (Post-MVP)** | Rust Native Core + macOS/Linux Adapters + DXGI Video Stream | Optional Rust crate (`windows-rs` + `ScreenCaptureKit` + `AT-SPI2`), Tauri tray wrapper, npm publish | Cross-platform CI |

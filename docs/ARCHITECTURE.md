# DI Drive — Technical Architecture & Language Selection

## Why Node.js MCP Core + Native Win64 C# Daemon (with Rust v2 Upgrade Path)?

| Layer | v0.1 Production Choice | Why It Is Optimal Today | Future v2 Evolution |
| :--- | :--- | :--- | :--- |
| **Native Windows OS Engine** | **C# Win64 (`DiDriveNative.cs`)** compiled via Windows built-in `.NET 4.x csc.exe` + `UIAutomationClient.dll` | **Zero external SDK required** on any Windows 10/11 PC! Instant `npx -y di-drive` onboarding, direct COM access to Windows UIA, `SendInput`, DPI-aware `BitBlt`/`PrintWindow`, `RegisterHotKey`, and hardware-composited `WS_EX_LAYERED` transparent HUD overlays. | Optional prebuilt **Rust (`windows-rs` + WGC/DXGI)** binary for sub-millisecond frame-grabbing + macOS (`ScreenCaptureKit` + `AXUIElement`) & Linux (`AT-SPI2` + `PipeWire`) binaries sharing the exact same JSON-RPC stdio wire protocol! |
| **MCP Protocol, Security & Orchestration Hub** | **Zero-dependency Node.js (>= 18)** | Identical proven runtime & MCP 2025-11-25 engine as the VionixAI 4-extension Chrome suite (`Antigravity`, `DeepSeek`, `Codex`, `Claude`), enabling direct module parity, zero `node_modules` supply-chain bloat, and instant `npx` distribution. | Publishable as `di-drive` on npm + GitHub Releases. |
| **Selective Vision Grounding** | **`Gemini 4 Neon` (`gemini-4-neon`)** & **`Gemini Helium` (`gemini-helium`)** | Called **only** when UIA cannot resolve an element (canvas/games/custom graphics), receiving a compact cropped dirty region (`<= 1024px`) + UIA context instead of continuous full-screen video streams. | Pluggable local OmniParser v2 / ONNX UI detector option for 100% air-gapped offline vision. |
| **Real-Time Voice Loop** | **`Gemini Live 1` (`gemini-live-1`)** | Sub-second bidirectional audio/screen conversation directly wired to `desktop_*` tool calls via local HUD WebSocket. | Optional local Whisper + Piper offline voice mode. |

---

## System Topology

```mermaid
flowchart TB
    subgraph Hosts["AI Hosts & Live Voice"]
        AGY["Google Antigravity IDE / Gemini CLI"]
        CLD["Claude Code"]
        CDX["OpenAI Codex CLI"]
        DSH["DeepSeek Harness"]
        HUD["DI Drive Command HUD + Gemini Live 1 Voice\n(http://127.0.0.1:17420/hud)"]
    end

    subgraph Core["DI Drive Local MCP 2025-11-25 Core (Zero-Dependency Node.js)"]
        STDIO["src/mcp-server.js (stdio JSON-RPC 2.0)"]
        HTTP["src/hub.js (Streamable HTTP /mcp · Bearer ACL · Origin Guard)"]
        SEC["src/security.js (Sensitive Window Auto-Pause · Spotlighting · Multi-CaMeL · Risk Gate)"]
        FED["src/chrome-federation.js (Auto-detects :17380–:17410 Chrome Hubs)"]
        VIS["src/vision-fallback.js (Gemini 4 Neon / Helium Selective Crop Grounding)"]
        TEL["src/telemetry.js (Local Privacy-First P95 & UIA/Vision Ratio Telemetry)"]
    end

    subgraph Native["Persistent Native Win64 Daemon (native/windows/bin/di-drive-native.exe)"]
        UIA["Windows UI Automation Tree\n(Invoke · Value · Toggle · SelectionItem)"]
        CAP["DPI-Aware Capture + 8x8 Tile Hash Diff\n+ Set-of-Marks (SoM)"]
        INP["SendInput (Cubic-Bézier Glide + Unicode Keys)\n+ Human Mouse-Takeover Guard"]
        OVR["Click-Through Transparent HUD Overlay\n(Rings · Boxes · Captions)"]
        KIL["OS Global Kill Switch\n(Ctrl+Alt+Shift+P · Double-Esc)"]
    end

    AGY & CLD & CDX & DSH --> STDIO
    HUD --> HTTP
    STDIO & HTTP --> SEC
    SEC --> FED
    SEC --> VIS
    SEC --> Native
    Native --> TEL
```

---

## 22 Native Desktop MCP Tools (`desktop_*`)

1. **`desktop_status`** — Live health, pause/kill-switch state, autonomy mode, active window, UIA/Vision efficiency ratio, and federated Chrome hubs.
2. **`desktop_list_windows`** — Enumerate visible top-level windows with `hwnd`, title, process name, PID, bounds, and minimized/maximized state.
3. **`desktop_focus_window`** — Focus, restore, maximize, minimize, snap (`left`/`right`/`center`), or close a window by `hwnd`, title, or process.
4. **`desktop_launch_app`** — Launch an application or file safely (with dangerous-binary/shell screening).
5. **`desktop_ui_tree`** — **Primary perception tool:** reads DPI-accurate Windows UI Automation tree with short refs (`u_1`, `u_2`, ...), control types, values, states, and bounding boxes (Spotlighting-framed).
6. **`desktop_find_elements`** — Fast semantic search across UIA tree by name, role/controlType, automationId, or substring.
7. **`desktop_invoke`** — Background-safe zero-cursor-hijack UIA `InvokePattern` / `TogglePattern` / `SelectionItemPattern` activation by ref or query.
8. **`desktop_set_value`** — Direct UIA `ValuePattern` text entry (instant, Unicode-safe, no keystroke focus race) with `SendInput` fallback.
9. **`desktop_click`** — Click by UIA `ref` or physical `(x, y)` coordinates with smooth cubic-Bézier cursor motion (`smooth: true`) or `instant` mode, supporting `left`/`right`/`middle`, `double`, `triple`, and modifier keys.
10. **`desktop_move`** — Smooth human-grade cubic-Bézier cursor movement with physical human mouse-takeover abort detection.
11. **`desktop_drag`** — Smooth click-and-drag between coordinates or UIA refs.
12. **`desktop_type`** — Unicode-safe text typing via Win32 `SendInput` (`KEYEVENTF_UNICODE`) with optional clear/Enter.
13. **`desktop_hotkey`** — Multi-key chord dispatch (`Ctrl+C`, `Ctrl+Shift+S`, `Alt+Tab`, `Win+D`, etc.) with high-risk chord gating.
14. **`desktop_scroll`** — Directional mouse-wheel scrolling at target coordinates or ref.
15. **`desktop_screenshot`** — DPI-aware desktop/window/region capture with **8×8 tile FNV-1a delta diff**, optional **Set-of-Marks (SoM)** numbered badges, and `deltaOnly` dirty-rect cropping.
16. **`desktop_vision_locate`** — **Selective Vision Fallback:** sends a compact cropped screenshot (`<= 1024px`) + UIA hints to **`Gemini 4 Neon`** (`gemini-4-neon`) or **`Gemini Helium`** (`gemini-helium`) to locate coordinates inside non-UIA canvases/apps.
17. **`desktop_annotate`** — Skydive-style live click-through transparent screen overlay drawing glowing rings, bounding boxes, and instruction banners without stealing focus.
18. **`desktop_clipboard`** — Read/write Windows clipboard text (Spotlighting-framed on read, IPI-scanned).
19. **`desktop_wait_for`** — Poll for a window title, UIA element name/role, or visual screen tile-delta change with bounded timeout.
20. **`desktop_batch_actions`** — Execute atomic multi-step desktop chains (`focus` → `invoke`/`click` → `set_value`/`type` → `hotkey` → `sleep` → `wait`) in a single MCP round-trip.
21. **`desktop_safety`** — Pause/resume automation, switch autonomy mode (`auto` / `ask` / `read_only`), clear kill-switch latch, or inspect blocked sensitive windows.
22. **`desktop_browser_handoff`** — Inspect or delegate browser-specific tasks directly to running VionixAI Chrome Extension hubs (`:17380–17410`) for CDP/WebMCP speed.

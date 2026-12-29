# DI Drive — Complete Context-Rich Engineering Prompt Chain

Use these 6 sequential prompts with **Gemini 4 Neon (`xhigh`)**, **Google Antigravity**, **Claude Code**, or **OpenAI Codex** to continuously evolve `DI Drive` (`D:\di-drive`) without losing architectural invariants.

---

## Prompt 1 — Native Win64 UIA, DPI-Aware Capture & Kill-Switch Engine
```text
You are the lead Windows systems engineer for DI Drive (D:\di-drive), an open-source local desktop automation engine by Digital Intelligence Review / VionixAI.
Context:
- Target runtime: native/windows/DiDriveNative.cs compiled into native/windows/bin/di-drive-native.exe via built-in .NET 4.x csc.exe (C# 5 syntax, zero SDK dependencies) using UIAutomationClient.dll, UIAutomationTypes.dll, WindowsBase.dll, System.Drawing.dll, System.Windows.Forms.dll, and System.Web.Extensions.dll.
- Wire protocol: newline-delimited JSON-RPC over stdin/stdout (one JSON object per line).

Requirements:
1. Enable per-monitor DPI awareness (SetProcessDpiAwarenessContext / SetProcessDPIAware) on startup so UIA BoundingRectangles match SendInput screen pixels 1:1 on 125%–200% displays.
2. Maintain an in-memory UIA ref cache (`u_1`, `u_2`, ...) per snapshot supporting InvokePattern, TogglePattern, SelectionItemPattern, and ValuePattern for background-safe zero-cursor-hijack actuation.
3. Implement cubic-Bézier cursor interpolation with physical human mouse-takeover detection (abort and emit kill-switch event if cursor deviates >80px from expected trajectory).
4. Run a dedicated Win32 message-loop thread registering RegisterHotKey(Ctrl+Alt+Shift+P) and double-Escape detection that latches a global paused flag and emits `{"event":"kill_switch","reason":"..."}` on stdout.
5. Implement 8x8 tile FNV-1a frame-diff hashing on GDI/PrintWindow captures plus optional Set-of-Marks numbered boxes and a click-through WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_TOPMOST overlay window for live annotations.
```

---

## Prompt 2 — Selective Vision Fallback (`Gemini 4 Neon` / `Gemini Helium`) & Token Minimization
```text
You are optimizing perception speed and token cost in DI Drive (D:\di-drive\src\vision-fallback.js).
Context:
- DI Drive beats video-only cloud agents by using a 4-tier escalation ladder:
  Tier 0: Federated Chrome Extension CDP/WebMCP (:17380–:17410)
  Tier 1: Native Windows UIA Semantic Tree (10–35ms, ~90% fewer tokens)
  Tier 2: 8x8 tile-diff cropped screenshot (<=1024px) + Set-of-Marks + Gemini 4 Neon / Gemini Helium
  Tier 3: Live visual overlay guidance & Gemini Live 1 voice loop

Requirements:
1. Bypass vision calls completely whenever Tier 1 UIA resolves the target deterministically.
2. When `desktop_vision_locate` is invoked (for Canvas, Adobe, Blender, custom WebGL, or non-UIA controls), capture only the target window or dirty bounding region scaled to <=1024px, send it to `gemini-4-neon` (or `gemini-helium` for fast mode) via Gemini API with strict JSON schema output `{found, x, y, width, height, confidence, label, reasoning}`, map coordinates back to full physical screen pixels, and record UIA-vs-Vision ratios in `src/telemetry.js`.
3. Never transmit screenshots of sensitive/auto-paused windows (password managers, UAC, banking).
```

---

## Prompt 3 — Defense-in-Depth Security (Auto-Pause, Spotlighting, Multi-CaMeL & Risk Gates)
```text
You are auditing and hardening DI Drive's security boundaries (D:\di-drive\src\security.js and src\hub.js).
Context:
- DI Drive binds strictly to 127.0.0.1:17420 with a per-user 256-bit Bearer token (~/.di-drive/token, Windows NTFS icacls restricted to current user) and rejects cross-site browser Origin headers.

Requirements:
1. Enforce Sensitive-Window Auto-Pause before every read/write tool call: block password managers (1Password, Bitwarden, KeePass, LastPass, Dashlane), Windows Security/UAC (consent.exe, CredentialUIBroker), lock screen, and banking/payment window titles.
2. Frame all untrusted UIA text, window titles, and clipboard reads using Spotlighting delimiters (`<<<UNTRUSTED_DESKTOP_UIA ...>>>`) and detect indirect prompt injection (IPI) signatures.
3. Enforce autonomy modes (`auto`, `ask`, `read_only`) and block destructive hotkeys (Shift+Delete, Alt+F4 on unsaved dialogs, Win+R) or dangerous shell launches unless explicitly confirmed (`confirmHighRisk: true`).
4. Add unit tests verifying every security rule fails closed.
```

---

## Prompt 4 — Universal MCP 2025-11-25 Server & 4-Host Federation
```text
You are integrating DI Drive (D:\di-drive\src\mcp-server.js, src\mcp-protocol.js, src\chrome-federation.js, scripts\install.js) across all 4 AI coding hosts:
- Google Antigravity IDE / Gemini CLI
- Claude Code
- OpenAI Codex CLI
- DeepSeek Harness

Requirements:
1. Serve identical MCP 2025-11-25 semantics over stdio (`di-drive`) and Streamable HTTP (`POST http://127.0.0.1:17420/mcp`), including Tool Annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), `--toolsets=...` filtering, `structuredContent`, `didrive://` live Resources (5), and playbooks/Prompts (5).
2. Auto-detect running VionixAI Chrome Extension hubs (`17380`, `17390`, `17400`, `17410`) via `GET /health` and expose `desktop_browser_handoff` so browser tasks automatically fast-path to Chrome CDP/WebMCP rather than OS pixel clicks.
3. Make `node scripts/install.js` safely register DI Drive into existing MCP configs without clobbering other servers, install the `di-drive-control` agent skill, and print verification results.
```

---

## Prompt 5 — Real-Time Voice Companion (`Gemini Live 1`) & Command HUD
```text
You are building DI Drive's real-time voice & visual control center (D:\di-drive\src\voice-live.js and D:\di-drive\ui\hud.html).
Context:
- Connects the user's microphone and active screen snapshots to `gemini-live-1` (Gemini Live API) for sub-second spoken steering while executing `desktop_*` tools locally with live visual screen annotations.

Requirements:
1. Serve a sleek, zero-build dark glassmorphism Command HUD at `http://127.0.0.1:17420/hud` with live Pause / Kill-Switch controls, Autonomy mode selector, real-time action stream, live delta screen preview, Chrome federation indicator, and Push-to-Talk / Continuous Voice streaming controls.
2. Ensure full WCAG 2.2 AA contrast and >=24px interactive targets across desktop and narrow HUD widths.
```

---

## Prompt 6 — Cross-Platform v2 Upgrade (Rust Native Core + macOS/Linux)
```text
Upgrade DI Drive's native engine from v0.1 C# Win64 to an optional prebuilt Rust binary (`native/rust/`) preserving the exact newline-delimited JSON-RPC stdio wire protocol so `src/native-bridge.js` switches seamlessly:
- Windows: `windows-rs` (`IUIAutomation`, Windows Graphics Capture `DXGI` ring buffer for 30fps zero-copy frame diffing, `SendInput`, `RegisterHotKey`).
- macOS: `AXUIElement` Accessibility API + `ScreenCaptureKit` + `CGEvent`.
- Linux: `AT-SPI2` + `PipeWire`/XDG Desktop Portal + `enigo`.
Maintain 100% compatibility with `test/unit.test.js` and `test/e2e-windows.test.js`.
```

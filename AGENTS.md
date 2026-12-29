# DI Dive (`di-drive`) — Unified Desktop & Chrome Automation Rules (`AGENTS.md`)

`D:\di-drive` (**DI Dive**, package `di-drive`, `v0.1.0`) is the **parent Windows desktop automation engine (open-source alternative to ChatGPT Skydive), Command HUD (`:17420`), Gemini Live 1 voice companion, and Multi-Team Swarm orchestrator** that unifies directly with the **4 VionixAI AI Chrome Extensions (`:17380–:17410`)** as its Tier-0 browser backend.

## 1. Unified Architecture & Federation Map
| Layer | Component | Port / Path | Role |
| :--- | :--- | :--- | :--- |
| **Parent OS Engine** | **DI Drive (`di-drive`)** | `:17420` · `D:\di-drive` | Native Win64 UIA + 60fps dirty-rect Skydive cursor + 8×8 delta screenshots + Vision (`gemini-4-neon` / `gemini-helium`) + Swarm + Break-Glass kill switch |
| **Tier-0 Browser #1** | **Gemini Antigravity in Chrome** | `:17380` · `D:\gemini antigravity chrome extension` | Canonical SSOT for all 4 extensions (`46` CDP/WebMCP tools, `POST /mcp`, `GET /telemetry`) |
| **Tier-0 Browser #2** | **DeepSeek Harness in Chrome** | `:17390` · `D:\deepseek harness chrome extension` | Synced from SSOT via `npm run sync:all` |
| **Tier-0 Browser #3** | **ChatGPT Codex in Chrome** | `:17400` · `D:\chatgpt codex chrome extension` | Synced from SSOT via `npm run sync:all` |
| **Tier-0 Browser #4** | **Claude Code in Chrome** | `:17410` · `D:\claude code chrome extension` | Synced from SSOT via `npm run sync:all` |

- **Bearer-Authenticated Loopback Proxy & Semver Hub Ranking**: `src/chrome-federation.js` (`callChromeTool`, `fetchChromeTelemetry`, `compareSemverDesc`) reads the exact local bridge token files strictly in memory, sends zero `Origin` headers, auto-prefers the **highest connected extension version** (e.g. `v2.3.6` > `v2.3.4`), and honors explicit `port` / `preferredPort` or `preferredBrand`.
- **Occlusion-Safe Capture, Sparse-UIA Escalation & 429 Resilience**: `hub.js` automatically enables `backgroundCapture: true` (`PrintWindow`) when an explicit target `hwnd`/`titleContains`/`processName` is occluded behind another window, tags `desktop_ui_tree` with `sparseUia: true` + `escalationHint` when `<= 6` elements exist (Chrome/Electron/Canvas), and `src/vision-fallback.js` classifies HTTP `429` spending-cap responses as `BILLING_CAP_EXCEEDED` with a clear fallback instruction to Tier-0 CDP / Tier-1 UIA / Set-of-Marks.
- **Safety Gate Parity (`v2.3.6` Two-Way Hard Kill Switch Sync)**: `desktop_browser_handoff(action="call")` and `POST /api/chrome/call` enforce Gate 0 Hard Kill Switch (`Ctrl+Alt+Shift+P` / Double-`Esc` / `safety-state.json`), Gate 1 Pause, and Gate 2 `read_only`/`ask` autonomy (mutating `chrome_*` tools are treated as writes via `isWriteTool`), AND all 4 Chrome extension hubs (`:17380–:17410`) independently check `~/.di-drive/safety-state.json` (mtime-cached) before mutating/nav/eval tools.
- **Exact 1px Chrome Viewport Grounding (`v2.3.6`)**: `chrome_list_tabs` and `chrome_find_elements` expose CDP `viewportScreenX`, `viewportScreenY`, `dpr`, `zoomFactor`, and per-match `screenRect`/`screenCenter`; `chrome_evaluate` and `chrome_batch_actions` accept `timeoutMs` up to `120000ms` (with `world: "MAIN"`, `waitForLoad: true`, and `allowStaleFallback: true`), `chrome_open_url` supports `snapshot: false` / `compact: true`, and offscreen keepalive runs every `12s`.
- **Swarm Integration**: `src/swarm-engine.js` runs `team: "browser"` (`chrome_*`, up to `120s` timeout) and `team: "files"` (`fs_*` local PC folder ops) shards concurrently via `desktop_browser_handoff(action="call")` and `executeWorkspaceOp()` while serializing Win32 UIA/cursor actions under `DesktopMutex` (with clean `AbortSignal` listener detachment).
- **Any-Folder Workspace Engine (`src/workspace-ops.js` + `POST /api/fs`)**: Sub-15ms bilingual (English + Bengali) PC folder resolver, directory listing, bounded recursive file search, secret-scrubbed Spotlighted file preview, and safe folder creation across ANY local drive/folder (`validatePathSafety` fail-closed + Gate 0/1/2 parity + zero cloud bytes).
- **Adaptive Noise-Floor HD Voice (`ui/hud.html` + `POST /api/voice/command`)**: Calibrates ambient room/fan noise floor during the first `350ms`, requires `3` consecutive speech frames (`300ms`) above dynamic threshold before triggering, drops pure ambient noise locally without wasting Antigravity turns, and supports up to `45s` multi-sentence commands (`1.85s` trailing-silence auto-stop).

## 2. Hard-Won Native Win64 & Cursor Invariants (`native/windows/DiDriveNative.cs`)
- **Frame-Locked 60fps Smooth Pointer Glide**: `SmoothMoveTo` uses a `Stopwatch`-paced distance-adaptive trajectory (`240ms–540ms` default, `14–36` steps, subtle cubic-Bezier arc) with **synchronous `Invoke`** (never queued `BeginInvoke`), clearing `_cursorTrail` cleanly at the start of every new move (`resetTrail: true`) so no ghost line connects unrelated moves.
- **Dirty-Rect Overlay Repaints**: `VisualOverlayForm.UpdateAiCursor` computes the union of `_lastCursorDirtyRect` and the current cursor/trail/pill bounding box and calls `Invalidate(dirty)` (never full-screen `1920×1080` `TransparencyKey` repaints). Trail points expire after `260–280ms` (max `10` points).
- **Click Sequence Order**: Move smoothly to target FIRST, then show arrival ring + expanding ripple (`20px → 34px`) on button press — never flash a ring across the screen before motion starts.
- **Zero-Lock Native Rebuild**: `node native/windows/build.js` atomically rotates the running `.exe` to `.prev.<ts>.exe` before compiling `di-drive-native.exe` with built-in `.NET 4.x csc.exe`.

## 3. Mandatory Verification Gate
1. After modifying `native/windows/DiDriveNative.cs`: run `node native/windows/build.js --force`.
2. After ANY code change: run `node --test test/unit.test.js test/e2e-windows.test.js` (`47/47+` PASS, `0` failures).
3. Verify live Chrome federation health with `node "D:\gemini antigravity chrome extension\scripts\devtools-setup.js"` (monitors `:17420` alongside `:17380–:17410`).
4. NEVER kill Antigravity IDE's active `mcp-server.js` process on port `17380`.

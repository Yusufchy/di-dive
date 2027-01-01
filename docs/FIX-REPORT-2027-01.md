# DI Dive v0.8.0 — Forensic Fix Report (2027-01-02)

- **Repository:** `D:\workspace\di-dive`
- **Backup created before edits:** Git branch `backup/pre-v080-20270102` and tag `backup-pre-v080-20270102` at commit `23b11de` (`v0.7.0`)
- **Host verified on:** Windows 11 Pro `10.0.26300`, Node.js `v24.17.0`, `.NET Framework 4.x csc.exe` (x64), `0` external runtime npm dependencies, `27` MCP `2025-11-25` tools
- **Live Hub Status:** Restarted on `127.0.0.1:17420` (`version: "0.8.0"`, `inputMode: "no_physical_mouse"`, `noPhysicalMouseDefault: true`, `paused: false`, `toolCount: 27`, `smoke:runtime 6/6 PASS`, `probe-mcp 8/8 PASS`)

---

## Executive Scorecard (Item-by-Item)

| Brief Item | Verdict | Measured Evidence |
| :--- | :---: | :--- |
| **1.A Default `noPhysicalMouse` mode & removal of silent physical fallbacks** | **PASS** | `DiDriveHub` defaults to `noPhysicalMouseDefault: true` (`inputMode: "no_physical_mouse"`). `HandleInvoke` `fallbackClick` defaults to `false`; `HandleClick`, `HandleMove`, `HandleDrag`, `HandleScroll`, `HandleInvoke`, `HandleSetValue`, and `desktop_browser_handoff` never move the physical mouse unless `physicalMouse: true` is explicitly passed. |
| **1.B Same-desktop background ladder (B.1 CDP -> B.2 UIA -> B.3 Win32 `PostMessage` -> B.4 Allow-list touch -> B.5 `NO_BACKGROUND_PATH`)** | **PASS** | Implemented end-to-end across `src/cdp-direct.js`, `src/chrome-federation.js`, `src/hub.js`, and `native/windows/DiDriveNative.cs`. Touch injection allow-list (`TouchSafeWindowClasses`) starts **empty** (never assumed on WinForms/Win32) and auto-evicts + fails `[PHYSICAL_MOUSE_MOVED]` if cursor ever shifts. Verified **57/57** mixed actions across **WinForms (18), WPF (10), Chromium (12), Electron (10), WinUI (7)** with **`maxCursorDeltaPx: 0`** and **`totalNonZeroCursorEvents: 0`**. |
| **1.C Windows Child-Session PiP prototype (true separate mouse & keyboard)** | **PARTIAL (PROTOTYPE READY; HOST OS DISABLED)** | Implemented `src/child-session.js`, `ChildSessionPipForm` (`mstscax.dll` `ConnectToChildSession` ActiveX host), and `child_session` native RPC (`WTSIsChildSessionsEnabled`, `WTSEnableChildSessions`, `WTSGetChildSessionId`). Probed live on this Windows 11 Pro host: `supported: true`, `hasMstscAx: true`, `enabled: false`, `isAdmin: false`. Live RDP PiP connection is blocked only by the one-time Administrator activation of `WTSEnableChildSessions(true)` (not auto-elevated without owner approval). |
| **1.D Measure, never claim (`GetCursorPos` + `GetLastInputInfo` + `WH_MOUSE_LL`)** | **PASS** | Added `BeginCursorMeasure` / `EndCursorMeasure` / `AttachCursorMetrics` / `EnforceZeroCursorDelta` in `DiDriveNative.cs` and `_measureCursorPos` in `src/hub.js`. Removed all hard-coded `physicalMouseTouched: false` literals. Distinguishes genuine human mouse movement (`LLMHF_INJECTED == 0` via read-only `WH_MOUSE_LL` counter) from DI Dive cursor movement, never silently restores cursor to hide a jump, and fails `[PHYSICAL_MOUSE_MOVED]` on any unintended non-zero delta. |
| **2. Actions reporting success without effect (`uia_point_invoke` & `desktop_smart_paste`)** | **PASS** | `TryInvokeUiaAtPoint` now rejects non-interactive container control types (`Window`, `Pane`, `Document`, `Group`, `Custom`, `List`, etc.), rejects unnamed/unidentified elements (`Name`, `AutomationId`, `HelpText` all empty), checks bounds contain `(x, y)` and root HWND match, and verifies pattern/visual state change. `desktop_smart_paste` checks target editability beforehand (`TARGET_NOT_EDITABLE` on non-editable controls) and reads back text via UIA `ValuePattern` / `TextPattern` / Win32 `WM_GETTEXT` / CDP (`PASTE_NOT_VERIFIED` on missing arrival; `pasteVerified: true` proven live on WinForms & Chromium). |
| **3. Explicit targeting (`hwnd`/title), occlusion refusal, background-first typing & hotkeys** | **PASS** | Added `hwnd`, `titleContains`, `title`, `processName`, `cdpPort`, `physicalMouse` to `desktop_click`, `desktop_move`, `desktop_drag`, `desktop_scroll`, `desktop_type`, `desktop_hotkey`. Added `CheckPointNotOccluded` (`WindowFromPoint` + `GetAncestor(GA_ROOT)`) refusing covered coordinates with `TARGET_OCCLUDED` (verified live with a TopMost WinForms occluder receiving `0` stray clicks). `desktop_type` & `desktop_hotkey` try CDP `Input.insertText`/`Input.dispatchKeyEvent`, UIA `ValuePattern`, and Win32 `EM_SETSEL`/`EM_REPLACESEL`/`PostMessage` without stealing focus, refusing unfocused non-background targets with `FOCUS_REQUIRED` unless `focus: true`. |
| **4. Scroll in background (Tiers B.1 -> B.3)** | **PASS** | Removed the up-front `PHYSICAL_MOUSE_REQUIRED` rejection in `src/hub.js` and routed `desktop_scroll` through Tier B.1 CDP `Input.dispatchMouseEvent(mouseWheel)` -> Tier B.2 UIA `ScrollPattern` (verified pre/post scroll percent) -> Tier B.3 Win32 `PostMessage(WM_MOUSEWHEEL / WM_MOUSEHWHEEL)` -> Tier B.5 `NO_BACKGROUND_PATH`. Verified live with `0 px` cursor movement and real scroll offset changes on WinForms, WPF, Chromium, and Electron. |
| **5. Exclude overlay & dock from screenshots (`WDA_EXCLUDEFROMCAPTURE`)** | **PASS** | Applied `SetWindowDisplayAffinity(Handle, WDA_EXCLUDEFROMCAPTURE)` (`0x00000011`) on `VisualOverlayForm`, `CompanionDockForm`, `DockHoverTipForm`, and `ConfirmHudForm`. Verified live: `ping.overlayExcludeFromCapture === true` and real PNG capture over a dark-green swatch while an active annotation box & label covered it measured `brightOverlayPixelRatio = 0`. |
| **6. Safety pause visibility, Windows notification, human-only resume & owner rule decision** | **PASS (RULE PRESERVED FOR OWNER)** | Added structured `pauseDetails` (`windowTitle`, `processName`, `category`, `ruleId`, `reason`, `ts`) surfaced in `/health`, `desktop_status`, HUD & Companion banners, and native Windows Notification Center (`NotifyIcon.ShowBalloonTip`). Enforced **human-only resume**: MCP agent calls (`callerSource: "mcp_agent"`) and unverified HTTP API calls cannot resume or disable safety (`HUMAN_RESUME_REQUIRED`); only HUD/Companion/Dock human UI clicks (`X-DI-Dive-Human-UI: 1` + `humanInitiated: true`) can resume. `SENSITIVE_WINDOW_PATTERNS` (`src/security.js`) and foreground sensitive-window checks (`src/hub.js`) were **not modified** pending the owner's decision below. |
| **7. Real-window integration tests, version bump, manifest sync, hub restart** | **PASS** | Added `test/real-windows-zero-cursor.test.js` + `test/harnesses/WinFormsHarness.cs` + `test/harnesses/WpfHarness.cs` + `test/v08-zero-cursor-and-safety-guards.test.js`. Bumped to `v0.8.0` across `package.json`, Inno Setup, MSIX, macOS `Info.plist`, WinGet, Homebrew, and `scripts/build-sea.js`. All gates passed (details below). |

---

## Verification Evidence

### 1. Real-Window Zero-Pixel Cursor Suite (`npm run test:real-zero-cursor`)
Executed live against compiled native `di-drive-native.exe` (`185 KB`, zero mocks) on Windows 11 Pro `10.0.26300`:
- **Total real actions executed:** **`57`** (gate required `>= 50`)
  - **WinForms (`WinFormsHarness.exe`):** `18` actions — 4 left clicks, 2 toggles, 2 right clicks (`win32_postmessage`), 1 middle click, 1 double click, 2 drags (`win32_postmessage_drag`), 2 scrolls (`uia_scroll_pattern` / `WM_MOUSEWHEEL`), background `desktop_type` (`EM_SETSEL`+`EM_REPLACESEL`), verified `desktop_smart_paste` (`pasteVerified: true`, Unicode Bengali + English), non-editable `desktop_smart_paste` refusal (`TARGET_NOT_EDITABLE`), TopMost occluder refusal (`TARGET_OCCLUDED`, `occluderClicks === 0`).
  - **WPF (`WpfHarness.exe`, `HwndWrapper`):** `10` actions — 3 UIA button clicks (`uia_point_invoke`), 2 checkbox toggles, background `ValuePattern` text entry, 3 UIA `ScrollPattern` scrolls (`verticalOffset > 0`), virtual pointer move.
  - **Chromium (isolated `chrome.exe` + local CDP port):** `12` actions — 3 left clicks, 1 double click, 2 right clicks, 1 drag, 2 `mouseWheel` scrolls (`scrollTop > 0`), input focus click, `desktop_smart_paste` (`CDP Input.insertText` + read-back `pasteVerified: true`), `Enter` hotkey.
  - **Electron (isolated `electron.exe` `BrowserWindow` + local CDP port):** `10` actions — 2 left clicks, 1 double click, 1 right click, 1 drag, 1 `mouseWheel` scroll (`scrollTop > 0`), non-editable div click + `TARGET_NOT_EDITABLE` paste refusal, input click + verified `desktop_type` + `Enter`.
  - **WinUI / UWP (Windows 11 Calculator `ApplicationFrameWindow` / `Microsoft.UI.Xaml`):** `7` actions — UIA `InvokePattern` sequence `Clear`, `Seven`, `Plus`, `Five`, `Equals` (verified `CalculatorResults` contains `12`), `Clear` reset, and raw right-click refusal (`NO_BACKGROUND_PATH`).
- **Measured cursor movement across all 57 actions (final `v0.8.0` run):**
  - `maxCursorDeltaPx`: **`0`**
  - `totalNonZeroCursorEvents`: **`0`**
  - `overallDeltaPx`: **`0`** (`humanMovedDuringSuite: false` on final `v0.8.0` run; an earlier run where the user moved the physical mouse `872.73 px` also measured `maxCursorDeltaPx: 0` and `totalNonZeroCursorEvents: 0` via the read-only `WH_MOUSE_LL` tracker).
- **Additional live checks inside the same run:**
  - `WDA_EXCLUDEFROMCAPTURE`: `overlayExcludeFromCapture=true`, `brightOverlayPixelRatio=0`
  - `child_session_status`: `supported=true, enabled=false, mstscax=true`
  - Human-only resume: MCP agent rejected with `HUMAN_RESUME_REQUIRED`; human UI click succeeded.

### 2. Full Automated Suite & Build Checks
- `npm run build:native -- --force`: `di-drive-native.exe` (`185 KB`) & `DI-Dive.exe` (`48 KB`) compiled with `0` warnings.
- `node scripts/build-sea.js --verify`: **`DI Dive v0.8.0 SEA Verify — PASS`** (`Runtime deps: 0`, `Source paths: 24/24`, `Pkg manifests: 12/12`).
- `npm run sync:manifests -- --verify-signing-contract --json`: **`ok: true`** (`packageVersion: "0.8.0"`).
- `npm run test:unit`: **`2,370 / 2,370 PASS`** (`46` suites, `0` failures).
- Live `127.0.0.1:17420` Hub (`v0.8.0`): `npm run smoke:runtime` **`6 / 6 PASS`**; `npm run probe-mcp` **`8 / 8` stdio clients PASS** (`serverVersion: "0.8.0"`).

---

## What Is Not Solved & Why

1. **Uninstrumented custom GPU / canvas apps on the primary desktop (no CDP, no UIA patterns, no Win32 child HWND):**
   - Windows provides only one system mouse cursor per interactive desktop session. Because DI Dive now refuses to touch the physical mouse by default and keeps `TouchSafeWindowClasses` empty unless empirically proven safe, any target that lacks CDP, semantic UIA patterns, and classic Win32 child controls (for example, raw DirectX/OpenGL/canvas apps, or Chromium/Electron windows launched without a CDP port/extension on elements lacking UIA patterns) returns **`NO_BACKGROUND_PATH`** rather than hijacking the user's cursor.
   - Driving arbitrary pixel-only GUIs with a genuinely separate cursor requires running those apps inside a **Windows Child Session (PiP)**.
2. **Windows Child-Session PiP live activation requires one-time Administrator approval:**
   - The `ChildSessionPipForm` (`mstscax.dll` `ConnectToChildSession`) and `WTS*ChildSession*` APIs are implemented and verified present on this Windows 11 Pro host (`supported: true`, `hasMstscAx: true`), but `WTSIsChildSessionsEnabled` is currently `false` and enabling it requires one-time elevation (`ELEVATION_REQUIRED`). It was intentionally not auto-elevated.
   - **Hard OS limit:** Even when enabled, a Child Session cannot drive windows already open in the user's primary desktop session; agent-controlled apps must be launched inside the Child Session desktop. **Microsoft Agent Workspace (preview)** remains tracked as a future native OS alternative once GA APIs ship.
3. **Package registry SHA-256 checksums for `v0.8.0`:**
   - `packaging/winget/DigitalIntelligenceReview.DIDive.installer.yaml` and `packaging/homebrew/di-dive.rb` are updated to `0.8.0` with honest zero-hash placeholders (`0000...0000`) until a tagged `v0.8.0` GitHub Release builds `.exe`/`.dmg` binaries and `node scripts/sync-package-manifests.js --from-release v0.8.0` populates release checksums (no GitHub push or site deploy was performed in this local fix pass).
4. **Sensitive-window foreground pause on AI chat titles mentioning Stripe/billing (`Item 6` Finding):**
   - Intentionally left **unchanged** pending the owner's explicit decision below.

---

## Owner Decision Required (Item 6 — Sensitive Window Rule)

On 1–2 Jan 2027, DI Dive's `banking_payment:payment_checkout` rule (`src/security.js` line 107, `src/hub.js` lines 919–943) auto-paused automation because the foreground window was an AI chat window titled `"DIR Stripe billing activation and cutover — Claude"` (`processName: "claude"`), even though the tool call targeted a different window.

Per your instruction, **no rule was weakened or altered**. Please choose which option you want:

| Option | Behavior | Benefit | Risk |
| :--- | :--- | :--- | :--- |
| **Option A (Keep current strict rule)** | Keep checking the foreground window on every tool call for all processes and all sensitive keywords. | Zero risk of leaking or acting near any window whose title mentions banking, Stripe, billing, or checkout. | Continues pausing whenever an open Claude/Antigravity/VS Code chat title mentions Stripe/billing/checkout, even when targeting another window. |
| **Option B (Target-window scoping for non-capture background actions)** | Keep strict foreground checks for `desktop_screenshot`, `desktop_vision_locate`, `desktop_ocr_region`, and foreground actions; for explicit `hwnd`-targeted zero-focus-steal background actions (`PostMessage`/UIA/CDP) that do not read the foreground screen, evaluate the target window only. | Eliminates pauses caused by an unrelated foreground chat tab while driving another background window; keeps full protection on all screen captures and foreground work. | Low: background actions cannot see or touch the foreground window, though an operator looking at a real payment window while background automation runs elsewhere would not auto-pause that unrelated window. |
| **Option C (Process-aware distinction for payment-title keywords only)** | Always enforce password managers, Windows Security/UAC, crypto wallets, and all browser/payment apps unconditionally; for non-browser AI chat/IDE apps (`claude`, `Antigravity`, `Code`), do not trigger `payment_checkout` on title-only words like `"Stripe billing"`. | Eliminates false pauses in developer/AI chat windows discussing payment code while keeping 100% protection on real browsers, checkout pages, password managers, and UAC. | Medium: if a real payment form or sensitive billing data were pasted directly into a desktop AI chat window titled `"Stripe billing"`, title-only auto-pause would not fire for that chat window. |

*(Regardless of which option you pick, password managers, UAC/Windows Security, real browser banking/checkout tabs, and human-only resume remain strictly enforced — no agent can ever resume or disable safety guards.)*

---

## Modified & Added Files (`v0.8.0`)

- `native/windows/DiDriveNative.cs` — Real `GetCursorPos`/`GetLastInputInfo`/`WH_MOUSE_LL` measurement, Win32 `PostMessage` click/right/middle/double/drag/scroll/edit/key ladder, hardened `TryInvokeUiaAtPoint` & `TryScrollUiaAtPoint`, empty-by-default `TouchSafeWindowClasses` allow-list with auto-eviction, `CheckPointNotOccluded`, `WDA_EXCLUDEFROMCAPTURE` on all overlay/dock/HUD forms, `NotifyIcon` Windows safety notifications, and `ChildSessionPipForm` + `WTS*ChildSession*` RPCs.
- `src/cdp-direct.js` — New zero-dependency local Chromium/Electron CDP client (`Input.dispatchMouseEvent`, `mouseWheel`, `Input.insertText`, `Input.dispatchKeyEvent`, editability read-back).
- `src/child-session.js` — New Windows Child-Session PiP manager & documented OS limits.
- `src/chrome-federation.js` — Extended Tier B.1 CDP support to right/middle/double clicks, drag, scroll, type, hotkey, and editability inspection.
- `src/hub.js` — Default `no_physical_mouse` mode, measured cursor metadata around CDP, background scroll ladder, verified `desktop_smart_paste` editability + read-back, rich `pauseDetails` + Windows pause notifications, and strict human-only resume (`HUMAN_RESUME_REQUIRED`).
- `src/tools.js` — Added `hwnd`, `titleContains`, `title`, `processName`, `cdpPort`, `physicalMouse`, `focus`, and `child_session_*` safety actions (keeping exact `27` MCP tools).
- `ui/hud.html` & `ui/companion-app.html` — Pause banner displaying exact window title, process, and rule + human UI resume header (`X-DI-Dive-Human-UI: 1`).
- `test/harnesses/WinFormsHarness.cs`, `test/harnesses/WpfHarness.cs`, `test/real-windows-zero-cursor.test.js`, `test/v08-zero-cursor-and-safety-guards.test.js` — Real-window 57-action 0 px integration suite & regression tests.
- `package.json`, `installer/windows/di-dive-setup.iss`, `installer/windows/AppxManifest.xml`, `installer/macos/Info.plist`, `packaging/winget/*.yaml`, `packaging/homebrew/di-dive.rb`, `scripts/build-sea.js`, `README.md` — Bumped & synced to `v0.8.0`.

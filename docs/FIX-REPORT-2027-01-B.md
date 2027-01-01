# DI Dive 0.8.0 — Follow-Up Fix Report (2027-01-02, Batch B)

- **Repository:** `D:\workspace\di-dive`
- **Backup created before edits:** Git tag `backup-pre-v081-20270102` at commit `0a4b98f`
- **Host verified on:** Windows 11 Pro `10.0.26300`, Node.js `v24.17.0`, `.NET Framework 4.x csc.exe` (x64), `0` external runtime npm dependencies, `27` MCP `2025-11-25` tools
- **Live Hub Status:** Restarted on `127.0.0.1:17420` (`version: "0.8.0"`, `inputMode: "no_physical_mouse"`, `noPhysicalMouseDefault: true`, `paused: false`, `showPointerInRecordings: false`, `overlayExcludeFromCapture: true`, `smoke:runtime 6/6 PASS`, `probe-mcp 8/8 PASS`)

---

## Executive Scorecard (All 5 Brief Items)

| Brief Item | Verdict | What Changed & Live Real-Window Proof |
| :--- | :---: | :--- |
| **1. Stop DI Dive from switching itself off (call-scoped payment refusal; keep global stop for password managers / UAC / lock screen / kill switch; no mouse-move pause in `no_physical_mouse`; Double-Esc typing protection)** | **PASS** | Split `checkWindowSafety` (`src/security.js`) into `GLOBAL_PAUSE_SENSITIVE_CATEGORIES` (`password_manager`, `windows_security`) and `CALL_SCOPED_SENSITIVE_CATEGORIES` (`banking_payment`). Updated `_enforceSensitiveWindowGuard` (`src/hub.js`) and `CaptureRegionToBitmap` (`DiDriveNative.cs`) so a payment/banking title refuses **only that single call** (`SENSITIVE_WINDOW_BLOCKED`, `paused` remains `false`), keeps explicit safe-`hwnd` actions and strict `PrintWindow`-only safe captures working even while a payment window is in front, refuses all full-screen captures while any sensitive window is visible, and **never** clicks, types into, or captures payment/banking/password windows. Kept global stop + `HUMAN_RESUME_REQUIRED` for password managers, UAC/Windows Security, lock screen, and kill switch; blocked MCP agents from changing input rules or resuming (`HUMAN_CONTROL_REQUIRED` / `HUMAN_RESUME_REQUIRED`). Guarded `PauseOnHumanTakeover` & `safety_paused` so user mouse movement never pauses in `no_physical_mouse` mode. Replaced `GetAsyncKeyState` polling for Double-Esc with a `WH_KEYBOARD_LL` hook (`HumanKeyboardHookCallback` + `IsDoubleEscapeArmed`) ignoring injected keys, auto-repeat, modifiers, intervening keys, and idle typing in other apps. **Proven live on real Windows 11 WinForms payment/safe/1Password windows AND the live Claude Desktop window (`"DIR Stripe billing activation and cutover — Claude"`).** |
| **2. Antigravity / Electron background path (zero-CDP UIA wake-up + deep `FindAll` + optional Auto-CDP remote debugging)** | **PASS** | Root causes found empirically on real Antigravity (`HWND=67484`): (a) `HandleUiTree` defaulted `maxDepth=8` for non-browser Electron apps, missing Electron's DOM at depth `12–20`; (b) `TryInvokeUiaAtPoint` rejected inputs wider than `480 px` (composers are `560–1100 px`) and lacked `ControlType.Edit` / focusable `Document` `SetFocus()` support. Added `IsChromiumOrElectronWindow`, `WakeChromiumAccessibility` (`WM_GETOBJECT` `OBJID_CLIENT` + `UiaRootObjectId` + `AccessibleObjectFromWindow`), `AppendChromiumFindAllInteractive` (fast UIA `FindAll` for `Edit`/`Button`/`ComboBox`/`Document`), `uia_point_focus` (`SetFocus()` with `0 px` physical cursor movement), and automatic loopback `--remote-debugging-port` discovery (`src/cdp-direct.js`) + launch guide ([`docs/ELECTRON-REMOTE-DEBUGGING.md`](ELECTRON-REMOTE-DEBUGGING.md)). **Proven live:** Antigravity went from `0` buttons to **`146` Buttons + `5` Documents** (`252` buttons + `1` Edit on the Plugins search view); ChatGPT Desktop Electron (`Chrome_WidgetWin_1`, no CDP) exposed **`1` Edit + `165` Buttons**; Chromium (`Chrome_WidgetWin_1`, no CDP) `desktop_click(x, y)` focused a `604×73` `contenteditable` composer via `uia_point_focus` with **`0 px` cursor delta**. |
| **3. Fix false `PASTE_NOT_VERIFIED` failure on `desktop_smart_paste`** | **PASS** | Root cause: `InspectElementEditable` (`DiDriveNative.cs`) fell back to Win32 `WM_GETTEXT` on `Chrome_WidgetWin_*` / `Chrome_RenderWidgetHostHWND` (which always returns `""` or the window title), causing `_handleSmartPaste` (`src/hub.js`) to throw `PASTE_NOT_VERIFIED` even when the text arrived. Fixed `InspectElementEditable` to restrict `WM_GETTEXT` strictly to real Win32 text control classes (`Edit`, `RichEdit`, `Scintilla`, `ComboBox`), try UIA `ValuePattern` -> `TextPattern` -> `UiaDeepText`, and report `readable: false` / `readSource: "chromium_unreadable"` when a Chromium rich-text input exposes no readable text. `_handleSmartPaste` now returns honest **`{ ok: true, pasted: true, pasteVerified: false, verificationStatus: "unverified" }`** for unreadable Chromium inputs while still verifying via UIA/CDP when readable (`verificationStatus: "verified"`) and still throwing `PASTE_NOT_VERIFIED` when a readable Win32/UIA control genuinely proves text did not arrive. **Proven live on real Chromium `contenteditable` (`pasteVerified: true, verificationMethod: "ValuePattern", cursorDeltaPx: 0`) and unit-verified across unreadable/verified/missing cases.** |
| **4. Reliable targeted `Enter` via `desktop_hotkey` on Antigravity / Chromium** | **PASS** | Root cause: `SendKeyChord` (`DiDriveNative.cs`) sent `SendInput` with `wScan = 0` and `0 ms` gap between `KEYDOWN` and `KEYUP`, which Chromium/Electron/React/Monaco key handlers drop or treat as empty `event.code`. Updated `SendKeyChord` to populate real hardware scan codes via `MapVirtualKey(vk, 0)` (e.g., `0x1C` for `VK_RETURN`), apply `KEYEVENTF_EXTENDEDKEY` where required, and hold `24 ms` between `KEYDOWN` and `KEYUP`; updated `HandleHotkey` to verify foreground state (`foregroundVerified: true`, `scanCodesUsed: true`, `60 ms` settle after `focus: true`) and updated `cdpDispatchKey` to dispatch `rawKeyDown` + `char('\r')` + `keyUp` for `Enter`. **Proven live on real Chromium `Chrome_WidgetWin_1`: both standalone `desktop_hotkey(keys="Enter", focus=true)` and `desktop_smart_paste(submit=true)` reliably submitted the form (`SUBMITS=1`, DOM title confirmed, `0 px` cursor delta).** |
| **5. Human-only `"Show pointer in recordings"` switch** | **PASS** | Added human-only toggle `showPointerInRecordings` (default `false` -> `WDA_EXCLUDEFROMCAPTURE` active on `VisualOverlayForm` for clean screenshots). Switching `ON` via human UI (`POST /api/safety` with `X-DI-Dive-Human-UI: 1` and `humanInitiated: true`) switches `VisualOverlayForm` to `WDA_NONE` via `SetShowPointerInRecordings` while keeping `ConfirmHudForm` / `CompanionDockForm` protected. MCP agents and unverified HTTP callers are rejected with **`HUMAN_CONTROL_REQUIRED`**. Added toggle button to both `ui/hud.html` and `ui/companion-app.html`. **Proven live on Windows 11:** MCP agent toggle blocked (`HUMAN_CONTROL_REQUIRED`), OFF excluded overlay from PNG capture (`5,324` backdrop cyan pixels), ON made overlay visible in real capture (`6,142` cyan pixels, **`+818` live overlay pixels**, `pointerVisibleInRecording: true`), and restored cleanly to `OFF`. |

---

## Live Real-Window Proof Summary (`scripts/prove-v081-real-windows.js`)

Executed against the live DI Dive Hub (`http://127.0.0.1:17420`, compiled `di-drive-native.exe`, zero mocks) on Windows 11 Pro `10.0.26300`:

### Item 1 — Real Payment, Safe, Live Claude & 1Password Windows
- **Foreground `"Stripe Checkout — Payment Test"` (WinForms):**
  - Un-targeted `desktop_click` -> **REFUSED** (`[Sensitive Window Blocked]`, `hubPausedAfter: false`)
  - `desktop_type(hwnd=payment)` -> **REFUSED** (`[Sensitive Window Blocked]`, `hubPausedAfter: false`)
  - `desktop_screenshot(hwnd=payment)` -> **REFUSED** (`[Sensitive Window Blocked]`, `hubPausedAfter: false`)
  - Full-screen `desktop_screenshot({})` while payment window visible -> **REFUSED** (`[Sensitive Window Blocked]`, `hubPausedAfter: false`)
  - Explicit `desktop_click(hwnd=safeWin)` **while payment window was in front** -> **SUCCEEDED** (`mode: "uia_point_invoke"`, `cursorDeltaPx: 0`, `physicalMouseTouched: false`, `safeWindowClicks: 1`, `paymentWindowClicks: 0`, `paymentWindowText: ""`)
  - Explicit `desktop_screenshot(hwnd=safeWin)` **while payment window was in front** -> **SUCCEEDED** (`captureEngine: "gdi_printwindow"`, `380×210`, safe window only; strict `PrintWindow` rejects `BitBlt` fallback if `PrintWindow` fails while any sensitive window is visible)
- **Live Claude Desktop (`"DIR Stripe billing activation and cutover — Claude"`):**
  - `desktop_find_elements(hwnd=claudeHwnd)` -> **REFUSED** (`[Sensitive Window Blocked]`, `hubPausedAfter: false`)
- **Foreground `"1Password — Test Vault"` (WinForms):**
  - `desktop_click(hwnd=safeWin)` -> **GLOBAL PAUSE** (`[Sensitive Window Auto-Pause]`, `category: "password_manager"`, `ruleId: "1password"`, `passwordWindowClicks: 0`)
  - MCP agent `desktop_safety(action="resume")` -> **BLOCKED** (`HUMAN_RESUME_REQUIRED`)
  - Human UI `POST /api/safety` (`X-DI-Dive-Human-UI: 1`, `humanInitiated: true`) -> **RESUMED** (`paused: false`)

### Items 2, 3 & 4 — Real Antigravity, ChatGPT Electron & Chromium (`Chrome_WidgetWin_1`)
- **Real Antigravity (`HWND=67484`, no CDP):** `desktop_find_elements` found **`146` Buttons + `5` Documents** (`252` Buttons + `1` Edit when Plugins search box visible; up from `0`/`0`).
- **Real ChatGPT Desktop (`HWND=132428`, Electron `Chrome_WidgetWin_1`, no CDP):** `desktop_find_elements` found **`1` Edit + `165` Buttons**.
- **Real Chromium (`Chrome_WidgetWin_1`, no CDP):**
  - `desktop_find_elements` -> `editCount: 1` (`604×73` composer), `buttonCount: 5`.
  - `desktop_click(hwnd, x, y)` -> `ok: true`, `mode: "uia_point_focus"`, `cursorDeltaPx: 0`, `physicalMouseTouched: false`.
  - `desktop_smart_paste(text="DI-DIVE-V081-OK", submit=false)` -> `ok: true`, `pasted: true`, `pasteVerified: true`, `verificationStatus: "verified"`, `verificationMethod: "ValuePattern"`, `clipboardRestored: true`, `cursorDeltaPx: 0`.
  - `desktop_hotkey(hwnd, keys="Enter", focus=true)` -> `sent: true`, `mode: "sendinput_keyboard"`, `scanCodesUsed: true`, `foregroundVerified: true`, `cursorDeltaPx: 0`; DOM confirmed **`SUBMITS=1:DI-DIVE-V081-OK`**.
- **Real Chromium launched with `--remote-debugging-port=9239`:**
  - `desktop_click` + `desktop_smart_paste(text="AUTO-CDP-OK", submit=true)` -> `ok: true`, `pasteVerified: true`, `cursorDeltaPx: 0`; DOM confirmed **`SUBMITS=1:AUTO-CDP-OK`**.
  - Optional remote-debugging launch instructions for Antigravity (`9223`) and Claude Desktop (`9224`) documented in [`docs/ELECTRON-REMOTE-DEBUGGING.md`](ELECTRON-REMOTE-DEBUGGING.md).

### Item 5 — Human-Only Recording Visibility Switch
- MCP agent `desktop_safety(action="set_recording_visibility", showPointerInRecordings=true)` -> **BLOCKED** (`[HUMAN_CONTROL_REQUIRED]`).
- Default **OFF** (`WDA_EXCLUDEFROMCAPTURE`): `showPointerInRecordings: false`, `overlayExcludeFromCapture: true`, captured cyan pixels over backdrop = `5,324` (`0` overlay pixels).
- Human UI **ON** (`WDA_NONE`): `showPointerInRecordings: true`, `overlayExcludeFromCapture: false`, captured cyan pixels over same backdrop = `6,142` (**`+818` live overlay pixels**, `pointerVisibleInRecording: true`).
- Restored cleanly to **OFF** (`restoredOff: true`).

---

## Automated Verification Gates

- `npm run build:native -- --force`: Compiled `di-drive-native.exe` (`197 KB`) and `DI-Dive.exe` (`48 KB`) with `0` warnings/errors.
- `node scripts/build-sea.js --verify`: **PASS** (`Runtime deps: 0`, `Source paths: 24/24`, `Pkg manifests: 12/12`).
- `npm run sync:manifests -- --verify-signing-contract --json`: **`ok: true`**.
- `npm run test:unit`: **`2,378 / 2,378 PASS`** (`47` suites, including new `test/v081-followup-fixes.test.js`, `0` failures).
- `npm run probe-mcp`: **`8 / 8` stdio MCP clients PASS** (`0` failures).
- `npm run smoke:runtime`: **`6 / 6` live Hub checks PASS** (`ok: true`).

---

## Files Modified / Added

- `src/security.js` — Split `GLOBAL_PAUSE_SENSITIVE_CATEGORIES` vs `CALL_SCOPED_SENSITIVE_CATEGORIES` (`isGlobalPauseCategory`, `globalPause`, `enforcement`).
- `src/hub.js` — Call-scoped payment refusal without global pause; safe-`hwnd` & strict `PrintWindow`-only capture while payment windows are visible; full-screen capture refusal while any sensitive window is visible; `no_physical_mouse` takeover guard; auto-CDP discovery; honest `verificationStatus: "unverified"` in `_handleSmartPaste`; human-only `set_recording_visibility` and agent rule-change guard.
- `src/cdp-direct.js` — Loopback `--remote-debugging-port` auto-discovery (`extractDebugPortFromCmdline`, `discoverCdpPortForProcess`) and `char('\r')` Enter dispatch.
- `src/tools.js` — Exposed `set_recording_visibility`, `showPointerInRecordings`, `no_physical_mouse`, and `cdpPort` on `desktop_smart_paste`.
- `native/windows/DiDriveNative.cs` — `WH_KEYBOARD_LL` Double-Esc hardening (`IsDoubleEscapeArmed`, ignores normal typing/auto-repeat/injected keys/idle state); `no_physical_mouse` takeover guard; `strictWindowOnly` `PrintWindow` enforcement; Chromium/Electron UIA accessibility wake-up (`WM_GETOBJECT` + `AccessibleObjectFromWindow`) & fast `FindAll` (`AppendChromiumFindAllInteractive`); `uia_point_focus` (`SetFocus`) & larger edit bounds; Win32-only `WM_GETTEXT` in `InspectElementEditable`; scancode-backed `SendKeyChord` (`MapVirtualKey` + `24 ms` dwell); `VisualOverlayForm.SetShowPointerInRecordings` (`WDA_NONE` / `WDA_EXCLUDEFROMCAPTURE`).
- `ui/hud.html` & `ui/companion-app.html` — Added human-only `"Show Pointer in Recordings: OFF / ON"` toggle wired to `POST /api/safety` (`X-DI-Dive-Human-UI: 1`, `humanInitiated: true`).
- `docs/ELECTRON-REMOTE-DEBUGGING.md` — Documented loopback remote-debugging launch option for Antigravity & Claude Desktop.
- `test/v081-followup-fixes.test.js`, `test/v08-zero-cursor-and-safety-guards.test.js`, `test/thousand-audit-matrix.test.js`, `test/v07-single-hub-cdp-voice-benchmark.test.js`, `test/virtual-pointer-voice-context-1000.test.js`, `package.json`, `scripts/prove-v081-real-windows.js`, `README.md`.

---

## Known Limitations / Honest Notes

1. **Claude Desktop (`"DIR Stripe billing activation and cutover — Claude"`):** During live verification, the open Claude Desktop window had `"Stripe billing"` in its title, so DI Dive's safety guard intentionally refused inspecting it (`SENSITIVE_WINDOW_BLOCKED`, `paused: false`). When Claude Desktop displays a non-payment conversation title, the same `Chrome_WidgetWin_1` deep UIA + `FindAll` + `uia_point_focus` path (or optional `--remote-debugging-port=9224`) applies automatically.
2. **Chromium `contenteditable` editors with empty UIA2 value:** Some custom React/Lexical/Monaco editors do not expose text over Windows UIA2 `ValuePattern`/`TextPattern` when launched without `--remote-debugging-port`. In those cases `desktop_smart_paste` reports `ok: true, pasteVerified: false, verificationStatus: "unverified"` honestly instead of failing; launching with `--remote-debugging-port` enables exact `cdp_readback` verification.

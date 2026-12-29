# DI Dive — Native macOS Engine (`native/macos`)

Production Swift daemon (`DiDriveMac.swift`) implementing the exact same newline-delimited JSON-RPC 2.0 stdio wire protocol as `native/windows/DiDriveNative.cs`, supervised cross-platform by `src/native-bridge.js`.

## Architecture & Wire Protocol

- **Startup event:** `{"event":"ready","data":{"platform":"darwin","version":"0.1.0","pid":...,"virtualScreen":{...},"killSwitchHotkey":"Ctrl+Opt+Shift+P","permissions":{...}}}`
- **Runtime events:** `kill_switch` (`Ctrl+Opt+Shift+P` or double-`Esc` within 450 ms), `safety_paused` (physical mouse takeover `> 80 px`).
- **Transport:** UTF-8 newline-delimited JSON over stdin/stdout (zero external runtime npm or Swift package dependencies).
- **AppKit/RunLoop model:** `NSApplication.shared` (`.accessory` policy, no Dock icon) owns the main thread for `CGEventTap`, `NSPasteboard`, and floating `NSPanel` confirmations; stdin RPC dispatch runs on a dedicated serial background queue.

## Implemented RPC Methods

| Method | macOS Framework / Mechanism |
| --- | --- |
| `ping` | Process info, cursor location, active window, ref cache count, TCC permission summary |
| `safety` | `pause` / `resume` / `kill` / `status` + shared `safety-state.json` + global `CGEventTap` |
| `check_permissions` | `AXIsProcessTrustedWithOptions`, `CGPreflightScreenCaptureAccess` / `CGRequestScreenCaptureAccess`, `CGPreflightListenEventAccess` / `CGRequestListenEventAccess` |
| `open_tcc_settings` | `NSWorkspace.shared.open` deep-links (`Privacy_Accessibility`, `Privacy_ScreenCapture`, `Privacy_ListenEvent`) |
| `list_windows`, `get_active_window` | `CGWindowListCopyWindowInfo` + `NSRunningApplication` + display scale/DPI metadata |
| `focus_window` | `NSRunningApplication.activate` + `AXUIElement` raise/minimize/close/snap/center |
| `launch_app` | `NSWorkspace.shared.openApplication` / URL / `Process` / `/usr/bin/open` |
| `ui_tree`, `find_elements` | Iterative `AXUIElementCopyAttributeValue` traversal producing cached `u_1`, `u_2`… refs + empty-container deep text rollup |
| `invoke`, `set_value` | `AXUIElementPerformAction(kAXPressAction)` & `AXUIElementSetAttributeValue(kAXValueAttribute)` with coordinate/keystroke fallback |
| `select_file_dialog` | `AXUIElement` targeting open `NSOpenPanel` / `NSSavePanel` sheet (uses `Cmd+Shift+G` Go-to-Folder & `AXValueAttribute`) |
| `move`, `click`, `drag`, `scroll` | `CGEventPost(tap: .cghidEventTap)` with minimum-jerk cubic-Bezier motion and `> 80 px` physical takeover guard |
| `type_text`, `hotkey` | `CGEvent.keyboardSetUnicodeString` (chunked UTF-16 for Unicode/emoji/Bengali) + Carbon `kVK_*` key chords |
| `screenshot` | `ScreenCaptureKit` (`SCScreenshotManager.captureImage` on macOS 14+, single-frame `SCStream` fallback on macOS 13+) + 8x8 FNV-1a tile delta hashing + SoM overlay |
| `clipboard` | `NSPasteboard.general` `get` / `set` |
| `request_confirm` | Non-bypassable floating `NSPanel` verifying physical `CGEventSourceStateID.hidSystemState` and `eventSourceUnixProcessID == 0` |
| `ocr_region` | Local on-device `Vision` `VNRecognizeTextRequest` (accurate mode, zero cloud calls) |
| `capture_system_audio` | `ScreenCaptureKit` `SCStream` audio-only loopback (macOS 13+) resampled to 16 kHz mono PCM WAV |

## Prerequisites & TCC Permissions

Users running `di-drive-macos` on macOS 13+ (14+ recommended for `SCScreenshotManager`) should grant:

1. **Accessibility** — `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`
2. **Screen Recording** — `x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture`
3. **Input Monitoring** — `x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent`

No direct `TCC.db` access is ever attempted. Call `check_permissions` to inspect live status and `open_tcc_settings` to deep-link users directly to the appropriate System Settings pane.

## Build (macOS)

```bash
node native/macos/build.js
# Force clean rebuild:
node native/macos/build.js --force
```

`build.js` hashes `DiDriveMac.swift`, compiles a **Universal2** (`arm64` + `x86_64`) binary with `swiftc` + `lipo -create` into `native/macos/bin/di-drive-macos` (falling back to native host architecture if a cross-arch SDK slice is missing), and caches the source SHA-256 in `native/macos/bin/di-drive-macos.sha256`.

On Windows/Linux, `require('./native/macos/build')` is completely safe and never crashes at module load time; calling `ensureMacNativeBuilt()` directly throws a clear platform message.

## Signing & Notarization (Release CI)

```bash
codesign --force --options runtime --timestamp \
  --sign "Developer ID Application: <TEAM>" \
  native/macos/bin/di-drive-macos

# Package inside DI-Dive.app / DI-Dive-Universal.dmg, then:
xcrun notarytool submit DI-Dive-Universal.dmg --keychain-profile "AC_NOTARY" --wait
xcrun stapler staple DI-Dive-Universal.dmg
```

## Notes

- `CGWindowListCreateImage` is deliberately **not** used because it is deprecated/unavailable on macOS 15+ SDKs.
- `annotate` and `dock_companion` return structured `{ ok: true, supported: false, platform: "darwin" }` responses pending Stage II Tauri HUD integration.

# DI Dive — Click Accuracy & Clean Cursor Movement Fix Report (2027-01-02, Batch C)

- **Repository:** `D:\workspace\di-dive` (built directly on top of the uncommitted Batch B follow-up working tree; no commit, push, or release performed)
- **Host verified on:** Windows 11 Pro `10.0.26300`, Node.js `v24.17.0`, `.NET Framework 4.x csc.exe` (x64), `0` external runtime npm dependencies, `27` MCP `2025-11-25` tools
- **Compiled Native Engine:** `native/windows/bin/di-drive-native.exe` (`226 KB`, `0` warnings/errors) & `DI-Dive.exe` (`48 KB`)
- **Live Hub Status (`127.0.0.1:17420`):** Restarted cleanly on updated build (`nativePid: 21604`, `version: "0.8.0"`, `inputMode: "no_physical_mouse"`, `noPhysicalMouseDefault: true`, `showPointerInRecordings: false`, `overlayExcludeFromCapture: true`, `paused: false`, `toolCount: 27`, `smoke:runtime 6/6 PASS`, `probe-mcp 8/8 PASS`)

---

## Executive Scorecard (All 15 Requirements)

| Section & Item | Verdict | What Changed & Measured Evidence |
| :--- | :---: | :--- |
| **A.1 Live re-resolution before every click, drag, and paste-with-point** | **PASS** | Added `RefreshLiveEntryOrThrow` & `ResolveAndVerifyRefPoint` (`native/windows/DiDriveNative.cs`) called before every `ref`/`name` click, drag (`fromRef`/`toRef`), and `desktop_smart_paste`. Never trusts cached coordinates: follows moved elements (`hitTest.relocated: true`) and refuses gone/hidden/disabled elements (`TARGET_GONE`). **Proven live:** `MoverBtn` relocated `(+180, +90)` px after resolution was followed and clicked (`moverClicks: 1`, `0` stray clicks); hidden `VanishBtn` refused (`vanishClicks: 0`). |
| **A.2 `TryGetClickablePoint` with center fallback** | **PASS** | `ResolveAndVerifyRefPoint` tries `liveEl.TryGetClickablePoint` first (validated inside live `BoundingRectangle`), then center `(left + w/2, top + h/2)`. |
| **A.3 Runtime-ID descendant walk & `WindowFromPoint`/`GA_ROOT` hit-test** | **PASS** | Added `IsSameOrDescendant` (`RawViewWalker` + `ControlViewWalker` ancestor walk comparing `Automation.Compare` runtime IDs) and `HitTestPointAgainstTarget` checking `GetAncestor(WindowFromPoint(pt), GA_ROOT) == expectedRootHwnd`. |
| **A.4 `3 x 3` interior grid fallback & `TARGET_MISMATCH` refusal** | **PASS** | When `TryGetClickablePoint` and center fail hit-test, probes a `3 x 3` interior grid (`{0.25, 0.5, 0.75}`). If none pass, throws `[TARGET_MISMATCH]` naming the element role, name, and window found there and sends **0 input**. **Proven live:** all 4 fully covered `16 x 16` buttons (`T12`, `T13`, `T22`, `T23`) refused with `TARGET_MISMATCH` naming `"FullBlocker"` (`blockerClicks: 0`); partially covered `T35` landed cleanly (`T35: 1`, `partialBlockerClicks: 0`). |
| **A.5 `expect: {name, role, hwnd}` & read-only probe (`dryRun: true`)** | **PASS** | Added `VerifyRawPointExpectations` (enforced before both native AND Tier B.1 CDP clicks) and `HandleProbePoint` (`desktop_click({ dryRun: true })`, classified read-only `tier_a` in `src/security.js`, preserves `27`-tool contract, formats a `120 x 120` PNG crosshair crop via `src/mcp-protocol.js`). **Proven live:** mismatched `expect` refused (`T02: 0` clicks); `dryRun: true` returned `wouldClick: true`, `element: { role: "Button", name: "T02" }`, `window`, and `120 x 120` crosshair PNG with `0` clicks and `0 px` cursor motion. |
| **B.6 `captureId` returned by `desktop_screenshot` and accepted by click/drag/scroll/paste/move** | **PASS** | Added `CaptureRecord` ring cache (`MaxCaptureRecords = 8`) + `ResolveCapturePoint` + `resolve_capture_point` RPC in `DiDriveNative.cs` and wired `{ captureId, x, y }` through `src/hub.js` & `src/tools.js`. |
| **B.7 Refuse stale `captureId` on window move/resize or local pixel change** | **PASS** | `ResolveCapturePoint` checks `GetAccurateWindowRect` against capture-time bounds (`> 1 px` delta -> `CAPTURE_STALE`) and samples a live `25 x 25` RGB patch around the target point (`patchMad > 12.0` or `changedFrac > 18%` -> `CAPTURE_STALE`). **Proven live:** both `paint_change` (swatch color change) and `move_window` (`+45, +25` px) triggered `CAPTURE_STALE` with `0` clicks sent. |
| **B.8 `DWMWA_EXTENDED_FRAME_BOUNDS`, 100/125/150% + negative-origin mapping, exact post-`SendInput` `GetCursorPos`** | **PASS** | Added `GetAccurateWindowRect` (`DWMWA_EXTENDED_FRAME_BOUNDS = 9`, cropping `PrintWindow` bitmaps to exact DWM frame bounds to eliminate 7 px shadow drift). Added center-of-pixel mapping in both `DiDriveNative.cs` and `src/capture-coords.js`. Upgraded `MoveMouseAbsolute(..., exactVerify: true)` to verify `GetCursorPos` and correct any 1 px quantization error before pressing. **Proven live:** 150 random real `captureId` points (50 each at `100%`, `125%`, `150%`) achieved `maxErrPx = 0 px` (`100%`), `1 px` (`125%`), `1 px` (`150%`); unit suite verified 250 points across `100/125/150%` and negative-origin secondary monitors (`-1920, -180` and `-2560, -240`) all `<= 1 px`. |
| **C.9 Honest post-click verification with 5-signal evidence** | **PASS** | Added `CaptureClickVerificationBefore` & `EvaluateClickVerificationAfter` checking: (1) pattern state (`Toggle`/`Selection`/`ExpandCollapse`), (2) `FocusedElement` change, (3) value / Win32 control state change, (4) `InvokePattern.InvokedEvent` UIA listener, and (5) local `45 x 45` target pixel patch + whole-window pixel delta. Removed hard-coded `verified: true` on `TryWin32PostMessageClick` & `HandleInvoke`; never retries non-idempotent clicks. **Proven live:** clicking static `DeadPanel` (no handler, no change) returned `clicked: true, verified: false, verificationStatus: "unverified", verificationMethod: "none_detected"`. |
| **D.10 Remove breadcrumb trail completely** | **PASS** | Completely deleted `struct TrailPoint`, `_cursorTrail`, all trail update/clear code, and the dot drawing loop from `VisualOverlayForm` (`DiDriveNative.cs`). No setting enables a trail. Static test verifies zero occurrences of `_cursorTrail`, `TrailPoint`, or `brDot`. |
| **D.11 Straight-line minimum-jerk motion in `120–250 ms`** | **PASS** | Removed cubic-Bezier `arcOffset` and control points from BOTH `SmoothMoveTo` (physical) and `SmoothVirtualMoveTo` (virtual pointer `di-dive-vptr-1`). Both move along the exact straight line `start + (target - start) * s(t)` using quintic minimum-jerk `s(t) = 10t^3 - 15t^4 + 6t^5` in `120–250 ms`. |
| **D.12–D.13 Zero stale pixels, click-through overlay, verified in recording-visible mode** | **PASS** | Added `WndProc` `WM_NCHITTEST -> HTTRANSPARENT` override in `VisualOverlayForm` (100% click-through in both `WDA_EXCLUDEFROMCAPTURE` and `WDA_NONE` recording modes), expanded `ComputeCursorBounds` to cover normal & edge-flipped pill rects, and forced synchronous (`Invoke`) dirty-rect union repaints + clean invalidation on hide/clear. **Proven live via 60fps recording (`PointerRecorder.exe`):** `14/14` frames captured pointer, **`framesWithTrailDots = 0`**, **`maxPerpErrorPx = 0.38 px`**, **`endErrPx = 0 px`**, **`finalStaleAtStartPixels = 0`**. |
| **E.14 `find_elements(role="Edit")` returns editable `ComboBox` & `ValuePattern` `Document` inputs** | **PASS** | Added `IsEditableInputElement` and updated `AppendChromiumFindAllInteractive`, `ScanWindowUiTree`, and `HandleFindElements` so `role: "Edit"` also matches editable `ComboBox` (e.g., Antigravity `"Message input"`) and `Document` inputs with writable `ValuePattern`. **Proven live on real Electron (zero CDP):** `desktop_find_elements(role="Edit")` returned `ComboBox "Message input"` (`editableInput: true`), and `desktop_smart_paste` delivered `"Electron Verified Paste 2027"` into the Electron DOM with `0 px` physical cursor movement. |
| **E.15 Name the containing UIA ref in `NO_BACKGROUND_PATH` errors** | **PASS** | Added `FindContainingRefAtPoint` (matches cached ref by runtime ID or registers a fresh `u_N` ref on the spot) and included the exact ref + role + name in `[NO_BACKGROUND_PATH]` errors. **Proven live on real Electron (zero CDP):** right-click at coordinates returned `[NO_BACKGROUND_PATH]` naming `ref="u_1"`. |

---

## Real-Windows Acceptance Test Numbers (`npm run test:real-click-accuracy`)

Executed live against compiled `di-drive-native.exe` (`226 KB`, zero mocks) on Windows 11 Pro `10.0.26300`:

1. **100-Target (`16 x 16`) Real WinForms Fixture (`ClickAccuracyFixture.exe`):**
   - Uncovered `16 x 16` buttons clicked cleanly: **`29 / 29`** (`27` via `ref`, `1` partially covered `T35` via `ref`, `1` downscaled `150%` `captureId` click on `T03`)
   - **Wrong-target clicks across all 100 buttons:** **`0`**
   - **Covered targets refused (`T12`, `T13`, `T22`, `T23`):** **`4 / 4`** (`TARGET_MISMATCH` naming `FullBlocker`; **`blockerClicks = 0`**, **`partialBlockerClicks = 0`**)
   - **Wrong `expect` refused on `T02`:** `TARGET_MISMATCH` (`T02` clicks = `0`)
   - **Read-only `dryRun: true` crosshair probe on `T02`:** `wouldClick: true`, `clicked: false`, `120 x 120` PNG returned (`T02` clicks = `0`)
   - **Dead no-op panel (`DeadPanel`):** `clicked: true`, `verified: false`, `verificationStatus: "unverified"`, `verificationMethod: "none_detected"`
   - **Real mid-test occlusion event observed & verified:** Before `TopMost` fixture isolation was enabled, Antigravity IDE (`hwnd=67484`) briefly came in front of `T89`; the pre-click hit-test immediately caught it across all 9 grid points and refused with `[TARGET_MISMATCH] [TARGET_OCCLUDED] ... Found Document "" in window "Digital Intelligence Revi..." (hwnd=67484). No input sent.`
2. **Moving & Vanishing Targets:**
   - `MoverBtn` relocated `(+180, +90)` px after resolution: followed automatically (`hitTest.relocated: true`, `moverClicks: 1`, `0` clicks at old location)
   - `VanishBtn` hidden after resolution: refused (`TARGET_GONE`, `vanishClicks: 0`)
3. **`captureId` Accuracy (`DWMWA_EXTENDED_FRAME_BOUNDS`) & Staleness Refusal:**
   - **`100%` (`scaleX = 1.000`):** `50 / 50` random points -> **`maxErrPx = 0`**
   - **`125%` (`scaleX = 1.249`):** `50 / 50` random points -> **`maxErrPx = 1`**
   - **`150%` (`scaleX = 1.500`):** `50 / 50` random points -> **`maxErrPx = 1`**
   - Local pixel change (`SwatchPanel` recolored): **`CAPTURE_STALE` refused**
   - Window moved (`+45, +25` px): **`CAPTURE_STALE` refused** (`T04` clicks = `0`)
4. **Real Electron App (zero CDP, `electron.exe`, ARIA `role="combobox" aria-label="Message input"`):**
   - `desktop_find_elements({ hwnd, role: "Edit" })` -> found **`ComboBox "Message input"`** (`editableInput: true`)
   - `desktop_smart_paste({ hwnd, ref, text: "Electron Verified Paste 2027" })` -> DOM confirmed **`"Electron Verified Paste 2027"`** (`cursorDeltaPx: 0`, `physicalMouseTouched: false`)
   - Coordinate right-click without CDP -> refused **`NO_BACKGROUND_PATH`** naming **`ref="u_1"`**
5. **Real 60fps Pointer Recording (`PointerRecorder.exe`, recording-visible mode `showPointerInRecordings: true`, restored `false` after test):**
   - Recorded frames with pointer visible: **`14 / 14`**
   - **Frames with any breadcrumb dots / tail:** **`0`**
   - **Max perpendicular deviation from straight line:** **`0.38 px`** (zero Bezier arc)
   - **Measured end landing error:** **`0 px`**
   - **Stale bright pixels remaining at start coordinate:** **`0`**
6. **Zero-Physical-Cursor Invariant Across Entire Acceptance Suite:**
   - Checked actions: **`35 / 35`**, **`maxCursorDeltaPx = 0`**, **`nonZeroCursorEvents = 0`**

---

## Full Regression & Runtime Verification Gates

- `npm run build:native -- --force`: `di-drive-native.exe` (`226 KB`) & `DI-Dive.exe` (`48 KB`) — **PASS (`0` warnings/errors)**
- `npm run test:unit` (all 29 test files incl. new `test/v082-click-accuracy-and-cursor.test.js`): **`2,388 / 2,388 PASS`** (`47` suites, `0` failures)
- `npm run test:real-click-accuracy`: **PASS (`0` failures, `0` wrong clicks, `0` trail dots, `0 px` cursor movement)**
- `npm run test:real-zero-cursor` (observed note): Stopped cleanly at line 507 with `[Sensitive Window Blocked]` (`errorCode: "SENSITIVE_WINDOW_BLOCKED"`, `globalPause: false`) because the live desktop currently has `"DIR Stripe billing activation and cutover — Claude"` visible and line 507 calls an un-targeted `desktop_screenshot({ region })` without an explicit safe `hwnd`. This confirms Batch B's sensitive-window capture guard remains 100% intact and unweakened.
- `node scripts/build-sea.js --verify`: **PASS** (`Runtime deps: 0`, `Source paths: 25/25`, `Pkg manifests: 12/12`)
- `npm run sync:manifests -- --verify-signing-contract --json`: **`ok: true`**
- Live Hub (`http://127.0.0.1:17420`): `npm run smoke:runtime` **`6 / 6 PASS`**; `npm run probe-mcp` **`8 / 8` stdio MCP clients PASS** (`serverVersion: "0.8.0"`, `toolCount: 27`).

---

## Plain Limitations (Fail-Closed Boundaries)

1. **Apps with no accessibility tree (raw GPU canvases, DirectX/OpenGL/Vulkan games, custom owner-drawn surfaces with no UIA children and no CDP):**
   - Pre-click `expect: { name, role }` cannot verify individual painted widgets inside an opaque canvas, so mismatched `expect` calls refuse with **`TARGET_MISMATCH`** rather than guessing.
   - In default `no_physical_mouse` mode, raw coordinate clicks on such surfaces cannot use CDP, UIA patterns, or Win32 child `PostMessage`, so they fail closed with **`NO_BACKGROUND_PATH`** (and `0 px` physical cursor movement).
2. **Multi-monitor physical DPI scaling test coverage:**
   - This workstation currently has a single active physical display (`96 DPI`, `100%`). Live `desktop_screenshot` `captureId` accuracy was proven end-to-end on real Windows at `100%`, `125%`, and `150%` image scale factors (`maxErrPx <= 1`), while negative-origin secondary monitor and multi-DPI `SendInput` quantization (`-1920, -180` and `-2560, -240`) were proven deterministically in `test/v082-click-accuracy-and-cursor.test.js` (`250` points, `<= 1 px`, and exact `0 px` after `MoveMouseAbsolute` post-`GetCursorPos` correction loop).
3. **Unverified clicks on silent UI controls:**
   - When an app reacts asynchronously off-screen (e.g., network trigger with no UIA event, focus change, value change, or local/window pixel delta within ~65 ms), DI Dive reports `verified: false, verificationStatus: "unverified", verificationMethod: "none_detected"` honestly and does **not** automatically repeat the click.

---

## Files Modified / Added (Batch C — Uncommitted on Top of Batch B)

- `native/windows/DiDriveNative.cs` — Removed `_cursorTrail` / `TrailPoint` / Bezier curves completely; straight-line minimum-jerk `SmoothMoveTo` & `SmoothVirtualMoveTo` (`120–250 ms`); `WM_NCHITTEST -> HTTRANSPARENT` click-through overlay & exact dirty-rect invalidation; `GetAccurateWindowRect` (`DWMWA_EXTENDED_FRAME_BOUNDS`) with aligned `PrintWindow` cropping; `CaptureRecord` cache + `ResolveCapturePoint` (`CAPTURE_STALE` on window move/resize or `25 x 25` pixel delta); `MoveMouseAbsolute` exact post-`GetCursorPos` 1 px correction; `RefreshLiveEntryOrThrow` + `ResolveAndVerifyRefPoint` (`TryGetClickablePoint` -> center -> `3 x 3` grid + `WindowFromPoint`/`GA_ROOT` + runtime-ID walk -> `TARGET_MISMATCH`); `VerifyRawPointExpectations` (`expect`); `HandleProbePoint` (`dryRun: true` crosshair crop); 5-signal honest `EvaluateClickVerificationAfter` (`InvokePattern.InvokedEvent`, pattern state, focus, value, local/window pixel hashes); `IsEditableInputElement` (`role="Edit"` includes editable `ComboBox` & `ValuePattern` `Document`); `FindContainingRefAtPoint` on `NO_BACKGROUND_PATH`; faster `ScanWindowUiTree` for dense 100+ control windows.
- `src/capture-coords.js` — New zero-dep coordinate, DPI, multi-monitor, and straight-line minimum-jerk math module.
- `src/hub.js` — Wired `dryRun: true` -> `probe_point`, `captureId` resolution across click/move/drag/scroll/smart_paste, pre-CDP `expect` enforcement, live ref hit-test propagation, and `CAPTURE_STALE`/`TARGET_MISMATCH`/`TARGET_GONE` error codes.
- `src/tools.js` — Added `captureId`, `expect`, `dryRun` schemas while preserving exact `27` tools; updated descriptions to straight-line minimum-jerk motion.
- `src/security.js` — Classified `desktop_click({ dryRun: true })` as read-only (`isWriteTool: false`, `tier_a`); zero weakening of any safety rule.
- `src/mcp-protocol.js` — Formatted `desktop_click({ dryRun: true })` crosshair PNG crop as MCP image content block + JSON metadata.
- `scripts/build-sea.js`, `package.json`, `AGENTS.md`, `README.md` — Registered `src/capture-coords.js` & `test:v082`/`test:real-click-accuracy`; updated cursor/trail documentation.
- `test/v082-click-accuracy-and-cursor.test.js`, `test/real-windows-click-accuracy.test.js`, `test/harnesses/ClickAccuracyFixture.cs`, `test/harnesses/PointerRecorder.cs` — Full unit & real-Windows acceptance suites.

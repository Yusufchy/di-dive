# DI Dive: click accuracy and cursor movement (owner requirement, 2 January 2027)

## What the owner wants

1. A click must land on the intended control. Before clicking, DI Dive checks what is at that point and clicks only when it is sure. No guessing, no repeated misses.
2. The cursor must move cleanly, with no tail behind it, and stop exactly on the target.

Read "100% sure" as: **verify first, and refuse when the target cannot be verified.** A refused click with a clear reason is correct. A click on the wrong control is the failure to eliminate.

## Evidence from real use (Claude Code driving Antigravity with DI Dive, 1 to 2 January 2027)

- The owner watched clicks miss their target and saw a trail behind the moving pointer.
- The session relied on screenshots (126 screenshot calls, 44 click calls). Screenshots come back downscaled with `originX` and `scaleX`, so the caller converts coordinates by hand before every click.
- `desktop_find_elements(role="Edit")` returned 0 five times on Antigravity. Its chat input is exposed as `ComboBox "Message input"`.
- Coordinate clicks on `Chrome_WidgetWin_1` ended in `NO_BACKGROUND_PATH`. The same input worked through its UIA ref.
- A `uia_point_invoke` click returned `clicked: true, verified: false` (`InvokeDispatchedUnverified`), so the caller could not know whether it worked.

## What the code does now (read on 2 January 2027, working tree with the uncommitted follow-up; re-check line numbers)

All in `native/windows/DiDriveNative.cs`.

- **The tail is intentional code.** The overlay draws "breadcrumb dots" from `_cursorTrail` (up to 6 dots, one every 22 px, kept 340 ms), near line 1346.
- `SmoothMoveTo` (near line 6690) moves on a curved Bezier path, bending up to 26 px away from the straight line.
- `ResolveCoordinates` clicks the centre of `BoundingRectangle`. It checks offscreen and enabled, but not which element is actually at that point.
- Raw `x, y` clicks check window occlusion only when `hwnd` or a title is passed. Pointer position and foreground are verified; the element under the point is not.

## Required changes

**A. Verify before every click, drag and paste-with-point**

1. Resolve the element again immediately before input. Never act on cached bounds. If it moved, use the new place; if it is gone, refuse.
2. Choose the point with `TryGetClickablePoint`, falling back to the centre.
3. Hit-test that point: `AutomationElement.FromPoint` must return the target or one of its descendants (compare runtime ids while walking up), and `GetAncestor(WindowFromPoint(pt), GA_ROOT)` must be the target window.
4. If the hit test fails, try other points inside the rectangle (a 3 x 3 grid). If none pass, return `TARGET_MISMATCH` with the name, role and window found there. Send no input.
5. For raw coordinates, accept `expect: {name, role, hwnd}` and enforce it. Add a read-only probe (`dryRun: true` on click, or `desktop_probe_point`) that returns the element and window at the point plus a small crop with a crosshair.

**B. No more hand-converted coordinates**

6. `desktop_screenshot` returns a `captureId`. Click, drag, scroll and paste accept `{captureId, x, y}` in image pixels and DI Dive converts them.
7. Refuse a stale capture: window moved or resized, or the pixels around the point changed.
8. Use `DWMWA_EXTENDED_FRAME_BOUNDS` for window rectangles. Test at 100, 125 and 150 % scaling and with a second monitor at a negative origin. After `SendInput`, `GetCursorPos` must equal the target exactly; correct a 1 px rounding error before pressing.

**C. Report the truth after the click**

9. Return `verified` with the evidence (pattern state, focus, value, UIA event, or pixel change at the target). When nothing changed, say so. Never repeat a non-idempotent click automatically.

**D. Cursor movement**

10. Remove the breadcrumb trail completely (drawing and buffer). No setting that turns it on by default.
11. Move in a straight line (no arc), with the minimum-jerk speed profile, in about 120 to 250 ms.
12. Leave no stale pixels: invalidate both the old and the new overlay rectangle. The overlay must stay click-through and invisible to hit-testing.
13. Check the virtual pointer and the recording-visible mode too, not only the physical pointer.

**E. Chromium and Electron**

14. `find_elements` with `role: "Edit"` also returns editable `ComboBox` and document inputs that support `ValuePattern`.
15. When a coordinate path is unavailable, name the ref that contains the point in the error.

## Acceptance tests (real Windows, not mocks)

- A fixture window with 100 small targets (16 x 16), including overlapping and moving ones: zero wrong-target clicks; covered targets are refused.
- A target that moves after it was resolved: the click follows it or is refused.
- 50 random `captureId` points: landing error at most 1 px at each scaling factor.
- A real Electron app: find the chat input, focus it and paste, with the physical mouse untouched.
- A screen recording of pointer moves: no dots or tail in any frame; the end position is exact.
- All existing tests still pass.

## Limits

- Do not weaken safety: sensitive-window refusal, human-takeover guard, kill switch, no silent fallback to the physical mouse.
- Build on the uncommitted follow-up files already in the tree; do not revert them.
- No commit, push or release without the owner's approval.
- Write `docs/FIX-REPORT-2027-01-C.md` with real test numbers. Where something cannot be verified (canvas, games, apps with no accessibility tree), say so plainly and fail closed.
- Update the pointer-trail lines in `AGENTS.md` and any README text this changes.

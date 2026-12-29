# DI Dive — Voice Root-Cause Audit (2026-12-29, `2026-12-29-carbon-v3`)

## Executive Summary

A second-pass Principal-level audit (`2026-12-29-carbon-v3`) traced the owner's **actual live 05:05 AM voice attempt** (`correlationId: "nv_my7vwv6z_qdt0xd"`, total duration **`69,230 ms`** before user pressed `Stop`) alongside 8 saved real user `.webm` voice recordings in `%USERPROFILE%\.di-drive\voice\` and the live transcript of `DI Dive Desktop Assistant` (`e606ee63-abcf-4c75-9bd1-897aa73aafee`).

The earlier `master-v2` patch fixed regexes and rejected Faster Whisper hallucinations *after* running Whisper, **but still suffered a 69-second end-to-end freeze** on real Bengali voice. `carbon-v3` eliminates all four latency/hang bottlenecks and restores visible human-like cursor motion.

---

## Millisecond Forensics of the Owner's Live 05:05 AM Failure (`nv_my7vwv6z_qdt0xd`)

| Timestamp (UTC) | Elapsed | Event | What Actually Failed |
| --- | ---: | --- | --- |
| `23:04:34.285Z` | `0 ms` | `MIC_ACTIVATION_REQUESTED` | Owner clicked `Speak` and began talking immediately. |
| `23:04:48.333Z` | **`+14,049 ms`** | `MIC_DEVICE_SELECTED` / `AUDIO_CAPTURE_STARTED` | Cold `python.exe` spawn importing `scipy.signal.resample_poly` (`5.08 s` warm / `10+ s` cold) + `faster_whisper.vad` + sequential device probing **kept the microphone CLOSED for the first 14.05 seconds**, losing the owner's opening words and capturing only the tail fragment `"আপনি আমার কম্পিউটার ওপেন করে"`. |
| `23:04:55.567Z` | `+21,283 ms` | `TRANSCRIPTION_STARTED` | `1.5 s` short-phrase VAD cutoff truncated the sentence mid-thought. |
| `23:05:16.248Z` | **`+41,963 ms`** | `COMMAND_DISPATCHED` (`antigravity_audio`) | Backend wasted **`20,681 ms`** running `faster-whisper-small` on CPU (which fails 100% of real Bengali audio) before falling back to Antigravity! Meanwhile HUD displayed a stuck red **`🎙 Wait`** button (`8.0s`, `-75 dB`). |
| `23:05:33.023Z` | `+58,738 ms` | `TRANSCRIPT_NORMALIZED` | Antigravity Turn #1 finished transcribing `"আপনি আমার কম্পিউটার ওপেন করে"`, then spawned Turn #2. |
| `23:05:36Z` → `23:05:43.514Z` | **`+69,230 ms`** | `TASK_FAILED` (user clicked `Stop`) | Antigravity actually wrote `PLANNER_RESPONSE` (`status: "DONE"`) at `23:05:36Z`, **but `transcript.jsonl` writes its final line WITHOUT a trailing `\n`**, so `carry = parts.pop()` in `src/antigravity-host.js` trapped the final JSON response inside `carry` indefinitely! |

---

## All Confirmed Root Causes & `carbon-v3` Fixes

### RC-1 (Critical — P0): 14.05-Second Cold Python + `scipy` Import Freeze Before Mic Opens
- **Cause:** Every click on `Speak` spawned a new `python.exe` importing `scipy.signal.resample_poly` (`5.08 s` import time alone) + `faster_whisper.vad` (`0.95 s`) + sequential Realtek probes before opening `sd.RawInputStream`.
- **Fix (`native/voice-engine.py`, `src/voice-engine.js`, `src/hub.js`):**
  - Removed `scipy` completely; implemented `_resample_f32()` in pure `numpy` (`< 0.1 ms` per frame).
  - Added a persistent hot `capture_worker` daemon pre-warmed at `hub.start()` (`captureWorkerWarm: true`; mic stays **CLOSED** while idle for privacy).
  - Opens `sd.RawInputStream` and emits `listening` immediately (`755 ms` first open vs `14,049 ms` — **18.6× faster**; `GET /api/voice/devices` dropped from `599 ms` to **`17 ms`**), with live 300ms zero-signal hot-swap if the default mic yields 0 PCM, `800 ms` pre-roll, and `2.1–2.8 s` Bengali pause tolerance.

### RC-2 (Critical — P0): `antigravity-host.js` No-Trailing-Newline EOF Hang on `transcript.jsonl`
- **Cause:** `waitForTranscriptReply()` did `const parts = chunkStr.split('\n'); carry = parts.pop() || '';` and waited for `child.on('close')` before starting to poll. Because `transcript.jsonl` does not append `\n` after its final JSON line, `carry` swallowed complete `PLANNER_RESPONSE` (`DONE`) lines.
- **Fix (`src/antigravity-host.js`):** Parses `carry.trim()` immediately when it forms a complete `{...}` JSON object, and runs `waitForTranscriptReply()` concurrently with `spawn(language_server)` so progress chunks and final replies resolve within `90 ms` of disk flush.

### RC-3 (Critical — P0): Wrong Default Voice Path When Cloud WebSocket STT Is Quota-Blocked + 20.7s CPU Whisper Waste
- **Cause:** `GEMINI_API_KEY` is blocked by an HTTP `429` monthly spending cap (`WS 1011`) and `OPENAI_API_KEY` is unset, yet fresh hub boots assumed Gemini was available and routed `Voice: Smart` into `/api/voice/native/command` (no live partials + 20.7s failed CPU Whisper + 2 Antigravity turns), whereas Chrome's built-in streaming `webkitSpeechRecognition` (`bn-BD` / `en-US`) on this PC transcribes full natural Bengali sentences live in `< 400 ms`.
- **Fix (`src/hub.js`, `src/agent-runner.js`, `ui/hud.html`):**
  - `_bootWarmupAndQuotaCheck()` probes Gemini quota non-blockingly at server boot (`quotaBlockedAtBoot: true`, `realtimeCloudSttAvailable: false` within `~300 ms`).
  - `Voice: Smart Live` (`ui/hud.html`) uses native WASAPI WebSocket streaming when `realtimeCloudSttAvailable` is true, and otherwise uses **Chrome Live Streaming SpeechRecognition (`bn-BD`/`en-US`) with a parallel `MediaRecorder` HD-Audio safety backup** (if Browser STT ever yields empty text when real speech energy was measured, the recorded `audio/webm` blob automatically dispatches to `/api/voice/command`).
  - Default `DI_DIVE_LOCAL_WHISPER_MODE=smart` skips the guaranteed-failing 20.7s CPU `faster-whisper-small` pass on `auto`/`bn` when Antigravity is online, while keeping `_check_transcript_quality()` active for `en` and offline fallback.
  - Eliminated the stuck red **`🎙 Wait`** button (`is-listening` now reflects `state.listening` only; shows `Interrupt` while busy for 1-click barge-in).

### RC-4 (High — P0): Invisible Mouse Actions & 16px Hair-Trigger Mouse Takeover Latching Kill Switch OFF
- **Cause:**
  1. `DiDriveNative.cs` `MovePointerForVisibleRef()` checked `GetForegroundWindow() == entry.Hwnd` and returned `false` without moving the mouse whenever invoked from the DI Dive HUD window!
  2. Deterministic app launches/focuses (`open_calculator`, `open_notepad_and_type`) never glided the `DI Dive` cursor to the target window.
  3. `DiDriveNative.cs` line 1672 checked `if (dev > 16.0) TriggerKillSwitch("human_mouse_takeover");` — a 17px desk vibration permanently latched the Hard Kill Switch OFF (contradicting the `>80px` contract).
- **Fix (`native/windows/DiDriveNative.cs` -> rebuilt `58 KB` `di-drive-native.exe`, `src/agent-runner.js`):**
  - `MovePointerForVisibleRef()` now brings `entry.Hwnd` foreground first, refreshes `BoundingRectangle`, and glides the `DI Dive` AI reticle cursor (`260 ms` minimum-jerk cubic Bezier).
  - Deterministic window/app actions smoothly glide the cursor onto the target window (`cursorBefore: {1415, 722} -> cursorAfter: {960, 232}` verified live on Calculator!).
  - Takeover threshold aligned to **`80.0 px`** and calls `PauseOnHumanTakeover()` (amber pause) instead of latching permanent Kill Switch OFF.

### RC-5 (High — P0/P1): Bengali Parser Gaps, Provider Health Classification, & Cancel Cooldown Bug
- Fixed self-correction precedence (`"Gmail খুলবেন না, Calculator খুলুন।"` -> `open_calculator`), blocked WhatsApp search hijacking into Google `web_search`, added all 6 mandatory Bengali acceptance phrases, excluded user cancellations from provider failure cooldowns, and added 15s `commandId` deduplication + 18-event correlation tracing (`GET /api/voice/diagnostics`).

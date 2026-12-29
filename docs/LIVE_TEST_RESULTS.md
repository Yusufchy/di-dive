# DI Dive — Test & Live Verification Results (`2026-12-29-carbon-v3`)

All tests are strictly categorized. Automated unit, HTTP-injected desktop, and recorded-audio tests are **never** misrepresented as live human microphone tests.

## Summary Matrix

| Category | Passed | Failed | Pending | Notes |
| --- | ---: | ---: | ---: | --- |
| Unit & Regression (`npm run test:unit`, 10 files) | **100** | **0** | 0 | `11.34 s` total (down from `24.41 s`). Includes 12 `carbon-v3` tests in `test/voice-master-repair.test.js`, 100 command/FS checks in `test/voice-audit.test.js`, session continuity, streaming STT, Gmail draft safety, security red-team. |
| Native C# Build & Python Compile | **2** | **0** | 0 | `di-drive-native.exe` (`58 KB`) + `py_compile native/voice-engine.py`. |
| Live Windows Daemon & MCP E2E (`npm run test:e2e`) | **11** | **0** | 0 | Real Win64 daemon, live UIA tree, 2x delta screenshots, click-through overlay, safety pause/resume, clipboard, Chrome federation, stdio MCP 22-tool server, `doctor`. |
| Live `:17420` `carbon-v3` Desktop + Real Recorded Bengali Audio (`verify_live_hub.js`) | **10** | **0** | 0 | Includes **real recorded human Bengali audio clip** (`cmd_1798371043550_eab0.wav` -> `"হ্যাঁ, আপনি শুনতেছেন?"`, `ok: true`), visible cursor movement (`1415,722 -> 960,232`), boot quota detection, warm `17 ms` device query, open Chrome HUD auto-reload. |
| Guarded Whisper Hallucination Rejection (`task-773`) | **2** | **0** | 0 | Both `auto` and `bn` hallucination modes rejected (`lowQuality: true, transcript: ""`). |
| **Live Human Microphone Acceptance in Reloaded HUD (Section 31)** | **0** | **0** | **6 Pending** | Reloaded HUD (`Voice: Smart Live`) is live on screen and ready for the owner's direct spoken test. |
| **Total Executed Automated / Recorded-Audio Checks** | **125** | **0** | **6 Pending (Human Mic)** | `0` failures across all executed suites. |

## Live `:17420` `carbon-v3` Verification (`PID 7036`)

| Test | Type | Time | Outcome |
| --- | --- | ---: | --- |
| `GET /health` (`rev=2026-12-29-carbon-v3`, `quotaBlockedAtBoot=true`, `realtimeCloudSttAvailable=false`, `captureWorkerWarm=true`) | Live Hub | 424 ms | PASS |
| `GET /api/voice/devices` via warm `capture_worker` | Live Hardware | **17 ms** | PASS (`2` WASAPI inputs; down from `599 ms`) |
| Auto-reload open Chrome `127.0.0.1:17420/hud` window via `:17380` | Live Browser | < 50 ms | PASS (`reloadedHudTabs: 1`) |
| `আমার কথা শুনতে পাচ্ছেন?` (`hearing_check`) | Live HTTP | 319 ms | PASS |
| Duplicate `commandId` (`v3_hc_1`) suppressed | Live HTTP | 14 ms | PASS (`duplicate: true`) |
| `ক্যালকুলেটর ওপেন করেন।` + **visible mouse cursor glide** | Live Desktop | **786 ms** | PASS (`cursor: 1415,722 -> 960,232`) |
| `Gmail খুলবেন না, Calculator খুলুন।` (self-correction) | Live Desktop | 544 ms | PASS (`open_calculator`) |
| Temp `%TEMP%\di-dive-v3fs-*` CRUD + cleanup | Live FS | 51 ms | PASS |
| **Real recorded Bengali audio clip (`cmd_1798371043550_eab0.wav`) -> `POST /api/voice/command`** | **Recorded Human Audio E2E** | **33,060 ms** | **PASS** (`transcript: "হ্যাঁ, আপনি শুনতেছেন?"`, `ok: true`, zero CPU Whisper 21s waste, zero 69s `transcript.jsonl` hang!) |
| `এখন কাজ বন্ধ করেন।` -> blocks next command -> resumed ON | Live Safety | 117 ms | PASS (`resumedOn: true`) |

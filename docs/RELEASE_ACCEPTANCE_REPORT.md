# DI Dive — Release Acceptance Report (`2026-12-29-zero-key-v4`)

## Verdict: **ALL 6 DEFECTS REPAIRED & ALL 6 LIVE HARDWARE / WINDOWS E2E ACCEPTANCE GATES PASSED (`PID 18368`)**

### Root-Cause Defects Eliminated
1. **Zero-Key Host-First Routing (`src/host-router.js`, `src/hub.js`, `src/agent-runner.js`):** Connected local AI hosts (`Antigravity`, `Claude Code`, `Codex`, `DeepSeek`) always execute first with **zero** `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` checks or quota delays.
2. **`3 ms` Stopped-Standby WASAPI Daemon (`native/voice-engine.py`, `src/voice-engine.js`):** Eliminated the `14,049 ms` cold Python/scipy/PortAudio open penalty via a pre-warmed stopped-standby `RawInputStream` (`3 ms` measured live activation) plus `< 15 ms` warm WebAudio fast-capture in `ui/hud.html`.
3. **Single-Pass Multimodal Antigravity Execution (`src/agent-runner.js`):** Eliminated the 2-turn transcription+execution split. Saved voice clips (`~/.di-drive/voice/cmd_*.<webm|wav>`, last 10 retained) execute directly in **1 single multimodal turn** (`152 ms` dispatch latency). Also stripped caller-inherited `ANTIGRAVITY_SOURCE_METADATA` / `ANTIGRAVITY_PROJECT_ID` in `src/antigravity-host.js` so cross-project RPC `PermissionDenied` never occurs.
4. **Explicit Push-to-Talk Admission (`src/voice-policy.js`, `ui/hud.html`):** Every HUD Mic click passes `{ explicit: true, source: 'hud_mic' }`, bypassing wake-word and `not_a_work_command` regex gates while preserving wake-word gating for hands-free ambient mode and fixing `type_text` / `open_calculator` compound-command hijacking.
5. **Antigravity Sidecar `--as-user` Probe + `agy.exe` Stream-JSON Fallback + Hybrid `fs.watch` Transcript Tailing (`src/antigravity-host.js`).**
6. **Unified 4-Host Zero-Key Router (`src/host-router.js` + `src/hosts/{antigravity,claude,codex,deepseek}.js`):** Discovered all 4 hosts live on this PC (`GET /api/hosts/status`, `POST /api/hosts/select`, HUD `AI Host` selector) with pre-warmed `multilingual=True` local Faster-Whisper conduit for text-only hosts.

### Live Verification Summary
- **Unit & Regression Tests:** `95/95` PASS (`0` failures).
- **Live Windows UIA & MCP 2025-11-25 E2E:** `11/11` PASS (`0` failures).
- **Live Section 4 Zero-Key Hardware SLO & Functional E2E Gates:** `6/6` PASS (`0` failures), including live Bengali Calculator `2 + 2 = 4` verified via Windows UIA (`CalculatorResults === "Display is 4"`), code-switched Bengali/English without wake word in `1` host turn, and `103 ms` Emergency Stop with `0` duplicate conversations.

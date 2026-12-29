# DI Dive — Zero-Key Host-First Voice-to-Action Architecture (`2026-12-29-zero-key-v4`)

## Core Paradigm: Direct Local AI Host Passthrough (Zero External API Keys)

When the user speaks into DI Dive's HUD microphone (`http://127.0.0.1:17420/hud`), speech routes **directly to the active connected local AI Host Agent** (`Antigravity`, `Claude Code`, `OpenAI Codex`, or `DeepSeek Harness`) through its existing local subscription and attached `di-drive` (`desktop_*`) + VionixAI Chrome Federation (`:17380–:17410`, `chrome_*`) MCP tools.

External BYOK API keys (`GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) are **never required, never probed at boot when a local host is active, and never allowed to block or delay voice execution**.

```text
DI Dive HUD (ui/hud.html — AI Host Selector: Auto | Antigravity | Claude Code | Codex | DeepSeek)
  │
  ├─ [Capture Layer — Zero Cold-Spawn (< 3–15 ms Start Latency)]
  │    ├─ Primary: Persistent Python WASAPI + Silero VAD Daemon (`voice-engine.py daemon`)
  │    │    └─ Pre-warmed stopped standby `RawInputStream` (`3 ms` start_capture; `1.45s / 2.1s` adaptive silence)
  │    └─ WebAudio Fast Capture (`ui/hud.html`): `< 15 ms` warm `MediaStream` + `1.4s / 2.1s` adaptive silence + Push-to-Finish
  │
  ├─ [Admission & Safety Layer (`src/voice-policy.js`)]
  │    ├─ Explicit HUD Mic (`explicit: true, source: 'hud_mic'`): zero wake word required, zero `not_a_work_command` regex drops
  │    ├─ Hands-Free Continuous Mode (`explicit: false`): requires `"DI Dive"` / `"ডি ডাইভ"` wake phrase
  │    └─ Instant `< 10 ms` local Kill-Switch intercept -> `hub._abortActiveRun()` + `hostRouter.sendEmergencyStop()` (`103 ms` E2E abort)
  │
  └─ [Unified Zero-Key `HostSessionRouter` (`src/host-router.js` + `src/hosts/*.js`)]
       ├─ 1. `antigravity` (`supportsAudioInput: true`, `:17380` Chrome MCP, pinned `antigravity-session.json`)
       │     └─ Single-Pass Multimodal Execution (`152 ms` dispatch, `hostTurns: 1`):
       │          `read_file(Path="~/.di-drive/voice/cmd_*.wav")` -> `desktop_*` / `chrome_*` -> `[Heard: ...]` + reply
       ├─ 2. `claude` (`supportsAudioInput: false`, `~/.local/bin/claude.exe`, `:17410` Chrome MCP, `claude-session.json`)
       │     └─ Pre-warmed Local Faster-Whisper (`multilingual=True`) -> `claude -p --input-format stream-json --resume <id>`
       ├─ 3. `codex` (`supportsAudioInput: false`, `codex.exe exec --json resume <id>`, `:17400` Chrome MCP, `codex-session.json`)
       │     └─ Pre-warmed Local Faster-Whisper (`multilingual=True`) -> zero-key `~/.codex` subscription session
       └─ 4. `deepseek` (`supportsAudioInput: false`, `DeepSeek Harness.exe --profile headless`, `:17390` Chrome MCP, `deepseek-session.json`)
             └─ Pre-warmed Local Faster-Whisper (`multilingual=True`) -> Cordis headless overlay with `di-drive` + `chrome` MCP
```

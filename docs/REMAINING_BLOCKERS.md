# DI Dive — Remaining Blockers & Known Limitations (`2026-12-29-carbon-v3`)

## 1. External Cloud API Keys (`GEMINI_API_KEY` Billing Cap & No `OPENAI_API_KEY`)
- **`GEMINI_API_KEY`:** Live probe returns **HTTP 429 (`Your billing account has exceeded its monthly spending cap`)** across REST and `gemini-transcribe-live-1` WebSocket (`WS 1011`). `carbon-v3` now detects this automatically at server boot (`quotaBlockedAtBoot: true`) and routes `Voice: Smart Live` to Chrome's built-in real-time streaming speech service (`bn-BD` / `en-US`) + parallel `MediaRecorder` HD-Audio backup so voice works immediately at $0 API cost.
- **To unlock native WASAPI -> Cloud WebSocket STT (`gemini-transcribe-live-1` or `gpt-live-transcribe`):** Either raise the AI Studio monthly spending cap or set `OPENAI_API_KEY` + `DI_DIVE_STT_PROVIDER=openai`.

## 2. Bloated Pinned Antigravity Conversation Context (`269k+` cached tokens on `xhigh`)
- Pinned session `e606ee63-abcf-4c75-9bd1-897aa73aafee` (`DI Dive Desktop Assistant`) is strictly preserved per the no-new-project rule, but currently holds `~269,500` cached tokens on `gemini-4-neon-xhigh`, making open-ended Antigravity turns take `~10–16 s` each (and `~33 s` when raw HD-audio backup requires transcription + execution).
- **Optional owner optimization:** Running `/compact` once inside `DI Dive Desktop Assistant` or switching that conversation's model selector to a faster Flash/Low-thinking tier in Antigravity IDE will cut complex voice-command latency by another `2–3×` without creating a new project.

## 3. Local Offline Bengali STT Model Limitation on CPU-Only Hardware
- `Systran/faster-whisper-small` on CPU (`0` CUDA GPUs) cannot reliably transcribe Bengali (`lowQuality` repetition loops / wrong-language hallucinations). `carbon-v3` bypasses it automatically for `auto`/`bn` when online, using it only for `en` or completely offline fallback.

## 4. Windows OS Bengali TTS Voice Not Installed
- Windows OneCore/SAPI on this PC only has English voices (`David`, `Mark`, `Zira`). When Chrome has no `bn-BD` synthesis voice available, `carbon-v3` displays the full Bengali reply on screen and speaks a brief English audio confirmation (`"Done."`, `"Yes, I can hear you."`, `"Stopped."`) instead of hanging `speechSynthesis` for 18 seconds. Installing the Windows **Bangla (Bangladesh)** speech pack in Windows Settings -> Time & Language -> Speech enables full native spoken Bengali TTS.

## 5. Pending Owner Human-Microphone Acceptance (Section 31)
- Your open Chrome DI Dive window (`http://127.0.0.1:17420/hud`) has already been auto-reloaded onto `2026-12-29-carbon-v3` (`Voice: Smart Live`). Final acceptance remains pending your live spoken verification of the 6 Section 31 phrases.

## 6. IDE `stdio` MCP Process (`PID 29420`)
- Left untouched during `:17420` deployment (`PID 7036`) so active IDE MCP connections did not drop; reloads automatically next time Antigravity IDE restarts.

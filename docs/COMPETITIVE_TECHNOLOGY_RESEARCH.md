# DI Dive — Competitive & Technology Research (2026-12-29)

This summary separates **documented capabilities** (from official docs/papers) from **engineering assumptions** and local runtime observations. Proprietary internals of ChatGPT Skydive are never invented or assumed.

## System Comparison

| System | Documented Capabilities (Official Sources) | DI Dive Position (`2026-12-29-carbon-v3`) | Engineering Gap / Next Step |
| --- | --- | --- | --- |
| **OpenAI Skydive** | Voice-and-text desktop assistant on Mac/Windows; live screen awareness, steerable actions, visible pointer guidance, user interruption/takeover. | Hybrid UIA + CDP + Skydive overlay + Bezier mouse + Hard Kill Switch + human takeover (`>80 px`) + voice/text unified dispatcher. | Cloud streaming duplex audio + mid-execution steering still limited by local hardware & API quota; DI Dive is finalized-turn based for desktop mutations. |
| **OpenAI Realtime STT (`gpt-live-transcribe`)** | 24 kHz PCM WebSocket streaming, low-latency deltas, manual commit / Semantic VAD, item-ID-correlated final transcript. | Implemented in `src/openai-live-transcription.js` with `provider-health` circuit breaker and item-ID matching (tested with mocked sockets). | Requires `OPENAI_API_KEY` + `DI_DIVE_STT_PROVIDER=openai` (not currently configured on this PC). |
| **Google Gemini Live / Transcribe (`gemini-transcribe-live-1`)** | Multilingual streaming WebSocket STT (`VERBATIM` mode, custom vocabulary, reported sub-second partial/final on official deployments). | Implemented in `src/stream-transcription.js` with `customVocabulary`, cancel-safe abort handling, and WS `1011` quota vs transient split. | Blocked on this PC by `GEMINI_API_KEY` HTTP 429 monthly spending cap. |
| **Local Faster Whisper (`CTranslate2`)** | Offline CPU/GPU Whisper inference (`int8`), multilingual models (`small`, `medium`, `large-v3-turbo`). | Persistent warm Python worker (`assets/stt-small`, `int8`, `8` CPU threads), direct PyAV decode, `_check_transcript_quality()` hallucination guard. | **Empirically unfit for raw Bengali commands on CPU (`small`)**: `~10–13 s` latency and repetition/wrong-language hallucinations on real recordings; kept strictly guarded as fallback so it never blocks Antigravity. |
| **Silero VAD** | Neural speech probability detector running fast on CPU via ONNX. | Integrated inside `native/voice-engine.py` persistent `capture_worker` daemon (zero `scipy` overhead) with `800 ms` pre-roll and adaptive silence (`2.1 s` short / `2.8 s` compound Bengali speech). | Continue tuning against noisy room recordings from the user's real headset. |
| **Microsoft UFO2** | Hybrid Windows UIA + Vision GUI agent with application-specialized control, verification, and benchmark harness. | DI Dive implements UIA-first + CDP browser federation + delta screenshot + selective Vision fallback + foreground verification. | Consider an isolated WindowsAgentArena / OSWorld-style regression harness in a disposable VM for multi-app postcondition scoring. |
| **Anthropic Computer Use** | Client-executed screenshot + mouse/keyboard toolset separated cleanly from model reasoning. | DI Dive isolates 22 typed MCP `2025-11-25` tools behind fail-closed safety policies, Spotlighting wrappers, and audit logging. | Continue verifying post-click/post-type DOM or UIA state before reporting success. |
| **Microsoft OmniParser** | GUI screenshot parsing for grounding inaccessible canvas controls. | Evaluated candidate only; not installed on this PC. | Only adopt after benchmarking weights on local CPU-only hardware (0 CUDA GPUs). |

## Key Local Hardware Constraints

- **CPU:** 12 logical cores (`torch 2.14.1+cpu`, **`cuda_devices: 0`**). No local GPU acceleration is available for Whisper `large-v3-turbo` or OmniParser.
- **Audio stack:** Realtek WASAPI 48 kHz stereo endpoints (`id=14` Headset default, `id=15` Microphone Array) via `sounddevice 0.5.6`, `numpy 2.5.2`, `scipy 1.18.0`, `av 19.0.1`, `faster_whisper 1.2.1`, `ctranslate2 4.8.3`, `onnxruntime 1.31.0`. `webrtcvad` is not installed.

## Verified References

- OpenAI, *Meet Skydive*: https://openai.com/index/meet-skydive/
- OpenAI, *Using Skydive on Mac and Windows*: https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows
- OpenAI, *Realtime Transcription Guide*: https://developers.openai.com/api/docs/guides/realtime-transcription
- Google Cloud, *Gemini Live API Overview & Troubleshooting*: https://docs.cloud.google.com/gemini/platform/models/live-api
- Anthropic, *Computer Use Tool*: https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool
- Microsoft, *UFO2 Paper*: https://arxiv.org/abs/2504.14603
- Microsoft, *UFO2 Benchmarks*: https://microsoft.github.io/UFO/ufo2/evaluation/benchmark/overview/
- Microsoft, *OmniParser*: https://github.com/microsoft/OmniParser
- Browser Use: https://github.com/browser-use/browser-use

## Architectural Takeaway

On CPU-only Windows hardware without active cloud STT billing, **real-time multilingual (Bengali + English + Banglish) voice-to-action requires a dual-track hybrid (`Voice: Smart Live` in `2026-12-29-carbon-v3`):**
1. **Track A (Zero-Key Real-Time Primary):** Chrome's built-in streaming SpeechRecognition (`bn-BD` / `en-US`, `<120 ms` open, `<350 ms` live partial words on screen, $0 cost) paired with a parallel `MediaRecorder` HD-Audio safety backup that skips the 20.7s failing CPU Whisper pass and routes directly to Antigravity's multimodal audio bridge only if Browser STT drops out.
2. **Track B (Native WASAPI -> Cloud WebSocket STT):** Pre-warmed persistent WASAPI `capture_worker` (`755 ms` open vs `14,049 ms` cold) streaming 16/24 kHz PCM directly to `gemini-transcribe-live-1` or `gpt-live-transcribe` whenever cloud STT billing/key (`GEMINI_API_KEY` or `OPENAI_API_KEY`) is active.

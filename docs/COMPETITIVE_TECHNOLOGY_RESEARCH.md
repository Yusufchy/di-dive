# DI Dive — Competitive & Technology Research (`v0.7.0`, 2027-01-01)

This summary separates **documented capabilities** (from official docs/papers) from **verified local engineering benchmarks**. Proprietary internals of ChatGPT Skydive are never invented or assumed.

## System Comparison (`v0.7.0`)

| System | Documented Capabilities (Official Sources) | DI Dive Position (`v0.7.0`) | Engineering Status / Next Frontier |
| --- | --- | --- | --- |
| **OpenAI ChatGPT Skydive** | Voice-and-text desktop assistant on Mac/Windows; live screen awareness, steerable actions, visible pointer guidance, user interruption/takeover. | **3-Tier Zero-Mouse-Takeover Escalation:** Tier-0 Chrome Auto-CDP (`chrome_evaluate` `elementFromPoint` / `chrome_click`, 0 px cursor, 0 focus steal) -> Tier-1 Win64 UIA `AutomationElement.FromPoint` (`InvokePattern`/`TogglePattern`/`SelectionItemPattern`) -> Tier-1.5 visible `di-dive-vptr-1` + Windows `InjectTouchInput` (for 0-UIA Electron/Canvas apps), plus Single-Hub enforcement across 8 AI hosts, Hard Kill Switch (`Ctrl+Alt+Shift+P`), and `PHYSICAL_MOUSE_REQUIRED` / `VIRTUAL_POINTER_REQUIRED` fail-closed guards. | Full-duplex cloud audio streaming remains opt-in when cloud keys are provisioned; local zero-key path uses finalized turns + multimodal Antigravity / Browser Smart Live. |
| **Microsoft UFO2** | Hybrid Windows UIA + Vision GUI agent with application-specialized control, verification, and postcondition benchmark harness. | DI Dive implements Tier-0 Chrome CDP + Tier-1 UIA (`maxDepth=24` for Chromium + `FromPoint` invoke) + Tier-2 8x8 FNV-1a dirty-rect delta vision + `verifyAfter` closed-loop postconditions + UFO2-style benchmark suite (`test/v07-single-hub-cdp-voice-benchmark.test.js`). | Expand disposable-VM WindowsAgentArena scoring across additional desktop apps. |
| **Anthropic Computer Use** | Client-executed screenshot + mouse/keyboard toolset separated cleanly from model reasoning. | DI Dive exposes **27 typed MCP `2025-11-25` tools** behind 6-layer fail-closed safety policies, single-use physical `ask` confirmation grants (`desktop_request_confirm`), Spotlighting wrappers, 3-Tier Cognitive Memory (OWASP ASI06), and secret-redacted audit logging. | Keep every mutating step paired with independent DOM/UIA postcondition checks. |
| **Fast CPU Bengali STT (`sherpa-onnx` / `moonshine-base-bn` / `faster-whisper`)** | Lightweight ONNX Runtime (`int8`) streaming/edge models (`sherpa-onnx` Zipformer, tokenizer-transplanted `moonshine-base-bn`) and CTranslate2 `faster-whisper` (`tiny`/`base`/`small`). | Persistent warm Python WASAPI + Silero VAD worker + `getVoiceCapabilityProfile()` detecting local Whisper, optional `assets/stt-bn-onnx/` ONNX Bengali checkpoints, Windows TTS voices, and automatically routing Antigravity (direct multimodal audio) vs text-only hosts (`Voice: Smart Live` `bn-BD` / cloud STT / local ONNX). | Optional drop-in quantized `moonshine-base-bn` or `sherpa-onnx` Bengali checkpoint in `assets/stt-bn-onnx/` for fully offline CPU-only Bengali STT. |
| **OpenAI Realtime STT (`gpt-live-transcribe`) & Gemini Live (`gemini-transcribe-live-1`)** | Sub-second multilingual streaming WebSocket STT with custom vocabulary & item-ID-correlated final transcripts. | Implemented in `src/stream-transcription.js` and `src/openai-live-transcription.js` with `provider-health` circuit breaker and quota-vs-transient error split. | Opt-in whenever `GEMINI_API_KEY` (within billing cap) or `OPENAI_API_KEY` is configured. |
| **Microsoft OmniParser** | GUI screenshot parsing for grounding inaccessible canvas controls. | Evaluated candidate; not bundled by default to keep runtime dependencies at `0` on CPU-only PCs. | Adopt only as an optional local plugin when GPU/NPU acceleration is detected. |

## Verified Architectural Takeaways (`v0.7.0`)

1. **Zero-Mouse-Takeover Requires Protocol Escalation, Not Touch Alone:** On Windows 11, `InjectTouchInput(PT_TOUCH)` preserves `GetCursorPos` (0 px physical mouse hijack) on `0`-UIA Electron/Canvas apps, *but* Windows hides the mouse arrow and shifts focus on touch events. Routing **Chrome viewport clicks first through Tier-0 Chrome CDP (`elementFromPoint` / `chrome_click`)** and **desktop/browser chrome clicks through Tier-1 UIA `AutomationElement.FromPoint` (`InvokePattern`)** eliminates even cursor-hide and focus-steal across browsers and native Win32/UWP apps.
2. **Single-Hub Process Convergence Prevents Split-Brain:** Concurrent MCP stdio clients (`Claude`, `Codex`, `Antigravity`, `DeepSeek`, `VS Code`, `Windsurf`) must never eagerly spawn local `di-drive-native.exe` instances during `initialize`. Converging onto one loopback Bearer-authenticated `:17420` hub (`src/mcp-server.js` + `src/mcp-proxy.js`) guarantees every connected client uses the latest `v0.7.0` virtual-pointer binary and consistent safety state.
3. **CPU-Only Multilingual Voice Needs Honest Capability Routing:** `getVoiceCapabilityProfile()` exposes real local hardware, Whisper tier, optional ONNX Bengali checkpoint, and installed OS TTS voices so the HUD and hosts never hang on unsuited CPU models.

## Verified References

- OpenAI, *Meet Skydive*: https://openai.com/index/meet-skydive/
- Microsoft, *UFO2 Paper*: https://arxiv.org/abs/2504.14603
- Microsoft, *UI Automation `ElementFromPoint` & `InvokePattern`*: https://learn.microsoft.com/en-us/dotnet/framework/ui-automation/
- Anthropic, *Computer Use Tool*: https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool
- Google, *Gemini Live API*: https://docs.cloud.google.com/gemini/platform/models/live-api
- k2-fsa, *Sherpa-ONNX*: https://k2-fsa.github.io/sherpa/onnx/
- Moonshine Speech Recognition: https://github.com/moonshine-ai/moonshine

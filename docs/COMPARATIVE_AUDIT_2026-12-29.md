# DI Dive comparative engineering audit — 2026-12-29

## Scope and evidence
This is an engineering comparison, not a claim of parity or a standardized benchmark result. Skydive was researched from its official documentation; it was not run on this PC. The other systems below were researched from their official documentation/papers, not executed against identical tasks.

| Reference | Documented strength | DI Dive position and next direction |
|---|---|---|
| OpenAI Skydive | Live screen + audio, steerable actions, voice/text transitions, visible pointer and stop/takeover | DI Dive has local UIA/CDP, overlay, typed and speech command paths, and a hard stop. Speech-to-action remains finalized-turn based; do not claim simultaneous speaking/action or latency parity. |
| Microsoft UFO2 | Hybrid UIA + vision, per-application agents, feedback, isolated execution, benchmark verification | Retain native UIA + browser federation; verify foreground, use current element geometry, validate pointer results. Add isolated benchmark harness later. |
| Anthropic computer use | Client-side screenshot and input toolset, browser tools where appropriate | Keep desktop and browser tools separate; fail closed with verified input results and fresh observations. |
| Google Gemini Live / Transcribe | Streaming speech recognition, VAD, multilingual capability | Existing Gemini STT plus local neural VAD. Provider connectivity has previously failed; avoid presenting configuration as readiness. |
| OpenAI Realtime transcription | Streaming deltas, manual VAD commit, final transcript linked to item ID | New optional gpt-live-transcribe adapter (24 kHz, item correlation, local VAD). Requires explicit existing OpenAI STT configuration, working key and network. Mock tests only at this time. |
| Browser Use | Browser-specific CDP context and persistent agent state | Existing browser hubs and pinned Antigravity session provide base. Browser tools should only act on intended tab; independent verification of result is next priority. |
| Microsoft OmniParser | GUI screenshot parsing for vision-based interaction | Candidate local vision fallback; model weights and hardware performance must be verified before claiming availability. |

## Observed real-time baseline (preview.7)
- Native daemon ready, 22 tools, 1920×1080 screen, 2 of 4 configured browser hubs online. Historical tool telemetry p50 103 ms, p95 1190 ms; this is not end-to-end latency.
- DI Dive UIA tree returned 64 elements in ~1173 ms; actual UIA extraction works in the interactive desktop, despite sandbox E2E failures.
- Calculator launch reported success but the transient window disappeared before UIA; process launch is not an app-ready proof.
- Focus reported success while isForeground was false. Pointer operation then stopped because human takeover (>16 px deviation) was detected. Respect that pause; do not automatically resume.
- Previous preview.7 live typed read-only request via Antigravity took 15.454 s and returned the correct window title. Live browser microphone signal was observed at about -49 dB. That is signal, not speech-recognition accuracy.

## Installed-source changes in preview.8
- Native focus verification, bounded foreground wait, actual current UIA target rectangle, offscreen/disabled/stale target rejection, virtual-screen bounds, Win32 SendInput return verification, verified pointer arrival. Human takeover and hard stop retained.
- Close is explicitly only a request, not a closed-window verification.
- Browser mic stream and meter teardown when dispatching typed or voice command; preserve text after failure; do not execute interim speech when Send is pressed (review the transcript).
- Distinguish connected microphone from speech-service readiness; bounded startup timeout and error visibility. Native/REST failures do not turn non-JSON provider output into commands.
- Reject native overflow / duration-truncated audio. Stream OpenAI 24 kHz via configured provider without changing the default or activating a new paid service. Existing OpenAI batch fallback is retained.
- Tests: mocked streaming, item correlation including out-of-order events, cancellation, malformed REST transcription; preserve existing session continuity tests.

## Release gate and remaining work
1. Test real Bengali, English, mixed and long speech from the user's microphone without exact phrase prompts; independently establish transcription accuracy. Model installed/credential configured is not proof of connectivity.
2. Test native focus, move, click, type, and verification on a disposable interactive app when the user is not moving the mouse. Retain human takeover. Do not operate real Gmail or other sensitive accounts for benchmarks.
3. Use Windows Agent Arena / OSWorld in isolated test environments, including repeated tasks, postcondition checks, retries, and safety stops. Do not import benchmark scores from other hardware as DI Dive's score.
4. Add low-risk streaming preplanning, explicit goal changes during work, persistent incremental screen context and confirmation gates; compare end-to-end P50/P95 and completion rate. Never execute incomplete or ambiguous voice.
5. Install and benchmark local Whisper or alternative multilingual STT only when model files can be securely obtained. Need real audio+transcription verification before offline support is considered operational.

## Sources
- OpenAI, Meet Skydive: https://openai.com/index/meet-skydive/
- OpenAI, Skydive on Mac and Windows: https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows
- OpenAI, Realtime transcription: https://developers.openai.com/api/docs/guides/realtime-transcription
- Google, Gemini Live API overview: https://docs.cloud.google.com/gemini/platform/models/live-api
- Anthropic, Computer use tool: https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool
- Microsoft, UFO2: https://arxiv.org/abs/2504.14603
- Microsoft, benchmark overview: https://microsoft.github.io/UFO/ufo2/evaluation/benchmark/overview/
- Microsoft, OmniParser: https://github.com/microsoft/OmniParser
- Browser Use: https://github.com/browser-use/browser-use

## Regression result
Preview.8: 86 total automated tests, 83 passed, 3 failed. The same sandbox failures remain: live UIA tree, cached UIA find, and clipboard. Targeted voice/stream/session tests: 16/16 passed. Native C# build succeeded. Browser federation engineering setup ran; it observed the still-running preview.7 hub, so it is not a live preview.8 certificate.
The current interactive DI Dive runtime latched OFF on human mouse takeover. A later read-only find attempt was correctly blocked by the hard stop. Preview.8 files and launcher are updated, but the running preview.7 service has not been restarted or turned ON without user permission. Relaunch the existing DI Dive shortcut and explicitly reenable only when the user is ready.

# DI Dive Windows voice audit, 29 December 2026

Scope: installed preview.8 hub, updated project source, Windows audio devices, speech detection, admission, correction, execution, browser bridges, cancellation and observable completion. No model ranking or reliability guarantee is implied.

## Measurements
- scripts/audit-live.cjs exercised the installed loopback server. See windows-audit-results.json for 70 individual measurements. Ten temporary directories with six operations each (create, resolve, list, read, search, filter), six diagnostic endpoints and four MCP calls. Median 23 ms, p95 191 ms. This measures HTTP operations, not speech. Temporary fixtures removed.
- Realtek 48 kHz WASAPI, 500 ms per input. Default headset 0 nonzero samples, array 13210 nonzero samples. Neither reading proves speech accuracy. No microphone recording retained.
- scripts/audit-vad.ps1 uses Windows speech synthesis and scripts/audit-vad.py replays the detector settings against ten English commands at five rates. 50/50 detected, 0/10 synthetic noise clips triggered. This measures onset only, not words, pauses or natural room speech.
- Two synthesized English WAV requests to the installed /api/voice/command, bypassing microphone and UI. Can you hear me was ignored in 38300 ms. Please open calculator was transcribed exactly via Antigravity and dispatched in 33816 ms. Calculator window verified independently, 41 UIA elements and 36 matches by role. No messaging or mail sent.
- npm run test:unit passed 88/88, including test/voice-audit.test.js. That file includes 50 addressed text commands through an isolated HTTP hub and real temporary filesystem (10 sets of create, list, find by name, find by extension, negative search). Native overlay stubbed. These are not additional microphone tests.
- node --test test/unit.test.js test/e2e-windows.test.js passed 50/53. Two failures involve UIA discovery and matching in the test environment. The separate live Calculator checks succeeded. Third failure unresolved. Suites overlap. Do not sum totals.
- Chrome bridge diagnostics reported Antigravity, DeepSeek and Codex online, Claude offline, native registrations reported missing in this environment. No host repair attempted.

## Corrections and acceptance criteria
The updated HUD selects the same browser input across both browser modes, prefers the microphone array in Auto, reports level and handles startup rejection. On older hubs without the native fallback revision, Smart audio uses the existing recorded-audio endpoint if Antigravity is available or local Whisper is available, unless OpenAI STT is configured. Confirm microphone permission and device on actual Chrome. Changes to source require server reload for backend and HUD refresh for browser. No duplicate server was spawned.
Added emergency words, low confidence stop handling after addressing, stricter explicit flag, examples of negative commands, compound-task deferral and Bengali launch variants. These rules do not cover every natural-language construction. Keep recipient confirmation for uncertain targets. Do not infer permission from partial speech.
Next release checks: measure first visible feedback, last word to final transcript and final transcript to confirmed action separately. Use representative Bengali and code-switched human recordings with pauses, corrections, room noise and spelled addresses. Verify app foreground before typing, stop during each phase, and one pinned session throughout. Validate local model quality before relying on it. Check actual microphone-to-action latency and timeout behavior against the installed revision.

## Design references
- https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows
- https://developers.openai.com/api/docs/guides/realtime-transcription
- https://developers.openai.com/api/reference/resources/realtime/server-events
- https://docs.cloud.google.com/gemini/platform/models/live-api/troubleshooting

## Local inference follow-up
- Installed multilingual Systran faster-whisper-small in assets/stt-small. The installed PyAV 19.0.1 rejected metadata_errors from faster-whisper 1.2.1. Direct PyAV decode and 16 kHz mono resampling removed the exception. The earlier failing decode fell back to Antigravity in 44198 ms.
- Before short-clip tuning, 10/10 English synthetic phrases were recognized by local Whisper ignoring punctuation and case. No human Bengali accuracy claim. Live local Calculator request took 66379 ms with concurrent testing and 57037 ms on a later standalone request after tuning. No valid speedup comparison between different loads.
- New worker only, scripts/audit-worker.ps1: 11246 ms cold, 6892 and 7474 ms warm, all three phrases recognized. These exclude desktop action time. Worker handles one submitted audio request at a time and expires after 120 idle seconds. No microphone access by this worker. Existing hub still needs restart to load JS changes. A separate 50-command routing test covers 49 local plans and one deliberate deferral. The bridge unit test explicitly isolates fake audio from real local inference.
- Highest priorities: actual Bengali and mixed-language recordings with false-action review, lower startup and decode latency, and real interrupt testing during a multistep job. Avoid treating VAD detection as transcription accuracy or partial STT as irreversible action authorization.

# DI Dive — Performance & SLO Benchmark (`2026-12-29-zero-key-v4`)

Measured live on `http://127.0.0.1:17420` (`PID 18368`) with `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENAI_API_KEY`, and `ANTHROPIC_API_KEY` completely unset.

| Metric / Acceptance SLO | Legacy Baseline (`master-v2`) | Target SLO | Measured Live (`zero-key-v4`) | Status |
| --- | ---: | ---: | ---: | --- |
| `MIC_ACTIVATION_REQUESTED -> AUDIO_CAPTURE_STARTED` | `14,049 ms` | `< 80 ms` | **`3 ms`** | **PASS (`4,683×` faster)** |
| `AUDIO_CAPTURE_COMPLETED -> HOST_TURN_DISPATCHED` | `41,963 ms` | `< 250 ms` | **`152 ms`** | **PASS (`276×` faster)** |
| Host turns per voice command (`antigravity` multimodal) | `2` turns (transcribe + run) | `1` turn | **`1` turn** | **PASS** |
| Emergency Stop abort latency (`POST /api/agent/cancel`) | Timed out / hung | `< 300 ms` | **`103 ms`** | **PASS** |
| Duplicate conversations created on Stop / Timeout | Multiple | `0` | **`0`** | **PASS** |
| External cloud API keys required (`quota_blocked` count) | Blocked on HTTP 429 / WS 1011 | `0` keys / `0` errors | **`0` keys / `0` errors** | **PASS** |
| Unit & Regression Suite (`npm run test:unit`, 95 tests) | `24.41 s` | Pass | **`7.60 s` (`95/95` PASS)** | **PASS** |
| Live Windows UIA + MCP E2E (`npm run test:e2e`, 11 tests) | `13.95 s` | Pass | **`5.98 s` (`11/11` PASS)** | **PASS** |

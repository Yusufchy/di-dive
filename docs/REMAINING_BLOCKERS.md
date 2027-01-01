# DI Dive — Remaining Blockers & External Prerequisites (`v0.7.0`, 2027-01-01)

Every local engineering blocker from earlier previews (`v0.2`–`v0.6`) has been resolved and verified across **`2,362` automated Node tests + `1,000` real-world automation scenarios (`3,362` verified checks)**, `smoke:runtime` (`6/6`), and `probe-mcp` (`8/8` stdio clients). Only the following **external account / OS prerequisites** remain outside the codebase:

## 1. External Cloud STT Quota (`GEMINI_API_KEY` Billing Cap / Optional `OPENAI_API_KEY`)
- **Observed status:** Local zero-key voice works cleanly via Antigravity multimodal audio (`supportsAudioInput: true`) and HUD `Voice: Smart Live` (Chrome `bn-BD` / `en-US` streaming). Native WASAPI -> Cloud WebSocket STT (`gemini-transcribe-live-1` or `gpt-live-transcribe`) requires an active paid billing cap on `GEMINI_API_KEY` or configuring `OPENAI_API_KEY` + `DI_DIVE_STT_PROVIDER=openai`.
- **Diagnostic command:** `npm run voice:audit` (`scripts/check-voice-readiness.js`, strictly read-only).

## 2. Offline CPU-Only Bengali STT Model Pack (Optional)
- Standard `faster-whisper-small` on CPU-only hardware (`cuda_devices: 0`) is unsuitable for raw Bengali utterances without hallucination guards.
- `v0.7.0` adds automatic detection of quantized ONNX Bengali models (`sherpa-onnx` / `moonshine-base-bn`) under `assets/stt-bn-onnx/` (or `DI_DIVE_BN_ONNX_MODEL`), reported in `/api/voice/diagnostics` and `npm run voice:audit`. Dropping an exported ONNX Bengali checkpoint into `assets/stt-bn-onnx/` unlocks offline CPU Bengali transcription without cloud keys.

## 3. Optional Windows Native Bengali TTS Voice Pack
- Default Windows 10/11 English installations include `en-US` SAPI voices (`Microsoft David Desktop`, `Microsoft Zira Desktop`) without `bn-BD`.
- `getVoiceCapabilityProfile()` detects installed TTS cultures automatically; installing Windows **Bangla (Bangladesh)** speech pack (`Settings -> Time & Language -> Speech`) enables native spoken Bengali TTS playback.

## 4. Code-Signing Certificates & Public Package Registry Submission
- CI/CD workflows (`.github/workflows/release-cross-platform.yml`, `installer/macos/build-dmg.sh`) and manifest sync tooling (`npm run sync:manifests -- --verify-signing-contract`) are wired and verified.
- Release installers remain **unsigned Community Previews** until external certificates are added to repository secrets:
  - **Windows:** Azure Trusted Signing (`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`).
  - **macOS:** Apple Developer ID Application certificate + App Store Connect Notary key (`APPLE_SIGN_IDENTITY`, `APPLE_NOTARY_KEY_ID`, `APPLE_NOTARY_ISSUER`, `APPLE_NOTARY_KEY_PATH`).
  - **Registries:** After signed release checksums are synced with `node scripts/sync-package-manifests.js --from-release v0.7.0`, submit PRs to `microsoft/winget-pkgs` and `Homebrew/homebrew-cask`.

## 5. Already-Open MCP Host Restart After Upgrading
- `v0.7.0` enforces single-hub proxy attachment on `initialize` and tears down redundant local native daemons automatically (`di-drive prune-stale-native` cleans legacy pre-`v0.7.0` daemons). Any desktop host (e.g., Claude Desktop) started *before* upgrading reloads onto the shared `v0.7.0` proxy automatically on its next restart.

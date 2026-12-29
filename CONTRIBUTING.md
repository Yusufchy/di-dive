# Contributing to DI Dive

Thank you for contributing to **DI Dive** (CLI/MCP package `di-drive`) — the open-source, local-first Windows UIA, Chrome CDP, and voice desktop automation engine by **[Digital Intelligence Review](https://digitalintelligence.review/didive)**, developed by **[Yusuf Chowdhury](https://digitalintelligence.review/about#yusuf-chowdury)**.

## Development Setup

### Prerequisites
- Windows 10 or Windows 11 (x64) with built-in `.NET Framework 4.x csc.exe`
- Node.js `>= 18.0.0` (`0` external runtime npm dependencies)

### Build & Test Locally
```powershell
git clone https://github.com/Yusufchy/di-dive.git
cd di-dive
npm run build:native      # Compiles native/windows/DiDriveNative.cs -> di-drive-native.exe
npm run test:audit-1000   # Runs the 1,107-test 5-pillar production audit matrix
npm run test:unit         # Runs all 1,207 unit + audit tests (isolated, zero cursor movement)
npm run test:e2e          # Runs live Windows desktop E2E tests (interactive session required)
npm run doctor            # Verifies native engine, MCP server, safety gates & Chrome bridges
```

## Architectural & Security Invariants

1. **Zero runtime npm dependencies:** Keep `dependencies` absent in `package.json`; use built-in Node.js modules (`node:http`, `node:crypto`, `node:test`, `fetch`).
2. **Fail-closed safety gates:** Never bypass Gate 0 Hard Kill Switch (`Ctrl+Alt+Shift+P` / Double-`Esc` / `safety-state.json`), Gate 1 Pause, Gate 2 `autonomyMode`, or Gate 3 Sensitive-Window Auto-Pause.
3. **Loopback-only boundary:** Bind strictly to `127.0.0.1` with per-user Bearer token authentication (`~/.di-drive/token`). Never log API keys, tokens, clipboard contents, or typed passwords.
4. **Spotlighting untrusted data:** Frame all UIA trees, window titles, file previews, and clipboard reads inside `<<<UNTRUSTED_...>>>` boundaries.
5. **Tier-0 browser parity:** Browser DOM/CDP/WebMCP enhancements belong in [`gemini-antigravity-chrome`](https://github.com/Yusufchy/gemini-antigravity-chrome) and federate through `src/chrome-federation.js`.

## Pull Request Checklist

- [ ] `npm run test:unit` passes (`1,207+` tests, `0` failures).
- [ ] If `native/windows/DiDriveNative.cs` changed: `npm run build:native` succeeds with `0` warnings/errors and `npm run test:e2e` passes on Windows.
- [ ] `0` API keys, tokens, personal user paths, `.log` files, or `.lnk` shortcuts are staged.
- [ ] Documentation (`README.md`, `docs/ARCHITECTURE.md`, or `skills/di-drive-control/SKILL.md`) reflects any behavior change in Standard American English (`en-US`).

## Reporting Security Issues

Follow [SECURITY.md](SECURITY.md) for private vulnerability disclosure.

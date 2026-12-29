## Summary
<!-- Briefly describe what this PR improves or fixes -->

## Affected Layer
- [ ] Tier 0 — Chrome Federation (`src/chrome-federation.js`)
- [ ] Tier 1 — Native Win64 UIA / Cursor (`native/windows/DiDriveNative.cs`)
- [ ] Tier 2 — Capture / Vision Fallback (`src/vision-fallback.js`)
- [ ] Tier 3 — Security / Kill Switch (`src/security.js`)
- [ ] Tier 4 — HUD / Voice / Swarm (`ui/hud.html`, `src/swarm-engine.js`, `src/agent-runner.js`)
- [ ] Docs / Skills / Tests

## Verification
- [ ] `npm run test:unit` passes (`0` failures)
- [ ] `npm run build:native` + `npm run test:e2e` verified on Windows (if native code changed)
- [ ] Zero runtime npm dependencies preserved
- [ ] No secrets, tokens, or private user paths committed

# UI ownership and interaction contract
- Single owner: ui/hud.html. All existing IDs are kept; no duplicate command paths.
- Assistant: agentForm, nativeMicSelect, voiceLiveBar, conversationFeed; Activity: stepTimeline, screen capture, console and audit; Settings: mode group, voice preferences, model and session key.
- Global header includes statusPill and emergencyBtn on every screen. Navigation only changes visible panels and ARIA state. No session reset, capture, network dispatch or implicit automation.
- The UI disables main run, demo and quick actions when offline, paused or hard-stopped. Server remains authoritative. Voice control is disabled when offline or stopped.
- Existing safety state, keyboard shortcuts, API endpoints and session-only key policy are unchanged.

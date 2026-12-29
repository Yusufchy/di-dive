# DI Dive — Dive Deck
## Design context
Windows desktop AI assistant; voice-first, command-first workflow. Users need to understand whether automation is enabled, give a command, track its progress and stop it at any time. The design is original and platform-consistent, not a copy of another assistant.
## Tokens
- Canvas `#edf1f7`, surface `#ffffff`, ink `#152641`, secondary `#455a74`, cobalt action `#3656d4`, border `#dbe3ee`.
- Dark canvas `#101925`, surface `#182638`, ink `#eff4ff`, accent `#9aaaff`.
- Typography: Segoe UI Variable, Segoe UI, Nirmala UI; monospace Cascadia Code.
- Spacing: 4, 8, 12, 16, 24, 32 px. Command control 54 px; tabs 46 px; ordinary buttons 40 px.
- Radius: 9, 12, 14, 20 px. Restrained shadow on cards.
## Layout
Header is global, including connection, mode and hard stop. Assistant shows command, mic signal, quick actions, current work, and optional side questions. Activity owns steps, capture, developer controls and audit. Settings owns voice preferences, permissions, model/key and demo. Keep one control instance, preserve engine state during tab navigation.
## Accessibility
Visible focus, keyboard tabs with arrow/Home/End, explicit state labels, reduced-motion styles, narrow responsive reflow, dark mode. Native form semantics and live status preserved. Target WCAG 2.2 AA; full compliance not claimed without independent assistive-technology testing.

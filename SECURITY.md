# Security Policy & Safety Architecture (`DI Dive`)

**DI Dive** (CLI/MCP package `di-dive`; legacy alias `di-drive`) gives local AI coding agents deterministic Windows desktop, Chrome CDP, and voice capabilities. Every user gets transparent, verifiable guarantees over what DI Dive accesses, how data stays on localhost, how every call is audited, and how to halt or uninstall it immediately.

## Transparent Security & Privacy Contract

| Security & Privacy Pillar | Technical Guarantee |
| :--- | :--- |
| **Exact OS Capabilities** | Reads visible top-level windows and Windows UI Automation (UIA) trees, captures DPI-aware local screenshots with 8×8 FNV-1a tile delta diff, renders click-through overlays, and (when permitted by autonomy mode) invokes UIA patterns or dispatches keyboard/pointer/clipboard actions via `di-dive-native.exe`. |
| **100% Local-Only Data Boundary** | Loopback HTTP `/mcp`, `/api/*`, and the Dive Deck HUD bind **strictly to `127.0.0.1:17420`**. Every privileged endpoint enforces DNS-rebinding `Host` checks, cross-origin `Origin` rejection, and a per-user 256-bit Bearer token stored at `~/.di-dive/token` (restricted to the current Windows user via `icacls` NTFS ACL). |
| **Opt-In Cloud Vision & Voice** | **`0 bytes` leave localhost** for all Tier-0 Chrome CDP federation and Tier-1 UIA/local tools (`desktop_ui_tree`, `desktop_screenshot`, `desktop_invoke`, `desktop_click`, `desktop_annotate`). Outbound cloud requests occur **strictly opt-in** only when you explicitly supply an API key and invoke `desktop_vision_locate` or cloud voice transcription. |
| **Privacy-Scrubbed Local Audit Log** | Every desktop tool call — **allowed or blocked** — is recorded locally in `~/.di-dive/audit.jsonl` (and exposed via `GET /api/audit`, MCP Resource `didive://audit`, and the HUD Activity Audit view) with `{ ts, tool, autonomyMode, allowed, reason, targetWindow, processName, outboundNetwork, durationMs }`. Secrets are scrubbed via `redactSecretString`; typed passwords and clipboard payloads are **never** persisted. |
| **Autonomy Modes (`read_only` / `ask` / `auto`)** | Configurable via `DI_DIVE_AUTONOMY_MODE` (legacy fallback `DI_DRIVE_AUTONOMY_MODE`), `desktop_safety(action="set_mode")`, or the HUD header: **`read_only`** blocks all write actions even with `confirmHighRisk: true`; **`ask`** requires verified human approval per write; **`auto`** executes standard actions while gating destructive chords, risky launches, and window closures. |
| **Hardware Kill Switch & Auto-Pause** | OS-level `Ctrl+Alt+Shift+P`, Double-`Esc`, and **Physical Mouse Takeover (`> 80 px`)** halt actuation immediately and latch `~/.di-dive/safety-state.json` across processes. Password managers (`1Password`, `Bitwarden`, `KeePass`, `LastPass`, `Dashlane`, `NordPass`, `Proton Pass`) and Windows Security/UAC (`consent.exe`, `CredentialUIBroker`, `LockApp`) trigger fail-closed global **Sensitive-Window Auto-Pause**; payment/banking windows trigger call-scoped refusal without false global pauses. |
| **1-Command Clean Uninstall** | Run `npm run uninstall-hosts` (or `npx -y di-dive uninstall`) to remove `"di-dive"` (and any legacy `"di-drive"`) MCP entries and skills from every detected host while preserving all other MCP servers and backups. |

---

## Six Fail-Closed Defense Layers

1. **OS Hardware Break-Glass Kill Switch (`Ctrl+Alt+Shift+P` & Double-`Esc`)**
   - Registered directly with Win32 `RegisterHotKey` inside `di-dive-native.exe`.
   - Immediately halts all desktop and federated Chrome mutations, persists `safety-state.json`, and alerts the MCP hub and HUD.
2. **Physical Human Mouse-Takeover Detection**
   - Compares physical OS cursor coordinates against active cubic-Bezier pointer paths; deviations `> 80 px` abort motion immediately and latch safety pause.
3. **Sensitive-Window Auto-Pause Guard**
   - Before every read, capture, vision, or write operation, `src/security.js` screens the target window title and process name against credential, UAC, lock-screen, banking, and wallet rules.
4. **High-Risk Action Gate (`auto` / `ask` / `read_only`)**
   - Blocks destructive shortcuts (`Shift+Delete`, `Alt+F4`, `Win+R`, `Win+L`, `Ctrl+Alt+Del`) and high-risk binaries (`format`, `regedit`, `diskpart`, encoded PowerShell) unless explicitly authorized (`confirmHighRisk: true`), and blocks all writes in `read_only`.
5. **Spotlighting & Indirect Prompt-Injection (IPI) Defense**
   - Wraps extracted UIA trees, window titles, local file previews, and clipboard reads inside `<<<UNTRUSTED_...>>>` boundaries and flags multi-modifier instruction-override patterns.
6. **Loopback Authentication & Automated Red-Team Verification**
   - Enforced continuously by [`test/thousand-audit-matrix.test.js`](test/thousand-audit-matrix.test.js) (`1,207` total repository tests passing with `0` failures).

## Reporting Vulnerabilities

Report suspected security vulnerabilities privately via [GitHub Security Advisories](https://github.com/Yusufchy/di-dive/security/advisories) or through **Yusuf Chowdury / Digital Intelligence Review** ([digitalintelligence.review/about#yusuf-chowdury](https://digitalintelligence.review/about#yusuf-chowdury) · [digitalintelligence.review/didive](https://digitalintelligence.review/didive)). Do not open a public issue for unpatched security vulnerabilities.

# Rename `di-drive` to `di-dive` before the global release (owner, 2 January 2027)

**Owner's words, in short:** the product is DI Dive; the MCP server must carry that name, without breaking anything for people who use it.

**Why now is the cheap moment (checked 2 January):** neither `di-drive` nor `di-dive` is on npm (registry returns Not found), and the official MCP registry lists neither. The GitHub repository is already `Yusufchy/di-dive`. Existing users are local installs and GitHub releases (tags v0.5.0 to v0.7.0).

**Size:** 71 tracked files contain `di-drive`; 16 `DI_DRIVE_*` environment variables; data folder `.di-drive`; `di-drive-native.exe`, `di-drive.ico`; skill `di-drive-control`; `package.json` name, bin and `mcpName` `io.github.Yusufchy/di-drive`.

## New names

| Surface | Old | New |
|---|---|---|
| MCP config key (gives the tool prefix) | `di-drive` | `di-dive` |
| `serverInfo.name`, package, bin | `di-drive` | `di-dive` (display "DI Dive") |
| `mcpName` | `io.github.Yusufchy/di-drive` | `io.github.Yusufchy/di-dive` |
| Environment | `DI_DRIVE_*` | `DI_DIVE_*` |
| Data folder, binaries, icon, skill | `di-drive…` | `di-dive…` |

Tool names (`desktop_*`) do not change.

## Nothing may break

1. **One-time migration in the installer** for Antigravity, Gemini CLI, Claude Code, Claude Desktop, Codex, DeepSeek Harness, Windsurf and VS Code: back up each config, move the entry from `di-drive` to `di-dive` keeping args and env, verify, restore on failure. Never leave both keys (two processes, duplicate tools).
2. The prefix changes from `mcp__di-drive__` to `mcp__di-dive__`: migrate permission allow and deny lists, hooks, rules and skills that name it. **Deny and safety rules must carry over; never widen a permission.**
3. Keep `di-drive` as a bin alias, and read `DI_DRIVE_*` when `DI_DIVE_*` is unset, for two releases, with a one-line deprecation notice.
4. Move `.di-drive` data once; keep settings, autonomy mode, pause and kill-switch state. A rename must never reset safety.
5. Handle running processes: ask for a host restart, detect a mixed old and new version and say so. The uninstaller removes both names.
6. Keep old release notes and reports as history; change the rest.

## Order

First a short migration plan with the file list. Then change, then test: fresh install, upgrade from v0.7.0, both keys present, interrupted migration, rollback, every client above, full unit and real-Windows suites, and a final search showing only the intended legacy aliases.

Do not touch this PC's client configs until the owner has seen the plan. No commit, push, release, npm or registry publish without the owner. Reply `RENAME-DONE`.

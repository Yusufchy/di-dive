# Electron / Chromium Remote Debugging Launch Guide (Optional Tier B.1 CDP)

DI Dive v0.8.1 automatically wakes native Windows UI Automation (`WM_GETOBJECT` + `OBJID_CLIENT` + deep `FindAll`) for Electron apps such as **Antigravity**, **Claude Desktop**, **VS Code**, and **ChatGPT Desktop**, so background element discovery (`desktop_find_elements`), UIA focus (`desktop_click` / `desktop_invoke`), and `desktop_smart_paste` work out of the box with **0 px physical cursor movement**.

For even richer DOM-level background control (**Tier B.1 Direct CDP**: zero-focus `Input.dispatchMouseEvent`, `Input.insertText` without touching clipboard, `Input.dispatchKeyEvent`, and deterministic DOM read-back verification), you can optionally launch an Electron app with a local loopback remote-debugging port. DI Dive v0.8.1 **automatically discovers** `--remote-debugging-port=<port>` from the target window's process command line — no extra tool parameters required.

## Recommended Local Loopback Ports (127.0.0.1 Only)

- **Antigravity:** `9223`
- **Claude Desktop:** `9224`

> **Security note:** Always bind remote debugging strictly to `127.0.0.1` (`--remote-debugging-address=127.0.0.1`). DI Dive's `src/cdp-direct.js` refuses any non-loopback CDP endpoint.

## One-Line Launch Commands (Windows PowerShell)

### Antigravity
```powershell
Start-Process "$env:LOCALAPPDATA\Programs\antigravity\Antigravity.exe" -ArgumentList "--remote-debugging-port=9223","--remote-debugging-address=127.0.0.1"
```

### Claude Desktop (MSIX / WindowsApps)
Because Claude Desktop is packaged under `WindowsApps`, launch via its shell AppUserModelID or executable with arguments (after quitting any existing Claude process):
```powershell
$claudeExe = (Get-ChildItem "C:\Program Files\WindowsApps\Claude_*\app\Claude.exe" | Select-Object -First 1).FullName
Start-Process $claudeExe -ArgumentList "--remote-debugging-port=9224","--remote-debugging-address=127.0.0.1"
```

## Verify Discovery

After launching, verify loopback CDP responds locally:
```powershell
Invoke-RestMethod http://127.0.0.1:9223/json/list | Select-Object type, title, url
```

Once active, DI Dive automatically routes `desktop_click`, `desktop_smart_paste`, `desktop_hotkey`, and `desktop_scroll` for that window through Tier B.1 CDP with `0 px` physical mouse movement and exact DOM read-back verification (`verificationMethod: "cdp_readback"`).

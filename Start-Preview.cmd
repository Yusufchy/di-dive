@echo off
setlocal
cd /d "%~dp0"
set "DI_DRIVE_STATE_DIR=%LOCALAPPDATA%\DI-Drive-Preview"
set "DI_DRIVE_PORT=17429"
node src\mcp-server.js hud --port=17429 --open-preview
if errorlevel 1 pause

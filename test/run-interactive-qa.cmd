@echo off
setlocal
cd /d "%~dp0.."
call npm test > "%~dp0interactive-qa.log" 2>&1
set "TEST_EXIT=%ERRORLEVEL%"
echo EXIT_CODE=%TEST_EXIT%>> "%~dp0interactive-qa.log"
set "DI_DRIVE_STATE_DIR=%LOCALAPPDATA%\DI-Drive-Preview"
set "DI_DRIVE_PORT=17429"
node src\mcp-server.js doctor > "%~dp0interactive-doctor.log" 2>&1
exit /b %TEST_EXIT%

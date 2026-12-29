@echo off
setlocal
cd /d "%~dp0"
echo Installing DI Dive from %CD%
call npm run install-hosts
if errorlevel 1 (
  echo DI Dive installation failed. Existing registrations may need review.
  pause
  exit /b 1
)
echo Install complete. Check the DI Dive Desktop icon and restart AI clients to reload their DI Dive connection.
pause

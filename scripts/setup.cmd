@echo off
pushd "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [setup] Node.js ^(^>= 20^) was not found in PATH.
  echo [setup] Install Node.js LTS from https://nodejs.org/ or run:
  echo         winget install OpenJS.NodeJS.LTS
  echo [setup] After installing Node.js, reopen this script and fully restart Antigravity.
  echo.
  pause
  exit /b 1
)
node scripts\setup-sidecar.mjs %*
if errorlevel 1 (
  echo.
  echo [setup] Failed with exit code %ERRORLEVEL%.
  pause
  exit /b %ERRORLEVEL%
)
echo.
echo [setup] Done. You can open this folder in Antigravity 2.0 now.
echo [setup] Tip: If you just installed Node.js, fully restart Antigravity (not just Reload Window).
pause

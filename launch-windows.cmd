@echo off
setlocal
set "SCRIPT=%~dp0launch-windows.mjs"

where node >nul 2>&1
if %errorlevel%==0 (
  node "%SCRIPT%" %*
  exit /b %errorlevel%
)

set "BUN="
for /f "delims=" %%F in ('dir /b /s "%USERPROFILE%\.cache\magpie\bun\magpie-bun.exe" 2^>nul') do set "BUN=%%F"
if defined BUN (
  "%BUN%" "%SCRIPT%" %*
  exit /b %errorlevel%
)

echo Could not find node or magpie-bun.exe to run %SCRIPT%.
pause
exit /b 1

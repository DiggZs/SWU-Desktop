@echo off
rem Builds the app's interface for everyday use (client\.next-prod). The launcher starts this build when it is newer
rem than the interface's source; otherwise it falls back to the slower development server. Run this again after
rem changing anything under client\src. It takes a few minutes and does not disturb an app that is running.
setlocal
cd /d "%~dp0..\client"
set "PATH=%~dp0node26;%PATH%"
set NEXT_DIST_DIR=.next-prod
set SWU_LOCAL_BUILD=true
set SWU_BUILD_CPUS=2
set NEXT_TELEMETRY_DISABLED=1
rem the app's own game server address is built into the interface (tools\app-ports.js), over the development one
for /f "delims=" %%U in ('node -p "require('../tools/app-ports').gameServerUrl"') do set "NEXT_PUBLIC_ROOT_URL=%%U"
for /f "delims=" %%U in ('node -p "require('../tools/app-ports').interfaceOrigin"') do set "NEXTAUTH_URL=%%U"
call node node_modules\next\dist\bin\next build
if errorlevel 1 (
  echo The build failed. The app keeps using the development server.
  exit /b 1
)
echo Built. The next start of SWU Desktop uses it.

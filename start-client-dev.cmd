@echo off
cd /d "%~dp0client"
set "PATH=%~dp0tools\node26;%PATH%"
call npm run dev

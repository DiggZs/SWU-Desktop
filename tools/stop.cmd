@echo off
rem Stops SWU Desktop if it was left running from this folder: its launcher, and with it the servers and the window it
rem started. Servers whose launcher is already gone stop by themselves within a few seconds (tools\server-guard.js).
rem The development servers (npm run dev, on 9500 and 3000) are left alone.
set "SWU_NODE=%~dp0node26\node.exe"
powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter 'Name = ''node.exe''' | Where-Object { $_.ExecutablePath -eq $env:SWU_NODE -and $_.CommandLine -like '*launcher.js*' } | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }"
echo SWU Desktop stopped.

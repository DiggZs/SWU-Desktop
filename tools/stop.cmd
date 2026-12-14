@echo off
rem Stops the SWU Desktop servers (game server on port 38918, interface on port 38917: tools\app-ports.js) if they were
rem left running. The development servers (npm run dev, on 9500 and 3000) are left alone.
for %%P in (38918 38917) do (
  for /f "tokens=5" %%I in ('netstat -ano ^| findstr /r /c:":%%P .*LISTENING"') do taskkill /PID %%I /T /F >nul 2>&1
)
echo SWU Desktop servers stopped.

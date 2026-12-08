@echo off
rem Stops the SWU Desktop servers (game server on port 9500, client on port 3000) if they were left running.
for %%P in (9500 3000) do (
  for /f "tokens=5" %%I in ('netstat -ano ^| findstr /r /c:":%%P .*LISTENING"') do taskkill /PID %%I /T /F >nul 2>&1
)
echo SWU Desktop servers stopped.

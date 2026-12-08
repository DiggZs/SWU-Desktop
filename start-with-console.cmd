@echo off
rem Same as "SWU_Desktop.vbs", but keeps a console open that shows what the launcher is doing.
cd /d "%~dp0"
"%~dp0tools\node26\node.exe" "%~dp0tools\launcher.js"

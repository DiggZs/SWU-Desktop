@echo off
rem Releases this development copy to the installed SWU Desktop (see tools\update\release.js):
rem   tools\release.cmd            the installed copy updates the next time it starts
rem   tools\release.cmd --restart  and restart it now, so it updates at once
rem   tools\release.cmd --publish --notes "..." [--point "..."]   also publish it on GitHub, with the Mac builds (--no-mac: without)
rem Build the engine (npm run build in engine) and the interface (tools\build-client.cmd) first.
"%~dp0node26\node.exe" "%~dp0update\release.js" %*

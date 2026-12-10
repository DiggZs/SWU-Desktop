@echo off
rem Adds the Mac builds (Apple silicon and Intel) to the latest release on GitHub, after tools\release.cmd --publish
rem (see tools\update\release-mac.js). Another release: tools\release-mac.cmd --tag v2026.12.10.1530
"%~dp0node26\node.exe" "%~dp0update\release-mac.js" %*

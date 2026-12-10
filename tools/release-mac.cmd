@echo off
rem Adds the Mac builds (Apple silicon and Intel) to the latest release on GitHub, when it was published with
rem tools\release.cmd --publish --no-mac (see tools\update\release-mac.js). Another release: --tag v2026.12.10.1530
"%~dp0node26\node.exe" "%~dp0update\release-mac.js" %*

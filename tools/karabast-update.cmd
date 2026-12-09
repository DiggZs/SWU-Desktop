@echo off
rem Takes Karabast's latest engine and client and merges them into SWU Desktop in a folder of its own
rem (%USERPROFILE%\.swu-desktop\karabast-merge). See tools\karabast-update.js. --status only reports;
rem --finish merges karabast-update into main once GitHub's checks have passed on it.
"%~dp0node26\node.exe" "%~dp0karabast-update.js" %*

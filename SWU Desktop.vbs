' Starts SWU Desktop without a console window. Logs are written to the logs folder.
Set shell = CreateObject("WScript.Shell")
root = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
shell.Run """" & root & "\tools\node26\node.exe"" """ & root & "\tools\launcher.js""", 0, False

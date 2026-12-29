' DI Dive Windowless Desktop Launcher (zero console window)
Option Explicit
Dim shell, cmd
Set shell = CreateObject("WScript.Shell")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & "D:\workspace\di-dive\scripts\launch-di-drive.ps1" & """"
shell.Run cmd, 0, False

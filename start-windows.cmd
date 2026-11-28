@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-windows.ps1" %*
set "LD_EXIT=%ERRORLEVEL%"
if not "%LD_EXIT%"=="0" pause
exit /b %LD_EXIT%

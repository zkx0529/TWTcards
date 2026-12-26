@echo off
rem ============================================================
rem  TWTcards one-click port release
rem  Default ports : 8787 (db / recognition api)
rem                28887 (storefront)
rem                   28888 (admin)
rem  Usage:
rem    double-click this file
rem    kill-ports.bat 8787 28887 5173   (custom ports)
rem  Scope: only processes listening on those ports + leftover
rem         node.exe of this project. Other programs untouched.
rem  If a port stays occupied, right-click this file and choose
rem  "Run as administrator".
rem ============================================================
setlocal enabledelayedexpansion
cd /d "%~dp0"
title TWTcards - Kill Ports

set "PORTS=8787 28887 28888"
if not "%~1"=="" set "PORTS=%*"

echo ============================================
echo  TWTcards port killer
echo  Ports : %PORTS%
echo ============================================
echo.

set "ARGS="
for %%P in (%PORTS%) do set "ARGS=!ARGS! %%P"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kill-ports.ps1" !ARGS!
set "RC=%errorlevel%"

echo.
if "%RC%"=="0" (
  echo Done.
) else (
  echo Script exited with code %RC%.
)
echo.
pause
exit /b %RC%
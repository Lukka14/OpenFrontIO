@echo off
rem OpenPlus: double-click to run the multiplayer games on this PC.
rem Same as: powershell -ExecutionPolicy Bypass -File deploy\pc-host.ps1
rem Then pick "My PC" in the Account page's Game server card on the website.
rem Close this window (or press Ctrl+C) to stop.
title OpenPlus PC server
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\pc-host.ps1"
echo.
pause

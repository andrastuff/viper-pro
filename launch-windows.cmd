@echo off
rem Viper Pro: double-click to set up (first time) and start core + UI, then the browser opens.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch-windows.ps1" %*

@echo off
rem Viper Pro service control on Windows: viper status | start | stop | restart [core|ui|all] [--dry-run]
node "%~dp0scripts\service.mjs" %*

# Viper Pro launcher for Windows. Double-click launch-windows.cmd, or run:
#   powershell -ExecutionPolicy Bypass -File .\launch-windows.ps1 [--no-open]
# Checks Node, then runs setup on the first start and starts production core + UI. All logic lives in the
# Node scripts so Windows, macOS and Linux behave the same.
$ErrorActionPreference = "Stop"
# Uppercase drive letter: Vitest/Next on Windows load modules twice from a lowercase "d:\" path.
$root = (Resolve-Path $PSScriptRoot).Path
if ($root -match '^[a-z]:') { $root = $root.Substring(0, 1).ToUpper() + $root.Substring(1) }
Set-Location $root

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "Node.js is not installed. Install Node 22.16 or newer from https://nodejs.org, then run this again." -ForegroundColor Red
  Read-Host "Press Enter to close" | Out-Null
  exit 1
}

node scripts/start.mjs --open @args
$code = $LASTEXITCODE
if ($code -ne 0) { Read-Host "Viper Pro stopped with an error. Press Enter to close" | Out-Null }
exit $code

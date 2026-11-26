# Viper Pro service control on Windows (PowerShell):
#   .\viper start [core|ui|all] [--prod|--dev] [--dry-run]
#   .\viper status [core|ui|all]
#   .\viper restart [core|ui|all] [--delay seconds] [--dry-run]
#   .\viper stop [core|ui|all]
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Command = "status",
  [Parameter(Position = 1)]
  [string]$Target = "all",
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$RemainingArgs
)

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "Node.js tidak ditemukan di PATH. Pasang Node 22.16+ dari https://nodejs.org" -ForegroundColor Red
  exit 1
}

$scriptPath = Join-Path $PSScriptRoot "scripts\service.mjs"
& node $scriptPath $Command $Target @RemainingArgs
exit $LASTEXITCODE

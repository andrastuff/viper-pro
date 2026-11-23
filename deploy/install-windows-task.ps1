# Viper Pro on Windows: start in production mode when you sign in, restart after a crash.
#
#   powershell -ExecutionPolicy Bypass -File deploy\install-windows-task.ps1            register (current user, no admin)
#   powershell -ExecutionPolicy Bypass -File deploy\install-windows-task.ps1 -Remove    unregister
#
# Finish the first run once with the launcher (npm run dev) before registering. The task runs `node scripts\start.mjs`
# hidden; logs are in .viper\logs\core.log and ui.log. Stop it with `viper stop` or from Task Scheduler.
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$taskName = 'Viper Pro'
$root = Split-Path -Parent $PSScriptRoot

if ($Remove) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed scheduled task '$taskName'."
    return
}

$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Test-Path (Join-Path $root '.viper\state\setup.json'))) {
    throw 'Viper Pro is not set up yet. Run the launcher once (npm run dev), finish onboarding, then register the task.'
}

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$(Join-Path $root 'scripts\start.mjs')`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
# Restart up to 3 times a minute apart if the supervisor itself exits with an error; never stop a long-running task.
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -Hidden
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'Viper Pro (production mode): scripts\start.mjs' -Force | Out-Null
Write-Host "Registered '$taskName': Viper Pro starts in production mode when $env:USERNAME signs in."
Write-Host "Start it now:  Start-ScheduledTask -TaskName '$taskName'"

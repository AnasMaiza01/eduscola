# Register EduScola as a Windows service. This does not install PostgreSQL,
# Node, or an MSI. It only registers the process.
#
# Preferred: NSSM (https://nssm.cc), installed by the operator.
#   powershell -File deploy\local\windows\service.ps1 -EnvFile C:\ProgramData\EduScola\eduscola.env -Nssm C:\Tools\nssm.exe
#
# Without NSSM, the script creates an ONSTART scheduled task that runs
# run-eduscola.cmd. Node does not speak the Windows service control protocol
# itself, so a task is the fallback that does not add a third-party binary.
param(
  [Parameter(Mandatory = $true)][string]$EnvFile,
  [string]$Nssm = '',
  [string]$TaskName = 'EduScola'
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "env file not found: $EnvFile" }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$runner = Join-Path $PSScriptRoot 'run-eduscola.cmd'
if ($Nssm -and (Test-Path -LiteralPath $Nssm)) {
  & $Nssm install $TaskName node (Join-Path $root 'node_modules\ts-node\dist\bin.js')
  & $Nssm set $TaskName AppDirectory $root
  & $Nssm set $TaskName AppParameters "-r tsconfig-paths/register apps/server/src/dev.ts"
  & $Nssm set $TaskName AppEnvironmentExtra "EDUSCOLA_DEPLOYMENT=local" "EDUSCOLA_ENV_FILE=$EnvFile"
  & $Nssm set $TaskName AppExit Default Restart
  & $Nssm set $TaskName Start SERVICE_AUTO_START
  Write-Output "Service $TaskName installed with NSSM. Start it with: $Nssm start $TaskName"
  exit 0
}
$action = "cmd.exe /c set EDUSCOLA_ENV_FILE=$EnvFile&& `"$runner`""
schtasks /Create /TN $TaskName /SC ONSTART /RL LIMITED /F /TR $action | Out-Host
Write-Output "Scheduled task $TaskName runs at startup. Install NSSM and re-run this script for a real service."

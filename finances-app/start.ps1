# Point d'entrée unique : installe si besoin, construit le frontend, puis lance l'application.
# Utilisation : powershell -ExecutionPolicy Bypass -File start.ps1   (ou clic droit > Exécuter avec PowerShell)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Ensure-Deps($dir) {
    if (-not (Test-Path (Join-Path $root "$dir\node_modules"))) {
        Write-Host "> Installation des dependances ($dir)..." -ForegroundColor Cyan
        npm --prefix (Join-Path $root $dir) install --no-fund --no-audit
        if ($LASTEXITCODE -ne 0) { throw "npm install a echoue pour $dir" }
    }
}

Ensure-Deps 'backend'
Ensure-Deps 'frontend'

if (-not (Test-Path (Join-Path $root 'frontend\dist'))) {
    Write-Host '> Construction du frontend...' -ForegroundColor Cyan
    npm --prefix (Join-Path $root 'frontend') run build
    if ($LASTEXITCODE -ne 0) { throw 'vite build a echoue' }
}

Write-Host '> Ouverture du navigateur dans quelques secondes...' -ForegroundColor DarkGray
Start-Job {
    Start-Sleep -Seconds 6
    Start-Process 'http://localhost:3002'
} | Out-Null

Write-Host 'Demarrage du serveur sur http://localhost:3002 (Ctrl+C pour arreter)' -ForegroundColor Green
npm --prefix (Join-Path $root 'backend') run server

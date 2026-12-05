<#
.SYNOPSIS
    Start both PaySplit backend (FastAPI) and frontend (Vite) for local development.
#>
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendDir = Join-Path $repoRoot "backend"
$frontendDir = Join-Path $repoRoot "frontend"

$venvPython = Join-Path $backendDir ".venv\Scripts\python.exe"
$pythonExe = if (Test-Path $venvPython) { $venvPython } else { "python" }

Write-Host "Applying database migrations..." -ForegroundColor Cyan
Push-Location $backendDir
try {
    & $pythonExe -m alembic upgrade head
} finally {
    Pop-Location
}

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$backendProc = Start-Process -FilePath $pythonExe `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--reload", "--reload-dir", "app", "--host", "127.0.0.1", "--port", "8000" `
    -WorkingDirectory $backendDir `
    -PassThru

try {
    Write-Host "Starting Vite frontend on http://localhost:5173 ..." -ForegroundColor Cyan
    Push-Location $frontendDir
    try {
        npm run dev
    } finally {
        Pop-Location
    }
} finally {
    if ($backendProc -and -not $backendProc.HasExited) {
        Write-Host "Stopping FastAPI backend..." -ForegroundColor Yellow
        Stop-Process -Id $backendProc.Id -Force -ErrorAction SilentlyContinue
    }
}

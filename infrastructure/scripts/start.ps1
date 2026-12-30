[CmdletBinding()]
param(
    [switch]$NoBuild
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location -LiteralPath $root

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker no está instalado o no está en el PATH. Instala Docker Desktop y vuelve a intentarlo."
}

if (-not (Test-Path -LiteralPath (Join-Path $root ".env"))) {
    Copy-Item -LiteralPath (Join-Path $root ".env.example") -Destination (Join-Path $root ".env")
    Write-Host "Se creó .env a partir de .env.example. Completa las credenciales y revisa los valores locales."
}

if ($NoBuild) {
    & docker compose up -d
} else {
    & docker compose up -d --build
}

if ($LASTEXITCODE -ne 0) {
    throw "docker compose up falló con código $LASTEXITCODE"
}

Write-Host ""
Write-Host "UNYX Storage iniciado. Servicios:"
& docker compose ps
Write-Host ""
Write-Host "API:        http://localhost:4000"
Write-Host "Swagger:    http://localhost:4000/docs"
Write-Host "PostgreSQL: localhost:5433"

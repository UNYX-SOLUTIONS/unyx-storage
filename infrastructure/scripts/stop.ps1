[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location -LiteralPath $root

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker no está instalado o no está en el PATH."
}

# Detiene y elimina contenedores y red del proyecto. Los volúmenes se conservan.
& docker compose down

if ($LASTEXITCODE -ne 0) {
    throw "docker compose down falló con código $LASTEXITCODE"
}

Write-Host "UNYX Storage detenido. Los volúmenes de datos se conservaron."

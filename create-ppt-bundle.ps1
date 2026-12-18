# create-ppt-bundle.ps1
# Rebuilds vendor/pptx-viewer.bundle.js (MIT) from pptxviewjs, jszip, and chart.js

$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DocsDir = Join-Path $RootDir 'docs'
$VendorDir = Join-Path $DocsDir 'vendor'
$OutFile = Join-Path $VendorDir 'pptx-viewer.bundle.js'
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jamin-ppt-build-" + [Guid]::NewGuid().ToString('N'))

try {
    New-Item -ItemType Directory -Path $VendorDir -Force | Out-Null
    New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

    Push-Location $TempDir

    Write-Host 'Initializing temporary build workspace...' -ForegroundColor Cyan
    npm init -y | Out-Null

    Write-Host 'Installing pptxviewjs, jszip, chart.js, and esbuild...' -ForegroundColor Cyan
    npm install --no-fund --no-audit pptxviewjs jszip chart.js esbuild

    $EsbuildBin = Join-Path $TempDir 'node_modules\.bin\esbuild.cmd'
    if (-not (Test-Path $EsbuildBin)) {
        throw "esbuild binary not found at $EsbuildBin"
    }

    Write-Host "Bundling $OutFile..." -ForegroundColor Cyan
    'export * from "pptxviewjs"; export { default as JSZip } from "jszip";' | & $EsbuildBin `
        --bundle `
        --minify `
        --format=esm `
        --loader=js `
        --outfile="$OutFile"

    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutFile)) {
        throw 'esbuild failed to generate pptx-viewer.bundle.js'
    }

    $SizeKB = [Math]::Round((Get-Item $OutFile).Length / 1KB, 1)
    Write-Host "Success! Created $OutFile ($SizeKB KB)" -ForegroundColor Green
}
finally {
    Pop-Location -ErrorAction SilentlyContinue
    if (Test-Path $TempDir) {
        Remove-Item -Recurse -Force $TempDir -ErrorAction SilentlyContinue
    }
}

# Stop on any error
$ErrorActionPreference = "Stop"

$ProjectDir = ".\encode-flac-bundle"
$OutFile = ".\docs\vendor\encode-flac.bundle.js"

Write-Host "1. Creating temporary workspace at $ProjectDir..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $ProjectDir | Out-Null
Push-Location $ProjectDir

try {
    Write-Host "2. Initializing npm and installing @audio/encode-flac + esbuild..." -ForegroundColor Cyan
    npm init -y | Out-Null
    npm install @audio/encode-flac esbuild --no-audit --no-fund

    Write-Host "3. Creating entry point..." -ForegroundColor Cyan
    # Re-export the default encoder function so it's accessible in the bundle
    Set-Content -Path "entry.js" -Value "export { default } from '@audio/encode-flac';"

    Write-Host "4. Bundling into a single ES module (with inline WASM)..." -ForegroundColor Cyan
    npx esbuild entry.js `
        --bundle `
        --format=esm `
        --platform=browser `
        --minify `
        --loader:.wasm=binary `
        --outfile="..\$OutFile"

    Write-Host "Success! Bundle created at: $OutFile" -ForegroundColor Green
}
finally {
    Pop-Location
    # Optional: Uncomment the line below to automatically delete the temp folder after building
    # Remove-Item -Recurse -Force $ProjectDir
}

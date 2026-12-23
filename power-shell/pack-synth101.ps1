# pack-synth101.ps1
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$esbuild = Join-Path $repoRoot 'node_modules\.bin\esbuild.cmd'
if (-not (Test-Path $esbuild)) {
    throw 'esbuild not found in node_modules. Run npm ci first.'
}

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jamin-synth101-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    $extractDir = Join-Path $tempDir 'extracted'
    Write-Host 'Downloading boourns/burns-audio-wam source...'
    npx --yes degit boourns/burns-audio-wam $extractDir

    if (Test-Path (Join-Path $extractDir 'package.json')) {
        Write-Host 'Installing Synth-101 build dependencies...'
        Push-Location $extractDir
        try {
            npm install --no-audit --no-fund --silent
        } finally {
            Pop-Location
        }
    }

    $descFile = Get-ChildItem -Path $extractDir -Filter 'descriptor.json' -Recurse -File |
        Where-Object { $_.FullName -notmatch 'node_modules' -and ((Get-Content $_.FullName -Raw | ConvertFrom-Json).name) -imatch 'synth-?101' } |
        Select-Object -First 1

    if (-not $descFile) {
        throw 'Could not find Synth-101 descriptor.json in boourns/burns-audio-wam.'
    }

    $srcDir = $descFile.Directory.FullName
    $stageRoot = Join-Path $tempDir 'stage'
    $stageDir = Join-Path $stageRoot 'USER_WAM\synth101'
    New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

    Copy-Item -Path $descFile.FullName -Destination (Join-Path $stageDir 'descriptor.json') -Force
    Get-ChildItem -Path $srcDir -File | Where-Object { $_.Extension -in @('.png', '.jpg', '.svg', '.css', '.wasm', '.json') } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $stageDir $_.Name) -Force
    }

    $entry = Get-ChildItem -Path $srcDir -File |
        Where-Object { $_.Name -in @('index.tsx', 'index.ts', 'index.jsx', 'index.js') } |
        Select-Object -First 1
    if (-not $entry) { throw "No index entry file found in $srcDir" }

    $outIndex = Join-Path $stageDir 'index.js'
    Write-Host "Bundling $($entry.Name) with esbuild..."
    & $esbuild $entry.FullName --bundle --format=esm --platform=browser "--outfile=$outIndex"

    Get-ChildItem -Path $srcDir -File |
        Where-Object { $_.BaseName -imatch 'processor|worklet' -and $_.Extension -in @('.ts', '.js', '.mts', '.mjs') } |
        ForEach-Object {
            $outWorklet = Join-Path $stageDir "$($_.BaseName).js"
            & $esbuild $_.FullName --bundle --format=esm --platform=browser "--outfile=$outWorklet"
        }

    $zipOut = Join-Path $repoRoot 'wam-instrument-synth101.zip'
    if (Test-Path $zipOut) { Remove-Item $zipOut -Force }

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::Open($zipOut, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -Path $stageRoot -Recurse -File | ForEach-Object {
            $entryName = $_.FullName.Substring($stageRoot.Length + 1).Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $zip.Dispose() }

    Write-Host "Created: $zipOut"
} finally {
    if (Test-Path $tempDir) { Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue }
}

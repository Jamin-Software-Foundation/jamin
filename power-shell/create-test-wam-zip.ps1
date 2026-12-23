# create-test-wam-zip.ps1
param(
    [string]$Plugin = '',
    [switch]$AllEffects
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jamin-wam-zip-" + [System.Guid]::NewGuid().ToString('N'))

New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    Push-Location $tempDir
    try {
        $tgzName = (npm pack '@toneflix/studio-wams' --quiet | Select-Object -Last 1).Trim()
        tar -xzf $tgzName
    } finally {
        Pop-Location
    }

    $pluginsRoot = Join-Path $tempDir 'package\plugins'
    $catalog = Get-Content (Join-Path $pluginsRoot 'plugins.json') -Raw | ConvertFrom-Json

    if (-not $Plugin -and -not $AllEffects) {
        Write-Host "Available plugins in @toneflix/studio-wams:`n"
        $catalog | ForEach-Object {
            $kind = if ($_.isInstrument) { 'Instrument' } else { 'Effect' }
            Write-Host ("  - {0,-22} [{1}] ({2})" -f $_.name, $kind, $_.path)
        }
        Write-Host "`nUsage:"
        Write-Host '  ./create-test-wam-zip.ps1 -Plugin "Chorus"   # Pack one plugin'
        Write-Host '  ./create-test-wam-zip.ps1 -AllEffects        # Pack all audio effects into one ZIP'
        return
    }

    $selected = if ($AllEffects) {
        $catalog | Where-Object { -not $_.isInstrument }
    } else {
        $match = $catalog | Where-Object { $_.name -ieq $Plugin } | Select-Object -First 1
        if (-not $match) { $match = $catalog | Where-Object { $_.name -imatch [regex]::Escape($Plugin) } | Select-Object -First 1 }
        if (-not $match) {
            $names = ($catalog | ForEach-Object { $_.name }) -join ', '
            throw "Plugin '$Plugin' not found. Available: $names"
        }
        @($match)
    }

    $stageWamRoot = Join-Path $tempDir 'stage\USER_WAM'
    New-Item -ItemType Directory -Path $stageWamRoot -Force | Out-Null

    foreach ($item in $selected) {
        $relFolder = Split-Path ($item.path.TrimStart('.', '/')) -Parent
        $sourceDir = Join-Path $pluginsRoot $relFolder
        $slug = ($item.name.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')

        $stageDir = Join-Path $stageWamRoot $slug
        New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
        Copy-Item -Path (Join-Path $sourceDir '*') -Destination $stageDir -Recurse -Force

        $entryLeaf = Split-Path $item.path -Leaf
        if ($entryLeaf -ne 'index.js' -and (Test-Path (Join-Path $stageDir $entryLeaf))) {
            Copy-Item -Path (Join-Path $stageDir $entryLeaf) -Destination (Join-Path $stageDir 'index.js') -Force
        }
        $item | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $stageDir 'descriptor.json') -Encoding UTF8
        Write-Host "  + Staged: $($item.name) -> USER_WAM/$slug/"
    }

    $zipName = if ($AllEffects) { 'studio-wams-effects.zip' } else { "wam-$(($selected[0].name.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')).zip" }
    $zipOut = Join-Path $repoRoot $zipName

    if (Test-Path $zipOut) { Remove-Item $zipOut -Force }

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stageRoot = Join-Path $tempDir 'stage'
    $zipArchive = [System.IO.Compression.ZipFile]::Open($zipOut, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -Path $stageRoot -Recurse -File | ForEach-Object {
            $entryName = $_.FullName.Substring($stageRoot.Length + 1).Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zipArchive,
                $_.FullName,
                $entryName,
                [System.IO.Compression.CompressionLevel]::Optimal
            ) | Out-Null
        }
    } finally {
        $zipArchive.Dispose()
    }


    Write-Host "`nCreated ZIP ($($selected.Count) plugin(s)) at:"
    Write-Host "  $zipOut"
} finally {
    if (Test-Path $tempDir) { Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue }
}

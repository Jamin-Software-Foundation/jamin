# create-kb-verb.ps1
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repoRoot

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jamin-kb-verb-" + [System.Guid]::NewGuid().ToString('N'))
$targetDir = Join-Path $repoRoot 'docs\assets\USER_WAM\kb-verb'

New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    Write-Host 'Downloading @toneflix/studio-wams package...'
    Push-Location $tempDir
    try {
        $tgzName = (npm pack '@toneflix/studio-wams' --quiet | Select-Object -Last 1).Trim()
        if (-not $tgzName -or -not (Test-Path $tgzName)) {
            throw 'npm pack did not produce a tarball for @toneflix/studio-wams.'
        }

        Write-Host "Extracting $tgzName..."
        tar -xzf $tgzName
    } finally {
        Pop-Location
    }

    $extractedRoot = Join-Path $tempDir 'package'
    $pluginsRoot = Join-Path $extractedRoot 'plugins'

    Write-Host 'Files inside package/plugins:'
    Get-ChildItem -Path $pluginsRoot -Recurse -File | ForEach-Object {
        Write-Host ("  - " + $_.FullName.Substring($pluginsRoot.Length + 1))
    }

    $pluginsJsonPath = Join-Path $pluginsRoot 'plugins.json'
    $kbEntry = $null
    $kbVerbSource = $null

    if (Test-Path $pluginsJsonPath) {
        $catalog = Get-Content $pluginsJsonPath -Raw | ConvertFrom-Json
        $kbEntry = $catalog | Where-Object { $_.name -imatch 'kb\s*verb' -or $_.path -imatch 'kb-?verb' } | Select-Object -First 1
        if ($kbEntry -and $kbEntry.path) {
            $relFolder = Split-Path ($kbEntry.path.TrimStart('.', '/')) -Parent
            $candidate = Join-Path $pluginsRoot $relFolder
            if (Test-Path $candidate) { $kbVerbSource = Get-Item $candidate }
        }
    }

    if (-not $kbVerbSource) {
        $kbVerbSource = Get-ChildItem -Path $pluginsRoot -Directory -Recurse |
            Where-Object { $_.Name -imatch '^kb-?verb$' } |
            Select-Object -First 1
    }

    if (-not $kbVerbSource) {
        throw 'Could not locate KB Verb directory inside package/plugins.'
    }

    if (Test-Path $targetDir) {
        Remove-Item -Path $targetDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null

    Copy-Item -Path (Join-Path $kbVerbSource.FullName '*') -Destination $targetDir -Recurse -Force

    # Normalize entry file to index.js if packaged as index.mjs or similar
    $jsFiles = Get-ChildItem -Path $targetDir -File | Where-Object { $_.Extension -in @('.js', '.mjs') }
    if (-not (Test-Path (Join-Path $targetDir 'index.js')) -and $jsFiles.Count -gt 0) {
        $entryFile = if ($kbEntry -and $kbEntry.path) { Split-Path $kbEntry.path -Leaf } else { $jsFiles[0].Name }
        Copy-Item -Path (Join-Path $targetDir $entryFile) -Destination (Join-Path $targetDir 'index.js') -Force
    }

    # Ensure descriptor.json exists for Jamin's USER_WAM scanner
    $descOut = Join-Path $targetDir 'descriptor.json'
    if (-not (Test-Path $descOut)) {
        $descObj = if ($kbEntry) { $kbEntry } else {
            @{ name = 'KB Verb'; vendor = 'Toneflix'; apiVersion = '2.0.0'; isInstrument = $false; hasAudioInput = $true; hasAudioOutput = $true }
        }
        $descObj | ConvertTo-Json -Depth 5 | Set-Content -Path $descOut -Encoding UTF8
    }

    Write-Host "`nInstalled KB Verb to: $targetDir"
    Get-ChildItem -Path $targetDir -Recurse -File | ForEach-Object {
        Write-Host ("  * " + $_.FullName.Substring($repoRoot.Length + 1))
    }
} finally {
    if (Test-Path $tempDir) {
        Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

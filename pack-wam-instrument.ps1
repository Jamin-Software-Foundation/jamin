# pack-wam-instrument.ps1
param(
    [string]$Plugin = 'list'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jamin-wam-ex-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    $extractDir = Join-Path $tempDir 'extracted'
    Write-Host 'Downloading webaudiomodules/wam-examples...'
    npx --yes degit webaudiomodules/wam-examples $extractDir

    $descriptors = Get-ChildItem -Path $extractDir -Filter 'descriptor.json' -Recurse -File |
        Where-Object { $_.FullName -notmatch 'node_modules' } |
        ForEach-Object {
            $meta = Get-Content $_.FullName -Raw | ConvertFrom-Json
            $pkgDir = $_.Directory
            $hasJs = Test-Path (Join-Path $pkgDir.FullName 'index.js')
            [PSCustomObject]@{
                Dir          = $pkgDir
                DescFile     = $_.FullName
                PkgName      = $pkgDir.Name
                Name         = [string]$meta.name
                IsInstrument = [bool]$meta.isInstrument
                HasBuiltJs   = $hasJs
            }
        }

    if ($Plugin -eq 'list') {
        Write-Host "`nInstruments in webaudiomodules/wam-examples:`n"
        $descriptors | Where-Object { $_.IsInstrument -and $_.HasBuiltJs } | Sort-Object Name | ForEach-Object {
            Write-Host ("  - {0,-24} pkg={1}" -f $_.Name, $_.PkgName)
        }
        Write-Host "`nRun again with -Plugin <name> (e.g., -Plugin OBXD)"
        return
    }

    $picked = $descriptors |
        Where-Object { $_.HasBuiltJs -and ($_.PkgName -ieq $Plugin -or $_.Name -ieq $Plugin -or $_.Name -imatch [regex]::Escape($Plugin)) } |
        Select-Object -First 1

    if (-not $picked) {
        $avail = ($descriptors | Where-Object { $_.IsInstrument -and $_.HasBuiltJs } | ForEach-Object { "$($_.Name) ($($_.PkgName))" }) -join ', '
        throw "Instrument '$Plugin' not found. Available: $avail"
    }

    $slug = ($picked.PkgName.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
    $stageRoot = Join-Path $tempDir 'stage'
    $stageDir = Join-Path $stageRoot "USER_WAM\$slug"
    New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

    # Copy plugin folder as-is
    Copy-Item -Path (Join-Path $picked.Dir.FullName '*') -Destination $stageDir -Recurse -Force

    # Pull @webaudiomodules/sdk and @webaudiomodules/sdk-parammgr from npm so ../sdk/src/* and ../sdk-parammgr/src/* exist
    Push-Location $tempDir
    try {
        foreach ($pair in @(@('sdk', '@webaudiomodules/sdk'), @('sdk-parammgr', '@webaudiomodules/sdk-parammgr'))) {
            $folderName = $pair[0]
            $npmPkg = $pair[1]
            $tgz = (npm pack $npmPkg --quiet | Select-Object -Last 1).Trim()
            $unpackDir = Join-Path $tempDir "npm-$folderName"
            New-Item -ItemType Directory -Path $unpackDir -Force | Out-Null
            tar -xzf $tgz -C $unpackDir
            $sharedDest = Join-Path $stageRoot "USER_WAM\$folderName"
            New-Item -ItemType Directory -Path $sharedDest -Force | Out-Null
            Copy-Item -Path (Join-Path $unpackDir 'package\*') -Destination $sharedDest -Recurse -Force
        }
    } finally {
        Pop-Location
    }

    $zipOut = Join-Path $repoRoot "wam-instrument-$slug.zip"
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

    Write-Host "Created self-contained instrument ZIP: $zipOut"
} finally {
    if (Test-Path $tempDir) { Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue }
}

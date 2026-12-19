# wam-instrument-zip.ps1
param(
    [string]$Plugin = 'list',
    [string]$Repo = 'boourns/burns-audio-wam'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("jamin-wam-inst-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    $extractDir = Join-Path $tempDir 'extracted'
    Write-Host "Downloading $Repo snapshot..."
    npx --yes degit $Repo $extractDir

    $descriptors = Get-ChildItem -Path $extractDir -Filter 'descriptor.json' -Recurse -File |
        Where-Object { $_.FullName -notmatch 'node_modules' } |
        ForEach-Object {
            $meta = Get-Content $_.FullName -Raw | ConvertFrom-Json
            $kw = ($meta.keywords -join ' ')
            [PSCustomObject]@{
                Dir          = $_.Directory
                Folder       = $_.Directory.Name
                ParentFolder = $_.Directory.Parent.Name
                Name         = [string]$meta.name
                Vendor       = [string]$meta.vendor
                Keywords     = $kw
                IsInstrument = [bool]$meta.isInstrument
            }
        }

    if ($Plugin -eq 'list') {
        Write-Host "`nPlugins found in $Repo :`n"
        $descriptors | Sort-Object Name | ForEach-Object {
            $label = if ($_.Folder -ieq 'dist') { "$($_.ParentFolder)/dist" } else { $_.Folder }
            $tag = if ($_.IsInstrument) { 'Instrument' } else { 'Plugin' }
            Write-Host ("  - {0,-24} [{1}] folder={2} ({3})" -f $_.Name, $tag, $label, $_.Keywords)
        }
        Write-Host "`nRun again with -Plugin <name> to build the ZIP."
        return
    }

    $picked = $descriptors |
        Where-Object { $_.ParentFolder -ieq $Plugin -or $_.Folder -ieq $Plugin -or $_.Name -ieq $Plugin -or $_.Name -imatch [regex]::Escape($Plugin) } |
        Select-Object -First 1

    if (-not $picked) {
        $avail = ($descriptors | ForEach-Object { "$($_.Name) ($($_.ParentFolder)/$($_.Folder))" }) -join ', '
        throw "Plugin '$Plugin' not found in $Repo. Available: $avail"
    }

    $rawSlug = if ($picked.Folder -ieq 'dist') { $picked.ParentFolder } else { $picked.Folder }
    $slug = ($rawSlug.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
    $stageRoot = Join-Path $tempDir 'stage'
    $stageDir = Join-Path $stageRoot "USER_WAM\$slug"
    New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
    Copy-Item -Path (Join-Path $picked.Dir.FullName '*') -Destination $stageDir -Recurse -Force

    if (-not (Test-Path (Join-Path $stageDir 'index.js'))) {
        throw "Selected folder '$($picked.Dir.FullName)' has no built index.js (source-only package)."
    }

    $zipOut = Join-Path $repoRoot "wam-instrument-$slug.zip"
    if (Test-Path $zipOut) { Remove-Item $zipOut -Force }

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $outArchive = [System.IO.Compression.ZipFile]::Open($zipOut, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -Path $stageRoot -Recurse -File | ForEach-Object {
            $entryName = $_.FullName.Substring($stageRoot.Length + 1).Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $outArchive, $_.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal
            ) | Out-Null
        }
    } finally {
        $outArchive.Dispose()
    }

    Write-Host "Created instrument ZIP for '$($picked.Name)' at:"
    Write-Host "  $zipOut"
} finally {
    if (Test-Path $tempDir) { Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue }
}

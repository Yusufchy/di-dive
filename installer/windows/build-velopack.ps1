# DI Dive — Velopack (vpk) 1-Click User-Scope Installer & Delta Feed Builder
# Generates DI-Dive-win-Setup.exe, full/delta .nupkg packages, RELEASES feed,
# assets.win.json, and SHA256SUMS.txt. Supports optional Azure Trusted Signing.
# Compatible with Windows PowerShell 5.1+ and PowerShell 7+.

[CmdletBinding()]
param(
  [string]$Version = '',
  [string]$StageDir = '',
  [string]$OutputDir = '',
  [string]$Channel = 'win-x64',
  [string]$PackId = 'DigitalIntelligenceReview.DIDive',
  [string]$PackTitle = 'DI Dive',
  [string]$PackAuthors = 'Digital Intelligence Review',
  [string]$IconPath = '',
  [string]$MainExe = '',
  [string]$PreviousReleasesDir = '',
  [switch]$SignAzure,
  [switch]$SkipStage,
  [switch]$AllowDaemonFallback,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir '..\..')

if (-not $StageDir) { $StageDir = Join-Path $RepoRoot 'dist\windows\DI-Dive' }
if (-not $OutputDir) { $OutputDir = Join-Path $RepoRoot 'dist\windows\velopack' }
if (-not $IconPath) { $IconPath = Join-Path $RepoRoot 'assets\di-drive.ico' }

if (-not $Version) {
  $pkgPath = Join-Path $RepoRoot 'package.json'
  $pkg = Get-Content -Path $pkgPath -Raw | ConvertFrom-Json
  $Version = [string]$pkg.version
}

function Write-Info {
  param([string]$Message)
  Write-Host "[velopack] $Message"
}

function Invoke-AzureTrustedSign {
  param([string[]]$TargetFiles)

  $requiredVars = @(
    'AZURE_TENANT_ID',
    'AZURE_CLIENT_ID',
    'AZURE_CLIENT_SECRET',
    'AZURE_SIGN_ENDPOINT',
    'AZURE_SIGN_ACCOUNT',
    'AZURE_SIGN_PROFILE'
  )
  $missing = @($requiredVars | Where-Object { -not [Environment]::GetEnvironmentVariable($_) })
  if ($missing.Count -gt 0) {
    Write-Warning ("Azure Trusted Signing skipped; missing env vars: {0}" -f ($missing -join ', '))
    return
  }

  $signToolCmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
  $dlibPath = $env:AZURE_CODE_SIGNING_DLIB
  if (-not $signToolCmd -or -not $dlibPath -or -not (Test-Path $dlibPath)) {
    Write-Warning 'Azure Trusted Signing skipped; signtool.exe or AZURE_CODE_SIGNING_DLIB not available on host.'
    return
  }

  $metadataFile = Join-Path $env:TEMP ("di-dive-ats-{0}.json" -f $PID)
  $metadata = @{
    Endpoint = $env:AZURE_SIGN_ENDPOINT
    CodeSigningAccountName = $env:AZURE_SIGN_ACCOUNT
    CertificateProfileName = $env:AZURE_SIGN_PROFILE
  } | ConvertTo-Json
  Set-Content -Path $metadataFile -Value $metadata -Encoding UTF8

  try {
    foreach ($file in $TargetFiles) {
      if (-not (Test-Path $file)) { continue }
      Write-Info ("Signing with Azure Trusted Signing: {0}" -f $file)
      if ($DryRun) { continue }
      & $signToolCmd.Source sign /v /debug /fd SHA256 /tr 'http://timestamp.acs.microsoft.com' /td SHA256 /dlib $dlibPath /dmdf $metadataFile $file
      if ($LASTEXITCODE -ne 0) {
        throw "signtool Azure Trusted Signing failed for $file (exit $LASTEXITCODE)"
      }
    }
  } finally {
    if (Test-Path $metadataFile) {
      Remove-Item -Path $metadataFile -Force -ErrorAction SilentlyContinue
    }
  }
}

Write-Info ("Version   : {0}" -f $Version)
Write-Info ("StageDir  : {0}" -f $StageDir)
Write-Info ("OutputDir : {0}" -f $OutputDir)
Write-Info ("Channel   : {0}" -f $Channel)

if (-not $SkipStage) {
  Write-Info 'Staging bundle via scripts/build-sea.js --stage --bundle-node...'
  if (-not $DryRun) {
    $stageScript = Join-Path $RepoRoot 'scripts\build-sea.js'
    & node $stageScript --stage --bundle-node --out-dir $StageDir
    if ($LASTEXITCODE -ne 0) {
      throw "scripts/build-sea.js --stage failed (exit $LASTEXITCODE)"
    }
  }
}

if (-not $MainExe) {
  $guiLauncherExe = Join-Path $StageDir 'DI-Dive.exe'
  $seaExe = Join-Path $StageDir 'di-drive-core.exe'
  $nativeExe = Join-Path $StageDir 'native\windows\bin\di-drive-native.exe'
  if (Test-Path $guiLauncherExe) {
    $MainExe = 'DI-Dive.exe'
  } elseif (Test-Path $seaExe) {
    $MainExe = 'di-drive-core.exe'
  } elseif ($AllowDaemonFallback -and (Test-Path $nativeExe)) {
    $MainExe = 'native\windows\bin\di-drive-native.exe'
    Write-Warning 'DI-Dive.exe and di-drive-core.exe not found; using native\windows\bin\di-drive-native.exe because -AllowDaemonFallback was explicitly specified.'
  } elseif ($DryRun) {
    $MainExe = 'DI-Dive.exe'
    Write-Warning "Dry-run: DI-Dive.exe not yet staged in $StageDir; previewing vpk pack with --mainExe DI-Dive.exe."
  } else {
    throw "Missing GUI/SEA launcher executable in $StageDir (expected DI-Dive.exe or di-drive-core.exe). Run npm run build:native and scripts/build-sea.js --stage --bundle-node first, or pass -AllowDaemonFallback explicitly."
  }
}

$vpkCmd = Get-Command vpk -ErrorAction SilentlyContinue
if (-not $vpkCmd) {
  if ($DryRun) {
    Write-Warning 'vpk CLI not installed on this machine (dry-run continues). Install with: dotnet tool install -g vpk'
  } else {
    throw 'Velopack CLI (vpk) not found. Install via: dotnet tool install -g vpk'
  }
}

if (-not (Test-Path $OutputDir) -and -not $DryRun) {
  New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}

$vpkArgs = @(
  'pack',
  '--packId', $PackId,
  '--packVersion', $Version,
  '--packDir', $StageDir,
  '--mainExe', $MainExe,
  '--packTitle', $PackTitle,
  '--packAuthors', $PackAuthors,
  '--icon', $IconPath,
  '--outputDir', $OutputDir,
  '--channel', $Channel,
  '--runtime', 'win-x64',
  '--delta', 'BestSpeed',
  '--skipVeloAppCheck'
)

if ($PreviousReleasesDir -and (Test-Path $PreviousReleasesDir)) {
  Write-Info ("Downloading/using previous releases for 2s delta generation from: {0}" -f $PreviousReleasesDir)
  $vpkArgs += @('--releaseDir', $PreviousReleasesDir)
}

Write-Info ("Command: vpk {0}" -f ($vpkArgs -join ' '))

if ($DryRun) {
  Write-Info 'Dry-run complete (no Velopack artifacts written).'
  exit 0
}

if ($SignAzure) {
  $preSignTargets = @(
    (Join-Path $StageDir 'DI-Dive.exe'),
    (Join-Path $StageDir 'di-drive-core.exe'),
    (Join-Path $StageDir 'native\windows\bin\di-drive-native.exe')
  )
  Invoke-AzureTrustedSign -TargetFiles $preSignTargets
}

$env:VPK_SKIP_VELO_APP_CHECK = 'true'
& $vpkCmd.Source @vpkArgs
if ($LASTEXITCODE -ne 0) {
  throw "vpk pack failed (exit $LASTEXITCODE)"
}

# Provide canonical friendly filename DI-Dive-win-Setup.exe alongside Velopack feed output
$friendlySetup = Join-Path $OutputDir 'DI-Dive-win-Setup.exe'
$generatedSetups = @(
  Get-ChildItem -Path $OutputDir -Filter '*-Setup.exe' -File |
    Where-Object { $_.Name -ne 'DI-Dive-win-Setup.exe' } |
    Sort-Object LastWriteTime -Descending
)
if ($generatedSetups.Count -gt 0) {
  Copy-Item -Path $generatedSetups[0].FullName -Destination $friendlySetup -Force
  Write-Info ("Copied friendly installer alias: {0}" -f $friendlySetup)
} elseif (-not (Test-Path $friendlySetup)) {
  throw "Velopack pack completed but no *-Setup.exe was found in $OutputDir to create DI-Dive-win-Setup.exe."
}

# Ensure RELEASES feed exists for legacy Velopack/Squirrel clients when vpk emits assets.win.json
$releasesFeed = Join-Path $OutputDir 'RELEASES'
if (-not (Test-Path $releasesFeed)) {
  $nupkgs = @(Get-ChildItem -Path $OutputDir -Filter '*.nupkg' -File | Sort-Object Name)
  if ($nupkgs.Count -gt 0) {
    $lines = foreach ($pkgFile in $nupkgs) {
      $sha1 = (Get-FileHash -Path $pkgFile.FullName -Algorithm SHA1).Hash.ToUpperInvariant()
      "{0} {1} {2}" -f $sha1, $pkgFile.Name, $pkgFile.Length
    }
    Set-Content -Path $releasesFeed -Value $lines -Encoding ASCII
  }
}

if ($SignAzure) {
  $postSignTargets = @(Get-ChildItem -Path $OutputDir -Filter '*.exe' -File | ForEach-Object { $_.FullName })
  Invoke-AzureTrustedSign -TargetFiles $postSignTargets
}

# Write SHA256SUMS.txt
$checksumLines = Get-ChildItem -Path $OutputDir -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' } | Sort-Object Name | ForEach-Object {
  $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  "{0}  {1}" -f $hash, $_.Name
}
$checksumPath = Join-Path $OutputDir 'SHA256SUMS.txt'
Set-Content -Path $checksumPath -Value $checksumLines -Encoding ASCII
Write-Info ("Generated checksums: {0}" -f $checksumPath)
Write-Info 'Velopack packaging complete.'

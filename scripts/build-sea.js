#!/usr/bin/env node
/**
 * DI Dive — Pure Node.js Cross-Platform SEA Packager & Distribution Stager.
 *
 * Zero external runtime npm dependencies (Node.js >= 18, tested on Node 24).
 *
 * Subcommands:
 *   node scripts/build-sea.js --verify [--json] [--allow-missing-native]
 *   node scripts/build-sea.js --stage [--out-dir <path>] [--include-stt-model] [--json]
 *   node scripts/build-sea.js --stage --compile-sea   (optional; uses `postject` if installed)
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_STAGE_DIR = path.join(ROOT, 'dist', 'windows', 'DI-Dive');

const REQUIRED_SOURCE_PATHS = [
  'package.json',
  'src',
  'src/mcp-server.js',
  'src/config.js',
  'src/hub.js',
  'src/native-bridge.js',
  'ui',
  'ui/hud.html',
  'assets/di-drive.ico',
  'native/windows/build.js',
  'native/windows/DiDriveNative.cs',
  'scripts/install.js',
  'scripts/uninstall.js',
  'scripts/create-desktop-shortcut.js',
  'skills/di-drive-control/SKILL.md'
];

const NATIVE_WIN_EXE_REL = 'native/windows/bin/di-drive-native.exe';
const NATIVE_WIN_HASH_REL = 'native/windows/bin/di-drive-native.sha256';

const REQUIRED_PACKAGING_MANIFESTS = [
  'installer/windows/di-dive-setup.iss',
  'installer/windows/build-velopack.ps1',
  'installer/windows/AppxManifest.xml',
  'installer/macos/Info.plist',
  'installer/macos/entitlements.plist',
  'installer/macos/build-dmg.sh',
  'installer/macos/appcast.template.xml',
  'packaging/winget/DigitalIntelligenceReview.DIDive.yaml',
  'packaging/winget/DigitalIntelligenceReview.DIDive.installer.yaml',
  'packaging/winget/DigitalIntelligenceReview.DIDive.locale.en-US.yaml',
  'packaging/homebrew/di-dive.rb',
  '.github/workflows/release-cross-platform.yml'
];

const STAGE_SCRIPTS = [
  'scripts/install.js',
  'scripts/uninstall.js',
  'scripts/create-desktop-shortcut.js',
  'scripts/launch-di-drive.ps1',
  'scripts/launch-di-drive.vbs',
  'scripts/install-voice-model.py'
];

const STAGE_DOCS = [
  'package.json',
  'LICENSE',
  'README.md',
  'SECURITY.md'
];

function parseArgs(argv) {
  const args = {
    verify: false,
    stage: false,
    compileSea: false,
    includeSttModel: false,
    allowMissingNative: false,
    json: false,
    outDir: DEFAULT_STAGE_DIR
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--verify') args.verify = true;
    else if (token === '--stage') args.stage = true;
    else if (token === '--compile-sea') args.compileSea = true;
    else if (token === '--include-stt-model') args.includeSttModel = true;
    else if (token === '--allow-missing-native') args.allowMissingNative = true;
    else if (token === '--json') args.json = true;
    else if (token === '--out-dir' && argv[i + 1]) {
      args.outDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (token.startsWith('--out-dir=')) {
      args.outDir = path.resolve(token.slice('--out-dir='.length));
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  if (!args.verify && !args.stage && !args.help) {
    args.verify = true;
  }
  return args;
}

function readPackageJson(rootDir = ROOT) {
  const pkgPath = path.join(rootDir, 'package.json');
  const raw = fs.readFileSync(pkgPath, 'utf8');
  return JSON.parse(raw);
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

function countDirStats(dirPath) {
  let files = 0;
  let bytes = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files += 1;
        bytes += fs.statSync(full).size;
      }
    }
  }
  return { files, bytes };
}

function copyFilteredRecursive(src, dest, { excludeRelPaths = [], rootSrc = src } = {}) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const childSrc = path.join(src, entry.name);
      const rel = path.relative(rootSrc, childSrc).replace(/\\/g, '/');
      if (excludeRelPaths.some((ex) => rel === ex || rel.startsWith(`${ex}/`))) {
        continue;
      }
      copyFilteredRecursive(childSrc, path.join(dest, entry.name), { excludeRelPaths, rootSrc });
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function buildSeaConfig({
  main = 'sea-entry.js',
  output = 'sea-prep.blob',
  version = '0.0.0'
} = {}) {
  return {
    main,
    output,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: true,
    assets: {
      'di-dive-version.txt': 'sea-version.txt'
    },
    _meta: {
      product: 'DI Dive',
      version,
      generatedBy: 'scripts/build-sea.js',
      nodeVersion: process.version
    }
  };
}

function buildSeaEntryJs(version) {
  return `/**
 * DI Dive Node.js SEA (Single Executable Application) Bootstrap Entrypoint.
 * Version: ${version}
 *
 * Resolves the staged application bundle beside the compiled executable
 * (\`di-drive-core.exe\` -> \`src/mcp-server.js\`, \`scripts/install.js\`, etc.)
 * and delegates using Node's native \`module.createRequire\`.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const exeDir = path.dirname(process.execPath);
const appDir = fs.existsSync(path.join(exeDir, 'src', 'mcp-server.js'))
  ? exeDir
  : path.resolve(exeDir, '..');

const entryMap = {
  'install-hosts': path.join(appDir, 'scripts', 'install.js'),
  'uninstall-hosts': path.join(appDir, 'scripts', 'uninstall.js'),
  shortcut: path.join(appDir, 'scripts', 'create-desktop-shortcut.js')
};

const subcmd = process.argv[2];
const targetScript = entryMap[subcmd] || path.join(appDir, 'src', 'mcp-server.js');
const forwardedArgs = entryMap[subcmd] ? process.argv.slice(3) : process.argv.slice(2);

if (!fs.existsSync(targetScript)) {
  process.stderr.write('[di-dive-sea] Missing staged file: ' + targetScript + '\\n');
  process.exit(1);
}

process.env.DI_DRIVE_APP_DIR = appDir;
process.argv = [process.execPath, targetScript, ...forwardedArgs];

const diskRequire = createRequire(targetScript);
diskRequire(targetScript);
`;
}

function buildLauncherCmd(version) {
  return `@echo off
setlocal EnableExtensions
rem DI Dive Cross-Platform Windows Launcher (v${version})
set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\\" set "APP_DIR=%APP_DIR:~0,-1%"
set "ACTION=%~1"
if "%ACTION%"=="" set "ACTION=hud"

set "CORE_EXE=%APP_DIR%\\di-drive-core.exe"
set "BUNDLED_NODE=%APP_DIR%\\node.exe"
set "NODE_EXE="

if exist "%CORE_EXE%" (
  if /I "%ACTION%"=="install-hosts" ("%CORE_EXE%" install-hosts & exit /b %errorlevel%)
  if /I "%ACTION%"=="uninstall-hosts" ("%CORE_EXE%" uninstall-hosts & exit /b %errorlevel%)
  if /I "%ACTION%"=="shortcut" ("%CORE_EXE%" shortcut & exit /b %errorlevel%)
  if /I "%ACTION%"=="hud" ("%CORE_EXE%" hud --open-preview & exit /b %errorlevel%)
  if /I "%ACTION%"=="doctor" ("%CORE_EXE%" doctor & exit /b %errorlevel%)
  if /I "%ACTION%"=="voice" ("%CORE_EXE%" voice & exit /b %errorlevel%)
  "%CORE_EXE%" %*
  exit /b %errorlevel%
)

if exist "%BUNDLED_NODE%" (
  set "NODE_EXE=%BUNDLED_NODE%"
) else (
  where node.exe >nul 2>nul
  if not errorlevel 1 set "NODE_EXE=node.exe"
)

if "%NODE_EXE%"=="" (
  echo [DI Dive] Runtime missing. Reinstall DI Dive or install Node.js 18+.
  exit /b 1
)

if /I "%ACTION%"=="install-hosts" (
  "%NODE_EXE%" "%APP_DIR%\\scripts\\install.js" --skip-build %2 %3 %4 %5
  exit /b %errorlevel%
)
if /I "%ACTION%"=="uninstall-hosts" (
  "%NODE_EXE%" "%APP_DIR%\\scripts\\uninstall.js" %2 %3 %4 %5
  exit /b %errorlevel%
)
if /I "%ACTION%"=="shortcut" (
  "%NODE_EXE%" "%APP_DIR%\\scripts\\create-desktop-shortcut.js" %2 %3 %4 %5
  exit /b %errorlevel%
)
if /I "%ACTION%"=="hud" (
  "%NODE_EXE%" "%APP_DIR%\\src\\mcp-server.js" hud --open-preview %2 %3 %4 %5
  exit /b %errorlevel%
)
if /I "%ACTION%"=="doctor" (
  "%NODE_EXE%" "%APP_DIR%\\src\\mcp-server.js" doctor %2 %3 %4 %5
  exit /b %errorlevel%
)
if /I "%ACTION%"=="voice" (
  "%NODE_EXE%" "%APP_DIR%\\src\\mcp-server.js" voice %2 %3 %4 %5
  exit /b %errorlevel%
)

"%NODE_EXE%" "%APP_DIR%\\src\\mcp-server.js" %*
exit /b %errorlevel%
`;
}

function buildBootstrapPs1(version) {
  return `# DI Dive User-Scope Windows Bootstrapper (v${version})
# Auto-generated by scripts/build-sea.js — zero external dependencies, PowerShell 5.1+ compatible.
[CmdletBinding()]
param(
  [ValidateSet('hud', 'install-hosts', 'uninstall-hosts', 'shortcut', 'doctor', 'voice', 'mcp')]
  [string]$Mode = 'hud',
  [int]$Port = 17420,
  [switch]$NoOpen,
  [switch]$Quiet
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CoreExe = Join-Path $AppDir 'di-drive-core.exe'
$BundledNode = Join-Path $AppDir 'node.exe'
$McpServer = Join-Path $AppDir 'src\\mcp-server.js'
$InstallScript = Join-Path $AppDir 'scripts\\install.js'
$UninstallScript = Join-Path $AppDir 'scripts\\uninstall.js'
$ShortcutScript = Join-Path $AppDir 'scripts\\create-desktop-shortcut.js'
$HealthUrl = "http://127.0.0.1:$Port/health"
$HudUrl = "http://127.0.0.1:$Port/hud"
$LogDir = Join-Path $env:USERPROFILE '.di-drive\\logs'
if (-not (Test-Path $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$LogFile = Join-Path $LogDir 'bootstrap.log'

function Write-BootstrapLog {
  param([string]$Message)
  $line = ('[{0}] {1}' -f (Get-Date -Format 'o'), $Message)
  Add-Content -Path $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
  if (-not $Quiet) { Write-Host $Message }
}

function Resolve-Runtime {
  if (Test-Path $CoreExe) {
    return @{ Kind = 'sea'; Exe = $CoreExe }
  }
  if (Test-Path $BundledNode) {
    return @{ Kind = 'node'; Exe = $BundledNode }
  }
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($null -ne $cmd) {
    return @{ Kind = 'node'; Exe = $cmd.Source }
  }
  throw 'DI Dive runtime not found (expected di-drive-core.exe, bundled node.exe, or Node.js >= 18 on PATH).'
}

function Test-HubHealth {
  try {
    $resp = Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 2 -ErrorAction Stop
    return ($null -ne $resp -and $resp.ok -eq $true -and $resp.service -eq 'di-drive')
  } catch {
    return $false
  }
}

function Open-HudWindow {
  if ($NoOpen) { return }
  $browserCandidates = @(
    (Join-Path $env:ProgramFiles 'Google\\Chrome\\Application\\chrome.exe'),
    (Join-Path \${env:ProgramFiles(x86)} 'Google\\Chrome\\Application\\chrome.exe'),
    (Join-Path $env:LocalAppData 'Google\\Chrome\\Application\\chrome.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\\Edge\\Application\\msedge.exe'),
    (Join-Path \${env:ProgramFiles(x86)} 'Microsoft\\Edge\\Application\\msedge.exe')
  )
  foreach ($browser in $browserCandidates) {
    if ($browser -and (Test-Path $browser)) {
      Start-Process -FilePath $browser -ArgumentList @("--app=$HudUrl", '--window-size=1280,820') | Out-Null
      return
    }
  }
  Start-Process -FilePath $HudUrl | Out-Null
}

function Invoke-DiDiveTarget {
  param([hashtable]$Runtime, [string]$SeaSubcmd, [string]$NodeScript, [string[]]$ExtraArgs)
  if ($Runtime.Kind -eq 'sea') {
    $argList = @($SeaSubcmd) + $ExtraArgs
    $proc = Start-Process -FilePath $Runtime.Exe -ArgumentList $argList -WorkingDirectory $AppDir -NoNewWindow -Wait -PassThru
    return $proc.ExitCode
  }
  $argList = @($NodeScript) + $ExtraArgs
  $proc = Start-Process -FilePath $Runtime.Exe -ArgumentList $argList -WorkingDirectory $AppDir -NoNewWindow -Wait -PassThru
  return $proc.ExitCode
}

$runtime = Resolve-Runtime

switch ($Mode) {
  'install-hosts' {
    Write-BootstrapLog 'Registering DI Dive MCP server across detected AI hosts...'
    $code = Invoke-DiDiveTarget -Runtime $runtime -SeaSubcmd 'install-hosts' -NodeScript $InstallScript -ExtraArgs @('--skip-build', '--skip-shortcut')
    Write-BootstrapLog ("install-hosts exited with code {0}" -f $code)
    exit $code
  }
  'uninstall-hosts' {
    Write-BootstrapLog 'Removing DI Dive MCP server registrations...'
    $code = Invoke-DiDiveTarget -Runtime $runtime -SeaSubcmd 'uninstall-hosts' -NodeScript $UninstallScript -ExtraArgs @('--skip-shortcut')
    Write-BootstrapLog ("uninstall-hosts exited with code {0}" -f $code)
    exit $code
  }
  'shortcut' {
    $code = Invoke-DiDiveTarget -Runtime $runtime -SeaSubcmd 'shortcut' -NodeScript $ShortcutScript -ExtraArgs @()
    exit $code
  }
  'doctor' {
    $code = Invoke-DiDiveTarget -Runtime $runtime -SeaSubcmd 'doctor' -NodeScript $McpServer -ExtraArgs @('doctor')
    exit $code
  }
  'voice' {
    $code = Invoke-DiDiveTarget -Runtime $runtime -SeaSubcmd 'voice' -NodeScript $McpServer -ExtraArgs @('voice', "--port=$Port")
    exit $code
  }
  'mcp' {
    if ($runtime.Kind -eq 'sea') {
      & $runtime.Exe @()
    } else {
      & $runtime.Exe $McpServer
    }
    exit $LASTEXITCODE
  }
  'hud' {
    if (-not (Test-HubHealth)) {
      Write-BootstrapLog ("Starting DI Dive Command HUD daemon on port {0}..." -f $Port)
      if ($runtime.Kind -eq 'sea') {
        Start-Process -FilePath $runtime.Exe -ArgumentList @('hud', "--port=$Port") -WorkingDirectory $AppDir -WindowStyle Hidden | Out-Null
      } else {
        Start-Process -FilePath $runtime.Exe -ArgumentList @($McpServer, 'hud', "--port=$Port") -WorkingDirectory $AppDir -WindowStyle Hidden | Out-Null
      }
      $ready = $false
      for ($i = 0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 300
        if (Test-HubHealth) {
          $ready = $true
          break
        }
      }
      if (-not $ready) {
        Write-BootstrapLog 'Warning: Hub health endpoint did not respond within 7.5s; opening HUD anyway.'
      }
    }
    Open-HudWindow
    exit 0
  }
}
`;
}

function verifyProject({ rootDir = ROOT, allowMissingNative = false } = {}) {
  const pkg = readPackageJson(rootDir);
  const errors = [];
  const warnings = [];
  const checked = {
    sourcePaths: [],
    packagingManifests: [],
    nativeBinary: null
  };

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor < 18) {
    errors.push(`Node.js >= 18 required, found ${process.version}`);
  }

  const runtimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
  if (runtimeDeps.length > 0) {
    errors.push(`Zero external runtime npm dependencies required, found: ${runtimeDeps.join(', ')}`);
  }

  for (const rel of REQUIRED_SOURCE_PATHS) {
    const abs = path.join(rootDir, rel);
    const exists = fs.existsSync(abs);
    checked.sourcePaths.push({ path: rel, exists });
    if (!exists) {
      errors.push(`Missing required source artifact: ${rel}`);
    }
  }

  const nativeExeAbs = path.join(rootDir, NATIVE_WIN_EXE_REL);
  const nativeExists = fs.existsSync(nativeExeAbs);
  checked.nativeBinary = {
    path: NATIVE_WIN_EXE_REL,
    exists: nativeExists,
    sizeBytes: nativeExists ? fs.statSync(nativeExeAbs).size : 0,
    sha256: nativeExists ? sha256File(nativeExeAbs) : null
  };
  if (!nativeExists) {
    const msg = `Native Win64 binary not found at ${NATIVE_WIN_EXE_REL} (run npm run build:native on Windows)`;
    if (allowMissingNative || process.platform !== 'win32') {
      warnings.push(msg);
    } else {
      errors.push(msg);
    }
  }

  for (const rel of REQUIRED_PACKAGING_MANIFESTS) {
    const abs = path.join(rootDir, rel);
    const exists = fs.existsSync(abs);
    checked.packagingManifests.push({ path: rel, exists });
    if (!exists) {
      errors.push(`Missing packaging manifest: ${rel}`);
    }
  }

  // Validate SEA config schema contract
  const seaConfig = buildSeaConfig({ version: pkg.version });
  if (!seaConfig.main || !seaConfig.output || typeof seaConfig.disableExperimentalSEAWarning !== 'boolean') {
    errors.push('Invalid generated sea-config.json schema');
  }

  // Check optional 483 MB STT model exclusion status
  const sttDir = path.join(rootDir, 'assets', 'stt-small');
  const sttStats = fs.existsSync(sttDir) ? countDirStats(sttDir) : { files: 0, bytes: 0 };
  if (sttStats.bytes > 0) {
    warnings.push(
      `Detected optional local STT model (${Math.round(sttStats.bytes / 1048576)} MB in assets/stt-small); excluded from default --stage bundle unless --include-stt-model is passed.`
    );
  }

  return {
    ok: errors.length === 0,
    mode: 'verify',
    product: 'DI Dive',
    packageName: pkg.name,
    version: pkg.version,
    nodeVersion: process.version,
    platform: process.platform,
    runtimeDependencies: runtimeDeps,
    seaConfigPreview: {
      main: seaConfig.main,
      output: seaConfig.output,
      disableExperimentalSEAWarning: seaConfig.disableExperimentalSEAWarning,
      useSnapshot: seaConfig.useSnapshot,
      useCodeCache: seaConfig.useCodeCache
    },
    checked,
    errors,
    warnings
  };
}

function stageWindowsBundle({
  rootDir = ROOT,
  outDir = DEFAULT_STAGE_DIR,
  includeSttModel = false,
  compileSea = false
} = {}) {
  const verify = verifyProject({ rootDir, allowMissingNative: process.platform !== 'win32' });
  const fatalErrors = verify.errors.filter((e) => !e.startsWith('Missing packaging manifest:'));
  if (fatalErrors.length > 0) {
    throw new Error(`Stage pre-check failed:\n- ${fatalErrors.join('\n- ')}`);
  }

  const pkg = readPackageJson(rootDir);
  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });

  // Copy core runtime directories
  copyFilteredRecursive(path.join(rootDir, 'src'), path.join(outDir, 'src'));
  copyFilteredRecursive(path.join(rootDir, 'ui'), path.join(outDir, 'ui'));
  copyFilteredRecursive(path.join(rootDir, 'skills'), path.join(outDir, 'skills'));
  copyFilteredRecursive(path.join(rootDir, 'assets'), path.join(outDir, 'assets'), {
    excludeRelPaths: includeSttModel ? [] : ['stt-small']
  });

  // Copy Windows native engine & bridge build helper
  const winNativeDest = path.join(outDir, 'native', 'windows');
  fs.mkdirSync(path.join(winNativeDest, 'bin'), { recursive: true });
  fs.copyFileSync(path.join(rootDir, 'native', 'windows', 'build.js'), path.join(winNativeDest, 'build.js'));
  const nativeExeSrc = path.join(rootDir, NATIVE_WIN_EXE_REL);
  if (fs.existsSync(nativeExeSrc)) {
    fs.copyFileSync(nativeExeSrc, path.join(winNativeDest, 'bin', 'di-drive-native.exe'));
  }
  const nativeHashSrc = path.join(rootDir, NATIVE_WIN_HASH_REL);
  if (fs.existsSync(nativeHashSrc)) {
    fs.copyFileSync(nativeHashSrc, path.join(winNativeDest, 'bin', 'di-drive-native.sha256'));
  }
  const voiceEngineSrc = path.join(rootDir, 'native', 'voice-engine.py');
  if (fs.existsSync(voiceEngineSrc)) {
    fs.copyFileSync(voiceEngineSrc, path.join(outDir, 'native', 'voice-engine.py'));
  }

  // Copy lifecycle scripts
  for (const rel of STAGE_SCRIPTS) {
    const src = path.join(rootDir, rel);
    if (fs.existsSync(src)) {
      const dest = path.join(outDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }

  // Copy metadata & license docs
  for (const rel of STAGE_DOCS) {
    const src = path.join(rootDir, rel);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(outDir, rel));
    }
  }

  // Generate Node.js SEA config, entrypoint, version asset & Windows launchers
  const seaConfig = buildSeaConfig({ version: pkg.version });
  const seaConfigPublic = {
    main: seaConfig.main,
    output: seaConfig.output,
    disableExperimentalSEAWarning: seaConfig.disableExperimentalSEAWarning,
    useSnapshot: seaConfig.useSnapshot,
    useCodeCache: seaConfig.useCodeCache,
    assets: seaConfig.assets
  };
  fs.writeFileSync(path.join(outDir, 'sea-config.json'), `${JSON.stringify(seaConfigPublic, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'sea-version.txt'), `${pkg.version}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'sea-entry.js'), buildSeaEntryJs(pkg.version), 'utf8');
  fs.writeFileSync(path.join(outDir, 'di-dive-launcher.cmd'), buildLauncherCmd(pkg.version).replace(/\n/g, '\r\n'), 'utf8');
  fs.writeFileSync(path.join(outDir, 'DI-Dive-Bootstrap.ps1'), buildBootstrapPs1(pkg.version).replace(/\n/g, '\r\n'), 'utf8');

  let seaCompileResult = { attempted: false, compiled: false, reason: 'not requested' };
  if (compileSea) {
    seaCompileResult = compileNodeSea(outDir);
  }

  const stats = countDirStats(outDir);
  const checksums = {};
  for (const rel of [
    'src/mcp-server.js',
    'native/windows/bin/di-drive-native.exe',
    'assets/di-drive.ico',
    'sea-config.json',
    'sea-entry.js',
    'di-dive-launcher.cmd',
    'DI-Dive-Bootstrap.ps1'
  ]) {
    const abs = path.join(outDir, rel);
    if (fs.existsSync(abs)) {
      checksums[rel] = sha256File(abs);
    }
  }

  const manifest = {
    product: 'DI Dive',
    packageName: pkg.name,
    version: pkg.version,
    stagedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    includeSttModel,
    fileCount: stats.files,
    totalBytes: stats.bytes,
    seaCompile: seaCompileResult,
    checksums
  };
  fs.writeFileSync(path.join(outDir, 'BUILD-MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    ok: true,
    mode: 'stage',
    outDir,
    ...manifest
  };
}

function compileNodeSea(stageDir) {
  const seaConfigPath = path.join(stageDir, 'sea-config.json');
  const blobPath = path.join(stageDir, 'sea-prep.blob');
  const outExe = path.join(stageDir, process.platform === 'win32' ? 'di-drive-core.exe' : 'di-drive-core');
  try {
    execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
      cwd: stageDir,
      stdio: 'inherit'
    });
    fs.copyFileSync(process.execPath, outExe);
    try {
      execFileSync(
        'postject',
        [
          outExe,
          'NODE_SEA_BLOB',
          blobPath,
          '--sentinel-fuse',
          'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
        ],
        { cwd: stageDir, stdio: 'inherit' }
      );
      return { attempted: true, compiled: true, binary: outExe };
    } catch (err) {
      return {
        attempted: true,
        compiled: false,
        blobGenerated: fs.existsSync(blobPath),
        reason: `postject unavailable or failed (${err.message}); install postject globally or run injection step in CI.`
      };
    }
  } catch (err) {
    return {
      attempted: true,
      compiled: false,
      reason: `SEA blob generation failed: ${err.message}`
    };
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        'DI Dive SEA Packager & Stager',
        'Usage:',
        '  node scripts/build-sea.js --verify [--json] [--allow-missing-native]',
        '  node scripts/build-sea.js --stage [--out-dir <path>] [--include-stt-model] [--compile-sea] [--json]'
      ].join('\n')
    );
    return;
  }

  let result;
  if (args.stage) {
    result = stageWindowsBundle({
      outDir: args.outDir,
      includeSttModel: args.includeSttModel,
      compileSea: args.compileSea
    });
  } else {
    result = verifyProject({ allowMissingNative: args.allowMissingNative });
  }

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.mode === 'verify') {
    console.log(`DI Dive v${result.version} SEA Verify — ${result.ok ? 'PASS' : 'FAIL'}`);
    console.log(`  Node.js      : ${result.nodeVersion} (${result.platform})`);
    console.log(`  Runtime deps : ${result.runtimeDependencies.length}`);
    console.log(
      `  Native Win64 : ${result.checked.nativeBinary.exists ? 'FOUND' : 'MISSING'} (${result.checked.nativeBinary.path})`
    );
    const missingSrc = result.checked.sourcePaths.filter((p) => !p.exists).length;
    const missingPkg = result.checked.packagingManifests.filter((p) => !p.exists).length;
    console.log(`  Source paths : ${result.checked.sourcePaths.length - missingSrc}/${result.checked.sourcePaths.length}`);
    console.log(`  Pkg manifests: ${result.checked.packagingManifests.length - missingPkg}/${result.checked.packagingManifests.length}`);
    for (const w of result.warnings) console.log(`  [WARN] ${w}`);
    for (const e of result.errors) console.error(`  [ERROR] ${e}`);
  } else {
    console.log(`DI Dive v${result.version} Staged -> ${result.outDir}`);
    console.log(`  Files : ${result.fileCount}`);
    console.log(`  Size  : ${(result.totalBytes / 1048576).toFixed(2)} MB`);
    console.log(`  SEA   : ${result.seaCompile.compiled ? result.seaCompile.binary : result.seaCompile.reason}`);
  }

  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`[build-sea] Fatal: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  ROOT,
  DEFAULT_STAGE_DIR,
  REQUIRED_SOURCE_PATHS,
  REQUIRED_PACKAGING_MANIFESTS,
  buildSeaConfig,
  buildSeaEntryJs,
  buildLauncherCmd,
  buildBootstrapPs1,
  verifyProject,
  stageWindowsBundle
};

#!/usr/bin/env node
'use strict';

/**
 * Compiles:
 *   1. `native/windows/DiDriveNative.cs` -> `native/windows/bin/di-drive-native.exe` (Win64 UIA/Win32 daemon)
 *   2. `native/windows/DiDiveLauncher.cs` -> `native/windows/bin/DI-Dive.exe` (Win64 GUI launcher, /target:winexe)
 * using Windows built-in .NET Framework 4.x `csc.exe`. Zero external SDK downloads required on Windows 10 / 11!
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const NATIVE_DIR = __dirname;
const SRC_FILE = path.join(NATIVE_DIR, 'DiDriveNative.cs');
const LAUNCHER_SRC_FILE = path.join(NATIVE_DIR, 'DiDiveLauncher.cs');
const BIN_DIR = path.join(NATIVE_DIR, 'bin');
const OUT_EXE = path.join(BIN_DIR, 'di-drive-native.exe');
const EXE_FILE = OUT_EXE;
const HASH_FILE = path.join(BIN_DIR, 'di-drive-native.sha256');
const LAUNCHER_EXE = path.join(BIN_DIR, 'DI-Dive.exe');
const LAUNCHER_HASH_FILE = path.join(BIN_DIR, 'DI-Dive.sha256');
const ICON_FILE = path.resolve(NATIVE_DIR, '..', '..', 'assets', 'di-drive.ico');

const NET4_ROOT = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
const CSC_PATH = path.join(NET4_ROOT, 'csc.exe');
const WPF_DIR = path.join(NET4_ROOT, 'WPF');

function atomicCompileAndSwap({
  cscArgs,
  tmpExe,
  outExe,
  prevExe,
  prevBaseName,
  quiet
}) {
  try {
    execFileSync(CSC_PATH, cscArgs, { stdio: quiet ? 'pipe' : 'inherit' });
    // Atomic Windows hot-swap: running .exe files can be renamed even while locked by another process
    try {
      if (fs.existsSync(prevExe)) fs.unlinkSync(prevExe);
    } catch (_lockedPrev) {}
    if (fs.existsSync(outExe)) {
      try {
        fs.unlinkSync(outExe);
      } catch (_lockedOut) {
        const staleBackup = path.join(BIN_DIR, `${prevBaseName}.prev.${Date.now()}.exe`);
        fs.renameSync(outExe, fs.existsSync(prevExe) ? staleBackup : prevExe);
      }
    }
    fs.renameSync(tmpExe, outExe);
  } finally {
    try {
      if (fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe);
    } catch (_cleanup) {}
  }
}

function ensureNativeBuilt({ force = false, quiet = false } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('DI Drive v0.1 native UIA daemon currently targets Windows 10/11 (win32).');
  }

  // Installed deployment mode: prebuilt binary is shipped without .cs source
  if (!fs.existsSync(SRC_FILE)) {
    if (fs.existsSync(EXE_FILE)) {
      if (!quiet) console.log(`✔ Using prebuilt native Win64 engine (installed mode): ${EXE_FILE}`);
      return EXE_FILE;
    }
    throw new Error(`Native engine source (${SRC_FILE}) and prebuilt binary (${EXE_FILE}) are both missing.`);
  }

  if (!fs.existsSync(CSC_PATH)) {
    if (!force && fs.existsSync(EXE_FILE)) {
      if (!quiet) console.log(`✔ Using prebuilt native Win64 engine (csc.exe unavailable): ${EXE_FILE}`);
      return EXE_FILE;
    }
    throw new Error(`Windows .NET Framework C# compiler not found at ${CSC_PATH}`);
  }

  const srcBytes = fs.readFileSync(SRC_FILE);
  const srcHash = crypto.createHash('sha256').update(srcBytes).digest('hex');

  if (!force && fs.existsSync(EXE_FILE) && fs.existsSync(HASH_FILE)) {
    const prevHash = fs.readFileSync(HASH_FILE, 'utf8').trim();
    if (prevHash === srcHash) {
      if (!quiet) console.log(`✔ Native Win64 engine up-to-date: ${EXE_FILE}`);
      return EXE_FILE;
    }
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const TMP_EXE = path.join(BIN_DIR, `di-drive-native.tmp.${process.pid}.exe`);
  const PREV_EXE = path.join(BIN_DIR, 'di-drive-native.prev.exe');
  const args = [
    '/nologo',
    '/optimize+',
    '/platform:x64',
    '/target:exe',
    `/out:${TMP_EXE}`,
    `/r:${path.join(NET4_ROOT, 'System.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Core.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Drawing.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Windows.Forms.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Web.Extensions.dll')}`,
    `/r:${path.join(WPF_DIR, 'UIAutomationClient.dll')}`,
    `/r:${path.join(WPF_DIR, 'UIAutomationTypes.dll')}`,
    `/r:${path.join(WPF_DIR, 'WindowsBase.dll')}`,
    SRC_FILE
  ];

  atomicCompileAndSwap({
    cscArgs: args,
    tmpExe: TMP_EXE,
    outExe: EXE_FILE,
    prevExe: PREV_EXE,
    prevBaseName: 'di-drive-native',
    quiet
  });

  fs.writeFileSync(HASH_FILE, `${srcHash}\n`, 'utf8');
  const sizeKb = Math.round(fs.statSync(EXE_FILE).size / 1024);
  if (!quiet) console.log(`✔ Compiled DI Drive Win64 Native Engine: ${EXE_FILE} (${sizeKb} KB)`);
  return EXE_FILE;
}

function ensureLauncherBuilt({ force = false, quiet = false } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('DI Dive Win64 GUI launcher currently targets Windows 10/11 (win32).');
  }

  // Installed deployment mode: prebuilt launcher binary is shipped without .cs source
  if (!fs.existsSync(LAUNCHER_SRC_FILE)) {
    if (fs.existsSync(LAUNCHER_EXE)) {
      if (!quiet) console.log(`✔ Using prebuilt Win64 GUI launcher (installed mode): ${LAUNCHER_EXE}`);
      return LAUNCHER_EXE;
    }
    throw new Error(`GUI launcher source (${LAUNCHER_SRC_FILE}) and prebuilt binary (${LAUNCHER_EXE}) are both missing.`);
  }

  if (!fs.existsSync(CSC_PATH)) {
    if (!force && fs.existsSync(LAUNCHER_EXE)) {
      if (!quiet) console.log(`✔ Using prebuilt Win64 GUI launcher (csc.exe unavailable): ${LAUNCHER_EXE}`);
      return LAUNCHER_EXE;
    }
    throw new Error(`Windows .NET Framework C# compiler not found at ${CSC_PATH}`);
  }

  const hasIcon = fs.existsSync(ICON_FILE);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(LAUNCHER_SRC_FILE));
  if (hasIcon) {
    hash.update(fs.readFileSync(ICON_FILE));
  }
  const srcHash = hash.digest('hex');

  if (!force && fs.existsSync(LAUNCHER_EXE) && fs.existsSync(LAUNCHER_HASH_FILE)) {
    const prevHash = fs.readFileSync(LAUNCHER_HASH_FILE, 'utf8').trim();
    if (prevHash === srcHash) {
      if (!quiet) console.log(`✔ Win64 GUI launcher up-to-date: ${LAUNCHER_EXE}`);
      return LAUNCHER_EXE;
    }
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const TMP_EXE = path.join(BIN_DIR, `DI-Dive.tmp.${process.pid}.exe`);
  const PREV_EXE = path.join(BIN_DIR, 'DI-Dive.prev.exe');
  const args = [
    '/nologo',
    '/optimize+',
    '/platform:x64',
    '/target:winexe',
    `/out:${TMP_EXE}`,
    ...(hasIcon ? [`/win32icon:${ICON_FILE}`] : []),
    `/r:${path.join(NET4_ROOT, 'System.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Core.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Drawing.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Windows.Forms.dll')}`,
    `/r:${path.join(NET4_ROOT, 'System.Web.Extensions.dll')}`,
    LAUNCHER_SRC_FILE
  ];

  atomicCompileAndSwap({
    cscArgs: args,
    tmpExe: TMP_EXE,
    outExe: LAUNCHER_EXE,
    prevExe: PREV_EXE,
    prevBaseName: 'DI-Dive',
    quiet
  });

  fs.writeFileSync(LAUNCHER_HASH_FILE, `${srcHash}\n`, 'utf8');
  const sizeKb = Math.round(fs.statSync(LAUNCHER_EXE).size / 1024);
  if (!quiet) console.log(`✔ Compiled DI Dive Win64 GUI Launcher: ${LAUNCHER_EXE} (${sizeKb} KB)`);
  return LAUNCHER_EXE;
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  ensureNativeBuilt({ force, quiet: false });
  ensureLauncherBuilt({ force, quiet: false });
}

module.exports = {
  ensureNativeBuilt,
  ensureLauncherBuilt,
  OUT_EXE,
  EXE_FILE,
  LAUNCHER_EXE
};

#!/usr/bin/env node
'use strict';

/**
 * Compiles `native/windows/DiDriveNative.cs` into a standalone Win64 native executable
 * (`native/windows/bin/di-drive-native.exe`) using Windows built-in .NET Framework 4.x `csc.exe`.
 * Zero external SDK downloads required on Windows 10 / 11!
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const NATIVE_DIR = __dirname;
const SRC_FILE = path.join(NATIVE_DIR, 'DiDriveNative.cs');
const BIN_DIR = path.join(NATIVE_DIR, 'bin');
const OUT_EXE = path.join(BIN_DIR, 'di-drive-native.exe');
const HASH_FILE = path.join(BIN_DIR, 'di-drive-native.sha256');

const NET4_ROOT = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
const CSC_PATH = path.join(NET4_ROOT, 'csc.exe');
const WPF_DIR = path.join(NET4_ROOT, 'WPF');

function ensureNativeBuilt({ force = false, quiet = false } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('DI Drive v0.1 native UIA daemon currently targets Windows 10/11 (win32).');
  }
  if (!fs.existsSync(CSC_PATH)) {
    throw new Error(`Windows .NET Framework C# compiler not found at ${CSC_PATH}`);
  }

  const srcBytes = fs.readFileSync(SRC_FILE);
  const srcHash = crypto.createHash('sha256').update(srcBytes).digest('hex');

  if (!force && fs.existsSync(OUT_EXE) && fs.existsSync(HASH_FILE)) {
    const prevHash = fs.readFileSync(HASH_FILE, 'utf8').trim();
    if (prevHash === srcHash) {
      if (!quiet) console.log(`✔ Native Win64 engine up-to-date: ${OUT_EXE}`);
      return OUT_EXE;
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

  try {
    execFileSync(CSC_PATH, args, { stdio: quiet ? 'pipe' : 'inherit' });
    // Atomic Windows hot-swap: running .exe files can be renamed even while locked by another process
    try {
      if (fs.existsSync(PREV_EXE)) fs.unlinkSync(PREV_EXE);
    } catch (_lockedPrev) {}
    if (fs.existsSync(OUT_EXE)) {
      try {
        fs.unlinkSync(OUT_EXE);
      } catch (_lockedOut) {
        const staleBackup = path.join(BIN_DIR, `di-drive-native.prev.${Date.now()}.exe`);
        fs.renameSync(OUT_EXE, fs.existsSync(PREV_EXE) ? staleBackup : PREV_EXE);
      }
    }
    fs.renameSync(TMP_EXE, OUT_EXE);
  } finally {
    try {
      if (fs.existsSync(TMP_EXE)) fs.unlinkSync(TMP_EXE);
    } catch (_cleanup) {}
  }

  fs.writeFileSync(HASH_FILE, `${srcHash}\n`, 'utf8');
  const sizeKb = Math.round(fs.statSync(OUT_EXE).size / 1024);
  if (!quiet) console.log(`✔ Compiled DI Drive Win64 Native Engine: ${OUT_EXE} (${sizeKb} KB)`);
  return OUT_EXE;
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  ensureNativeBuilt({ force, quiet: false });
}

module.exports = { ensureNativeBuilt, OUT_EXE };

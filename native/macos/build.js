#!/usr/bin/env node
'use strict';

/**
 * Compiles `native/macos/DiDriveMac.swift` into a Universal2 (arm64 + x86_64) macOS native binary
 * (`native/macos/bin/di-drive-macos`) using Apple's built-in `swiftc` + `lipo`.
 * Safe to `require()` on Windows/Linux (never throws at module load time).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const NATIVE_DIR = __dirname;
const MAC_SOURCE_PATH = path.join(NATIVE_DIR, 'DiDriveMac.swift');
const BIN_DIR = path.join(NATIVE_DIR, 'bin');
const MAC_BINARY_PATH = path.join(BIN_DIR, 'di-drive-macos');
const MAC_HASH_PATH = path.join(BIN_DIR, 'di-drive-macos.sha256');

const BASE_FRAMEWORKS = [
  '-framework', 'Foundation',
  '-framework', 'AppKit',
  '-framework', 'ApplicationServices',
  '-framework', 'CoreGraphics',
  '-framework', 'Carbon',
  '-framework', 'Vision',
  '-framework', 'CoreMedia',
  '-framework', 'AVFoundation',
  '-Xlinker', '-weak_framework', '-Xlinker', 'ScreenCaptureKit'
];

function resolveSwiftc() {
  try {
    const found = execFileSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    if (found) return found;
  } catch (_e) {}
  return 'swiftc';
}

function resolveMacSdkPath() {
  try {
    const found = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    if (found) return found;
  } catch (_e) {}
  return process.env.SDKROOT || '';
}

function compileSlice(swiftc, targetTriple, outPath, quiet, sdkPath) {
  const args = ['-O', '-swift-version', '5'];
  if (sdkPath) {
    args.push('-sdk', sdkPath);
  }
  if (targetTriple) {
    args.push('-target', targetTriple);
  }
  args.push(...BASE_FRAMEWORKS, '-o', outPath, MAC_SOURCE_PATH);
  execFileSync(swiftc, args, {
    stdio: quiet ? 'pipe' : 'inherit',
    env: sdkPath ? { ...process.env, SDKROOT: sdkPath } : process.env
  });
}

function verifyUniversalBinary(binaryPath, quiet) {
  try {
    execFileSync('lipo', ['-verify_arch', 'arm64', 'x86_64', binaryPath], {
      stdio: quiet ? 'pipe' : 'inherit'
    });
  } catch (err) {
    let archInfo = '';
    try {
      archInfo = execFileSync('lipo', ['-info', binaryPath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim();
    } catch (_infoErr) {}
    throw new Error(
      `Universal2 verification failed for ${binaryPath} (required architectures: arm64, x86_64)` +
      `${archInfo ? `; found: ${archInfo}` : ''}: ${err.message}`
    );
  }
}

function ensureMacNativeBuilt({ force = false, quiet = false, requireUniversal = false } = {}) {
  if (process.platform !== 'darwin') {
    throw new Error(
      `DI Drive macOS native daemon compilation requires macOS (darwin); current platform is "${process.platform}".`
    );
  }
  if (!fs.existsSync(MAC_SOURCE_PATH)) {
    if (fs.existsSync(MAC_BINARY_PATH)) {
      if (requireUniversal) {
        verifyUniversalBinary(MAC_BINARY_PATH, quiet);
      }
      if (!quiet) console.log(`✔ Using prebuilt native macOS engine: ${MAC_BINARY_PATH}`);
      return MAC_BINARY_PATH;
    }
    throw new Error(`macOS Swift source not found at ${MAC_SOURCE_PATH}`);
  }

  const srcBytes = fs.readFileSync(MAC_SOURCE_PATH);
  const srcHash = crypto.createHash('sha256').update(srcBytes).digest('hex');

  if (!force && fs.existsSync(MAC_BINARY_PATH) && fs.existsSync(MAC_HASH_PATH)) {
    const prevHash = fs.readFileSync(MAC_HASH_PATH, 'utf8').trim();
    if (prevHash === srcHash) {
      let cacheValid = true;
      if (requireUniversal) {
        try {
          verifyUniversalBinary(MAC_BINARY_PATH, quiet);
        } catch (_archMismatch) {
          cacheValid = false;
        }
      }
      if (cacheValid) {
        if (!quiet) console.log(`✔ Native macOS engine up-to-date: ${MAC_BINARY_PATH}`);
        return MAC_BINARY_PATH;
      }
    }
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const swiftc = resolveSwiftc();
  const sdkPath = resolveMacSdkPath();
  const armOut = path.join(BIN_DIR, `di-drive-macos.arm64.tmp.${process.pid}`);
  const x64Out = path.join(BIN_DIR, `di-drive-macos.x64.tmp.${process.pid}`);
  const tmpOut = path.join(BIN_DIR, `di-drive-macos.tmp.${process.pid}`);

  let builtArch = 'universal2';
  try {
    let universalOk = false;
    let universalErr = null;
    try {
      compileSlice(swiftc, 'arm64-apple-macos13.0', armOut, quiet, sdkPath);
      compileSlice(swiftc, 'x86_64-apple-macos13.0', x64Out, quiet, sdkPath);
      execFileSync('lipo', ['-create', armOut, x64Out, '-output', tmpOut], { stdio: quiet ? 'pipe' : 'inherit' });
      verifyUniversalBinary(tmpOut, quiet);
      universalOk = true;
    } catch (err) {
      universalErr = err;
      if (requireUniversal) {
        throw new Error(
          `Universal2 (arm64 + x86_64) build required (--require-universal) but failed: ${err.message}`
        );
      }
      if (!quiet) {
        console.warn('⚠ Universal2 build unavailable; falling back to native host architecture.');
      }
    }

    if (!universalOk) {
      if (requireUniversal) {
        throw new Error(
          `Universal2 (arm64 + x86_64) build required (--require-universal) and single-architecture fallback is disabled` +
          `${universalErr ? `: ${universalErr.message}` : '.'}`
        );
      }
      const hostArch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
      builtArch = hostArch;
      try {
        compileSlice(swiftc, `${hostArch}-apple-macos13.0`, tmpOut, quiet, sdkPath);
      } catch (_targetedErr) {
        compileSlice(swiftc, null, tmpOut, quiet, sdkPath);
      }
    }

    fs.chmodSync(tmpOut, 0o755);
    fs.renameSync(tmpOut, MAC_BINARY_PATH);
    if (requireUniversal) {
      verifyUniversalBinary(MAC_BINARY_PATH, quiet);
    }
  } finally {
    for (const f of [armOut, x64Out, tmpOut]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch (_cleanupErr) {}
    }
  }

  fs.writeFileSync(MAC_HASH_PATH, `${srcHash}\n`, 'utf8');
  const sizeKb = Math.round(fs.statSync(MAC_BINARY_PATH).size / 1024);
  if (!quiet) {
    console.log(`✔ Compiled DI Drive macOS Native Engine (${builtArch}): ${MAC_BINARY_PATH} (${sizeKb} KB)`);
  }
  return MAC_BINARY_PATH;
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  const requireUniversal = process.argv.includes('--require-universal');
  try {
    ensureMacNativeBuilt({ force, quiet: false, requireUniversal });
  } catch (err) {
    console.error(`✖ ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  ensureMacNativeBuilt,
  verifyUniversalBinary,
  MAC_BINARY_PATH,
  MAC_SOURCE_PATH,
  MAC_HASH_PATH
};

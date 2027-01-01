#!/usr/bin/env node
'use strict';

/**
 * DI Dive — Packaging Manifest SHA-256 Synchronizer & Code-Signing Contract Verifier.
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Usage:
 *   node scripts/sync-package-manifests.js --verify-signing-contract [--json]
 *   node scripts/sync-package-manifests.js --from-dir <dirWithSha256Sums> [--version 0.7.0] [--repo-root <dir>] [--dry-run] [--json]
 *   node scripts/sync-package-manifests.js --from-release v0.7.0 [--repo-root <dir>] [--dry-run] [--json]
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const SHA256_RE = /^[a-fA-F0-9]{64}$/;

function parseSha256Sums(rawText) {
  const map = new Map();
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!m) continue;
    const hash = m[1].toUpperCase();
    const filename = path.basename(m[2].trim());
    map.set(filename, hash);
  }
  return map;
}

function resolveHashesFromTexts({ windowsSumsText = '', macosSumsText = '', version = '' } = {}) {
  const winMap = parseSha256Sums(windowsSumsText);
  const macMap = parseSha256Sums(macosSumsText);

  const winCandidates = [
    version ? `DI-Dive-Setup-x64-${version}.exe` : null,
    'DI-Dive-Setup-x64.exe'
  ].filter(Boolean);
  let windowsSha256 = null;
  let windowsAsset = null;
  for (const name of winCandidates) {
    if (winMap.has(name)) {
      windowsSha256 = winMap.get(name);
      windowsAsset = name;
      break;
    }
  }

  let macosSha256 = null;
  let macosAsset = null;
  if (macMap.has('DI-Dive-Universal.dmg')) {
    macosSha256 = macMap.get('DI-Dive-Universal.dmg').toLowerCase();
    macosAsset = 'DI-Dive-Universal.dmg';
  }

  return { windowsSha256, windowsAsset, macosSha256, macosAsset };
}

function applyManifestHashes({
  repoRoot = DEFAULT_ROOT,
  version,
  windowsSha256 = null,
  macosSha256 = null,
  releaseDate = new Date().toISOString().slice(0, 10),
  dryRun = false
} = {}) {
  const root = path.resolve(repoRoot);
  const ver = String(version || '').replace(/^v/i, '').trim();
  if (!/^\d+\.\d+\.\d+/.test(ver)) {
    throw new Error(`Invalid semantic version "${version}"`);
  }
  if (windowsSha256 !== null && !SHA256_RE.test(windowsSha256)) {
    throw new Error(`Invalid Windows SHA-256 hash: "${windowsSha256}"`);
  }
  if (macosSha256 !== null && !SHA256_RE.test(macosSha256)) {
    throw new Error(`Invalid macOS SHA-256 hash: "${macosSha256}"`);
  }

  const updated = [];

  const wingetVersionPath = path.join(root, 'packaging', 'winget', 'DigitalIntelligenceReview.DIDive.yaml');
  const wingetInstallerPath = path.join(root, 'packaging', 'winget', 'DigitalIntelligenceReview.DIDive.installer.yaml');
  const wingetLocalePath = path.join(root, 'packaging', 'winget', 'DigitalIntelligenceReview.DIDive.locale.en-US.yaml');
  const homebrewPath = path.join(root, 'packaging', 'homebrew', 'di-dive.rb');

  const patchFile = (filePath, transform) => {
    if (!fs.existsSync(filePath)) return;
    const before = fs.readFileSync(filePath, 'utf8');
    const after = transform(before);
    if (after !== before) {
      if (!dryRun) {
        fs.writeFileSync(filePath, after, 'utf8');
      }
      updated.push(path.relative(root, filePath).replace(/\\/g, '/'));
    }
  };

  patchFile(wingetVersionPath, (src) =>
    src.replace(/^PackageVersion:\s*.+$/m, `PackageVersion: ${ver}`)
  );

  patchFile(wingetLocalePath, (src) =>
    src
      .replace(/^PackageVersion:\s*.+$/m, `PackageVersion: ${ver}`)
      .replace(/^ReleaseNotesUrl:\s*.+$/m, `ReleaseNotesUrl: https://github.com/Yusufchy/di-dive/releases/tag/v${ver}`)
  );

  patchFile(wingetInstallerPath, (src) => {
    let out = src
      .replace(/^PackageVersion:\s*.+$/m, `PackageVersion: ${ver}`)
      .replace(/^ReleaseDate:\s*.+$/m, `ReleaseDate: ${releaseDate}`)
      .replace(
        /^(\s*InstallerUrl:\s*).+$/m,
        `$1https://github.com/Yusufchy/di-dive/releases/download/v${ver}/DI-Dive-Setup-x64-${ver}.exe`
      );
    if (windowsSha256) {
      out = out.replace(/^(\s*InstallerSha256:\s*).+$/m, `$1${windowsSha256.toUpperCase()}`);
    }
    return out;
  });

  patchFile(homebrewPath, (src) => {
    let out = src.replace(/^(\s*version\s+)"[^"]+"/m, `$1"${ver}"`);
    if (macosSha256) {
      out = out.replace(/^(\s*sha256\s+)"[^"]+"/m, `$1"${macosSha256.toLowerCase()}"`);
    }
    return out;
  });

  return {
    ok: true,
    version: ver,
    dryRun: Boolean(dryRun),
    windowsSha256: windowsSha256 ? windowsSha256.toUpperCase() : null,
    macosSha256: macosSha256 ? macosSha256.toLowerCase() : null,
    updatedFiles: updated
  };
}

function verifySigningAndRegistryContract({ repoRoot = DEFAULT_ROOT } = {}) {
  const root = path.resolve(repoRoot);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const workflowPath = path.join(root, '.github', 'workflows', 'release-cross-platform.yml');
  const workflow = fs.existsSync(workflowPath) ? fs.readFileSync(workflowPath, 'utf8') : '';
  const wingetInstaller = fs.readFileSync(
    path.join(root, 'packaging', 'winget', 'DigitalIntelligenceReview.DIDive.installer.yaml'),
    'utf8'
  );
  const homebrew = fs.readFileSync(path.join(root, 'packaging', 'homebrew', 'di-dive.rb'), 'utf8');

  const azureSecretsReferenced = [
    'AZURE_TENANT_ID',
    'AZURE_CLIENT_ID',
    'AZURE_CLIENT_SECRET',
    'AZURE_SIGN_ENDPOINT',
    'AZURE_SIGN_ACCOUNT',
    'AZURE_SIGN_PROFILE'
  ].every((k) => workflow.includes(k));

  const appleSecretsReferenced = [
    'APPLE_SIGN_IDENTITY',
    'APPLE_NOTARY_KEY_PATH',
    'APPLE_NOTARY_KEY_ID',
    'APPLE_NOTARY_ISSUER'
  ].some((k) => workflow.includes(k)) || fs.readFileSync(path.join(root, 'installer', 'macos', 'build-dmg.sh'), 'utf8').includes('APPLE_NOTARY_KEY_ID');

  const wingetShaMatch = wingetInstaller.match(/InstallerSha256:\s*([a-fA-F0-9]{64})/);
  const brewShaMatch = homebrew.match(/sha256\s+"([a-fA-F0-9]{64})"/);
  const wingetHashPopulated = Boolean(wingetShaMatch && !/^0{64}$/.test(wingetShaMatch[1]));
  const homebrewHashPopulated = Boolean(brewShaMatch && !/^0{64}$/.test(brewShaMatch[1]));

  return {
    ok: Boolean(azureSecretsReferenced && appleSecretsReferenced && wingetShaMatch && brewShaMatch),
    packageVersion: pkg.version,
    azureTrustedSigningContractReady: azureSecretsReferenced,
    appleNotarizationContractReady: appleSecretsReferenced,
    wingetManifestPresent: Boolean(wingetShaMatch),
    wingetHashPopulated,
    homebrewManifestPresent: Boolean(brewShaMatch),
    homebrewHashPopulated,
    externalPrerequisites: [
      'Azure Trusted Signing certificate & repository secrets (for SmartScreen-free Windows signing)',
      'Apple Developer ID Application certificate & App Store Connect Notary key (for Gatekeeper-free macOS notarization)',
      'Public PR submission to microsoft/winget-pkgs and Homebrew/homebrew-cask after signed release checksums are published'
    ]
  };
}

async function fetchReleaseChecksums(tag, fetchImpl = globalThis.fetch) {
  const cleanTag = String(tag || '').startsWith('v') ? String(tag) : `v${tag}`;
  const base = `https://github.com/Yusufchy/di-dive/releases/download/${cleanTag}`;
  const [winResp, macResp] = await Promise.all([
    fetchImpl(`${base}/SHA256SUMS-windows.txt`, { headers: { 'User-Agent': 'di-dive-manifest-sync' } }),
    fetchImpl(`${base}/SHA256SUMS-macos.txt`, { headers: { 'User-Agent': 'di-dive-manifest-sync' } })
  ]);
  if (!winResp.ok) throw new Error(`Failed to fetch SHA256SUMS-windows.txt (${winResp.status})`);
  if (!macResp.ok) throw new Error(`Failed to fetch SHA256SUMS-macos.txt (${macResp.status})`);
  return {
    windowsSumsText: await winResp.text(),
    macosSumsText: await macResp.text()
  };
}

module.exports = {
  parseSha256Sums,
  resolveHashesFromTexts,
  applyManifestHashes,
  verifySigningAndRegistryContract,
  fetchReleaseChecksums
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const flagVal = (name, def = null) => {
    const idx = argv.indexOf(name);
    return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : def;
  };
  const asJson = argv.includes('--json');
  const dryRun = argv.includes('--dry-run');
  const repoRoot = flagVal('--repo-root', DEFAULT_ROOT);

  (async () => {
    if (argv.includes('--verify-signing-contract')) {
      const report = verifySigningAndRegistryContract({ repoRoot });
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.ok ? 0 : 1;
      return;
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    const fromDir = flagVal('--from-dir');
    const fromRelease = flagVal('--from-release');
    const version = flagVal('--version', fromRelease ? fromRelease.replace(/^v/i, '') : pkg.version);

    let windowsSumsText = '';
    let macosSumsText = '';
    if (fromDir) {
      const winFile = path.join(fromDir, 'SHA256SUMS-windows.txt');
      const macFile = path.join(fromDir, 'SHA256SUMS-macos.txt');
      if (fs.existsSync(winFile)) windowsSumsText = fs.readFileSync(winFile, 'utf8');
      if (fs.existsSync(macFile)) macosSumsText = fs.readFileSync(macFile, 'utf8');
    } else if (fromRelease) {
      ({ windowsSumsText, macosSumsText } = await fetchReleaseChecksums(fromRelease));
    } else {
      throw new Error('Specify --verify-signing-contract, --from-dir <dir>, or --from-release <tag>.');
    }

    const hashes = resolveHashesFromTexts({ windowsSumsText, macosSumsText, version });
    const res = applyManifestHashes({
      repoRoot,
      version,
      windowsSha256: hashes.windowsSha256,
      macosSha256: hashes.macosSha256,
      dryRun
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Synced manifests for v${res.version} (${res.updatedFiles.length} updated): ${res.updatedFiles.join(', ')}`);
    }
  })().catch((err) => {
    console.error(`[sync-package-manifests] ${err.message}`);
    process.exit(1);
  });
}

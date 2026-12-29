/**
 * DI Dive — Secure Any-Folder Local PC Workspace Engine (v0.2.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Gives DI Dive ChatGPT-Skydive-grade (and faster) native operations across ANY PC drive/folder
 * without slow File Explorer UI clicking:
 *   - Bilingual (English + Bengali) PC folder resolver (`Desktop`, `Downloads`, `Documents`,
 *     explicit paths like `D:\GoBangladesh`, or fuzzy project folder names across local drives).
 *   - Sub-15ms directory listings (`listFolder`), bounded recursive file search (`findFiles`),
 *     secret-scrubbed Spotlighted file preview (`readFileSnippet`), safe folder creation (`createFolder`),
 *     and instant PC drive/project overview (`getWorkspaceOverview`).
 *
 * Security invariants (Fail-Closed):
 *   - EVERY path passes `validatePathSafety()` (blocks .ssh, .aws, .env, DI Drive / Chrome tokens,
 *     Chrome Login Data/Cookies, Windows SAM/SYSTEM/SECURITY, /etc/shadow).
 *   - Sensitive entries are automatically stripped from directory listings and recursive searches.
 *   - File reads are redacted via `redactSecrets()` and framed via `spotlightUntrustedText()`.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validatePathSafety, redactSecrets, spotlightUntrustedText } = require('./security');

const SKIP_SEARCH_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '$recycle.bin',
  'system volume information',
  'windows',
  'programdata',
  '__pycache__',
  '.venv',
  'venv',
  '.next',
  'dist',
  'build'
]);

let _drivesCache = { ts: 0, drives: [] };

function listAvailableDrives({ force = false } = {}) {
  const now = Date.now();
  if (!force && _drivesCache.drives.length > 0 && now - _drivesCache.ts < 60000) {
    return [..._drivesCache.drives];
  }
  if (process.platform !== 'win32') {
    _drivesCache = { ts: now, drives: ['/'] };
    return ['/'];
  }
  const drives = [];
  for (let code = 67; code <= 90; code++) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(root)) drives.push(root);
    } catch (_e) {}
  }
  _drivesCache = { ts: now, drives };
  return [...drives];
}

function getKnownFolders(homeDir = os.homedir()) {
  const h = path.resolve(homeDir);
  return {
    home: h,
    desktop: path.join(h, 'Desktop'),
    downloads: path.join(h, 'Downloads'),
    documents: path.join(h, 'Documents'),
    pictures: path.join(h, 'Pictures'),
    videos: path.join(h, 'Videos'),
    music: path.join(h, 'Music')
  };
}

const FOLDER_ALIAS_PATTERNS = Object.freeze([
  { key: 'desktop', re: /^(?:desktop|ডেস্কটপ|ডেক্সটপ)$/iu },
  { key: 'downloads', re: /^(?:downloads?|ডাউনলোড(?:স)?)$/iu },
  { key: 'documents', re: /^(?:documents?|docs|ডকুমেন্ট(?:স)?)$/iu },
  { key: 'pictures', re: /^(?:pictures?|photos?|images?|পিকচার(?:স)?|ছবি)$/iu },
  { key: 'videos', re: /^(?:videos?|ভিডিও(?:স)?)$/iu },
  { key: 'music', re: /^(?:music|মিউজিক|গান)$/iu },
  { key: 'home', re: /^(?:home|user\s*folder|হোম)$/iu }
]);

function normalizeFolderToken(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/\s+(?:folder|directory|dir|drive|ফোল্ডার|ডিরেক্টরি)$/iu, '')
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, '');
}

function isPathSafeQuiet(candidate) {
  try {
    validatePathSafety(candidate);
    return true;
  } catch (_e) {
    return false;
  }
}

/**
 * Resolves ANY user folder specification (Windows/POSIX path, English/Bengali known folder,
 * drive root like `D drive` / `D:`, or fuzzy project folder across local drives/home)
 * and validates it against DI Dive's sensitive-path blocklist.
 */
function resolveUserFolder(rawInput, { homeDir = os.homedir(), allowMissing = false, extraRoots = null } = {}) {
  let clean = String(rawInput || '').trim().replace(/^['"`]+|['"`]+$/g, '').trim();
  if (!clean) {
    throw new Error('Folder path or name is required.');
  }

  // Strip trailing "folder" / "ফোল্ডার" qualifier unless it's part of an explicit path
  if (!/[\\/]/.test(clean) && !/^[a-zA-Z]:/.test(clean)) {
    clean = clean.replace(/\s+(?:folder|directory|dir|ফোল্ডার|ডিরেক্টরি)$/iu, '').trim();
  }

  // 1. Explicit Windows drive root ("D:", "D:\", "D drive", "ডি ড্রাইভ", "C drive")
  const driveOnly = clean.match(/^([a-zA-Z]):[\\/]?$/);
  if (driveOnly) {
    const root = `${driveOnly[1].toUpperCase()}:\\`;
    const safe = validatePathSafety(root);
    if (!allowMissing && !fs.existsSync(safe)) {
      throw new Error(`Drive not found: ${safe}`);
    }
    return { path: safe, matchedBy: 'drive_root', exists: fs.existsSync(safe) };
  }
  const driveWord = clean.match(/^([a-zA-Z])\s+drive$/i);
  if (driveWord) {
    const root = `${driveWord[1].toUpperCase()}:\\`;
    const safe = validatePathSafety(root);
    if (!allowMissing && !fs.existsSync(safe)) {
      throw new Error(`Drive not found: ${safe}`);
    }
    return { path: safe, matchedBy: 'drive_alias', exists: fs.existsSync(safe) };
  }
  if (/^সি\s*ড্রাইভ$/u.test(clean)) {
    const safe = validatePathSafety('C:\\');
    return { path: safe, matchedBy: 'drive_alias_bn', exists: fs.existsSync(safe) };
  }
  if (/^ডি\s*ড্রাইভ$/u.test(clean)) {
    const safe = validatePathSafety('D:\\');
    if (allowMissing || fs.existsSync(safe)) {
      return { path: safe, matchedBy: 'drive_alias_bn', exists: fs.existsSync(safe) };
    }
  }
  if (/^ই\s*ড্রাইভ$/u.test(clean)) {
    const safe = validatePathSafety('E:\\');
    if (allowMissing || fs.existsSync(safe)) {
      return { path: safe, matchedBy: 'drive_alias_bn', exists: fs.existsSync(safe) };
    }
  }

  // 2. Explicit absolute or tilde path (`D:\di-drive`, `C:/Users/...`, `~/Downloads/sub`)
  if (/^~(?:[\\/]|$)/.test(clean)) {
    const expanded = path.join(homeDir, clean.slice(1).replace(/^[\\/]+/, ''));
    const safe = validatePathSafety(expanded);
    if (!allowMissing && !fs.existsSync(safe)) {
      throw new Error(`Folder not found: ${safe}`);
    }
    return { path: safe, matchedBy: 'home_tilde', exists: fs.existsSync(safe) };
  }
  if (/^[a-zA-Z]:[\\/]/.test(clean) || path.isAbsolute(clean)) {
    const safe = validatePathSafety(clean);
    if (!allowMissing && !fs.existsSync(safe)) {
      throw new Error(`Path not found: ${safe}`);
    }
    return { path: safe, matchedBy: 'explicit_path', exists: fs.existsSync(safe) };
  }

  // 3. Known Windows folders (English & Bengali), plus "<known>/<subpath>" (e.g. "Downloads/Reports")
  const known = getKnownFolders(homeDir);
  const slashIdx = clean.search(/[\\/]/);
  if (slashIdx > 0) {
    const head = clean.slice(0, slashIdx).trim();
    const rest = clean.slice(slashIdx + 1).trim();
    for (const alias of FOLDER_ALIAS_PATTERNS) {
      if (alias.re.test(head) && known[alias.key]) {
        const joined = path.join(known[alias.key], rest);
        const safe = validatePathSafety(joined);
        if (!allowMissing && !fs.existsSync(safe)) {
          throw new Error(`Folder not found: ${safe}`);
        }
        return { path: safe, matchedBy: 'known_subpath', exists: fs.existsSync(safe) };
      }
    }
  }
  for (const alias of FOLDER_ALIAS_PATTERNS) {
    if (alias.re.test(clean) && known[alias.key]) {
      const safe = validatePathSafety(known[alias.key]);
      if (!allowMissing && !fs.existsSync(safe)) {
        throw new Error(`Folder not found: ${safe}`);
      }
      return { path: safe, matchedBy: 'known_folder', exists: fs.existsSync(safe) };
    }
  }

  // 4. Smart fuzzy project-folder search across D:\, E:\, Home, Desktop, Documents, Downloads
  const targetNorm = normalizeFolderToken(clean);
  if (!targetNorm) {
    throw new Error(`Unable to resolve folder: "${clean}"`);
  }

  const searchRoots = Array.isArray(extraRoots)
    ? extraRoots
    : [
        ...listAvailableDrives().filter((d) => !/^C:\\$/i.test(d)),
        known.desktop,
        known.documents,
        known.downloads,
        known.home
      ];

  let bestFuzzy = null;
  for (const root of searchRoots) {
    if (!root || !fs.existsSync(root)) continue;
    let dirents;
    try {
      dirents = fs.readdirSync(root, { withFileTypes: true });
    } catch (_e) {
      continue;
    }
    for (const d of dirents) {
      if (!d.isDirectory()) continue;
      const lowerName = d.name.toLowerCase();
      if (lowerName.startsWith('.') || SKIP_SEARCH_DIRS.has(lowerName)) continue;
      const full = path.join(root, d.name);
      if (!isPathSafeQuiet(full)) continue;
      const candNorm = normalizeFolderToken(d.name);
      if (!candNorm) continue;
      if (lowerName === clean.toLowerCase() || candNorm === targetNorm) {
        return { path: validatePathSafety(full), matchedBy: 'project_exact', exists: true };
      }
      if (!bestFuzzy && targetNorm.length >= 3 && (candNorm.includes(targetNorm) || targetNorm.includes(candNorm))) {
        bestFuzzy = full;
      }
    }
  }

  if (bestFuzzy) {
    return { path: validatePathSafety(bestFuzzy), matchedBy: 'project_fuzzy', exists: true };
  }

  throw new Error(`Folder not found across local drives or user directories: "${clean}"`);
}

/**
 * Fast, security-filtered listing of any PC directory (`< 15 ms` typical).
 */
function listFolder(rawDir, { maxEntries = 100, includeHidden = false, filter = '', homeDir = os.homedir(), extraRoots = null } = {}) {
  const resolvedInfo = resolveUserFolder(rawDir, { homeDir, extraRoots });
  const dirPath = resolvedInfo.path;
  const stat = fs.statSync(dirPath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${dirPath}`);
  }

  const cap = Math.max(1, Math.min(400, Number(maxEntries) || 100));
  const filterLower = String(filter || '').trim().toLowerCase();
  const rawEntries = fs.readdirSync(dirPath, { withFileTypes: true });
  const dirs = [];
  const files = [];

  for (const d of rawEntries) {
    if (!includeHidden && d.name.startsWith('.')) continue;
    if (filterLower && !d.name.toLowerCase().includes(filterLower)) continue;
    const full = path.join(dirPath, d.name);
    if (!isPathSafeQuiet(full)) continue;
    let size = 0;
    let mtimeMs = 0;
    try {
      const st = fs.statSync(full);
      size = st.size || 0;
      mtimeMs = st.mtimeMs || 0;
    } catch (_e) {}
    const entry = {
      name: d.name,
      path: full,
      isDir: d.isDirectory(),
      size,
      mtime: mtimeMs ? new Date(mtimeMs).toISOString() : null,
      _mtimeMs: mtimeMs
    };
    if (entry.isDir) dirs.push(entry);
    else files.push(entry);
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => b._mtimeMs - a._mtimeMs || a.name.localeCompare(b.name));

  const combined = [...dirs, ...files];
  const shown = combined.slice(0, cap).map(({ _mtimeMs, ...rest }) => rest);

  return {
    ok: true,
    path: dirPath,
    matchedBy: resolvedInfo.matchedBy,
    dirCount: dirs.length,
    fileCount: files.length,
    totalCount: combined.length,
    truncated: combined.length > cap,
    entries: shown
  };
}

/**
 * Fast bounded recursive search across ANY PC folder (`< 100 ms` typical).
 * Automatically skips `node_modules`, `.git`, system directories, and sensitive credential paths.
 */
function findFiles(
  rawRoot,
  { query = '', ext = '', maxDepth = 4, maxResults = 50, homeDir = os.homedir(), extraRoots = null } = {}
) {
  const resolvedInfo = resolveUserFolder(rawRoot, { homeDir, extraRoots });
  const rootPath = resolvedInfo.path;
  const stat = fs.statSync(rootPath);
  if (!stat.isDirectory()) {
    throw new Error(`Search root is not a directory: ${rootPath}`);
  }

  const cleanQuery = String(query || '').trim().toLowerCase();
  const cleanExt = String(ext || '').trim().toLowerCase().replace(/^\*?\.?/, '');
  const extSuffix = cleanExt ? `.${cleanExt}` : '';
  const depthCap = Math.max(0, Math.min(8, Number(maxDepth) || 4));
  const resultCap = Math.max(1, Math.min(200, Number(maxResults) || 50));

  const matches = [];
  let scannedDirs = 0;
  let truncated = false;
  const queue = [{ dir: rootPath, depth: 0 }];

  while (queue.length > 0) {
    if (matches.length >= resultCap || scannedDirs >= 1500) {
      truncated = true;
      break;
    }
    const { dir, depth } = queue.shift();
    scannedDirs += 1;

    let dirents;
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_e) {
      continue;
    }

    for (const d of dirents) {
      const lowerName = d.name.toLowerCase();
      if (d.name.startsWith('.') && lowerName !== '.well-known') continue;
      const full = path.join(dir, d.name);
      if (!isPathSafeQuiet(full)) continue;

      const isDir = d.isDirectory();
      const queryMatch = !cleanQuery || lowerName.includes(cleanQuery);
      const extMatch = !extSuffix || (!isDir && lowerName.endsWith(extSuffix));

      if (queryMatch && extMatch) {
        let size = 0;
        let mtime = null;
        try {
          const st = fs.statSync(full);
          size = st.size || 0;
          mtime = st.mtime ? st.mtime.toISOString() : null;
        } catch (_e) {}
        matches.push({
          name: d.name,
          path: full,
          relativePath: path.relative(rootPath, full),
          isDir,
          size,
          mtime
        });
        if (matches.length >= resultCap) {
          truncated = true;
          break;
        }
      }

      if (isDir && depth < depthCap && !SKIP_SEARCH_DIRS.has(lowerName)) {
        queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }

  return {
    ok: true,
    root: rootPath,
    query: query || null,
    ext: extSuffix || null,
    count: matches.length,
    scannedDirs,
    truncated,
    matches
  };
}

/**
 * Safely reads a bounded UTF-8 text preview from any non-sensitive local file,
 * scrubbing secrets and Spotlighting untrusted content against prompt injection.
 */
function readFileSnippet(rawFilePath, { maxBytes = 12288 } = {}) {
  const safePath = validatePathSafety(rawFilePath);
  if (!fs.existsSync(safePath)) {
    throw new Error(`File not found: ${safePath}`);
  }
  const st = fs.statSync(safePath);
  if (st.isDirectory()) {
    throw new Error(`Path is a directory, not a file: ${safePath}`);
  }

  const limit = Math.max(256, Math.min(65536, Number(maxBytes) || 12288));
  const readLen = Math.min(st.size, limit);
  const fd = fs.openSync(safePath, 'r');
  let buf;
  try {
    buf = Buffer.alloc(readLen);
    if (readLen > 0) {
      fs.readSync(fd, buf, 0, readLen, 0);
    }
  } finally {
    try { fs.closeSync(fd); } catch (_c) {}
  }

  // Quick binary check (NUL byte in first 512 bytes)
  const checkSlice = buf.subarray(0, Math.min(buf.length, 512));
  if (checkSlice.includes(0)) {
    return {
      ok: true,
      path: safePath,
      size: st.size,
      isBinary: true,
      truncated: st.size > readLen,
      preview: `[Binary file: ${path.basename(safePath)}, ${st.size} bytes]`
    };
  }

  const redacted = redactSecrets(buf.toString('utf8'));
  const spotlight = spotlightUntrustedText(redacted, {
    origin: path.basename(safePath),
    sourceType: 'LOCAL_FILE'
  });

  return {
    ok: true,
    path: safePath,
    size: st.size,
    isBinary: false,
    truncated: st.size > readLen,
    preview: redacted,
    framedPreview: spotlight.framed,
    provenance: spotlight.provenance
  };
}

/**
 * Creates a directory safely after sensitive-path screening.
 */
function createFolder(rawDir, { homeDir = os.homedir() } = {}) {
  const clean = String(rawDir || '').trim().replace(/^['"`]+|['"`]+$/g, '');
  if (!clean) {
    throw new Error('Folder path is required to create a directory.');
  }
  let targetPath;
  if (/^[a-zA-Z]:[\\/]/.test(clean) || path.isAbsolute(clean) || /^~(?:[\\/]|$)/.test(clean)) {
    targetPath = resolveUserFolder(clean, { homeDir, allowMissing: true }).path;
  } else {
    // Support "<known>/<newName>" (e.g. "Downloads/Reports")
    targetPath = resolveUserFolder(clean, { homeDir, allowMissing: true }).path;
  }
  const safePath = validatePathSafety(targetPath);
  const alreadyExisted = fs.existsSync(safePath);
  if (!alreadyExisted) {
    fs.mkdirSync(safePath, { recursive: true });
  }
  return {
    ok: true,
    path: safePath,
    created: !alreadyExisted,
    alreadyExisted
  };
}

/**
 * Instant `< 15 ms` overview of available local drives & top-level project folders on the PC.
 */
function getWorkspaceOverview({ homeDir = os.homedir(), maxProjectsPerDrive = 14 } = {}) {
  const drives = listAvailableDrives();
  const known = getKnownFolders(homeDir);
  const topFolders = [];

  for (const drive of drives) {
    if (/^C:\\$/i.test(drive)) continue;
    try {
      const dirents = fs.readdirSync(drive, { withFileTypes: true });
      let added = 0;
      for (const d of dirents) {
        if (!d.isDirectory()) continue;
        const low = d.name.toLowerCase();
        if (d.name.startsWith('.') || d.name.startsWith('$') || SKIP_SEARCH_DIRS.has(low)) continue;
        const full = path.join(drive, d.name);
        if (!isPathSafeQuiet(full)) continue;
        topFolders.push(full);
        added += 1;
        if (added >= maxProjectsPerDrive) break;
      }
    } catch (_e) {}
  }

  return {
    ok: true,
    drives,
    knownFolders: known,
    projectFolders: topFolders
  };
}

module.exports = {
  listAvailableDrives,
  getKnownFolders,
  resolveUserFolder,
  listFolder,
  findFiles,
  readFileSnippet,
  createFolder,
  getWorkspaceOverview
};

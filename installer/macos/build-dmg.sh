#!/usr/bin/env bash
# DI Dive — Universal2 macOS .app + .dmg Packager, Code Signer, Notarizer & Sparkle 2 Appcast Generator.
# Usage:
#   ./installer/macos/build-dmg.sh [--version 0.4.1] [--dry-run] [--require-native]
#
# Environment variables (optional for signing/notarization/Sparkle):
#   APPLE_SIGN_IDENTITY        Developer ID Application: ...
#   APPLE_NOTARY_KEY_PATH      Path to App Store Connect AuthKey_*.p8
#   APPLE_NOTARY_KEY_ID        App Store Connect API Key ID
#   APPLE_NOTARY_ISSUER        App Store Connect Issuer UUID
#   APPLE_ID                   Fallback Apple ID email (if API key not used)
#   APPLE_APP_PASSWORD         Fallback app-specific password
#   APPLE_TEAM_ID              Fallback Apple Developer Team ID
#   SPARKLE_SIGN_UPDATE_BIN    Path to Sparkle `sign_update` tool for EdDSA signature
#   SPARKLE_PRIVATE_KEY        Base64 EdDSA private key (passed via stdin, never logged)
#   SPARKLE_PUBLIC_ED_KEY      Base64 EdDSA public key (enables SUEnableAutomaticChecks ONLY when real signing keys are present)
#   NODE_BIN_PATH              Optional bundled Universal2 node executable path

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

VERSION=""
DRY_RUN=0
REQUIRE_NATIVE=0
OUT_DIR="${REPO_ROOT}/dist/macos"
DMG_NAME="DI-Dive-Universal.dmg"
APP_NAME="DI Dive.app"
BUNDLE_ID="review.digitalintelligence.didive"
MIN_MACOS="13.0"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION="${2:-}"
      shift 2
      ;;
    --version=*)
      VERSION="${1#*=}"
      shift
      ;;
    --out-dir)
      OUT_DIR="${2:-}"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --require-native)
      REQUIRE_NATIVE=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--version <ver>] [--out-dir <path>] [--dry-run] [--require-native]"
      exit 0
      ;;
    *)
      echo "[build-dmg] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "${VERSION}" ]]; then
  VERSION="$(node -p "require('${REPO_ROOT}/package.json').version")"
fi

SHORT_VERSION="$(echo "${VERSION}" | sed -E 's/^([0-9]+\.[0-9]+\.[0-9]+).*/\1/')"
APP_DIR="${OUT_DIR}/${APP_NAME}"
STAGE_DMG_DIR="${OUT_DIR}/dmg-staging"
DMG_PATH="${OUT_DIR}/${DMG_NAME}"
APPCAST_PATH="${OUT_DIR}/appcast.xml"
CHECKSUMS_PATH="${OUT_DIR}/SHA256SUMS.txt"
NATIVE_SRC="${REPO_ROOT}/native/macos/bin/di-dive-macos"
INFO_PLIST_SRC="${SCRIPT_DIR}/Info.plist"
ENTITLEMENTS_SRC="${SCRIPT_DIR}/entitlements.plist"
APPCAST_TPL="${SCRIPT_DIR}/appcast.template.xml"

echo "[build-dmg] Product   : DI Dive v${VERSION} (${SHORT_VERSION})"
echo "[build-dmg] OutDir    : ${OUT_DIR}"
echo "[build-dmg] DMG       : ${DMG_PATH}"
echo "[build-dmg] Signing   : ${APPLE_SIGN_IDENTITY:+enabled}${APPLE_SIGN_IDENTITY:-unsigned (APPLE_SIGN_IDENTITY unset)}"

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "[build-dmg] Dry-run validation complete."
  exit 0
fi

rm -rf "${APP_DIR}" "${STAGE_DMG_DIR}" "${DMG_PATH}"
mkdir -p \
  "${APP_DIR}/Contents/MacOS" \
  "${APP_DIR}/Contents/Resources/app" \
  "${APP_DIR}/Contents/Resources/bin" \
  "${STAGE_DMG_DIR}"

# Determine whether real Sparkle EdDSA signing + public key are both provided (AUD-011)
SPARKLE_ENABLED=0
if [[ -n "${SPARKLE_PUBLIC_ED_KEY:-}" && "${SPARKLE_PUBLIC_ED_KEY}" != REPLACE_WITH_* && -n "${SPARKLE_SIGN_UPDATE_BIN:-}" && -x "${SPARKLE_SIGN_UPDATE_BIN}" && -n "${SPARKLE_PRIVATE_KEY:-}" ]]; then
  SPARKLE_ENABLED=1
fi

# Copy Info.plist and stamp release version strings (SUEnableAutomaticChecks stays false unless real Sparkle EdDSA key+signer are configured)
cp "${INFO_PLIST_SRC}" "${APP_DIR}/Contents/Info.plist"
if [[ -x "/usr/libexec/PlistBuddy" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${VERSION}" "${APP_DIR}/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${SHORT_VERSION}" "${APP_DIR}/Contents/Info.plist"
  if [[ "${SPARKLE_ENABLED}" -eq 1 ]]; then
    /usr/libexec/PlistBuddy -c "Set :SUEnableAutomaticChecks true" "${APP_DIR}/Contents/Info.plist"
    /usr/libexec/PlistBuddy -c "Set :SUPublicEDKey ${SPARKLE_PUBLIC_ED_KEY}" "${APP_DIR}/Contents/Info.plist"
  else
    /usr/libexec/PlistBuddy -c "Set :SUEnableAutomaticChecks false" "${APP_DIR}/Contents/Info.plist"
    /usr/libexec/PlistBuddy -c "Set :SUPublicEDKey ''" "${APP_DIR}/Contents/Info.plist"
  fi
fi

# Copy zero-dependency Node core, UI, assets (excluding 483 MB optional stt-small), scripts, skills & metadata
cp -R "${REPO_ROOT}/src" "${APP_DIR}/Contents/Resources/app/src"
cp -R "${REPO_ROOT}/ui" "${APP_DIR}/Contents/Resources/app/ui"
cp -R "${REPO_ROOT}/skills" "${APP_DIR}/Contents/Resources/app/skills"
mkdir -p "${APP_DIR}/Contents/Resources/app/assets"
if [[ -f "${REPO_ROOT}/assets/di-dive.ico" ]]; then
  cp "${REPO_ROOT}/assets/di-dive.ico" "${APP_DIR}/Contents/Resources/app/assets/"
fi
mkdir -p "${APP_DIR}/Contents/Resources/app/scripts"
for script_file in install.js uninstall.js create-desktop-shortcut.js install-voice-model.py; do
  if [[ -f "${REPO_ROOT}/scripts/${script_file}" ]]; then
    cp "${REPO_ROOT}/scripts/${script_file}" "${APP_DIR}/Contents/Resources/app/scripts/"
  fi
done
for doc_file in package.json LICENSE README.md SECURITY.md; do
  if [[ -f "${REPO_ROOT}/${doc_file}" ]]; then
    cp "${REPO_ROOT}/${doc_file}" "${APP_DIR}/Contents/Resources/app/"
  fi
done
if [[ -f "${REPO_ROOT}/native/voice-engine.py" ]]; then
  mkdir -p "${APP_DIR}/Contents/Resources/app/native"
  cp "${REPO_ROOT}/native/voice-engine.py" "${APP_DIR}/Contents/Resources/app/native/"
fi
if [[ -f "${REPO_ROOT}/native/windows/build.js" ]]; then
  mkdir -p "${APP_DIR}/Contents/Resources/app/native/windows"
  cp "${REPO_ROOT}/native/windows/build.js" "${APP_DIR}/Contents/Resources/app/native/windows/"
fi

# Bundle Universal2 native macOS daemon if present
if [[ -f "${NATIVE_SRC}" ]]; then
  cp "${NATIVE_SRC}" "${APP_DIR}/Contents/Resources/bin/di-dive-macos"
  chmod +x "${APP_DIR}/Contents/Resources/bin/di-dive-macos"
  if command -v lipo >/dev/null 2>&1; then
    echo "[build-dmg] Native architectures: $(lipo -info "${APP_DIR}/Contents/Resources/bin/di-dive-macos" || true)"
  fi
elif [[ "${REQUIRE_NATIVE}" -eq 1 ]]; then
  echo "[build-dmg] ERROR: Missing native Universal2 binary at ${NATIVE_SRC}" >&2
  exit 1
else
  echo "[build-dmg] WARNING: ${NATIVE_SRC} not found; bundling JS/UI shell without native macOS daemon."
fi

# Optionally embed bundled Universal2/arm64 node binary
BUNDLED_NODE=0
if [[ -n "${NODE_BIN_PATH:-}" && -f "${NODE_BIN_PATH}" ]]; then
  cp -L "${NODE_BIN_PATH}" "${APP_DIR}/Contents/Resources/bin/node"
  chmod +x "${APP_DIR}/Contents/Resources/bin/node"
  BUNDLED_NODE=1
fi

# Write installed release-manifest.json beside the bundled app
APP_VERSION="${VERSION}" BUNDLED_NODE="${BUNDLED_NODE}" MANIFEST_OUT="${APP_DIR}/Contents/Resources/app/release-manifest.json" node -e '
  const fs = require("node:fs");
  const manifest = {
    product: "DI Dive",
    version: process.env.APP_VERSION,
    deploymentMode: "installed",
    allowRuntimeCompilation: false,
    bundledNode: process.env.BUNDLED_NODE === "1",
    launcherExe: "Contents/MacOS/DI Dive",
    stagedAt: new Date().toISOString()
  };
  fs.writeFileSync(process.env.MANIFEST_OUT, JSON.stringify(manifest, null, 2) + "\n", "utf8");
'

# Generate placeholder or converted .icns icon when macOS icon tools are available
if [[ -f "${REPO_ROOT}/assets/DIDive.icns" ]]; then
  cp "${REPO_ROOT}/assets/DIDive.icns" "${APP_DIR}/Contents/Resources/DIDive.icns"
elif [[ -f "${REPO_ROOT}/assets/di-dive.png" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_DIR="${OUT_DIR}/DIDive.iconset"
  rm -rf "${ICONSET_DIR}"
  mkdir -p "${ICONSET_DIR}"
  for sz in 16 32 128 256 512; do
    sips -z "${sz}" "${sz}" "${REPO_ROOT}/assets/di-dive.png" --out "${ICONSET_DIR}/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z "${sz2}" "${sz2}" "${REPO_ROOT}/assets/di-dive.png" --out "${ICONSET_DIR}/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "${ICONSET_DIR}" -o "${APP_DIR}/Contents/Resources/DIDive.icns"
  rm -rf "${ICONSET_DIR}"
fi

# Write macOS launcher executable inside Contents/MacOS/DI Dive
cat > "${APP_DIR}/Contents/MacOS/DI Dive" <<'LAUNCHER'
#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="$(cd "$(dirname "$0")/../Resources/app" && pwd)"
BIN_DIR="$(cd "$(dirname "$0")/../Resources/bin" && pwd)"
STATE_DIR="${DI_DIVE_STATE_DIR:-${DI_DRIVE_STATE_DIR:-${HOME}/.di-dive}}"
MARKER_FILE="${STATE_DIR}/.macos-hosts-initialized"

export PATH="${BIN_DIR}:/opt/homebrew/bin:/usr/local/bin:${PATH}"
if [[ -x "${BIN_DIR}/node" ]]; then
  NODE_EXE="${BIN_DIR}/node"
elif command -v node >/dev/null 2>&1; then
  NODE_EXE="$(command -v node)"
else
  /usr/bin/osascript -e 'display dialog "DI Dive requires Node.js 18+ or the bundled runtime. Reinstall DI Dive from digitalintelligence.review/didive." buttons {"OK"} default button 1 with icon caution' || true
  exit 1
fi

mkdir -p "${STATE_DIR}"
if [[ -x "${BIN_DIR}/di-dive-macos" ]]; then
  export DI_DIVE_NATIVE_MACOS="${BIN_DIR}/di-dive-macos"
fi

# CLI passthrough when invoked from Terminal (e.g. `di-dive doctor` or MCP stdio)
if [[ $# -gt 0 ]]; then
  exec "${NODE_EXE}" "${APP_ROOT}/src/mcp-server.js" "$@"
fi

# First-launch host auto-registration (AUD-010: mark initialized ONLY after install succeeds)
if [[ ! -f "${MARKER_FILE}" ]]; then
  if "${NODE_EXE}" "${APP_ROOT}/scripts/install.js" --skip-build --skip-shortcut >/dev/null 2>&1; then
    touch "${MARKER_FILE}"
  fi
fi

# Start local HUD daemon if offline and open Dive Deck HUD
if ! /usr/bin/curl -fsS --max-time 1 "http://127.0.0.1:17420/health" >/dev/null 2>&1; then
  nohup "${NODE_EXE}" "${APP_ROOT}/src/mcp-server.js" hud --port=17420 >"${STATE_DIR}/hud.log" 2>&1 &
  for _ in $(seq 1 20); do
    sleep 0.25
    if /usr/bin/curl -fsS --max-time 1 "http://127.0.0.1:17420/health" >/dev/null 2>&1; then
      break
    fi
  done
fi

/usr/bin/open "http://127.0.0.1:17420/hud"
LAUNCHER
chmod +x "${APP_DIR}/Contents/MacOS/DI Dive"

# Code signing (Developer ID + Hardened Runtime + Timestamp)
if [[ -n "${APPLE_SIGN_IDENTITY:-}" ]]; then
  echo "[build-dmg] Signing nested binaries and ${APP_NAME}..."
  if [[ -f "${APP_DIR}/Contents/Resources/bin/di-dive-macos" ]]; then
    codesign --force --options runtime --timestamp \
      --entitlements "${ENTITLEMENTS_SRC}" \
      --sign "${APPLE_SIGN_IDENTITY}" \
      "${APP_DIR}/Contents/Resources/bin/di-dive-macos"
  fi
  if [[ -f "${APP_DIR}/Contents/Resources/bin/node" ]]; then
    codesign --force --options runtime --timestamp \
      --entitlements "${ENTITLEMENTS_SRC}" \
      --sign "${APPLE_SIGN_IDENTITY}" \
      "${APP_DIR}/Contents/Resources/bin/node"
  fi
  codesign --deep --force --options runtime --timestamp \
    --entitlements "${ENTITLEMENTS_SRC}" \
    --sign "${APPLE_SIGN_IDENTITY}" \
    "${APP_DIR}"
  codesign --verify --deep --strict --verbose=2 "${APP_DIR}"
else
  echo "[build-dmg] Skipping Developer ID codesign (APPLE_SIGN_IDENTITY not configured)."
fi

# Build compressed Universal2 DMG with /Applications drag-install symlink
cp -R "${APP_DIR}" "${STAGE_DMG_DIR}/${APP_NAME}"
ln -s /Applications "${STAGE_DMG_DIR}/Applications"
hdiutil create \
  -volname "DI Dive" \
  -srcfolder "${STAGE_DMG_DIR}" \
  -ov \
  -format UDZO \
  "${DMG_PATH}"
rm -rf "${STAGE_DMG_DIR}"

if [[ -n "${APPLE_SIGN_IDENTITY:-}" ]]; then
  codesign --force --timestamp --sign "${APPLE_SIGN_IDENTITY}" "${DMG_PATH}"
fi

# Apple Notarization + Stapling
if [[ -n "${APPLE_SIGN_IDENTITY:-}" && -n "${APPLE_NOTARY_KEY_PATH:-}" && -n "${APPLE_NOTARY_KEY_ID:-}" && -n "${APPLE_NOTARY_ISSUER:-}" ]]; then
  echo "[build-dmg] Submitting ${DMG_NAME} to Apple Notary Service (App Store Connect API Key)..."
  xcrun notarytool submit "${DMG_PATH}" \
    --key "${APPLE_NOTARY_KEY_PATH}" \
    --key-id "${APPLE_NOTARY_KEY_ID}" \
    --issuer "${APPLE_NOTARY_ISSUER}" \
    --wait
  xcrun stapler staple "${DMG_PATH}"
  xcrun stapler validate "${DMG_PATH}"
elif [[ -n "${APPLE_SIGN_IDENTITY:-}" && -n "${APPLE_ID:-}" && -n "${APPLE_APP_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]]; then
  echo "[build-dmg] Submitting ${DMG_NAME} to Apple Notary Service (Apple ID fallback)..."
  xcrun notarytool submit "${DMG_PATH}" \
    --apple-id "${APPLE_ID}" \
    --password "${APPLE_APP_PASSWORD}" \
    --team-id "${APPLE_TEAM_ID}" \
    --wait
  xcrun stapler staple "${DMG_PATH}"
  xcrun stapler validate "${DMG_PATH}"
else
  echo "[build-dmg] Skipping notarization & stapling (Apple notary credentials not configured)."
fi

# Generate Sparkle 2 appcast.xml from template
DMG_LENGTH="$(wc -c < "${DMG_PATH}" | tr -d ' ')"
PUB_DATE="$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')"
DMG_URL="https://github.com/Yusufchy/di-dive/releases/download/v${VERSION}/${DMG_NAME}"
RELEASE_URL="https://github.com/Yusufchy/di-dive/releases/tag/v${VERSION}"
ED_SIGNATURE=""

if [[ "${SPARKLE_ENABLED}" -eq 1 ]]; then
  ED_SIGNATURE="$(printf '%s' "${SPARKLE_PRIVATE_KEY}" | "${SPARKLE_SIGN_UPDATE_BIN}" --ed-key-file - "${DMG_PATH}" | sed -n 's/.*sparkle:edSignature="\([^"]*\)".*/\1/p')"
  if [[ -z "${ED_SIGNATURE}" ]]; then
    echo "[build-dmg] ERROR: Sparkle EdDSA signing enabled but sign_update returned empty signature." >&2
    exit 1
  fi
fi

APP_VERSION="${VERSION}" \
APP_SHORT_VERSION="${SHORT_VERSION}" \
APP_PUB_DATE="${PUB_DATE}" \
APP_RELEASE_URL="${RELEASE_URL}" \
APP_DMG_URL="${DMG_URL}" \
APP_DMG_LENGTH="${DMG_LENGTH}" \
APP_ED_SIGNATURE="${ED_SIGNATURE}" \
APP_MIN_MACOS="${MIN_MACOS}" \
APP_TPL="${APPCAST_TPL}" \
APP_OUT="${APPCAST_PATH}" \
node -e '
  const fs = require("node:fs");
  let xml = fs.readFileSync(process.env.APP_TPL, "utf8");
  const sig = (process.env.APP_ED_SIGNATURE || "").trim();
  if (!sig) {
    xml = xml.replace(/\r?\n[ \t]*sparkle:edSignature="\{\{ED_SIGNATURE\}\}"/g, "");
  }
  const replacements = {
    "{{VERSION}}": process.env.APP_VERSION,
    "{{SHORT_VERSION}}": process.env.APP_SHORT_VERSION,
    "{{PUB_DATE}}": process.env.APP_PUB_DATE,
    "{{RELEASE_URL}}": process.env.APP_RELEASE_URL,
    "{{DMG_URL}}": process.env.APP_DMG_URL,
    "{{DMG_LENGTH}}": process.env.APP_DMG_LENGTH,
    "{{ED_SIGNATURE}}": sig,
    "{{MIN_MACOS_VERSION}}": process.env.APP_MIN_MACOS,
    "{{RELEASE_NOTES_HTML}}": `DI Dive v${process.env.APP_VERSION} Universal2 macOS release.`
  };
  for (const [k, v] of Object.entries(replacements)) {
    xml = xml.split(k).join(String(v));
  }
  fs.writeFileSync(process.env.APP_OUT, xml, "utf8");
'

# Generate SHA256SUMS.txt
(
  cd "${OUT_DIR}"
  shasum -a 256 "${DMG_NAME}" "appcast.xml" > "${CHECKSUMS_PATH}"
)

echo "[build-dmg] Built: ${DMG_PATH} (${DMG_LENGTH} bytes)"
echo "[build-dmg] Feed : ${APPCAST_PATH}"
echo "[build-dmg] Sums : ${CHECKSUMS_PATH}"

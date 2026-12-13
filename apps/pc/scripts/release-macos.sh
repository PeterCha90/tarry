#!/bin/sh
# Build a release of the Mac app together with its update archive, and (with --publish) put both where
# installed apps look for updates: https://relay.tarry.here/releases/pc/latest.json
#
#   TARRY_MAC_SIGN_IDENTITY="Developer ID Application: Name (TEAMID)" scripts/release-macos.sh            # build only
#   TARRY_MAC_SIGN_IDENTITY=... TARRY_RELEASE_NOTES="what changed" scripts/release-macos.sh --publish     # build and upload
#
# Before running: raise "version" in src-tauri/tauri.conf.json, src-tauri/Cargo.toml and package.json. An
# installed app only updates to a HIGHER version.
#
# The update is signed with the key in ~/.tauri/tarry-updater.key (override with TARRY_UPDATER_KEY). Installed
# apps accept updates signed with that key only: if the file is lost, no installed app can be updated again.
# It is not in the repository and must be backed up by hand.
#
# Signed with the same Developer ID as scripts/sign-local-macos.sh, so the Keychain's "Always Allow" survives an
# update, plus the hardened runtime that notarization requires (tarry-runtime is bun-compiled and gets the JIT
# entitlements in src-tauri/entitlements/runtime.plist).
#
# With TARRY_NOTARY_PROFILE set to a `xcrun notarytool store-credentials` profile, the app and the disk image are
# notarized and stapled, so a downloaded copy opens without a Gatekeeper warning. Without it nothing is notarized
# (fine for this Mac, not for a public download); --publish refuses to run without it.
set -eu

: "${TARRY_MAC_SIGN_IDENTITY:?set TARRY_MAC_SIGN_IDENTITY to a codesigning identity (security find-identity -v -p codesigning)}"
KEY="${TARRY_UPDATER_KEY:-$HOME/.tauri/tarry-updater.key}"
[ -f "$KEY" ] || { echo "no update signing key at $KEY" >&2; exit 1; }
PUBLISH=0
[ "${1:-}" = "--publish" ] && PUBLISH=1
NOTARY="${TARRY_NOTARY_PROFILE:-}"
[ "$PUBLISH" = 0 ] || [ -n "$NOTARY" ] || { echo "--publish needs TARRY_NOTARY_PROFILE: a public download must be notarized" >&2; exit 1; }

cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
case "$(uname -m)" in
  arm64) ARCH=aarch64 ;;
  x86_64) ARCH=x86_64 ;;
  *) echo "unsupported machine $(uname -m)" >&2; exit 1 ;;
esac
TARGET="darwin-$ARCH"
BASE_URL="https://relay.tarry.here/releases/pc"
# full paths: the upload runs wrangler from the relay folder
BUNDLE="$(pwd)/src-tauri/target/release/bundle/macos"
OUT="$(pwd)/src-tauri/target/release/bundle/release"
ARCHIVE="Tarry_${VERSION}_${TARGET}.app.tar.gz"
DMG="Tarry_${VERSION}_${ARCH}.dmg"
ID="$TARRY_MAC_SIGN_IDENTITY"

APPLE_SIGNING_IDENTITY="$TARRY_MAC_SIGN_IDENTITY" TAURI_SIGNING_PRIVATE_KEY="$KEY" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
  pnpm tauri build --bundles app --config src-tauri/tauri.release.conf.json

APP="$BUNDLE/Tarry.app"
# Signed again by hand: Tauri signs without the hardened runtime here, and the sidecars need their own entitlements.
codesign --force --options runtime --timestamp --entitlements src-tauri/entitlements/runtime.plist --sign "$ID" "$APP/Contents/MacOS/tarry-runtime"
codesign --force --options runtime --timestamp --sign "$ID" "$APP/Contents/MacOS/ai-memory"
codesign --force --options runtime --timestamp --sign "$ID" "$APP"
codesign --verify --deep --strict "$APP"
rm -rf "$OUT" && mkdir -p "$OUT"
if [ -n "$NOTARY" ]; then
  ditto -c -k --keepParent "$APP" "$OUT/notarize.zip"
  xcrun notarytool submit "$OUT/notarize.zip" --keychain-profile "$NOTARY" --wait
  xcrun stapler staple "$APP"
  rm -f "$OUT/notarize.zip"
fi
# The update archive is made after stapling, so updated apps carry the ticket too; Tauri's own archive is older.
tar -czf "$OUT/$ARCHIVE" -C "$BUNDLE" Tarry.app
pnpm tauri signer sign -f "$KEY" -p "" "$OUT/$ARCHIVE" >/dev/null
SIGFILE="$OUT/$ARCHIVE.sig"
[ -f "$SIGFILE" ] || { echo "no update signature for $ARCHIVE" >&2; exit 1; }
# The first install: a disk image with the app and a link to Applications to drag it onto.
STAGE="$OUT/dmg"
mkdir -p "$STAGE" && ditto "$APP" "$STAGE/Tarry.app" && ln -s /Applications "$STAGE/Applications"
hdiutil create -volname Tarry -srcfolder "$STAGE" -ov -format UDZO "$OUT/$DMG" >/dev/null
rm -rf "$STAGE"
codesign --force --timestamp --sign "$ID" "$OUT/$DMG"
if [ -n "$NOTARY" ]; then
  xcrun notarytool submit "$OUT/$DMG" --keychain-profile "$NOTARY" --wait
  xcrun stapler staple "$OUT/$DMG"
fi
# The manifest lists every platform of this version. Another platform already published for the same version
# is kept; an older version's entries are dropped, since they point at older files.
VERSION="$VERSION" TARGET="$TARGET" URL="$BASE_URL/$ARCHIVE" SIG="$SIGFILE" OUT="$OUT" MANIFEST_URL="$BASE_URL/latest.json" \
  node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
const { VERSION, TARGET, URL, SIG, OUT, MANIFEST_URL } = process.env;
let platforms = {};
try {
  const res = await fetch(MANIFEST_URL, { cache: "no-store" });
  if (res.ok) {
    const live = await res.json();
    if (live.version === VERSION && live.platforms && typeof live.platforms === "object") platforms = live.platforms;
  }
} catch {
  // nothing published yet, or offline: this platform alone
}
platforms[TARGET] = { signature: readFileSync(SIG, "utf8").trim(), url: URL };
const manifest = { version: VERSION, notes: process.env.TARRY_RELEASE_NOTES ?? "", pub_date: new Date().toISOString(), platforms };
writeFileSync(`${OUT}/latest.json`, JSON.stringify(manifest, null, 2) + "\n");
'

echo "built $OUT/$ARCHIVE, $OUT/$DMG and $OUT/latest.json (version $VERSION, $TARGET)"
[ "$PUBLISH" = 1 ] || { echo "not published: run again with --publish to upload"; exit 0; }

# the archive first: the manifest must never point at a file that is not there yet
WRANGLER="pnpm --dir ../relay exec wrangler"
$WRANGLER r2 object put "tarry-releases/pc/$ARCHIVE" --file "$OUT/$ARCHIVE" --content-type application/gzip --remote
$WRANGLER r2 object put "tarry-releases/pc/$DMG" --file "$OUT/$DMG" --content-type application/x-apple-diskimage --remote
$WRANGLER r2 object put "tarry-releases/pc/latest.json" --file "$OUT/latest.json" --content-type "application/json; charset=utf-8" --remote
echo "published $VERSION: installed apps find it within six hours, or at once from Settings > App version"
echo "first-install link for the homepage (apps/web/src/content/site.ts downloads.mac): $BASE_URL/$DMG"

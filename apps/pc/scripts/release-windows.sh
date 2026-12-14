#!/bin/sh
# Build the Windows app (x64) on a Mac and, with --publish, put it where installed apps look for updates:
# https://relay.tarry.here/releases/pc/latest.json
#
#   scripts/release-windows.sh             # build only
#   TARRY_RELEASE_NOTES="what changed" scripts/release-windows.sh --publish
#
# Cross-compiled with cargo-xwin (Microsoft's CRT and SDK headers are downloaded on first use), packaged as an NSIS
# installer. One-time setup on the Mac:
#   rustup target add x86_64-pc-windows-msvc && cargo install --locked cargo-xwin && brew install nsis lld llvm
#
# The installer is NOT Authenticode-signed: Windows SmartScreen shows "Windows protected your PC" until it is
# (More info > Run anyway). The update itself is signed with the Tauri updater key like the Mac one, so installed
# apps only accept updates we made. Same version rules as release-macos.sh.
set -eu

KEY="${TARRY_UPDATER_KEY:-$HOME/.tauri/tarry-updater.key}"
[ -f "$KEY" ] || { echo "no update signing key at $KEY" >&2; exit 1; }
PUBLISH=0
[ "${1:-}" = "--publish" ] && PUBLISH=1

cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
TRIPLE=x86_64-pc-windows-msvc
TARGET=windows-x86_64
BASE_URL="https://relay.tarry.here/releases/pc"
BUILD_DIR="$(pwd)/src-tauri/target/$TRIPLE/release"
NSIS="$BUILD_DIR/bundle/nsis"
OUT="$BUILD_DIR/bundle/release"
SETUP="Tarry_${VERSION}_x64-setup.exe"

# llvm-rc (the icon and version resource) and clang-cl come from Homebrew's llvm, which is keg-only
for d in /opt/homebrew/opt/llvm/bin /opt/homebrew/opt/llvm@20/bin /usr/local/opt/llvm/bin; do
  [ -d "$d" ] && PATH="$PATH:$d"
done
export PATH
export TARRY_TARGET_TRIPLE="$TRIPLE"

TAURI_SIGNING_PRIVATE_KEY="$KEY" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
  pnpm tauri build --runner cargo-xwin --target "$TRIPLE" --bundles nsis --config src-tauri/tauri.release.conf.json

[ -f "$NSIS/$SETUP" ] || { echo "no installer at $NSIS/$SETUP" >&2; exit 1; }
[ -f "$NSIS/$SETUP.sig" ] || { echo "no update signature for $SETUP" >&2; exit 1; }
rm -rf "$OUT" && mkdir -p "$OUT"
cp "$NSIS/$SETUP" "$NSIS/$SETUP.sig" "$OUT/"

# On Windows the installer is also the update: the app downloads it and runs it quietly.
VERSION="$VERSION" TARGET="$TARGET" URL="$BASE_URL/$SETUP" SIG="$OUT/$SETUP.sig" OUT="$OUT" MANIFEST_URL="$BASE_URL/latest.json" \
  node scripts/release-manifest.mjs

echo "built $OUT/$SETUP and $OUT/latest.json (version $VERSION, $TARGET)"
[ "$PUBLISH" = 1 ] || { echo "not published: run again with --publish to upload"; exit 0; }

# the installer first: the manifest must never point at a file that is not there yet
WRANGLER="pnpm --dir ../relay exec wrangler"
$WRANGLER r2 object put "tarry-releases/pc/$SETUP" --file "$OUT/$SETUP" --content-type application/vnd.microsoft.portable-executable --remote
$WRANGLER r2 object put "tarry-releases/pc/latest.json" --file "$OUT/latest.json" --content-type "application/json; charset=utf-8" --remote
echo "published $VERSION for Windows"
echo "first-install link for the homepage (apps/web/src/content/site.ts downloads.windows): $BASE_URL/$SETUP"

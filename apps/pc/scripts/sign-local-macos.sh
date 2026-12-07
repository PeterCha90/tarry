#!/bin/sh
# Re-sign a locally built Tarry.app with a stable identity (macOS dev machines only).
#
# Why: `tauri build` without a signing identity signs ad hoc, and every build then looks like a
# different app to the Keychain, so macOS asks again for the device key, engine keys and the
# ai-memory token after each rebuild (a prompt that blocks the app until answered). Signing with
# the same certificate keeps the Keychain's "Always Allow" valid across builds.
#
#   TARRY_MAC_SIGN_IDENTITY="Developer ID Application: Name (TEAMID)" scripts/sign-local-macos.sh [path/to/Tarry.app]
#
# Not hardened-runtime and not notarized: for running on this machine, not for distribution.
set -eu

: "${TARRY_MAC_SIGN_IDENTITY:?set TARRY_MAC_SIGN_IDENTITY to a codesigning identity (security find-identity -v -p codesigning)}"
APP="${1:-$(dirname "$0")/../src-tauri/target/release/bundle/macos/Tarry.app}"
[ -d "$APP" ] || { echo "no app bundle at $APP" >&2; exit 1; }

for bin in tarry-runtime ai-memory; do
  [ -f "$APP/Contents/MacOS/$bin" ] && codesign --force --timestamp=none --sign "$TARRY_MAC_SIGN_IDENTITY" "$APP/Contents/MacOS/$bin"
done
codesign --force --timestamp=none --sign "$TARRY_MAC_SIGN_IDENTITY" "$APP"
codesign --verify --deep --strict "$APP"
echo "signed $APP"

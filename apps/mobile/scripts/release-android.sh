#!/bin/sh
# Build the Android release bundle (.aab) signed with the Play upload key.
#
#   sh scripts/release-android.sh
#
# The upload keystore is outside the repository: ~/.tarry-keys/tarry-upload.jks (alias "upload"). Its password is
# in the macOS Keychain (service "tarry-android-upload-keystore", account "tarry") and is read at build time; it
# is never written to a file here. Override with TARRY_ANDROID_KEYSTORE and TARRY_ANDROID_KEYSTORE_PASSWORD.
#
# Play signs the app people install with its own key (Play App Signing); this key only proves an upload is ours.
# If the keystore is lost, Play support can register a new upload key, so it is replaceable, unlike the PC
# updater key.
#
# The system JDK 25 does not build this project; Android Studio's JDK 21 does.
set -eu

KS="${TARRY_ANDROID_KEYSTORE:-$HOME/.tarry-keys/tarry-upload.jks}"
[ -f "$KS" ] || { echo "no upload keystore at $KS" >&2; exit 1; }
PW="${TARRY_ANDROID_KEYSTORE_PASSWORD:-$(security find-generic-password -a tarry -s tarry-android-upload-keystore -w)}"
[ -n "$PW" ] || { echo "no keystore password in the Keychain" >&2; exit 1; }
JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export JAVA_HOME

cd "$(dirname "$0")/.."
# android/ is generated and goes stale: always start from the current app.json
pnpm exec expo prebuild --clean --platform android

cd android
# Gradle reads ORG_GRADLE_PROJECT_* as project properties, so the password stays out of the command line.
env \
  "ORG_GRADLE_PROJECT_android.injected.signing.store.file=$KS" \
  "ORG_GRADLE_PROJECT_android.injected.signing.store.password=$PW" \
  "ORG_GRADLE_PROJECT_android.injected.signing.key.alias=upload" \
  "ORG_GRADLE_PROJECT_android.injected.signing.key.password=$PW" \
  ./gradlew bundleRelease

AAB="$(pwd)/app/build/outputs/bundle/release/app-release.aab"
[ -f "$AAB" ] || { echo "the build made no bundle" >&2; exit 1; }
# the bundle must carry the upload key, not the debug key the template signs release builds with
# keytool answers in the system language; ask for English so "Owner:" is there to find
SIGNER="$("$JAVA_HOME/bin/keytool" -J-Duser.language=en -printcert -jarfile "$AAB" | grep -m1 'Owner:' || true)"
case "$SIGNER" in
  *"CN=Tarry"*) ;;
  *) echo "the bundle is not signed with the upload key ($SIGNER)" >&2; exit 1 ;;
esac
echo "built $AAB"
echo "$SIGNER"

#!/usr/bin/env bash
# Run with bash android/build.sh from any directory. No Gradle or third-party runtime.
set -euo pipefail
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Set ANDROID_HOME to your Android SDK}}
bt="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/dex" build
"$bt/aapt2" compile --dir res -o "$tmp/res.zip"
"$bt/aapt2" link -I "$platform" --manifest AndroidManifest.xml -A ../web \
    -o "$tmp/base.apk" "$tmp/res.zip"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$platform" \
    -d "$tmp/classes" src/id/vokasena/app/*.java
jar cf "$tmp/classes.jar" -C "$tmp/classes" .
"$bt/d8" --min-api 29 --lib "$platform" --output "$tmp/dex" "$tmp/classes.jar"
(cd "$tmp/dex" && zip -q -0 ../base.apk classes.dex)
"$bt/zipalign" -f -p 4 "$tmp/base.apk" "$tmp/aligned.apk"
# Keep the local debug key OUTSIDE the repository. CI uses a fresh runner.
key="$HOME/.android/vokasena-debug.p12"
mkdir -p "$HOME/.android"
if [[ ! -e "$key" ]]; then
    umask 077
    keytool -genkeypair -storetype PKCS12 -keystore "$key" -storepass android \
        -keyalg RSA -keysize 3072 -alias vokasena -validity 3650 -dname 'CN=Vokasena Debug'
fi
apk=build/Vokasena-0.1.0-debug.apk
"$bt/apksigner" sign --ks "$key" --ks-pass pass:android --ks-key-alias vokasena \
    --out "$apk" "$tmp/aligned.apk"
"$bt/apksigner" verify --verbose --print-certs "$apk"
"$bt/aapt2" dump badging "$apk" | grep -E '^package:|^sdkVersion|^targetSdkVersion|^launchable-activity'
unzip -tq "$apk"
(cd build && sha256sum Vokasena-0.1.0-debug.apk | tee SHA256SUMS)

#!/usr/bin/env bash
# Builds the Android app without Gradle: aapt2 → javac → d8 → zipalign → apksigner, straight from the SDK.
# Needs JDK 17+ and an Android SDK with platforms;android-35 and build-tools;35.0.0 (see apps/android/README.md).
# Output: data/android/opportunity-engine.apk (served by the dashboard at /download/android).
# --debug: a debuggable build (data/android/opportunity-engine-debug.apk) whose WebView can be inspected over adb
# (chrome://inspect, scripts/android-check.ts). The download the dashboard serves is always the release build.
set -euo pipefail
debug=0
[ "${1:-}" = "--debug" ] && debug=1

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}}"
bt="$sdk/build-tools/${OE_ANDROID_BUILD_TOOLS:-35.0.0}"
jar="$sdk/platforms/android-${OE_ANDROID_PLATFORM:-35}/android.jar"
if [ -z "${JAVA_HOME:-}" ] && [ -d /opt/homebrew/opt/openjdk@17 ]; then export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home; fi
java_bin="${JAVA_HOME:+$JAVA_HOME/bin/}"
for f in "$bt/aapt2" "$bt/d8" "$bt/zipalign" "$bt/apksigner" "$jar"; do
  [ -e "$f" ] || { echo "missing $f — install the SDK packages (apps/android/README.md)" >&2; exit 1; }
done

out="$repo/data/android"
work="$out/build"
rm -rf "$work"
mkdir -p "$work/res" "$work/classes" "$work/dex"

echo "› resources"
"$bt/aapt2" compile --dir "$here/res" -o "$work/res"
"$bt/aapt2" link -o "$work/unsigned.apk" -I "$jar" --manifest "$here/AndroidManifest.xml" \
  --java "$work/gen" --min-sdk-version 26 --target-sdk-version 35 $([ $debug = 1 ] && echo --debug-mode) "$work"/res/*.flat

echo "› java"
find "$here/src" "$work/gen" -name '*.java' > "$work/sources.txt"
"${java_bin}javac" -source 17 -target 17 -encoding UTF-8 -Xlint:-options -Xlint:deprecation -classpath "$jar" -d "$work/classes" @"$work/sources.txt"

echo "› dex"
"$bt/d8" $([ $debug = 1 ] && echo --debug || echo --release) --min-api 26 --lib "$jar" --output "$work/dex" $(find "$work/classes" -name '*.class')
(cd "$work/dex" && zip -q -u "$work/unsigned.apk" classes.dex)

echo "› align + sign"
"$bt/zipalign" -f -p 4 "$work/unsigned.apk" "$work/aligned.apk"
# One key per machine, outside the repo, so new builds install over old ones.
key="${OE_ANDROID_KEYSTORE:-$HOME/.opportunity-engine/android.keystore}"
if [ ! -f "$key" ]; then
  mkdir -p "$(dirname "$key")"
  "${java_bin}keytool" -genkeypair -keystore "$key" -storepass opportunity -keypass opportunity -alias oe \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Opportunity Engine (local build)" >/dev/null 2>&1
  chmod 600 "$key"
fi
apk="$out/opportunity-engine.apk"
[ $debug = 1 ] && apk="$out/opportunity-engine-debug.apk" || true
"$bt/apksigner" sign --ks "$key" --ks-pass pass:opportunity --ks-key-alias oe --out "$apk" "$work/aligned.apk"
"$bt/apksigner" verify "$apk"
rm -rf "$work"
echo "✓ $apk ($(du -h "$apk" | cut -f1))"

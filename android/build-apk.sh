#!/usr/bin/env bash
# APK を組み立てて署名する（Gradle は使わず、Android SDK のコマンドだけで行う）。
#   使い方: android/build-apk.sh <エンジンのフォルダー> <出力先.apk> [aapt2 link の追加引数（例 --debug-mode）]
#   環境変数: ANDROID_HOME / VERSION_CODE / VERSION_NAME / KEYSTORE（PKCS12）/ KEYSTORE_PASSWORD
set -euo pipefail
ENGINES=$(realpath "$1")
OUT=$(realpath -m "$2")
shift 2
cd "$(dirname "$0")"
TOOLS=$(ls -d "$ANDROID_HOME"/build-tools/3[4-9].* | sort -V | tail -1)
PLATFORM="$ANDROID_HOME/platforms/android-34/android.jar"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/assets/www" "$WORK/gen" "$WORK/classes" "$WORK/apk/lib"
cp -r ../app/static/. "$WORK/assets/www/"
rm "$WORK"/assets/www/vendor/yaneuraou/*.{js,wasm} # WebAssembly 版は WebView では動かないため同梱しない
cp -r "$ENGINES"/. "$WORK/apk/lib/"

"$TOOLS/aapt2" compile --dir res -o "$WORK/res.zip"
"$TOOLS/aapt2" link -o "$WORK/apk.zip" -I "$PLATFORM" --manifest AndroidManifest.xml -A "$WORK/assets" --java "$WORK/gen" \
  --min-sdk-version 23 --target-sdk-version 34 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$@" "$WORK/res.zip"
find src "$WORK/gen" -name '*.java' -print0 | xargs -0 javac -encoding UTF-8 -Xlint:-options --release 8 -cp "$PLATFORM" -d "$WORK/classes"
"$TOOLS/d8" --release --min-api 23 --lib "$PLATFORM" --output "$WORK/apk" $(find "$WORK/classes" -name '*.class')
(cd "$WORK/apk" && zip -qr "$WORK/apk.zip" classes.dex lib)
"$TOOLS/zipalign" -f -p 4 "$WORK/apk.zip" "$WORK/aligned.apk"
mkdir -p "$(dirname "$OUT")"
"$TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-type PKCS12 --ks-pass env:KEYSTORE_PASSWORD --out "$OUT" "$WORK/aligned.apk"
"$TOOLS/apksigner" verify --min-sdk-version 23 --print-certs "$OUT" | head -2
ls -l "$OUT"

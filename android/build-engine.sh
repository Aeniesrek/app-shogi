#!/usr/bin/env bash
# やねうら王を Android 用にビルドする（Web 版の npm パッケージと同じソース・同じ評価関数）。
#   使い方: ANDROID_NDK=<NDK のパス> android/build-engine.sh <出力先>   → <出力先>/<abi>/libyaneuraou.so
set -euo pipefail
OUT=$(realpath -m "${1:?出力先を指定してください}")
REPO=https://github.com/mizar/YaneuraOu.wasm
COMMIT=c9c34f240f89b611ca34060466e61220b0d3180c # 7.6.3
NNUE_URL=https://github.com/mizar/YaneuraOu/releases/download/resource/suishopetite_20211123.k_p.nnue.cpp.gz
NNUE_SHA256=4fde15d0d7c6a8ecb86151f47938ed013a3a60fefb9775ef14c5a10dbdf0e08d
ABIS="arm64-v8a armeabi-v7a x86_64"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
git -C "$WORK" init -q
git -C "$WORK" fetch -q --depth 1 "$REPO" "$COMMIT"
git -C "$WORK" checkout -q FETCH_HEAD
curl -fsSL -o "$WORK/nnue.gz" "$NNUE_URL"
echo "$NNUE_SHA256  $WORK/nnue.gz" | sha256sum -c -
gzip -cd "$WORK/nnue.gz" > "$WORK/source/eval/nnue/embedded_nnue.cpp"

# 現在の NDK の clang は 64bit ARM で -mfpu を受け付けない（NEON は常に有効なため不要）
sed -i 's/-DIS_64BIT -DUSE_NEON -mfpu=neon/-DIS_64BIT -DUSE_NEON/' "$WORK/jni/Android.mk"

"${ANDROID_NDK:?}/ndk-build" -C "$WORK" -j"$(nproc)" \
  NDK_PROJECT_PATH="$WORK" APP_BUILD_SCRIPT=jni/Android.mk NDK_APPLICATION_MK=jni/Application.mk \
  APP_ABI="$ABIS" APP_PLATFORM=android-22 \
  YANEURAOU_EDITION=YANEURAOU_ENGINE_NNUE_KP256 EVAL_EMBEDDING=ON
for abi in $ABIS; do
  install -D "$WORK/libs/$abi/YaneuraOu_NNUE_KP256_$abi" "$OUT/$abi/libyaneuraou.so"
done
ls -l "$OUT"/*/libyaneuraou.so

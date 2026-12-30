#!/usr/bin/env bash
# 同梱する全 ABI のエンジンを端末上で実行し、同じ局面で同じ結果になることを確認する。
#   ARM 版は、x86_64 エミュレーターの命令変換で動かす（変換機能がないイメージでは確認を省略する）
#   使い方: tests/android/engine_abi.sh <エンジンのフォルダー>
set -euo pipefail
expected=""
for abi in x86_64 arm64-v8a armeabi-v7a; do
  if ! adb shell getprop ro.product.cpu.abilist | grep -q "$abi"; then
    echo "$abi: この端末では実行できないため省略"
    continue
  fi
  bin="/data/local/tmp/engine-$abi"
  adb push "$1/$abi/libyaneuraou.so" "$bin" > /dev/null
  cmds="usi\nsetoption name Threads value 1\nsetoption name USI_Hash value 64\nsetoption name FV_SCALE value 24\nisready\nposition startpos moves 7g7f 3c3d 2g2f 4c4d\ngo depth 12\n"
  out=$(adb shell "chmod 755 $bin; (printf '$cmds'; sleep 15; echo quit) | $bin" | tr -d '\r')
  result="$(grep '^info depth 12 ' <<< "$out" | tail -1 | grep -oE 'score .*nodes [0-9]+|pv .*' | tr '\n' ' ')$(grep '^bestmove' <<< "$out")"
  echo "$abi: $result"
  grep -q "bestmove [1-9]" <<< "$result"
  [ -z "$expected" ] || [ "$result" = "$expected" ] || { echo "結果が x86_64 と違います" >&2; exit 1; }
  expected="$result"
done

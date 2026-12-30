#!/usr/bin/env bash
# 同梱する全 ABI のエンジンを端末上で実行し、x86_64 版と同じ結果になることを確認する。
#   - 100 局面（positions.txt）の静的評価値
#   - 先頭 12 局面を深さ 6 まで探索したノード数
#     （深さ 10 以上のノード数は、同じ実行ファイルでも実行ごとにわずかに変わるため比較しない）
#   ARM 版は、x86_64 エミュレーターの命令変換で動かす（変換機能がないイメージでは省略する）
#   使い方: tests/android/engine_abi.sh <エンジンのフォルダー>
set -euo pipefail
POS=tests/android/positions.txt
DEV=/data/local/tmp
work=$(mktemp -d)
{
  printf 'usi\nsetoption name FV_SCALE value 24\nisready\n'
  while read -r p; do printf 'position %s\neval\n' "$p"; done < "$POS"
  printf 'bench 64 1 6 %s/bench.txt depth\nquit\n' "$DEV"
} > "$work/cmds.txt"
head -12 "$POS" > "$work/bench.txt"
adb push "$work/cmds.txt" "$work/bench.txt" "$DEV/" > /dev/null

expected=""
for abi in x86_64 arm64-v8a armeabi-v7a; do
  if ! adb shell getprop ro.product.cpu.abilist | grep -q "$abi"; then
    echo "$abi: この端末では実行できないため省略"
    continue
  fi
  adb push "$1/$abi/libyaneuraou.so" "$DEV/engine-$abi" > /dev/null
  result=$(adb shell "chmod 755 $DEV/engine-$abi; $DEV/engine-$abi < $DEV/cmds.txt 2>&1" | tr -d '\r' | grep -E '^eval = |^Nodes searched')
  echo "$abi: 評価値 $(grep -c '^eval' <<< "$result") 局面、$(tail -1 <<< "$result")"
  [ "$(grep -c '^eval' <<< "$result")" = "$(wc -l < "$POS")" ] && grep -q '^Nodes searched *: [1-9]' <<< "$result"
  if [ -n "$expected" ] && [ "$result" != "$expected" ]; then
    echo "$abi の結果が x86_64 と違います" >&2
    diff <(echo "$expected") <(echo "$result") | head -20 >&2 || true
    exit 1
  fi
  expected="$result"
done

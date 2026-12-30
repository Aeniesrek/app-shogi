#!/usr/bin/env bash
# 診断版
set -euo pipefail
mkdir -p shots
for abi in x86_64 arm64-v8a armeabi-v7a; do
  adb shell getprop ro.product.cpu.abilist | grep -q "$abi" || { echo "$abi: 省略"; continue; }
  bin="/data/local/tmp/engine-$abi"
  adb push "$1/$abi/libyaneuraou.so" "$bin" > /dev/null; adb shell chmod 755 "$bin"
  { printf 'usi\nsetoption name Threads value 1\nsetoption name USI_Hash value 64\nsetoption name FV_SCALE value 24\nisready\n'
    while read -r p; do printf 'position %s\neval\n' "$p"; done < tests/android/positions.txt
    echo quit; } > cmds.txt
  adb push cmds.txt /data/local/tmp/cmds.txt > /dev/null
  adb shell "$bin < /data/local/tmp/cmds.txt" | tr -d '\r' | grep '^eval' > "shots/eval-$abi.txt" || true
  head -12 tests/android/positions.txt > pos12.txt; adb push pos12.txt /data/local/tmp/pos12.txt > /dev/null
  for run in 1 2; do for d in 1 2 4 6 8 10 12; do
    printf 'usi\nsetoption name PvInterval value 0\nsetoption name FV_SCALE value 24\nbench 64 1 %s /data/local/tmp/pos12.txt depth\nquit\n' $d > cmds.txt
    adb push cmds.txt /data/local/tmp/cmds.txt > /dev/null
    adb shell "$bin < /data/local/tmp/cmds.txt" 2>&1 | tr -d '\r' > "shots/bench-$abi-$d-$run.txt" || true
    echo "DIAG $abi run$run depth$d $(grep -aiE 'nodes searched' "shots/bench-$abi-$d-$run.txt" | tr '\n' ' ')"
  done; done
  echo "DIAG $abi eval $(wc -l < "shots/eval-$abi.txt")件 $(md5sum < "shots/eval-$abi.txt")"
done

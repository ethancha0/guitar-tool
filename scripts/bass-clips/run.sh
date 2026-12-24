#!/bin/bash
# What does the coach hear in recordings of a real bass?
#   scripts/bass-clips/run.sh <folder of clips>      needs ffmpeg; see README.md
set -e
here=$(cd "$(dirname "$0")" && pwd)
dir=$(cd "$1" && pwd)
export BENCH_REPO=$(cd "$here/../.." && pwd)
case "$dir/" in "$BENCH_REPO"/*) echo "Keep recordings outside the repository: $dir" >&2; exit 1;; esac
exec node --no-warnings --experimental-transform-types --import "$here/../bass-bench/register.mjs" "$here/score.mjs" "$BENCH_REPO" "$dir"

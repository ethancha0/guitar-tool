#!/bin/bash
# Makes a copy of a song without its bass, on this Mac.
#
#   scripts/mac-audio/no-bass.sh "Song.wav"            best quality, slower
#   scripts/mac-audio/no-bass.sh --fast "Song.wav"     one model instead of four
#
# Writes "Song (no bass).wav" next to the song. Load that file in Fretly.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"

model=htdemucs_ft
if [ "${1:-}" = "--fast" ]; then model=htdemucs; shift; fi
song="${1:-}"
[ -n "$song" ] || die "Which song?  scripts/mac-audio/no-bass.sh \"Song.wav\""
[ -f "$song" ] || die "There is no file called: $song"

use_tool stems demucs==4.1.0 demucs

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# "minus" is the song itself with the bass taken away, so the rest of the band is untouched.
# "clamp" keeps the level; the default turns the whole file down when one peak is too loud.
"$tool" -n "$model" --two-stems bass --other-method minus --clip-mode clamp \
  --filename "{stem}.{ext}" -o "$work" "$song"

made="$work/$model/minus_bass.wav"
[ -f "$made" ] || die "Demucs finished, but made no file at $made"
name="$(basename "$song")"
out="$(dirname "$song")/${name%.*} (no bass).wav"
mv "$made" "$out"
echo "Done: $out"

#!/bin/bash
# Works out where a song's sections are (intro, verse, chorus...), on this Mac.
# Needs Apple silicon and macOS 14 or newer.
#
#   scripts/mac-audio/find-sections.sh "Song.wav"
#
# Writes "Song.sections.json" next to the song. Load that file on the song's Cuts page.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"

song="${1:-}"
[ -n "$song" ] || die "Which song?  scripts/mac-audio/find-sections.sh \"Song.wav\""
[ -f "$song" ] || die "There is no file called: $song"
[ "$(uname -m)" = "arm64" ] || die "This one needs a Mac with Apple silicon."

use_tool sections all-in-one-mlx==1.0.14 allin1-mlx

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
"$tool" -o "$work" --demix-dir "$work/demix" --spec-dir "$work/spec" "$song"

name="$(basename "$song")"
made="$work/${name%.*}.json"
[ -f "$made" ] || die "The model finished, but made no file at $made"
out="$(dirname "$song")/${name%.*}.sections.json"
mv "$made" "$out"
echo "Done: $out"

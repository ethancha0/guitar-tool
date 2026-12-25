#!/bin/bash
# Runs both scripts with stand-ins for Python and the tools: no install, no model.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
t="$(mktemp -d)"
trap 'rm -rf "$t"' EXIT
mkdir -p "$t/kit" "$t/bin" "$t/songs"
cp "$here"/*.sh "$t/kit"

# A Python whose "venv" holds tools that write what the real ones would.
cat > "$t/bin/python3.12" <<'P'
#!/bin/bash
[ "$1" = "-c" ] && exit 0
if [ "$1 $2" = "-m venv" ]; then
  home="${@: -1}"; mkdir -p "$home/bin"
  printf '#!/bin/bash\necho "pip $*" >> "%s/pip.log"\n' "$T" > "$home/bin/python"
  cat > "$home/bin/demucs" <<'D'
#!/bin/bash
echo "$*" >> "$T/tool.log"
while [ $# -gt 1 ]; do [ "$1" = "-n" ] && n="$2"; [ "$1" = "-o" ] && o="$2"; shift; done
mkdir -p "$o/$n"; echo "no bass of $(basename "$1")" > "$o/$n/minus_bass.wav"
D
  cat > "$home/bin/allin1-mlx" <<'D'
#!/bin/bash
while [ $# -gt 1 ]; do [ "$1" = "-o" ] && o="$2"; shift; done
b="$(basename "$1")"; echo '{"segments":[]}' > "$o/${b%.*}.json"
D
  chmod +x "$home"/bin/*
fi
P
printf '#!/bin/bash\necho arm64\n' > "$t/bin/uname"
chmod +x "$t"/bin/*
export T="$t" PATH="$t/bin:$PATH"

fail() { echo "FAIL: $*"; exit 1; }
song="$t/songs/A Song (live) v1.2.wav"
touch "$song"

"$t/kit/no-bass.sh" "$song" >/dev/null
[ "$(cat "$t/songs/A Song (live) v1.2 (no bass).wav")" = "no bass of A Song (live) v1.2.wav" ] || fail "no-bass output"
grep -q -- "-n htdemucs_ft --two-stems bass --other-method minus --clip-mode clamp" "$t/tool.log" || fail "flags"
installs="$(wc -l < "$t/pip.log")"
"$t/kit/no-bass.sh" --fast "$song" >/dev/null
[ "$(wc -l < "$t/pip.log")" = "$installs" ] || fail "installed twice"
tail -1 "$t/tool.log" | grep -q -- "-n htdemucs --two" || fail "--fast"
"$t/kit/find-sections.sh" "$song" >/dev/null
[ -f "$t/songs/A Song (live) v1.2.sections.json" ] || fail "sections output"
! "$t/kit/no-bass.sh" "$t/songs/none.wav" 2>/dev/null || fail "a missing song should stop it"
! "$t/kit/no-bass.sh" 2>/dev/null || fail "no song should stop it"
echo "ok"

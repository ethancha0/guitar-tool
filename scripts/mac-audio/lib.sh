# Shared by no-bass.sh and find-sections.sh.

die() { echo "$*" >&2; exit 1; }

# use_tool NAME PACKAGE COMMAND: installs PACKAGE into its own folder the first time, and
# puts COMMAND's path in $tool. Nothing is installed outside this folder, except the models
# each tool downloads for itself (in ~/.cache).
use_tool() {
  local home="$here/.venv-$1"
  tool="$home/bin/$3"
  [ -f "$home/ready-$2" ] && [ -x "$tool" ] && return
  local python
  for python in python3.12 python3.11 python3.13 python3.10 python3; do
    command -v "$python" >/dev/null 2>&1 &&
      "$python" -c 'import sys; sys.exit(not (3, 10) <= sys.version_info[:2] <= (3, 13))' && break
    python=""
  done
  [ -n "$python" ] || die "This needs Python 3.10 to 3.13. Install one with:  brew install python@3.12"
  echo "First run: installing $2 into $home"
  "$python" -m venv --clear "$home"
  "$home/bin/python" -m pip install --quiet --upgrade pip
  "$home/bin/python" -m pip install --quiet "$2"
  [ -x "$tool" ] || die "$2 was installed, but it has no '$3' command."
  touch "$home/ready-$2"
}

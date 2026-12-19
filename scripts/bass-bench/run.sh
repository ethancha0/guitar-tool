#!/bin/bash
# Scores the note detector and the coach's sound flags on known bass recordings.
#   python3 scripts/bass-bench/render.py <dir>        once: makes the recordings
#   scripts/bass-bench/run.sh <dir>                   about 25 seconds
# ONLY='^slap' limits it to matching instrument/pattern/variant names, N sets how
# many processes run. See docs/ai-coach.md for what the columns mean.
set -e
here=$(cd "$(dirname "$0")" && pwd)
dir=$(cd "$1" && pwd)
export BENCH_REPO=$(cd "$here/../.." && pwd)
N=${N:-6}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
pids=()
for i in $(seq 0 $((N - 1))); do
  node --no-warnings --experimental-transform-types --import "$here/register.mjs" "$here/score.mjs" "$BENCH_REPO" "$dir/index.json" "$i" "$N" > "$tmp/$i.json" &
  pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
python3 -I - "$tmp" "$N" <<'P'
import json,sys,collections
d,N=sys.argv[1:]; R=[r for i in range(int(N)) for r in json.load(open(f'{d}/{i}.json'))]
def show(key,rs=R):
    g=collections.OrderedDict()
    for r in rs: g.setdefault(r[key],[]).append(r)
    print(f"{key:16} notes found% hit% exact% oct% wrong% uncl% | +pluck% +uncl% +chg% | spread ms | flags% ")
    for k,v in list(g.items())+[('ALL',rs)]:
        T=sum(r['n'] for r in v); p=lambda f:100*sum(r[f] for r in v)/T
        fl=collections.Counter()
        for r in v: fl.update(r['fl'])
        print(f"{k:16} {T:5} {p('found'):5.0f} {p('hit'):5.0f} {p('exact'):5.0f} {p('octave'):5.0f} {p('wrong'):5.1f} {p('unclear'):5.0f} | {p('extraPluck'):5.1f} {p('extraUnclear'):5.1f} {p('extraChange'):5.1f} | {1000*sum(r['spread'] for r in v)/len(v):5.1f} | "+' '.join(f'{a} {100*b/T:.0f}' for a,b in fl.most_common()))
show('kind'); show('prog'); show('var')
P

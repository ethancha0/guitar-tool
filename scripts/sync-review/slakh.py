#!/usr/bin/env python3
"""The aligner on 20 songs that nobody tuned it on: BabySlakh (zenodo.org/records/4603870).

Their recordings are rendered from MIDI with sampled instruments that are not the aligner's, so
where every beat sounds is known exactly, without anybody's truth.json. To be a tab, the MIDI is
bent: its tempo drifts against the recording by up to 1%, a tenth of its notes are missing and a
tenth are at a wrong pitch. The recording stays as it is.

    align/.venv/bin/python -I scripts/sync-review/slakh.py <folder with Track00001…> <work> [--jobs 4] [--only 1,2]

Cases: `band` (every track), `bass` (nothing but the bass, as in an AI-made tab), and `wrong-band`
and `wrong-bass` (the tab of another song, the next one).
"""
import argparse
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pretty_midi

ROOT = Path(__file__).resolve().parents[2]
FONT = os.environ.get("ALIGN_SOUNDFONT", "/usr/share/sounds/sf2/FluidR3_GM.sf2")
DRIFT = 0.01
PERIOD = 37.0


def to_tab(t, zero):
    """Recording time -> tab time."""
    amp = DRIFT * PERIOD / (2 * np.pi)
    bend = lambda a: a + amp * np.sin(2 * np.pi * a / PERIOD)
    return bend(np.asarray(t, float)) - bend(zero)


def make_tab(folder, out, bass_only):
    out.mkdir(parents=True, exist_ok=True)
    pm = pretty_midi.PrettyMIDI(str(folder / "all_src.mid"))
    tracks = [i for i in pm.instruments if i.notes and (not bass_only or (32 <= i.program < 40 and not i.is_drum))]
    if not tracks:
        return None
    rng = np.random.default_rng(int(folder.name[5:]))
    first = min(n.start for i in pm.instruments for n in i.notes)
    beats = pm.get_beats()
    beats = beats[beats >= first - 0.6]
    zero = float(beats[0])
    end = max(n.end for i in tracks for n in i.notes)
    beats = beats[beats < end]
    tempo = 60 / float(np.median(np.diff(beats)))
    tab = pretty_midi.PrettyMIDI(resolution=960, initial_tempo=tempo)
    for i in tracks:
        # As gp-to-midi.mjs does: every bass a fretless one, which sounds on time.
        new = pretty_midi.Instrument(35 if 32 <= i.program < 40 and not i.is_drum else i.program, i.is_drum)
        for n in i.notes:
            dice = rng.random()
            if dice < 0.1 or n.start < zero:
                continue
            pitch = n.pitch if i.is_drum or dice > 0.2 else int(np.clip(n.pitch + rng.integers(1, 7) * rng.choice([-1, 1]), 24, 100))
            s, e = to_tab([n.start, max(n.end, n.start + 0.03)], zero)
            new.notes.append(pretty_midi.Note(n.velocity, pitch, max(0, s), e))
        tab.instruments.append(new)
    tab.write(str(out / "score.mid"))
    at = np.maximum(0, to_tab(beats, zero))
    bars = {"bars": [{"barIndex": k, "occurence": 0, "playbackIndex": k, "startSec": float(t), "beats": 4} for k, t in enumerate(at[::4])],
            "beats": [float(t) for t in at], "endSec": float(to_tab(end, zero)), "tempo": tempo}
    (out / "bars.json").write_text(json.dumps(bars))
    return {"beats": beats, "tab": at}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("songs", type=Path)
    ap.add_argument("work", type=Path)
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--only", default="")
    ap.add_argument("--cases", default="band,bass,wrong-band,wrong-bass")
    a = ap.parse_args()
    folders = sorted(p for p in a.songs.glob("Track*") if (p / "all_src.mid").exists())
    truth = {(f.name, kind): make_tab(f, a.work / f.name / kind, kind == "bass") for f in folders for kind in ("band", "bass")}
    jobs = []
    for i, f in enumerate(folders):
        if a.only and str(i + 1) not in a.only.split(","):
            continue
        for case in a.cases.split(","):
            kind = case.split("-")[-1]
            for step in ((1,) if case.startswith("wrong") else (0,)):
                tab = folders[(i + step) % len(folders)]
                if truth[(tab.name, kind)]:
                    jobs.append((f, tab, case, kind))

    def run(job):
        f, tab, case, kind = job
        out = a.work / f"{f.name}.{tab.name}.{case}.json"
        d = a.work / tab.name / kind
        bars = json.loads((d / "bars.json").read_text())
        began = time.time()
        p = subprocess.run([sys.executable, str(ROOT / "align/align.py"), "--recording", str(f / "mix.wav"), "--midi", str(d / "score.mid"),
                            "--bars", str(d / "bars.json"), "--out", str(out), "--soundfont", FONT, "--require-soundfont",
                            "--score-duration-sec", str(bars["endSec"])], capture_output=True, text=True,
                           env={**os.environ, "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1", "NUMBA_NUM_THREADS": "1"})
        if not out.exists():
            return {"song": f.name, "tab": tab.name, "case": case, "status": "crashed", "why": p.stderr[-300:]}
        doc = json.loads(out.read_text())
        dg = doc.get("diagnostics", {})
        row = {"song": f.name, "tab": tab.name, "case": case, "status": doc["status"], "match": dg.get("refineMatch"),
               "elsewhere": dg.get("refineElsewhereShare"), "swing": [dg.get("swingMs25"), dg.get("swingMs75")], "sec": round(time.time() - began)}
        if doc["points"] and not case.startswith("wrong"):
            t = truth[(f.name, kind)]
            s, r = (np.array([q[k] for q in doc["points"]]) for k in ("scoreTime", "audioTime"))
            ok = (t["tab"] >= s[0]) & (t["tab"] <= s[-1])
            e = (np.interp(t["tab"][ok], s, r) - t["beats"][ok]) * 1000
            beat = np.median(np.diff(t["beats"])) * 1000
            row.update(n=int(ok.sum()), of=len(ok), signed=round(float(np.median(e)), 1), median=round(float(np.median(np.abs(e))), 1),
                       p90=round(float(np.percentile(np.abs(e), 90)), 1), worst=round(float(np.abs(e).max())), offBeatPct=round(float((np.abs(e) > beat / 2).mean() * 100), 1))
        return row

    rows = []
    with ThreadPoolExecutor(a.jobs) as pool:
        for r in pool.map(run, jobs):
            rows.append(r)
            print(json.dumps(r), flush=True)
    (a.work / "rows.json").write_text(json.dumps(rows))


if __name__ == "__main__":
    main()

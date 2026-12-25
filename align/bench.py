#!/usr/bin/env python3
"""
Score the aligner against known timing, beat by beat.

    python align/bench.py align/fixtures/* [--soundfont PATH] [--work DIR] \
        [--align-args "--refine off"]

`evaluate.py` measures how far each mapped attack lands from the *nearest*
onset in the recording, so a map that is a whole beat out still scores well
(shifting Monster by one beat moved it from 5.8 to 6.2 ms). This script instead
compares every beat with where it truly is, so whole-beat and whole-section
errors show up as what they are.

**Where the truth comes from.** Each fixture directory may hold a
`truth.json`:

    {"offsetSec": 0.469, "tempoPpm": 0}

meaning beat `t` of the score sounds at `t * (1 + tempoPpm / 1e6) + offsetSec`
in the recording. This only describes recordings that follow the score at a
steady tempo (most studio pop); a live take or an edit needs its own truth.
Without the file, the script estimates the line by correlating the whole
rendered score against the whole recording, a two-number fit that no single
section can sway, and writes it to `<work>/<name>/truth.estimated.json`. Look at
it once (the offset should match where the first note sounds), then copy it
into the fixture as `truth.json`.

A fixture is the same as for `sweep.py`: one Guitar Pro file and one recording.
"""
from __future__ import annotations

import argparse
import json
import shlex
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

_ALIGN_DIR = Path(__file__).resolve().parent
if str(_ALIGN_DIR) not in sys.path:
    sys.path.insert(0, str(_ALIGN_DIR))

from sweep import find_fixture  # noqa: E402


def prepare(fixture: Path, work: Path) -> tuple[Path, Path, dict]:
    """GP -> score.mid + bars.json, cached in `work`."""
    gp, audio = find_fixture(fixture)
    work.mkdir(parents=True, exist_ok=True)
    if not ((work / "score.mid").exists() and (work / "bars.json").exists()):
        proc = subprocess.run(
            ["node", str(_ALIGN_DIR / "gp-to-midi.mjs"), str(gp), str(work)],
            capture_output=True, text=True,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"gp-to-midi failed: {proc.stderr.strip() or proc.stdout.strip()}")
    with open(work / "bars.json") as fh:
        return audio, work / "score.mid", json.load(fh)


def estimate_truth(ref_wav: Path, recording: Path) -> dict:
    """Best single offset and tempo ratio between the render and the recording."""
    from align import load_audio
    from refine import DT, _xcorr, features

    A = features(load_audio(str(ref_wav)))
    B = features(load_audio(str(recording)))
    max_lag = int(30 / DT)

    def best_at(ppm: float) -> tuple[float, float]:
        r = 1 + ppm * 1e-6
        idx = np.clip(np.round(np.arange(int(A.shape[1] * r)) / r).astype(int), 0, A.shape[1] - 1)
        c = _xcorr(B, A[:, idx])
        window = np.r_[c[-max_lag:], c[: max_lag + 1]]
        j = int(window.argmax())
        return float(window[j]), (j - max_lag) * DT

    coarse = max(((*best_at(p), p) for p in range(-20000, 20001, 400)), key=lambda x: x[0])
    fine = max(
        ((*best_at(p), p) for p in range(coarse[2] - 400, coarse[2] + 401, 20)),
        key=lambda x: x[0],
    )
    return {"offsetSec": round(fine[1], 3), "tempoPpm": int(fine[2])}


def score(points: list[dict], bars: dict, truth: dict, rec_len: float) -> dict:
    s = np.array([p["scoreTime"] for p in points])
    a = np.array([p["audioTime"] for p in points])
    beats = np.array(bars.get("beats") or [])
    ratio = 1 + truth["tempoPpm"] * 1e-6
    true = beats * ratio + truth["offsetSec"]
    inside = (beats >= s[0]) & (beats <= s[-1])
    if "leftOut" in truth:  # a stretch of the tab that the recording doesn't have
        start, end = truth["leftOut"]
        inside &= (beats < start - 1e-3) | (beats >= end - 1e-3)
        true[beats >= end - 1e-3] -= (end - start) * ratio
    inside &= (true > 0.02) & (true < rec_len - 0.5)
    if not inside.any():
        return {}
    err = np.interp(beats[inside], s, a) - true[inside]
    x = np.abs(err)
    beat = 60.0 / float(bars.get("tempo") or 120)
    return {
        "beats": int(inside.sum()),
        "medianMs": round(float(np.median(x)) * 1000, 1),
        "p90Ms": round(float(np.percentile(x, 90)) * 1000, 1),
        "worstMs": round(float(x.max()) * 1000),
        # Off by more than half a sixteenth: the user hears the wrong note.
        "offSubdivisionPct": round(float(np.mean(x > beat / 8)) * 100, 1),
        # Off by half a beat or more: a wrong beat, usually a whole section.
        "offBeatPct": round(float(np.mean(x >= beat / 2)) * 100, 1),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[1])
    ap.add_argument("fixtures", nargs="+")
    ap.add_argument("--work", default=str(_ALIGN_DIR / ".cache" / "bench"))
    ap.add_argument("--soundfont", default=None)
    ap.add_argument("--align-args", default="", help="Extra arguments for align.py.")
    ap.add_argument("--json", default=None, help="Write every result here too.")
    args = ap.parse_args()

    from align import SR, load_audio, render_midi_to_wav

    rows = []
    print(f"{'fixture':14s} {'status':15s} {'median':>7s} {'p90':>6s} {'worst':>6s} "
          f"{'>1/2 16th':>9s} {'>1/2 beat':>9s} {'match':>6s} {'time':>5s}")
    for name in args.fixtures:
        fixture = Path(name).resolve()
        if not fixture.is_dir():
            continue
        work = Path(args.work) / fixture.name
        try:
            recording, midi, bars = prepare(fixture, work)
        except (RuntimeError, SystemExit) as exc:
            print(f"{fixture.name:14s} skipped: {exc}")
            continue

        out = work / "sync.json"
        cmd = [
            sys.executable, str(_ALIGN_DIR / "align.py"),
            "--recording", str(recording), "--midi", str(midi),
            "--bars", str(work / "bars.json"), "--out", str(out),
        ]
        if bars.get("endSec"):
            cmd += ["--score-duration-sec", str(bars["endSec"])]
        if args.soundfont:
            cmd += ["--soundfont", args.soundfont]
        cmd += shlex.split(args.align_args)
        started = time.time()
        proc = subprocess.run(cmd, capture_output=True, text=True)
        took = time.time() - started
        if not out.exists():
            print(f"{fixture.name:14s} align.py failed: {proc.stderr.strip()[-300:]}")
            continue
        doc = json.loads(out.read_text())

        truth_file = fixture / "truth.json"
        if truth_file.exists():
            truth = json.loads(truth_file.read_text())
            source = "truth.json"
        else:
            ref_wav = work / "ref.wav"
            if not ref_wav.exists():
                render_midi_to_wav(str(midi), args.soundfont, str(ref_wav))
            truth = estimate_truth(ref_wav, recording)
            (work / "truth.estimated.json").write_text(json.dumps(truth))
            source = "estimated"

        rec_len = load_audio(str(recording)).size / SR
        result = score(doc.get("points") or [], bars, truth, rec_len) if doc.get("points") else {}
        match = doc.get("diagnostics", {}).get("refineMatch")
        rows.append({"fixture": fixture.name, "status": doc.get("status"), "truth": truth,
                     "truthSource": source, "seconds": round(took, 1),
                     "match": match, **result})
        if not result:
            print(f"{fixture.name:14s} {doc.get('status', '?'):15s} no points to score")
            continue
        print(f"{fixture.name:14s} {doc['status']:15s} {result['medianMs']:5.1f}ms "
              f"{result['p90Ms']:4.0f}ms {result['worstMs']:4.0f}ms "
              f"{result['offSubdivisionPct']:8.1f}% {result['offBeatPct']:8.1f}% "
              f"{'-' if match is None else f'{match:.3f}':>6s} {took:4.0f}s"
              f"{'' if source == 'truth.json' else '  (truth estimated)'}")

    if args.json:
        Path(args.json).write_text(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
See what the aligner does with recordings that aren't a clean match.

    python align/stress.py align/fixtures/* [--soundfont PATH] [--jobs 3] \
        [--cases full,intro20,wrong] [--work DIR]

People import what they find: a video with a spoken intro, a rip that misses the
first bars, a band tuned a semitone down, an opening cut to TV size. `bench.py`
scores a clean recording;
this script damages the same recording in known ways, runs the real `align.py`
on each one, and compares every beat with where it truly is.

What should happen:

- every damaged recording of the **right** song gets a map, about as accurate as
  the one for `full` (`fast1.4` and `semitone-1` also change its speed or key).
  Where the music repeats, a cut (`tvsize`, `radio`) can end up a few bars off: that
  shows as beats out, but the notes on screen are still the ones that sound
- `wrong` (another fixture's recording) is refused: status `failed`

Each fixture needs a `truth.json` (the format is in `bench.py`). `intro20`,
`outro20` and `wrong` borrow the next fixture's recording, so give at least two.
Expect about half a minute per case and job.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

_ALIGN_DIR = Path(__file__).resolve().parent
if str(_ALIGN_DIR) not in sys.path:
    sys.path.insert(0, str(_ALIGN_DIR))

from bench import prepare, score  # noqa: E402

# A map whose beats are typically further out than this is in the wrong place.
MISPLACED_MS = 60

CASES = ("full", "cutend12", "cutstart8", "intro20", "outro20", "fast1.4", "semitone-1",
         "tvsize", "radio", "wrong")


def damage(case: str, y: np.ndarray, other: np.ndarray, truth: dict, sr: int, bars: dict):
    """One damaged recording: (audio, its truth, seconds of it that hold the song)."""
    ratio = 1 + truth["tempoPpm"] * 1e-6
    offset = truth["offsetSec"]
    borrowed = other[60 * sr : 80 * sr]
    if case in ("tvsize", "radio"):
        # The first 40% of the song and its last 12%, or all but 16 bars in the middle.
        starts = [b["startSec"] for b in bars["bars"]]
        eights = len(starts) / 8
        middle = round(eights / 2) * 8
        first, after = ((round(eights * 0.4) * 8, len(starts) - round(eights * 0.12) * 8)
                        if case == "tvsize" else (middle, middle + 16))
        left_out = [starts[first], starts[min(after, len(starts) - 1)]]
        a, b = (int((t * ratio + offset) * sr) for t in left_out)
        y = np.r_[y[:a], y[b:]]
        return y, {**truth, "leftOut": left_out}, y.size / sr
    if case == "cutend12":
        y = y[: -12 * sr]
    elif case == "cutstart8":
        y, offset = y[8 * sr :], offset - 8
    elif case == "intro20":
        y, offset = np.r_[borrowed, y], offset + borrowed.size / sr
    elif case == "outro20":
        song = y.size / sr
        return np.r_[y, borrowed], truth, song
    elif case == "fast1.4":
        # Like a tape running fast: speed and pitch move together.
        import librosa

        fast = int(round(sr * 1.014))
        y = librosa.resample(y, orig_sr=fast, target_sr=sr)
        ratio, offset = ratio * sr / fast, offset * sr / fast
    elif case == "semitone-1":
        import librosa

        y = librosa.effects.pitch_shift(y, sr=sr, n_steps=-1)
    elif case == "wrong":
        y = other
    return y, {"offsetSec": offset, "tempoPpm": (ratio - 1) * 1e6}, y.size / sr


def align(recording: Path, midi: Path, bars_file: Path, bars: dict, soundfont: str | None) -> dict:
    out = recording.with_suffix(".sync.json")
    out.unlink(missing_ok=True)
    cmd = [
        sys.executable, str(_ALIGN_DIR / "align.py"),
        "--recording", str(recording), "--midi", str(midi),
        "--bars", str(bars_file), "--out", str(out),
    ]
    if bars.get("endSec"):
        cmd += ["--score-duration-sec", str(bars["endSec"])]
    if soundfont:
        cmd += ["--soundfont", soundfont]
    # Jobs run side by side, so each one keeps to a single core.
    env = {**os.environ, "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"}
    proc = subprocess.run(cmd, capture_output=True, text=True, env=env)
    if not out.exists():  # a refusal still writes its file, so this is a crash
        raise RuntimeError(f"align.py crashed on {recording}:\n{proc.stderr.strip()[-800:]}")
    return json.loads(out.read_text())


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("fixtures", nargs="+")
    ap.add_argument("--cases", default=",".join(CASES))
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--work", default=str(_ALIGN_DIR / ".cache" / "stress"))
    ap.add_argument("--soundfont", default=None)
    args = ap.parse_args()

    cases = args.cases.split(",")
    unknown = set(cases) - set(CASES)
    if unknown:
        ap.error(f"unknown case: {', '.join(sorted(unknown))}. Known: {', '.join(CASES)}")

    import soundfile as sf
    from align import SR, load_audio

    songs = []
    for name in args.fixtures:
        fixture = Path(name).resolve()
        if not (fixture / "truth.json").exists():
            print(f"{fixture.name}: skipped, no truth.json")
            continue
        work = Path(args.work) / fixture.name
        recording, midi, bars = prepare(fixture, work)
        truth = json.loads((fixture / "truth.json").read_text())
        songs.append((fixture.name, work, load_audio(str(recording)), midi, bars, truth))
    if len(songs) < 2:
        cases = [c for c in cases if c not in ("intro20", "outro20", "wrong")]

    def run(job) -> tuple[str, str]:
        i, case = job
        name, work, audio, midi, bars, truth = songs[i]
        y, moved, song_sec = damage(case, audio, songs[(i + 1) % len(songs)][2], truth, SR, bars)
        wav = work / f"{case}.wav"
        sf.write(wav, y, SR)
        doc = align(wav, midi, work / "bars.json", bars, args.soundfont)
        wav.unlink()
        refused = doc["status"] == "failed"
        line = f"{name:14s} {case:11s} {doc['status']:15s} "
        if case == "wrong":
            if refused:
                return "ok", line + "refused, as it should be"
            return "accepted", line + "WRONG SONG ACCEPTED"
        if refused:
            return "refused", line + f"GOOD RECORDING REFUSED  {doc.get('message', '')[:70]}"
        r = score(doc["points"], bars, moved, song_sec)
        line += (f"median {r['medianMs']:7.1f}ms  p90 {r['p90Ms']:7.1f}ms  "
                 f">1/2 16th {r['offSubdivisionPct']:5.1f}%  >1/2 beat {r['offBeatPct']:5.1f}%")
        if r["medianMs"] > MISPLACED_MS:
            return "misplaced", line + "  WRONG PLACE"
        return "ok", line

    jobs = [(i, case) for i in range(len(songs)) for case in cases]
    verdicts = []
    with ThreadPoolExecutor(args.jobs) as pool:
        for verdict, line in pool.map(run, jobs):
            print(line, flush=True)
            verdicts.append(verdict)
    wrong = sum(case == "wrong" for _, case in jobs)
    print(f"\ngood recordings: {verdicts.count('refused')} of {len(jobs) - wrong} refused, "
          f"{verdicts.count('misplaced')} in the wrong place"
          f"   wrong songs accepted: {verdicts.count('accepted')} of {wrong}")


if __name__ == "__main__":
    main()

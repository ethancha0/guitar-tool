#!/usr/bin/env python3
"""
Check the fixtures' truth.json against a beat tracker that nobody here wrote.

    align/.venv-madmom/bin/python align/check_truth.py align/fixtures/* [--soundfont PATH] [--jobs 3]

Every score that `bench.py` gives rests on `truth.json`. This finds the beats once more with
madmom: neural networks, trained on other people's marks, with no part in the aligner or in
how the truth was found. madmom hears beats some 10 ms late, and how late depends on the
instruments. So it also gets the tab as rendered, where every beat is known, and what it is
late there is taken off.

    song         on a beat   off by (ms)   by fifth of the song
    mirror            100%           4.8   4.3 4.5 5.1 5.1 5.3

What should happen: most beats on a beat, off by no more than about 6 ms, and much the same in
every fifth of the song. A truth that is half a beat out shows as few beats on a beat, a wrong
tempo as fifths that run away. It can't see a truth that is a whole beat or bar out. For that,
compare the pitches of the bass with the tab.

madmom needs older packages than the aligner, so it gets an environment of its own. The C files
that it comes with are too old for Python 3.11, and are made again once they are gone:

    python3.11 -m venv align/.venv-madmom
    align/.venv-madmom/bin/pip install "numpy==1.23.5" "scipy==1.10.1" "cython<3" "mido==1.2.10" "setuptools<66" wheel
    align/.venv-madmom/bin/pip download --no-deps --no-binary :all: --no-build-isolation -d /tmp/madmom madmom==0.16.1
    tar -xzf /tmp/madmom/madmom-0.16.1.tar.gz -C /tmp/madmom && find /tmp/madmom -name "*.c" -delete
    align/.venv-madmom/bin/pip install --no-deps --no-build-isolation /tmp/madmom/madmom-0.16.1
"""
from __future__ import annotations

import argparse
import collections
import collections.abc
import json
import os
import subprocess
import sys
import warnings
from concurrent.futures import ProcessPoolExecutor
from itertools import repeat
from pathlib import Path

import numpy as np

_ALIGN_DIR = Path(__file__).resolve().parent
if str(_ALIGN_DIR) not in sys.path:
    sys.path.insert(0, str(_ALIGN_DIR))

from sweep import convert, find_fixture  # noqa: E402

warnings.filterwarnings("ignore")
collections.MutableSequence = collections.abc.MutableSequence  # moved since madmom's last release

FPS = 100
# A beat further from the nearest one of the tab than this belongs to something else.
CLOSE_SEC = 0.06


def find_beats(wav: Path) -> np.ndarray:
    from madmom.features.beats import DBNBeatTrackingProcessor, RNNBeatProcessor

    strength = RNNBeatProcessor()(str(wav))
    found = DBNBeatTrackingProcessor(fps=FPS, min_bpm=50, max_bpm=215)(strength)
    # madmom gives whole hundredths of a second. The middle of each peak is finer.
    beats = []
    for beat in found:
        i = int(round(beat * FPS))
        frames = np.arange(max(0, i - 3), min(len(strength), i + 4))
        weight = strength[frames]
        beats.append((frames * weight).sum() / weight.sum() / FPS if weight.sum() > 0.05 else beat)
    return np.array(beats)


def late(found: np.ndarray, true: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """How late each beat is after the nearest true one, in ms, and whether it is close to it."""
    found = found[(found > true[0] - 0.1) & (found < true[-1] + 0.1)]
    if np.median(np.diff(found)) < 0.7 * np.median(np.diff(true)):  # it counts in half beats
        true = np.sort(np.r_[true, true[:-1] + np.diff(true) / 2])
    off = np.array([t - true[np.abs(true - t).argmin()] for t in found])
    return off * 1000, np.abs(off) < CLOSE_SEC


def check(fixture: Path, work: Path, soundfont: str) -> str:
    truth = json.loads((fixture / "truth.json").read_text())
    work.mkdir(parents=True, exist_ok=True)
    gp, recording = find_fixture(fixture)
    midi, bars = convert(gp, work)
    tab_beats = np.array(bars["beats"])
    ffmpeg = _ALIGN_DIR.parent / "node_modules" / "ffmpeg-static" / "ffmpeg"
    render, heard = work / "render.wav", work / "recording.wav"
    for command in (
        ["fluidsynth", "-ni", "-q", "-F", render, "-r", "44100", "-g", "0.5", soundfont, midi],
        [ffmpeg, "-v", "error", "-y", "-i", recording, "-ac", "1", "-ar", "44100", heard],
    ):
        subprocess.run([str(c) for c in command], check=True, stdout=subprocess.DEVNULL)

    own, own_close = late(find_beats(render), tab_beats)
    off, close = late(find_beats(heard), tab_beats * (1 + truth["tempoPpm"] * 1e-6) + truth["offsetSec"])
    off -= np.median(own[own_close])
    fifths = zip(np.array_split(off, 5), np.array_split(close, 5))
    middles = [np.median(o[c]) if c.any() else np.nan for o, c in [(off, close), *fifths]]
    along = " ".join(f"{m:.1f}" for m in middles[1:])
    return f"{fixture.name:<12} {close.mean():>9.0%} {middles[0]:>13.1f}   {along}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("fixtures", nargs="+")
    ap.add_argument("--work", default=str(_ALIGN_DIR / ".cache" / "truth"))
    ap.add_argument("--soundfont", default=os.environ.get("ALIGN_SOUNDFONT"))
    ap.add_argument("--jobs", type=int, default=3)
    args = ap.parse_args()
    if not args.soundfont:
        raise SystemExit("Set ALIGN_SOUNDFONT, or pass --soundfont.")

    print(f"{'song':<12} {'on a beat':>9} {'off by (ms)':>13}   by fifth of the song")
    songs = [f for f in map(Path, args.fixtures) if (f / "truth.json").exists()]
    with ProcessPoolExecutor(args.jobs) as pool:
        for line in pool.map(check, songs, [Path(args.work) / f.name for f in songs], repeat(args.soundfont)):
            print(line, flush=True)


if __name__ == "__main__":
    main()

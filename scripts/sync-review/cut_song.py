#!/usr/bin/env python3
"""A recording cut to TV size: is what the tab shows at least what is being played?

    align/.venv/bin/python scripts/sync-review/cut_song.py <fixture> <a second fixture> [tvsize|radio]

stress.py says how many beats are in the wrong place, and that where music repeats the notes on
screen may still be right. This checks it: how well the pitches of the tab's bass notes fit the
cut recording along the aligner's map, and along the true one.
"""
import json
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pretty_midi
import soundfile as sf

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "align"))
import stress
from align import SR, load_audio
from bench import prepare

from own_truth import pitch_evidence

fixture, case = Path(sys.argv[1]).resolve(), sys.argv[3] if len(sys.argv) > 3 else "tvsize"
with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp)
    recording, midi, bars = prepare(fixture, work)
    truth = json.loads((fixture / "truth.json").read_text())
    y, moved, _ = stress.damage(case, load_audio(str(recording)), np.zeros(90 * SR), truth, SR, bars)
    sf.write(work / "cut.wav", y, SR)
    doc = stress.align(work / "cut.wav", midi, work / "bars.json", bars, os.environ["ALIGN_SOUNDFONT"])
    pm = pretty_midi.PrettyMIDI(str(midi))
notes = np.array(sorted((n.start, n.end, n.pitch) for i in pm.instruments if 32 <= i.program < 40 for n in i.notes if 24 <= n.pitch < 72))
s, r = (np.array([p[k] for p in doc["points"]]) for k in ("scoreTime", "audioTime"))
d = doc["diagnostics"]
print(f"{fixture.name} {case}: {doc['status']}, match {d.get('refineMatch')}, left out {d.get('refineBeatsLeftOut')} beats, {doc['message']}")
a, b = moved["leftOut"]
ratio, off = 1 + truth["tempoPpm"] * 1e-6, truth["offsetSec"]
print(f"  the recording lacks {a:.0f}-{b:.0f} s of the tab and is {len(y) / SR:.0f} s long")
true = lambda t: np.where(t < a, t, t - (b - a)) * ratio + off
jumps = [(round(float(s[i]), 1), round(float(s[i + 1]), 1)) for i in range(len(s) - 1) if s[i + 1] - s[i] > 3 and r[i + 1] - r[i] < 1]
print(f"  the map runs from {s[0]:.1f} to {s[-1]:.1f} s of the tab, and skips {jumps}")
for name, f, keep in (("true map", true, (notes[:, 0] < a) | (notes[:, 0] >= b)), ("aligner's map", lambda t: np.interp(t, s, r), None)):
    if keep is None:
        gap = np.zeros(len(notes), bool)
        for p, q in jumps:
            gap |= (notes[:, 0] >= p) & (notes[:, 0] < q)
        keep = (notes[:, 0] >= s[0]) & (notes[:, 0] <= s[-1]) & ~gap
    fit = pitch_evidence(y, notes[keep])
    print(f"  pitches along the {name}: {fit(0, 1.0, (f(notes[keep, 0]), f(notes[keep, 1]))):.2f} ({keep.sum()} notes)")

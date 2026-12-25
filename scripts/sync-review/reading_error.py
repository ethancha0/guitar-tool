#!/usr/bin/env python3
"""How late own_truth.py's attack curve reads the tab as rendered, where every beat is known.
Takes that off its reading of the recording.

    align/.venv/bin/python scripts/sync-review/reading_error.py <work>/<song>... --recordings <folder>...
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import librosa
import numpy as np

from own_truth import SR, flux, pile

split = sys.argv.index("--recordings")
songs, homes = map(Path, sys.argv[1:split]), [Path(p) for p in sys.argv[split + 1:]]
for w in songs:
    home = next(h / w.name for h in homes if (h / w.name).exists())
    truth = json.loads((home / "truth.json").read_text())
    beats = np.array(json.loads((w / "bars.json").read_text())["beats"])
    with tempfile.TemporaryDirectory() as tmp:
        wav = f"{tmp}/tab.wav"
        subprocess.run(["fluidsynth", "-ni", "-q", "-F", wav, "-r", "44100", "-g", "0.5", os.environ["ALIGN_SOUNDFONT"], str(w / "score.mid")], check=True, stdout=subprocess.DEVNULL)
        tab = flux(librosa.load(wav, sr=SR)[0])
    rec = flux(librosa.load(home / "recording.mp3", sr=SR)[0])
    a, _ = pile(tab, beats)
    b, _ = pile(rec, beats * (1 + truth["tempoPpm"] * 1e-6) + truth["offsetSec"])
    print(f"{w.name:10s} tab as rendered {1000 * a:+.0f} ms, recording at truth.json {1000 * b:+.0f} ms, so the truth is {1000 * (b - a):+.0f} ms out")

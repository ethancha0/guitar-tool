#!/usr/bin/env python3
"""Where a slowed song's blips really are. The browser's time stretcher plays some of them twice,
so the first sound of a blip is not its middle. For each click (or take note) of the lab's
recording: the first copy, the loudest copy and the centre of energy of the song's blip near it.

    align/.venv/bin/python scripts/sync-review/slowed.py <folder from run.mjs --keep>
"""
import json
import sys
from pathlib import Path

import numpy as np

from speaker import RATE, envelope, onsets

folder = Path(sys.argv[1])

for name, band, quiet in (("metronome", None, 0.09), ("takes", (2500, 3500), 0.03)):
    f = folder / f"{name}.f32"
    if not f.exists():
        continue
    x = np.fromfile(f, np.float32).reshape(-1, 2).astype(float)
    app, song = x[:, 1], envelope(x[:, 0] - x[:, 1], 4300, 5700)
    own = envelope(app, *band) if band else np.maximum(envelope(app, 800, 1200), envelope(app, 1400, 1800))
    marks = onsets(own, 0.5, quiet, 0.12 if band else 0.02)
    log = json.loads(f.with_suffix(".json").read_text())
    for i, l in enumerate(log):
        end = log[i + 1]["t"] - 0.1 if i + 1 < len(log) else len(x) / RATE
        got = []
        for t in marks[(marks > l["t"] + 1.2) & (marks < end)]:
            w = int(0.045 * RATE)
            k = int(t * RATE)
            e = song[k - w:k + w] ** 2
            if e.size < 2 * w or e.max() < 0.01:
                continue
            at = (np.arange(e.size) - w) / RATE * 1000
            loud = e > 0.05 * e.max()
            # an onset is 2.3 ms before the middle of a 5 ms blip
            got.append((-(at[loud][0]), -(at[e.argmax()] - 2.3), -((at * e).sum() / e.sum() - 2.3), loud.sum() / RATE * 1000))
        if got:
            g = np.array(got)
            m = np.median(g, axis=0)
            print(f"{name:10s} @{l['rate']:<5} n={len(g):2d}  app's sound after the blip's first copy {m[0]:5.1f}, loudest {m[1]:5.1f}, "
                  f"centre {m[2]:5.1f} (from {g[:,2].min():.0f} to {g[:,2].max():.0f}) ms; sound of a blip lasts {m[3]:.0f} ms")

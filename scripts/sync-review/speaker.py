#!/usr/bin/env python3
"""A second reading of what the sync lab recorded, made without the lab's own measuring code.

    align/.venv/bin/python scripts/sync-review/speaker.py <folder from run.mjs --keep> [song.json]

The lab first works out which moment of the song is heard, then compares the app's sounds with
that. Here nothing is worked out: every beat of the lab's song has a blip of its own, so each
sound of the app is compared with the nearest blip in the same recording. What it can't see
that way is a sound that is a whole note out, so the clicks on beat 1 are also checked against
the bar lines (song.json: `notes`, `bars` from song.mjs).
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, hilbert, sosfiltfilt

RATE = 48000


def envelope(x, lo, hi):
    sos = butter(4, [lo, hi], "band", fs=RATE, output="sos")
    return np.abs(hilbert(sosfiltfilt(sos, x)))


def onsets(env, share, quiet, floor):
    """Where the envelope passes `share` of the peak that follows within 15 ms."""
    out, i, last = [], 0, -1e9
    over = np.flatnonzero(env > floor)
    for i in over:
        if (i - last) > quiet * RATE:
            peak = env[i:i + int(0.015 * RATE)].max()
            j = i + int(np.argmax(env[i:i + int(0.015 * RATE)] >= share * peak))
            out.append(j / RATE)
        last = i
    return np.array(out)


def nearest(a, b):
    return np.array([t - b[np.abs(b - t).argmin()] for t in a]) if len(b) else np.array([])


def line(name, d):
    if not len(d):
        return print(f"{name:44s} nothing heard")
    d = d * 1000
    print(f"{name:44s} n={len(d):3d}  median {np.median(d):6.1f}  10-90% {np.percentile(d,10):6.1f} {np.percentile(d,90):6.1f}"
          f"  range {d.min():6.1f} {d.max():6.1f}")


def main():
    folder = Path(sys.argv[1])
    song = json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv) > 2 else None
    for f in sorted(folder.glob("*.f32")):
        x = np.fromfile(f, np.float32).reshape(-1, 2).astype(float)
        app, own = x[:, 1], x[:, 0] - x[:, 1]
        log = json.loads(f.with_suffix(".json").read_text())
        blips = onsets(envelope(own, 4300, 5700), 0.5, 0.03, 0.12)
        print(f"\n{f.stem}: {len(blips)} blips")
        if f.stem in ("metronome", "count-in"):
            low, high = envelope(app, 800, 1200), envelope(app, 1400, 1800)
            sound = onsets(np.maximum(low, high), 0.5, 0.09, 0.02)
        elif f.stem == "takes":
            sound = onsets(envelope(app, 2500, 3500), 0.5, 0.03, 0.12)
        else:
            sound = onsets(envelope(app, 3500, 12000), 0.5, 0.06, 0.0012)
        for i, l in enumerate(log):
            end = log[i + 1]["t"] - 0.1 if i + 1 < len(log) else len(x) / RATE
            what = f"{l.get('step', 'take')} {l.get('arg', l.get('from'))} @{l.get('rate')}"
            if f.stem == "count-in":
                s = sound[(sound > l["t"]) & (sound < end)]
                b = blips[(blips > l["t"]) & (blips < end)]
                if len(s) < 3 or not len(b):
                    continue
                gap = np.median(np.diff(s))
                first = b[b > s[-1] + gap / 2]
                line(what + ": song after beat 1", first[:1] - (s[-1] + gap))
                continue
            s = sound[(sound > l["t"] + 1) & (sound < end)]
            if f.stem != "takes" and l["t"] + 1 >= end:
                continue
            b = blips[(blips > l["t"]) & (blips < end + 0.2)]
            if len(b) < 3:
                continue
            s = s[(s > b[0] - 0.03) & (s < b[-1] + 0.03)]
            line(what, nearest(s, b))
            early = sound[(sound > max(l["t"], b[0] - 0.12)) & (sound < b[0] + 0.35)]
            if f.stem == "metronome" and l.get("step") in ("play", "jump"):
                line("   its first third of a second", nearest(early, b))
            if f.stem == "metronome" and song:
                notes, bars = np.array(song["notes"]), np.array(song["bars"])
                seg = b[b > l["t"] + 1]
                # which moment of the song `seg` is: try every note for its first blip
                miss = [np.abs(nearest(n + (seg - seg[0]) * l["rate"], notes)).mean() for n in notes]
                start = notes[int(np.argmin(miss))]
                ones = [t for t in s if high[int(t * RATE):int((t + .01) * RATE)].max() > low[int(t * RATE):int((t + .01) * RATE)].max()]
                at = start + (np.array(ones) - seg[0]) * l["rate"]
                print(f"   beat-1 clicks on a bar line: {sum(np.abs(nearest(at, bars)) < 0.06 * l['rate'] + 0.02)} of {len(ones)}")


if __name__ == "__main__":
    main()

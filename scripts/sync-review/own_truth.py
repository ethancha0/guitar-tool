#!/usr/bin/env python3
"""Where a song's beats are, found with nothing from align/ but the tab turned into notes.

    align/.venv/bin/python scripts/sync-review/own_truth.py <work>/<song>... --recordings <folder of songs>...

`<work>/<song>` is what bench.py leaves (score.mid, bars.json, sync.json). Two questions, two kinds
of evidence that have nothing to do with each other:

1. **Which beat is it?** The pitches of the tab's bass notes, in the raw recording: how much louder
   is each written pitch than its neighbours while its note should sound? Tried at every start from
   -6 to +25 s. This is what can tell a truth that is whole beats or bars out.
2. **When exactly?** The attacks of the recording (spectral flux, 2.9 ms apart) piled up over the
   tab's beats, and the time where the pile is highest, for the whole song and for each eighth of it.
   How late this reads an attack is measured on made-up drums and taken off.

Then the same for the aligner's map, with no straight line assumed: the pile's peak around the
mapped beats, eighth by eighth.
"""
import argparse
import json
from pathlib import Path

import librosa
import numpy as np
import pretty_midi

SR, HOP = 22050, 64
DT = HOP / SR


def flux(y):
    # High up, where drums and the attack of notes are and a bass note is not.
    S = np.log1p(1000 * np.abs(librosa.stft(y, n_fft=512, hop_length=HOP))[3:])
    f = np.maximum(0, np.diff(S, axis=1, prepend=S[:, :1])).mean(axis=0)
    k = int(0.4 / DT)
    f = f - np.convolve(f, np.ones(k) / k, "same")
    return f / f.std()


def lateness():
    """How late `flux` peaks after an attack, on made-up hits."""
    rng = np.random.default_rng(0)
    y = rng.normal(size=SR * 20) * 0.003
    at = np.arange(1, 19, 0.37)
    for t in at:
        n = int(0.12 * SR)
        y[int(t * SR):int(t * SR) + n] += rng.normal(size=n) * np.exp(-np.arange(n) / (0.03 * SR)) * 0.4
    f = flux(y)
    lags = np.arange(-0.03, 0.03, 0.001)
    return lags[int(np.argmax([np.interp(at + l, np.arange(f.size) * DT, f).mean() for l in lags]))]


LAGS = np.arange(-0.07, 0.0701, 0.001)


def pile(f, times):
    t = times[(times > 0.1) & (times < f.size * DT - 0.1)]
    if t.size < 8:
        return np.nan, 0.0
    grid = np.arange(f.size) * DT
    # A few loud hits must not decide it.
    p = np.array([np.minimum(np.interp(t + l, grid, f), 6).mean() for l in LAGS])
    p = np.convolve(np.pad(p, 2, "edge"), np.ones(5) / 5, "valid")
    return float(LAGS[p.argmax()]), float((p.max() - np.median(p)) / (p.std() + 1e-9))


def pitch_evidence(y, notes):
    C = np.log1p(200 * np.abs(librosa.cqt(y, sr=SR, hop_length=512, fmin=librosa.midi_to_hz(23), n_bins=50, bins_per_octave=12)))
    C = C - C.mean(axis=0, keepdims=True)
    C = C / (C.std() + 1e-9)
    dt = 512 / SR
    cum = np.cumsum(np.pad(C, ((0, 0), (1, 0))), axis=1)

    def at(offset, ratio, times=None):
        starts, ends = times or (notes[:, 0], notes[:, 1])
        a = np.round((starts * ratio + offset) / dt).astype(int)
        b = np.maximum(a + 1, np.round((ends * ratio + offset) / dt).astype(int))
        ok = (a >= 0) & (b < C.shape[1])
        p = notes[ok, 2].astype(int) - 23
        v = (cum[p, b[ok]] - cum[p, a[ok]]) / (b[ok] - a[ok])
        return v.sum() / max(ok.sum(), len(notes) * 0.7)
    return at


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("songs", nargs="+", type=Path)
    ap.add_argument("--recordings", nargs="+", type=Path)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    late = lateness()
    print(f"the attack curve reads {late * 1000:.0f} ms late; taken off below\n")
    for w in a.songs:
        home = next(r / w.name for r in a.recordings if (r / w.name).exists())
        y, _ = librosa.load(home / "recording.mp3", sr=SR)
        bars = json.loads((w / "bars.json").read_text())
        beats = np.array(bars["beats"])
        beat = float(np.median(np.diff(beats)))
        truth_file = home / "truth.json"
        truth = json.loads(truth_file.read_text()) if truth_file.exists() else None
        doc = json.loads((w / "sync.json").read_text()) if (w / "sync.json").exists() else None
        ratio = 1 + truth["tempoPpm"] * 1e-6 if truth else (doc or {}).get("diagnostics", {}).get("refineTempoRatio", 1.0)
        pm = pretty_midi.PrettyMIDI(str(w / "score.mid"))
        notes = np.array([(n.start, n.end, n.pitch) for i in pm.instruments if 32 <= i.program < 40 and not i.is_drum for n in i.notes if 24 <= n.pitch < 72])
        ev = pitch_evidence(y, notes)
        offsets = np.arange(-6, 25, 0.02)
        e = np.array([ev(o, ratio) for o in offsets])
        best = offsets[e.argmax()]
        far = np.abs(offsets - best) > 0.6 * beat
        second = offsets[far][e[far].argmax()]
        print(f"{w.name}: {len(notes)} bass notes, {len(beats)} beats of {beat * 1000:.0f} ms")
        print(f"  pitches fit best from {best:6.2f} s (score {e.max():.2f}), next best {second:6.2f} s ({e[far].max():.2f}, {(second - best) / beat:+.1f} beats)")
        f = flux(y)
        if truth:
            t = beats * ratio + truth["offsetSec"]
            print(f"  truth.json says {truth['offsetSec']:.3f} s: pitches score {ev(truth['offsetSec'], ratio):.2f} there")
            whole, clear = pile(f, t)
            parts = [pile(f, p)[0] for p in np.array_split(t, 8)]
            print(f"  attacks at the truth's beats: {1000 * (whole - late):+.0f} ms (peak {clear:.1f} sd); by eighth of the song: " + " ".join(f"{1000 * (x - late):+.0f}" for x in parts))
        if doc and doc["points"]:
            s, r = (np.array([p[k] for p in doc["points"]]) for k in ("scoreTime", "audioTime"))
            ok = (beats >= s[0]) & (beats <= s[-1])
            m = np.interp(beats[ok], s, r)
            whole, clear = pile(f, m)
            parts = [pile(f, p)[0] for p in np.array_split(m, 8)]
            print(f"  attacks at the map's beats:   {1000 * (whole - late):+.0f} ms (peak {clear:.1f} sd); by eighth of the song: " + " ".join(f"{1000 * (x - late):+.0f}" for x in parts))
            off = m - beats[ok] * ratio
            print(f"  the map: {doc['status']}, match {doc['diagnostics'].get('refineMatch')}, starts {off[0]:.3f}, offsets from {off.min():.3f} to {off.max():.3f}")
            # Whole beats: do the pitches fit the map better than the map moved by some beats?
            along = np.interp(notes[:, 0], s, r), np.interp(notes[:, 1], s, r)

            def by_map(shift):
                return ev(shift * beat * ratio, 1.0, along)
            print("  pitches along the map, moved by beats: " + "  ".join(f"{k:+d}: {by_map(k):.2f}" for k in (-8, -4, -2, -1, 0, 1, 2, 4, 8)))
        print(flush=True)


if __name__ == "__main__":
    main()

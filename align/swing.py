"""Swing the tab doesn't show.

Many tabs write even sixteenths where the band plays every second one late. The second
pass (refine.py) puts each beat in its place, and playback runs in a straight line from
one beat to the next, so the tab is then early on the second and fourth sixteenth.

This measures how late those two sound in the mix. Around every place where one is
written it reads the strength of the attacks, averages that over the whole song, and
takes the time where the average peaks. The tab's own rendering is measured the same way
and taken off: a soft note between the beats peaks a little later than a loud one on the
beat, even when both are played evenly.

A song gets one delay for the second sixteenth and one for the fourth, and only when the
measurement is clear (`measure`). Built on MIRROR, where 90% of the bass notes went from
within 51 ms to within 23. On DISTANCE, tried afterwards, they went from 21 to 12. The five
songs tried that don't swing got nothing.
"""

from __future__ import annotations

import numpy as np

#: The sixteenths that swing, as a share of the beat.
PHASES = (0.25, 0.75)

#: A delay under this isn't worth bending the map for, seconds.
MIN_DELAY_SEC = 0.012
#: At least this many beats must have the sixteenth written...
MIN_BEATS = 40
#: ...the attacks must be this much stronger at the late place than at the written one,
#: in standard errors...
MIN_ERRORS = 4.0
#: ...and this share of the blocks of the song must find the same delay by themselves.
BLOCK_BEATS = 32
MIN_BLOCK_NOTES = 6
SAME_DELAY_SEC = 0.010
MIN_AGREEING = 0.7

#: Delays tried: from a little early to just past half a sixteenth late.
EARLIEST_SEC = -0.035
LATEST_SIXTEENTHS = 0.55
#: How close a note has to be to count as written on a sixteenth, seconds.
WRITTEN_SEC = 0.004


def measure(ref_audio: np.ndarray, rec_audio: np.ndarray, sr: int, beats, beat_audio,
            onsets) -> tuple[dict[float, float], dict]:
    """How late each of `PHASES` sounds: ``({phase: seconds}, report)``, with only the
    phases that swing.

    `beats` are the beats of the tab, `beat_audio` where they sound in the recording and
    `onsets` every note start in the tab, all in seconds. `ref_audio` is the rendering.
    """
    beats = np.asarray(beats, float)
    beat_audio = np.asarray(beat_audio, float)
    onsets = np.unique(np.round(np.asarray(onsets, float), 4))
    if beats.size < MIN_BEATS or not onsets.size:
        return {}, {}
    sixteenth = float(np.median(np.diff(beat_audio))) / 4
    delays = np.arange(EARLIEST_SEC, LATEST_SIXTEENTHS * sixteenth, 0.001)

    recorded = _Attacks(rec_audio, sr, beats, beat_audio, onsets, delays)
    rendered = _Attacks(ref_audio, sr, beats, beats, onsets, delays)
    found, report = {}, {}
    for phase in PHASES:
        late = recorded.delay(phase)
        if late is None:
            continue
        late -= rendered.peak(phase)
        report[f"swingMs{int(phase * 100)}"] = round(late * 1000, 1)
        if late >= MIN_DELAY_SEC:
            found[phase] = late
    return found, report


def bend(points: list[dict], beats, onsets, delays: dict[float, float]) -> list[dict]:
    """`points` with each sixteenth of `delays` moved that much later, in the beats
    where one is written. The middle of such a beat stays where it was.

    The points added are marked `swing`, for who needs the pace of the song without them.
    The first and the last beat get none, because the map goes on at their slope.
    """
    if not delays or len(points) < 2:
        return points
    s = np.array([p["scoreTime"] for p in points])
    a = np.array([p["audioTime"] for p in points])
    beats = np.asarray(beats, float)
    onsets = np.unique(np.round(np.asarray(onsets, float), 4))
    added = []
    for start, end in _beat_spans(beats):
        if start <= s[0] or end >= s[-1]:
            continue
        here = {p: d for p, d in delays.items() if _written(onsets, start + p * (end - start))}
        if not here:
            continue
        for phase, late in {0.5: 0.0, **here}.items():
            at = start + phase * (end - start)
            # A point that is already there was put there by hand.
            if np.abs(s - at).min() > 1e-3:
                added.append({"scoreTime": round(at, 4), "swing": True,
                              "audioTime": round(float(np.interp(at, s, a)) + late, 4)})
    out: list[dict] = []
    for p in sorted(points + added, key=lambda p: p["scoreTime"]):
        if out and p["audioTime"] <= out[-1]["audioTime"] + 1e-4:
            # Two hand-placed points can be closer together than the swing is late.
            if p.get("swing"):
                continue
            while out and out[-1].get("swing") and p["audioTime"] <= out[-1]["audioTime"] + 1e-4:
                out.pop()
        out.append(p)
    return out


def _beat_spans(beats: np.ndarray):
    """Each beat as ``(start, end)``, without the ones a rest of the tab's grid follows."""
    usual = float(np.median(np.diff(beats)))
    return [(s, e) for s, e in zip(beats[:-1], beats[1:]) if e - s <= usual * 1.5]


def _written(onsets: np.ndarray, at: float) -> bool:
    i = np.searchsorted(onsets, at - WRITTEN_SEC)
    return bool(i < onsets.size and onsets[i] < at + WRITTEN_SEC)


class _Attacks:
    """Average strength of the attacks around the written notes at one place in the beat."""

    def __init__(self, audio, sr, beats, beat_audio, onsets, delays):
        self.times, self.strength = _attack_strength(audio, sr)
        self.beats, self.beat_audio = beats, beat_audio
        self.onsets, self.delays = onsets, delays
        rows, _ = self._rows(0.0)
        # Notes on the beat peak a little late too. Only the difference is swing.
        self.on_beat = (
            int(rows.mean(axis=0).argmax()) if len(rows) >= 20 else int(np.abs(delays).argmin())
        )

    def _rows(self, phase: float) -> tuple[np.ndarray, np.ndarray]:
        """The strength at every delay, one row per beat with a note at `phase`, and
        which beats those are."""
        usual = np.median(np.diff(self.beats))
        rows, which = [], []
        for k in range(self.beats.size - 1):
            length = self.beats[k + 1] - self.beats[k]
            if length > usual * 1.5 or not _written(self.onsets, self.beats[k] + phase * length):
                continue
            at = self.beat_audio[k] + phase * (self.beat_audio[k + 1] - self.beat_audio[k])
            rows.append(_smooth(np.interp(at + self.delays, self.times, self.strength)))
            which.append(k)
        return np.array(rows), np.array(which)

    def peak(self, phase: float) -> float:
        rows, _ = self._rows(phase)
        if not len(rows):
            return 0.0
        return float(self.delays[rows.mean(axis=0).argmax()] - self.delays[self.on_beat])

    def delay(self, phase: float) -> float | None:
        """`peak`, or None when it isn't clear."""
        rows, which = self._rows(phase)
        if len(rows) < MIN_BEATS:
            return None
        peak = int(rows.mean(axis=0).argmax())
        if peak == self.delays.size - 1:
            return None  # the start of the next note, not this one
        gain = rows[:, peak] - rows[:, self.on_beat]
        if gain.mean() <= MIN_ERRORS * gain.std() / np.sqrt(len(gain)):
            return None
        blocks = [rows[which // BLOCK_BEATS == b] for b in range(which[-1] // BLOCK_BEATS + 1)]
        found = np.array([
            self.delays[b.mean(axis=0).argmax()] for b in blocks if len(b) >= MIN_BLOCK_NOTES
        ])
        if not found.size or np.mean(np.abs(found - np.median(found)) < SAME_DELAY_SEC) < MIN_AGREEING:
            return None
        return float(self.delays[peak] - self.delays[self.on_beat])


def _attack_strength(audio: np.ndarray, sr: int) -> tuple[np.ndarray, np.ndarray]:
    """How much louder the sound gets, over all pitches, every 3 ms."""
    import librosa

    hop = round(sr * 0.003)
    mag = np.abs(librosa.stft(audio, n_fft=int(sr * 0.012) // 2 * 2, hop_length=hop))
    log = np.log1p(200 * mag / (np.percentile(mag, 99) + 1e-9))
    rise = np.maximum(0, np.diff(log, axis=1, prepend=log[:, :1])).mean(axis=0)
    # Without the average of the quarter second around it, so loud passages don't
    # outweigh the rest.
    k = int(0.25 * sr / hop)
    rise = rise - np.convolve(rise, np.ones(k) / k, "same")
    return np.arange(rise.size) * hop / sr, rise


_KERNEL = np.exp(-0.5 * (np.arange(-12, 13) / 4) ** 2)
_KERNEL /= _KERNEL.sum()


def _smooth(row: np.ndarray) -> np.ndarray:
    return np.convolve(np.pad(row, 12, "edge"), _KERNEL, "valid")

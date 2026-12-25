"""Checks of the second pass that need no songs. The music is made up, as the features
that `refine.features` would take from it.

    align/.venv/bin/python -m unittest discover -s align

They hold the code to what it promises. How well it does on real music is for bench.py
and stress.py.
"""

import unittest

import numpy as np

from align import MATCH_LIMIT, SURE_MATCH, AlignConfig, Features, parse_anchors, run_dtw
from refine import (
    DT, FLUX_BANDS, _BASS, _BASS_CHROMA, _CHROMA, _unit, key_shift, refine, transposed,
)

BEAT = 0.5  # seconds, so 120 BPM
SECTION = 32  # beats
#: A pop song: sections with the same number sound the same.
SONG = (0, 1, 2, 3, 1, 2, 4, 1, 2, 5)


def music(sections=SONG, seed=0, rests=()) -> np.ndarray:
    """What starts and what sounds: a chord per bar, and on every half beat a bass note and
    a few other attacks. `rests` are ``(from, to)`` in beats, with nothing at all."""
    beats = len(sections) * SECTION
    out = np.zeros((_BASS_CHROMA.stop, int(beats * BEAT / DT)))
    for half in range(beats * 2):
        beat = half // 2
        if any(a <= beat < b for a, b in rests):
            continue
        at = half % (SECTION * 2)
        rng = np.random.default_rng([seed, sections[beat // SECTION], at])
        chord = np.random.default_rng([seed, sections[beat // SECTION], at // 8, 99])
        frames = slice(*(int(round(h * BEAT / 2 / DT)) for h in (half, half + 1)))
        bass = rng.integers(8, 33)
        out[:FLUX_BANDS, frames.start] = rng.random(FLUX_BANDS) * (rng.random(FLUX_BANDS) < 0.3)
        out[_BASS.start + bass, frames.start] = 1
        out[_CHROMA, frames] = chord.normal(size=(12, 1))
        out[_BASS_CHROMA.start + (4 + bass) % 12, frames] = 1
    for rows in (slice(FLUX_BANDS), _BASS):
        out[rows] /= out[rows].std() * np.sqrt(rows.stop - (rows.start or 0))
    for rows in (_CHROMA, _BASS_CHROMA):
        out[rows] = _unit(out[rows])
    return out.astype(np.float32)


def recorded(tab: np.ndarray, parts, noise=2.0, seed=1) -> np.ndarray:
    """A recording of `parts` of a tab, ``(from, to)`` in beats, with a band around it."""
    out = np.hstack([tab[:, int(a * BEAT / DT):int(b * BEAT / DT)] for a, b in parts])
    rng = np.random.default_rng(seed)
    return out + (rng.normal(size=out.shape) * tab.std() * noise).astype(np.float32)


def line_up(tab, rec, guide=None, anchors=()):
    """`refine` from a first pass that ran straight through, unless there is a `guide`.
    Returns ``(beats, their times, report)``."""
    beats = np.arange(int(tab.shape[1] * DT / BEAT)) * BEAT
    guide = guide or [(0, 0), (tab.shape[1] * DT, rec.shape[1] * DT)]
    points = [{"scoreTime": s, "audioTime": a} for s, a in guide]
    places = [{"scoreTime": s, "audioTime": a} for s, a in anchors]
    on, at, _evidence, report = refine(tab, rec, beats, 60 / BEAT, points, places)
    return on, at, report


class SecondPass(unittest.TestCase):
    whole = len(SONG) * SECTION

    def assert_on(self, on, at, truth, share=0.97):
        """The share of beats within 30 ms of ``truth(beat)``, where there is one."""
        wanted = np.array([truth(b) for b in on], float)
        close = np.abs(at - wanted)[~np.isnan(wanted)] < 0.03
        self.assertGreater(close.mean(), share)

    def test_repairs_a_first_pass_that_is_beats_out(self):
        tab = music()
        rec = recorded(tab, [(0, self.whole)])
        on, at, report = line_up(tab, rec, [(0, 4 * BEAT), (150, 150 + 4 * BEAT)])
        self.assert_on(on, at, lambda b: b)
        self.assertGreater(report["refineMatch"], SURE_MATCH)

    def test_tells_another_song(self):
        rec = recorded(music(seed=7), [(0, self.whole)])
        _, _, report = line_up(music(), rec)
        self.assertLess(report["refineMatch"], MATCH_LIMIT)

    def test_finds_its_way_around_a_long_cut(self):
        tab = music()
        a, b = 96, 224
        rec = recorded(tab, [(0, a), (b, self.whole)])
        gone = (b - a) * BEAT

        def truth(s):
            return s if s < a * BEAT else s - gone if s >= b * BEAT else np.nan

        # Places set by hand, right ones, once got the song refused.
        for places in ([], [(20, 20), (150, 150 - gone)],
                       [((a - 1) * BEAT, (a - 1) * BEAT), (b * BEAT, a * BEAT)]):
            with self.subTest(places=places):
                on, at, report = line_up(tab, rec, anchors=places)
                self.assert_on(on, at, truth)
                self.assertGreater(report["refineMatch"], SURE_MATCH)
                self.assertGreaterEqual(report["refineBeatsLeftOut"], b - a - 2)

    def test_keeps_to_a_place_set_by_hand(self):
        tab = music()
        rec = recorded(tab, [(0, self.whole)])
        on, at, _ = line_up(tab, rec, anchors=[(80, 80.4)])
        self.assertAlmostEqual(float(np.interp(80, on, at)), 80.4, delta=0.035)
        # Only there: the rest stays where the music is.
        self.assert_on(on, at, lambda b: b if abs(b - 80) > 8 else np.nan)

    def test_silent_beats_do_not_count_against_a_tab(self):
        full = music()
        rec = recorded(full, [(0, self.whole)], noise=4)
        _, _, all_through = line_up(full, rec)
        rests = [(0, 80), (128, 256)]
        on, at, report = line_up(music(rests=rests), rec)
        self.assertGreater(report["refineBeatsSilent"], 170)
        self.assertGreater(report["refineMatch"], 0.8 * all_through["refineMatch"])
        self.assert_on(on, at, lambda b: b if 84 <= b / BEAT < 124 or b / BEAT > 260 else np.nan)

    def test_hears_how_far_the_key_is_off(self):
        tab = music()
        for semitones in (0, -1, 3, -5):
            with self.subTest(semitones=semitones):
                rec = recorded(transposed(tab, semitones), [(0, self.whole)])
                self.assertEqual(key_shift(tab, rec), semitones)


class FirstPass(unittest.TestCase):
    def test_places_set_right_next_to_each_other(self):
        rng = np.random.default_rng(0)
        feats = [Features(chroma=rng.random((12, 1500)), dlnco=rng.random((12, 1500)),
                          tuning=0.0, peaks={}) for _ in range(2)]
        places = parse_anchors(
            '[{"scoreTime": 9.99, "audioTime": 10}, {"scoreTime": 10, "audioTime": 10.005},'
            ' {"scoreTime": 20, "audioTime": 21}]', 30, 30)
        self.assertEqual(len(places), 3)
        path, _ = run_dtw(*feats, AlignConfig(), places)
        self.assertTrue((np.diff(path) >= 0).all())


if __name__ == "__main__":
    unittest.main()

"""Beat-level refinement of a DTW alignment.

MrMsDTW finds the right neighbourhood but not always the right beat: its finest
pass works on blurred chroma and onset features inside a narrow band around a
coarse path, so on fast or repetitive music it can sit tens of milliseconds off,
or settle on the wrong repetition of a groove. This pass re-decides every beat
against the audio itself:

1. **Features** at 10 ms: per-band onset flux (40 mel bands, so a hi-hat, a kick
   and a bass note are separate evidence) plus chroma (which chord is playing,
   the evidence that tells one repetition of a groove from the next). Both again
   for the bass register alone, because in many tabs there is nothing but a bass.
2. **Reference line**: a robust straight line through the DTW path. Each beat's
   candidate offsets are measured relative to it, so the search space stays as
   narrow as the path's own wander plus a margin.
3. **Evidence surface**: for every beat, the normalised correlation between an
   8-beat window of the rendered score and the recording, at every candidate
   offset. A beat with nothing of the tab in its window matches nothing anywhere,
   so the match is counted over the others.
4. **Path**: Viterbi through the surface. Moving the offset costs a little per
   10 ms, so the path follows real tempo changes but not noise; a jump of any
   size costs a flat amount, so an extra intro bar or a cut section in the
   recording can still be followed.
5. **Again**: a DTW path that is wrong for part of the song leaves the right
   place outside the search. So the search is repeated from its own result, and
   wherever another place within 32 beats fits better, from there. Started from
   404 made-up bad paths on seven songs, it got all but two right: whole songs
   64 beats out, which is further than it looks.
6. **Everywhere**: a recording that leaves out part of the song, like a TV-size
   opening, gives a path that is wrong nearly everywhere. When the result so far
   isn't clearly right, a coarse search puts every beat somewhere in the whole
   recording, and steps 3 to 5 start from there too. The better match wins.

Places set by hand hold the beats next to them in every one of these searches.

It returns one point per beat plus how much the audio supports each one, which
is what the alignment is judged on (`report`, `MATCH_LIMIT` in align.py).

How accurate it is, song by song: docs/sync.md.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

SR = 22050
HOP = 220
DT = HOP / SR  # ~10 ms

#: Correlation window, in beats, centred on each beat.
WINDOW_BEATS = 8
#: Search margin beyond the DTW path's own spread, seconds.
MARGIN_SEC = 0.4
#: Cost of moving the offset by one 10 ms frame between consecutive beats.
STEP_COST = 0.02
#: Flat cost of a jump of any size (an inserted or missing section).
JUMP_COST = 2.5
#: How close a manual anchor holds the path, seconds.
ANCHOR_TOLERANCE_SEC = 0.03
#: Never search more than this far from the reference line, seconds.
MAX_RANGE_SEC = 60.0

#: How much the moves of a finished map count against it, in times their cost in the
#: search. They help to tell a wrong song: it finds beats that match too, but mostly by
#: jumping around the recording.
MOVE_WEIGHT = 2.0

#: How often the search may start again from a better result.
MAX_ROUNDS = 4
#: The match has to rise by this much for a round to count as better.
ROUND_GAIN = 0.001
#: Another place is looked for this many beats either way...
ELSEWHERE_BEATS = 32
#: ...as the match of a stretch this long, which has to beat the map's own by
#: ELSEWHERE_GAIN. Up to 5% of the beats of a right map do, and 72% or more of one
#: that is out by whole beats.
ELSEWHERE_WINDOW_BEATS = 64
ELSEWHERE_GAIN = 0.02

#: A result is clearly right when it matches this well, no more than this share of its
#: beats would match better elsewhere, and it leaves out none of the tab. If not, the
#: whole recording is searched.
CLEAR_MATCH = 0.2
CLEAR_ELSEWHERE = 0.05
#: That search goes by this many frames at a time. The next one finds the exact place,
#: this far either side of it, seconds.
COARSE = 4
COARSE_MARGIN_SEC = 0.6

#: `features` stacks four kinds of rows: attacks in 40 mel bands, the 12 chroma, attacks
#: per semitone of the bass register, and the chroma of the bass register.
FLUX_BANDS = 40
#: The bass register, as MIDI notes: from the low E string to its third octave. Under
#: C2 a frame is too short to tell semitones apart, so the chroma starts there.
BASS_LOW, BASS_CHROMA_LOW, BASS_HIGH = 28, 36, 60
_CHROMA = slice(FLUX_BANDS, FLUX_BANDS + 12)
_BASS = slice(_CHROMA.stop, _CHROMA.stop + BASS_HIGH - BASS_LOW + 1)
_BASS_CHROMA = slice(_BASS.stop, _BASS.stop + 12)


def features(audio: np.ndarray) -> np.ndarray:
    """What starts and what sounds, at `HOP` samples per frame.

    The bass register has rows of its own because many tabs are bass only. Compared with
    a whole band, such a tab has little in common with the rest of the spectrum: its
    notes match the drums as well half a beat off.
    """
    import librosa
    from scipy.ndimage import gaussian_filter1d

    mel = librosa.feature.melspectrogram(
        y=audio, sr=SR, n_fft=1024, hop_length=HOP, n_mels=FLUX_BANDS, fmin=40, fmax=10000
    )
    flux = _attacks(np.log1p(100 * mel / (np.percentile(mel, 99) + 1e-9)))

    power = np.abs(librosa.stft(audio, n_fft=4096, hop_length=HOP)) ** 2
    tuning = librosa.estimate_tuning(S=power, sr=SR, bins_per_octave=12)
    chroma = _unit(librosa.feature.chroma_stft(S=power, sr=SR, tuning=tuning))

    bass = _semitones(np.sqrt(power), 4096, tuning, BASS_LOW, 0.3)
    bass = np.log1p(100 * bass / (np.percentile(bass, 99.5) + 1e-9))
    bass = _attacks(gaussian_filter1d(bass, 1.5, axis=1))

    notes = _semitones(
        np.abs(librosa.stft(audio, n_fft=8192, hop_length=HOP)), 8192, tuning,
        BASS_CHROMA_LOW, 0.25,
    )
    bass_chroma = np.zeros((12, notes.shape[1]))
    for k, row in enumerate(notes):
        bass_chroma[(BASS_CHROMA_LOW + k) % 12] += row

    # Every kind has the same total weight.
    kinds = [flux / np.sqrt(len(flux)), chroma, bass / np.sqrt(len(bass)), _unit(bass_chroma)]
    n = min(k.shape[1] for k in kinds)
    return np.vstack([k[:, :n] for k in kinds]).astype(np.float32)


def _attacks(level: np.ndarray) -> np.ndarray:
    """How much each row rises, less its average over the half second around, so that a
    loud sustained section doesn't outweigh the attacks that locate a beat."""
    rise = np.pad(np.maximum(0, np.diff(level, axis=1)), ((0, 0), (1, 0)))
    k = int(0.5 / DT)
    c = np.cumsum(np.pad(rise, ((0, 0), (k // 2 + 1, k // 2))), axis=1)
    rise = rise - (c[:, k:] - c[:, :-k])[:, : rise.shape[1]] / k
    return rise / (rise.std(axis=1, keepdims=True) + 1e-9)


def _unit(chroma: np.ndarray) -> np.ndarray:
    chroma = chroma - chroma.mean(axis=0, keepdims=True)
    return chroma / (np.linalg.norm(chroma, axis=0, keepdims=True) + 1e-6)


def _semitones(magnitude: np.ndarray, n_fft: int, tuning: float, low: int,
               width: float) -> np.ndarray:
    """One row per semitone from `low` to `BASS_HIGH`, out of a spectrogram. Bins between
    two semitones count less, by `width`."""
    freq = np.arange(1, magnitude.shape[0]) * SR / n_fft
    note = 69 + 12 * np.log2(freq / 440) - tuning
    rows = np.zeros((BASS_HIGH - low + 1, magnitude.shape[1]))
    for i in np.flatnonzero((note >= low - 0.5) & (note <= BASS_HIGH + 0.5)):
        nearest = int(round(note[i]))
        weight = np.exp(-0.5 * ((note[i] - nearest) / width) ** 2)
        rows[nearest - low] += magnitude[i + 1] * weight
    return rows


def transposed(feats: np.ndarray, semitones: int) -> np.ndarray:
    """`features` of the same music, `semitones` higher."""
    out = feats.copy()
    for chroma in (_CHROMA, _BASS_CHROMA):
        out[chroma] = np.roll(feats[chroma], semitones, axis=0)
    bass = feats[_BASS]
    out[_BASS] = 0
    if semitones >= 0:
        out[_BASS][semitones:] = bass[: len(bass) - semitones]
    else:
        out[_BASS][:semitones] = bass[-semitones:]
    return out


def key_shift(ref: np.ndarray, rec: np.ndarray) -> int:
    """How many semitones the recording is above the tab, -6 to 5: where the two are
    cheapest to line up roughly. That goes by all that sounds and as much by the bass
    register, which is all there is in many tabs. `ref` and `rec` are `features`."""
    from synctoolbox.dtw.core import compute_warping_path
    from synctoolbox.dtw.cost import cosine_distance

    total = np.zeros(12)
    for kind in (_CHROMA, _BASS_CHROMA):
        a, b = _by_second(ref[kind]), _by_second(rec[kind])
        cost = [compute_warping_path(cosine_distance(np.roll(a, up, axis=0), b))[0][-1, -1]
                for up in range(12)]
        total += cost / np.mean(cost)
    return (int(total.argmin()) + 6) % 12 - 6


def _by_second(chroma: np.ndarray) -> np.ndarray:
    """One frame per second, each over the four seconds around: a key is a matter of
    minutes."""
    from scipy.ndimage import uniform_filter1d

    n = int(round(1 / DT))
    seconds = chroma[:, :chroma.shape[1] // n * n].reshape(12, -1, n).mean(axis=2)
    seconds = uniform_filter1d(seconds.astype(np.float64), 4, axis=1)
    return seconds / (np.linalg.norm(seconds, axis=0, keepdims=True) + 1e-6)


def robust_line(score: np.ndarray, audio: np.ndarray) -> tuple[float, float]:
    """`audio ≈ ratio * score + offset`, fitted so a wrong section of the path
    cannot tilt it: the median slope between points far apart, then the median
    intercept."""
    if score.size < 2:
        return 1.0, float(audio[0] - score[0]) if score.size else 0.0
    span = score[-1] - score[0]
    gap = max(span / 4, 1e-6)
    j = np.searchsorted(score, score + gap)
    ok = j < score.size
    if ok.sum() >= 3:
        slopes = (audio[j[ok]] - audio[ok]) / (score[j[ok]] - score[ok])
        ratio = float(np.median(slopes))
    else:
        ratio = float((audio[-1] - audio[0]) / max(span, 1e-6))
    ratio = float(np.clip(ratio, 0.5, 2.0))
    return ratio, float(np.median(audio - ratio * score))


def _xcorr(y: np.ndarray, x: np.ndarray) -> np.ndarray:
    nfft = 1 << int(np.ceil(np.log2(x.shape[1] + y.shape[1])))
    spec = np.fft.rfft(y, nfft) * np.conj(np.fft.rfft(x, nfft))
    return np.fft.irfft(spec.sum(axis=0), nfft)


def surface(ref: np.ndarray, rec: np.ndarray, centers: np.ndarray, win: float,
            lags: np.ndarray) -> np.ndarray:
    """Normalised correlation of a `win`-second window of `ref` around each of
    `centers` with `rec`, at every lag (frames) in `lags`."""
    w = max(int(win / DT), 1)
    out = np.zeros((len(centers), len(lags)), np.float32)
    for k, c in enumerate(centers):
        a0 = int(round(c / DT)) - w // 2
        x = np.zeros((ref.shape[0], w), np.float32)
        i0, i1 = max(0, a0), min(ref.shape[1], a0 + w)
        if i1 > i0:
            x[:, i0 - a0:i1 - a0] = ref[:, i0:i1]
        y = np.zeros((ref.shape[0], len(lags) + w), np.float32)
        g0 = a0 + lags[0]
        s0, s1 = max(0, g0), min(rec.shape[1], g0 + y.shape[1])
        if s1 > s0:
            y[:, s0 - g0:s1 - g0] = rec[:, s0:s1]
        corr = _xcorr(y, x)[: len(lags)]
        energy = np.r_[0, np.cumsum((y ** 2).sum(axis=0))]
        ey = np.sqrt(np.maximum(energy[w:w + len(lags)] - energy[: len(lags)], 0))
        out[k] = corr / (np.sqrt((x ** 2).sum()) * ey + 1e-3 * w)
    return out


def viterbi(evidence: np.ndarray, gaps: np.ndarray, step_cost: float,
            jump_cost: float, needed=()) -> np.ndarray:
    """Highest-scoring path through `evidence` (beats x lags): the lag of each beat, or
    -1 for a beat left out.

    Moving between two beats costs `step_cost` per lag, up to `jump_cost`. The recording
    never runs backwards: with `gaps[k]` lags between beats k-1 and k, a beat can come
    less than that earlier than expected. To get further back, the path leaves beats out,
    for `jump_cost` however many: the recording doesn't have that part of the tab. The
    beats in `needed` always get a place.

    The cost per lag is a distance transform, done as running maxima so it is linear
    in the lag count without needing numba.
    """
    n, m = evidence.shape
    idx = np.arange(m)
    placed = evidence[0].astype(np.float64)
    # Leaving a beat out keeps the recording where it was, `gaps[k]` lags lower.
    left_out = np.full(m, -np.inf)
    back = np.zeros((n, m), np.int32)
    was_out = np.zeros((n, m), bool)  # whether that beat before was left out
    stays_out = np.zeros((n, m), bool)
    for k in range(1, n):
        gap = max(int(gaps[k]), 1)
        was_out[k] = left_out > placed
        score = np.maximum(placed, left_out)

        # Later than the beat before, by any amount: max_j<=i score[j] - cost*(i-j)...
        run = np.maximum.accumulate(score + step_cost * idx)
        arg = np.maximum.accumulate(np.where(score + step_cost * idx >= run, idx, 0))
        best = run - step_cost * idx
        # ...or a jump...
        run = np.maximum.accumulate(score)
        jump = run - jump_cost > best
        best = np.where(jump, run - jump_cost, best)
        arg = np.where(jump, np.maximum.accumulate(np.where(score >= run, idx, 0)), arg)
        # ...or earlier, by less than the gap.
        ahead = np.pad(score, (0, gap - 1), constant_values=-np.inf)
        ahead = np.lib.stride_tricks.sliding_window_view(ahead, gap) - step_cost * np.arange(gap)
        by = ahead.argmax(axis=1)
        earlier = ahead[idx, by] > best
        best = np.where(earlier, ahead[idx, by], best)
        back[k] = np.where(earlier, idx + by, arg)

        lower = np.full(m, -np.inf)
        if gap < m and k not in needed:
            stays_out[k, :m - gap] = left_out[gap:] > placed[gap:] - jump_cost
            lower[:m - gap] = np.maximum(left_out[gap:], placed[gap:] - jump_cost)
        left_out = lower
        placed = best + evidence[k]

    path = np.full(n, -1, np.int64)
    out = left_out.max() > placed.max()
    at = int((left_out if out else placed).argmax())
    for k in range(n - 1, -1, -1):
        if out:
            out, at = stays_out[k, at], at + max(int(gaps[k]), 1)
        else:
            path[k] = at
            at = back[k, at]
            out = was_out[k, at]
    return path


@dataclass
class _Song:
    """A tab and the recording it is lined up with."""

    #: `features` of the rendered tab, and of the recording.
    tab: np.ndarray
    rec: np.ndarray
    #: Every beat of the tab, seconds, and their usual distance.
    beats: np.ndarray
    beat_sec: float
    #: Places set by hand, as ``{scoreTime, audioTime}``.
    anchors: list[dict]

    def __post_init__(self):
        #: Beats with something of the tab to hear in their window. The others match
        #: nothing anywhere, and a bass can rest for half a song.
        sound = np.r_[0, np.cumsum((self.tab[_CHROMA] != 0).any(axis=0))]
        half = WINDOW_BEATS * self.beat_sec / 2
        ends = np.round((self.beats + [[-half], [half]]) / DT).astype(int)
        self.heard = np.diff(sound[np.clip(ends, 0, sound.size - 1)], axis=0)[0] > 0

    def wanted(self, ratio: float) -> dict[int, float]:
        """The place that manual anchors ask of the beats next to them, as an offset from
        ``ratio * score``: where each sounds if the anchor is right and the tempo holds
        for the fraction of a beat in between."""
        out: dict[int, float] = {}
        ends = np.r_[-np.inf, self.beats, np.inf]
        for k, b in enumerate(self.beats if self.anchors else []):
            a = min(self.anchors, key=lambda a: abs(a["scoreTime"] - b))
            if ends[k] + 0.01 < a["scoreTime"] < ends[k + 2] - 0.01:
                out[k] = a["audioTime"] - a["scoreTime"] * ratio
        return out


@dataclass
class _Fit:
    """Where one search put each beat it kept, and how well it matches there."""

    beats: np.ndarray
    audio: np.ndarray
    evidence: np.ndarray
    heard: np.ndarray
    ratio: float
    #: Beats of the tab that the recording leaves out, and goes on after.
    left_out: int
    #: Beats of the whole tab that can be heard, and how many of them the recording is
    #: long enough for.
    of: int
    room: float
    #: Offsets searched around the reference line, seconds.
    searched: tuple[float, float]

    @property
    def moves(self) -> np.ndarray:
        """What each step from one beat to the next cost in the search."""
        moved = np.abs(np.diff(self.audio - self.beats * self.ratio)) / DT
        return np.minimum(moved * STEP_COST, JUMP_COST)

    @property
    def total(self) -> float:
        """Match summed over the beats, less what moving between them costs."""
        return float(self.evidence.sum() - MOVE_WEIGHT * self.moves.sum())

    @property
    def match(self) -> float:
        """The total per beat that should be there: all that the recording has room for,
        and at least half of the tab. A few beats match something in any recording."""
        return self.total / max(self.heard.sum(), min(self.of, self.room), self.of / 2)

    @property
    def stretches(self) -> list[dict]:
        """The parts of the map between its jumps, and how well each matches by itself."""
        ends = np.flatnonzero(self.moves == JUMP_COST) + 1
        parts = zip(*(np.split(x, ends) for x in (self.beats, self.evidence, self.heard)))
        return [
            {"scoreStart": round(float(b[0]), 3), "scoreEnd": round(float(b[-1]), 3),
             "match": round(float(e[h].mean()), 3)}
            for b, e, h in parts if h.any()
        ]


def refine(A: np.ndarray, B: np.ndarray, beats: np.ndarray, tempo_bpm: float,
           guide_points: list[dict], anchors=()):
    """Re-align every beat. Returns ``(beats, audio_times, evidence, report)``
    for the beats that land inside the recording, or ``None`` when there is
    nothing to refine (too few beats, or a path outside the recording).

    `A` and `B` are the `features` of the rendered score and of the recording.
    `guide_points` is the DTW path as ``{scoreTime, audioTime}``; `anchors` are
    manual ``{scoreTime, audioTime}`` corrections, which the result honours.
    """
    beats = np.asarray(beats, dtype=np.float64)
    if beats.size < 4 or len(guide_points) < 2:
        return None
    gs = np.array([p["scoreTime"] for p in guide_points])
    ga = np.array([p["audioTime"] for p in guide_points])

    song = _Song(A, B, beats, 60.0 / max(tempo_bpm or 120.0, 1.0), list(anchors))
    if song.heard.sum() < 4:
        return None
    best = _settle(song, _search, gs, ga)
    if not (best and _clear(*best)):
        other = _settle(song, _search_along, *_everywhere(song))
        if other and (best is None or other[0].total > best[0].total):
            best = other
    if best is None:
        return None
    fit, misplaced, rounds = best

    disagree = np.abs(fit.audio - np.interp(fit.beats, gs, ga)) > song.beat_sec / 4
    report = {
        "refineMatch": round(fit.match, 3),
        "refineEvidenceMedian": round(float(np.median(fit.evidence)), 3),
        "refineEvidenceP10": round(float(np.percentile(fit.evidence, 10)), 3),
        "refineElsewhereShare": round(float(misplaced.mean()), 3),
        "refineElsewhereRegions": _spans(fit.beats, misplaced),
        "refineDtwDisagreeShare": round(float(disagree.mean()), 3),
        "refineTempoRatio": round(fit.ratio, 5),
        "refineSearchSec": [round(x, 2) for x in fit.searched],
        "refineBeats": int(fit.beats.size),
        "refineBeatsSilent": int((~fit.heard).sum()),
        "refineBeatsLeftOut": fit.left_out,
        "refineStretches": fit.stretches,
        "refineRounds": rounds,
    }
    return fit.beats, fit.audio, fit.evidence, report


def _settle(song: _Song, search, gs: np.ndarray, ga: np.ndarray):
    """`search` from the guide ``gs -> ga``, then from its own result for as long as that
    matches better. Returns ``(fit, which beats would match better elsewhere, rounds)``."""
    fit = search(song, gs, ga)
    if fit is None:
        return None
    for rounds in range(MAX_ROUNDS + 1):
        gain, shift = _elsewhere(song, fit)
        misplaced = gain > ELSEWHERE_GAIN
        if rounds == MAX_ROUNDS:
            break
        again = search(song, fit.beats, fit.audio + np.where(misplaced, shift, 0))
        if again is None or again.total < fit.total + ROUND_GAIN * fit.of:
            break
        fit = again
    return fit, misplaced, rounds


def _clear(fit: _Fit, misplaced: np.ndarray, _rounds: int) -> bool:
    return (fit.match >= CLEAR_MATCH and misplaced.mean() <= CLEAR_ELSEWHERE
            and not fit.left_out)


def _stretched(ref: np.ndarray, ratio: float) -> np.ndarray:
    """The reference at the recording's tempo, so a window of score covers the
    same music as the window of recording it is compared with."""
    at = np.round(np.arange(int(ref.shape[1] * ratio)) / ratio).astype(int)
    return ref[:, np.clip(at, 0, ref.shape[1] - 1)]


def _search(song: _Song, gs: np.ndarray, ga: np.ndarray) -> _Fit | None:
    """The best path for every beat near the guide ``gs -> ga``."""
    ratio, offset = robust_line(gs, ga)
    centers = song.beats * ratio
    wanted = song.wanted(ratio)

    spread = np.interp(song.beats, gs, ga) - (centers + offset)
    near = [np.percentile(spread, 1), np.percentile(spread, 99),
            *(want - offset for want in wanted.values())]
    lo = max(min(near) - MARGIN_SEC, -MAX_RANGE_SEC)
    hi = min(max(near) + MARGIN_SEC, MAX_RANGE_SEC)
    lags = np.arange(int(np.floor((lo + offset) / DT)), int(np.ceil((hi + offset) / DT)) + 1)
    E = surface(_stretched(song.tab, ratio), song.rec, centers,
                WINDOW_BEATS * song.beat_sec, lags).astype(np.float64)
    return _follow(song, E, lags, ratio, wanted, (float(lo), float(hi)))


def _search_along(song: _Song, gs: np.ndarray, ga: np.ndarray) -> _Fit | None:
    """`_search`, near a guide that jumps around the recording. No line runs near all of
    it, so each beat is only compared near its own place. One that the guide leaves out,
    or that is next to a jump, may belong to either side of that jump."""
    if gs.size < 4:
        return None
    ratio = _pace(gs, ga)
    tab = _stretched(song.tab, ratio)
    centers = song.beats * ratio
    after = np.minimum(np.searchsorted(gs, song.beats), gs.size - 1)
    before = np.maximum(after - 1, 0)
    at = np.round((ga - gs * ratio) / DT).astype(int)
    margin = int(COARSE_MARGIN_SEC / DT)
    sides = [{a, b} if abs(a - b) > margin / 2 else {a} for a, b in zip(at[after], at[before])]
    wanted = song.wanted(ratio)
    for k, want in wanted.items():
        sides[k] = {int(round(want / DT))}
    lags = np.arange(min(map(min, sides)) - margin, max(map(max, sides)) + margin + 1)
    E = np.full((song.beats.size, lags.size), -1.0, np.float32)
    for k in range(song.beats.size):
        for side in sides[k]:
            j = side - margin - lags[0]
            near = slice(j, j + 2 * margin + 1)
            E[k, near] = surface(tab, song.rec, centers[k:k + 1],
                                 WINDOW_BEATS * song.beat_sec, lags[near])[0]
    offset = float(np.median(ga - gs * ratio))
    searched = (float(lags[0] * DT - offset), float(lags[-1] * DT - offset))
    return _follow(song, E, lags, ratio, wanted, searched)


def _held(E: np.ndarray, offsets: np.ndarray, wanted: dict[int, float],
          tolerance: float) -> np.ndarray:
    """`E`, with only the `offsets` that close to the wanted one left for a beat that has
    one."""
    held = E.copy() if wanted else E
    for k, want in wanted.items():
        far = np.abs(offsets - want) > tolerance
        if not far.all():
            held[k, far] = -1e3
    return held


def _follow(song: _Song, E: np.ndarray, lags: np.ndarray, ratio: float,
            wanted: dict[int, float], searched: tuple[float, float]) -> _Fit | None:
    """The best path through `E` that keeps to the manual anchors."""
    centers = song.beats * ratio
    gaps = np.round(np.diff(centers, prepend=centers[0]) / DT)
    held = _held(E, lags * DT, wanted, ANCHOR_TOLERANCE_SEC)
    path = viterbi(held, gaps, STEP_COST, JUMP_COST, needed=wanted)
    rows = np.flatnonzero(path >= 0)
    left_out = len(path) - rows.size
    path = path[rows]
    evidence = E[rows, path]

    # Sub-frame: the peak of a parabola through the chosen lag and its two
    # neighbours.
    q = np.clip(path, 1, E.shape[1] - 2)
    y0, y1, y2 = E[rows, q - 1], E[rows, q], E[rows, q + 1]
    curv = y0 - 2 * y1 + y2
    frac = np.where(np.abs(curv) > 1e-9, 0.5 * (y0 - y2) / np.where(curv == 0, 1, curv), 0)
    audio = centers[rows] + (lags[path] + np.clip(frac, -0.5, 0.5)) * DT

    length = song.rec.shape[1] * DT
    inside = (audio >= 0) & (audio <= length - 0.005)
    # Two beats that share a frame can swap places in the last step.
    keep = inside & (audio > np.maximum.accumulate(np.r_[-1, audio[:-1]]) + 1e-3)
    if keep.sum() < 4:
        return None
    of = int(song.heard.sum())
    room = of * length / max(centers[-1] - centers[0], DT)
    return _Fit(song.beats[rows][keep], audio[keep], evidence[keep], song.heard[rows][keep],
                ratio, left_out, of, room, searched)


def _everywhere(song: _Song) -> tuple[np.ndarray, np.ndarray]:
    """A rough place for every beat that the recording has, out of all of it: ``(beats,
    times)``. The tab keeps its own tempo: a slightly different one hardly shows within
    a window of 8 beats."""
    n = COARSE
    a, b = (f[:, :f.shape[1] // n * n].reshape(len(f), -1, n).mean(axis=2)
            for f in (song.tab, song.rec))
    dt = DT * n
    beats = song.beats
    centers = beats / dt
    w = max(int(WINDOW_BEATS * song.beat_sec / dt), 1)
    starts = np.round(centers).astype(int) - w // 2
    lags = np.arange(-starts[-1] - w, b.shape[1] - starts[0] + 1)

    # What `surface` does, with one transform of the recording for all beats.
    y = np.pad(b, ((0, 0), (w, w)))
    nfft = 1 << int(np.ceil(np.log2(y.shape[1] + w)))
    spectrum = np.fft.rfft(y, nfft)
    energy = np.r_[0, np.cumsum((y ** 2).sum(axis=0))]
    loud = np.sqrt(np.maximum(energy[w:] - energy[:-w], 0))
    E = np.zeros((beats.size, lags.size), np.float32)
    for k, start in enumerate(starts):
        x = np.zeros((a.shape[0], w), np.float32)
        i0, i1 = max(0, start), min(a.shape[1], start + w)
        if i1 > i0:
            x[:, i0 - start:i1 - start] = a[:, i0:i1]
        corr = np.fft.irfft((spectrum * np.conj(np.fft.rfft(x, nfft))).sum(axis=0), nfft)
        at = start + lags + w
        ok = (at >= 0) & (at < loud.size)
        at = at[ok]
        E[k, ok] = corr[at] / (np.sqrt((x ** 2).sum()) * loud[at] + 1e-3 * w)

    gaps = np.round(np.diff(centers, prepend=centers[0]))
    wanted = song.wanted(1.0)
    path = viterbi(_held(E, lags * dt, wanted, dt), gaps, STEP_COST * n, JUMP_COST,
                   needed=wanted)
    rows = np.flatnonzero(path >= 0)
    audio = (centers[rows] + lags[path[rows]]) * dt
    keep = (audio >= 0) & (audio <= song.rec.shape[1] * DT - 0.005)
    keep &= np.diff(audio, prepend=-1.0) > 1e-3
    return beats[rows][keep], audio[keep]


def _pace(gs: np.ndarray, ga: np.ndarray) -> float:
    """The recording's tempo against the tab's along a guide that may jump: its usual
    slope over 32 beats, without the stretches that hold a jump."""
    n = min(32, gs.size // 2)
    slopes = (ga[n:] - ga[:-n]) / (gs[n:] - gs[:-n])
    slopes = slopes[np.abs(slopes - 1) < 0.1]
    return float(np.median(slopes)) if slopes.size >= 3 else 1.0


def _elsewhere(song: _Song, fit: _Fit):
    """For each beat, how much better the music around it matches at the best
    other place within `ELSEWHERE_BEATS`, and how far away that is, seconds."""
    beat = song.beat_sec * fit.ratio / DT
    span = int(np.ceil(ELSEWHERE_BEATS * beat))
    lags = np.arange(-span, span + 1)
    tab = _stretched(song.tab, fit.ratio)
    centers = fit.beats * fit.ratio
    at = np.round((fit.audio - centers) / DT).astype(int)
    rows = np.stack([
        surface(tab, song.rec, centers[k:k + 1], WINDOW_BEATS * song.beat_sec, lags + at[k])[0]
        for k in range(len(centers))
    ]).astype(np.float64)

    n = len(rows)
    w = min(ELSEWHERE_WINDOW_BEATS, n)
    total = np.vstack([np.zeros((1, rows.shape[1])), np.cumsum(rows, axis=0)])
    start = np.clip(np.arange(n) - w // 2, 0, n - w)
    mean = (total[start + w] - total[start]) / w

    own = mean[:, span - 3:span + 4].max(axis=1)
    # Closer than a sixteenth is the same place.
    near = int(beat / 4)
    mean[:, span - near:span + near + 1] = -1
    other = mean.argmax(axis=1)
    return mean[np.arange(n), other] - own, (other - span) * DT


def _spans(beats: np.ndarray, flagged: np.ndarray, min_beats: int = 4,
           bridge: int = 2) -> list[dict]:
    """Score-time spans of flagged beats: at least `min_beats` of them, with
    gaps of up to `bridge` beats closed."""
    out: list[dict] = []
    k, n = 0, len(beats)
    while k < n:
        if not flagged[k]:
            k += 1
            continue
        start = end = k
        gap = 0
        j = k + 1
        while j < n and gap <= bridge:
            if flagged[j]:
                end, gap = j, 0
            else:
                gap += 1
            j += 1
        if flagged[start:end + 1].sum() >= min_beats:
            stop = beats[end + 1] if end + 1 < n else beats[end]
            out.append({"scoreStart": round(float(beats[start]), 2),
                        "scoreEnd": round(float(stop), 2)})
        k = end + 1
    return out

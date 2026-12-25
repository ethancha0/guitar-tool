#!/usr/bin/env python3
"""
Offline score <-> recording alignment with SyncToolbox (MrMsDTW).

    python align/align.py \
        --recording recording.mp3 \
        --midi out/score.mid \
        --bars out/bars.json \
        --out out/sync.json \
        [--soundfont /path/to/GeneralUser.sf2] [--require-soundfont] \
        [--score-duration-sec 203.3] \
        [--feature-rate 50] [--alpha 0.5] [--snap off|bars|beats] \
        [--anchors '[{"scoreTime":82.1,"audioTime":83.7}]']

Pipeline:
    MIDI  -> fluidsynth -> reference WAV
    both  -> librosa @ 22050 Hz mono
    both  -> quantized chroma + DLNCO onset features  (SyncToolbox)
    DTW   -> sync_via_mrmsdtw (or ..._with_anchors) -> monotone warping path
    path  -> clipped to the score end -> resampled {scoreTime, audioTime} points
    beats -> re-decided against the audio (refine.py): one point per beat
    + diagnostics; refuses to emit a misleading map on obvious failure.

The client derives alphaTab FlatSyncPoints from `points` (sampled at bar and
beat positions), so there is exactly one source of truth for the mapping.

## Tuning for fast material

At 170 BPM a sixteenth note is 88 ms, so anything that blurs the timeline by
~100 ms can slide the alignment a whole subdivision.

**Two knobs are set away from the SyncToolbox defaults**, because they are the
ones that survived measurement on real music:

* **Feature rate.** `--fast-profile auto` raises it to 100 Hz (10 ms frames)
  above `FAST_BPM`. Measured on *Monster* (170 BPM, 144 bars, scored against
  real onsets by `evaluate.py`): median residual 5.0 -> 3.9 ms, subdivision
  slips 40 -> 31. Runtime is unchanged, because the pitch filterbank dominates
  extraction and runs at the sample rate either way.
* **`threshold_rec=1e6`** (library default 10000). MrMsDTW shrinks the search
  band around the coarse path until it fits under this many cells. For a whole
  song at 100 Hz, 10000 is so few that the fine pass cannot leave the coarse
  one: 68-99% of path points sat exactly on the coarse 5-frame grid, where
  chance is 4-8%. Checked on nine songs, the median error fell on seven of them
  from 15-136 ms to 4-16 ms, on *Monster* from 31 to 11 ms, and was unchanged on
  the ninth.

  An earlier note here called this setting harmful (3.9 -> 15.4 ms on
  *Monster*). That was `evaluate.py`'s residual, which measures distance to the
  *nearest* onset, so it cannot see a path that is a whole beat or subdivision
  out, and scored such paths as good. Every residual quoted in this docstring
  comes from it, so treat those numbers with that in mind.

Everything else stays at the library defaults, and the reasons are worth
recording because several of them are counter-intuitive:

* **`step_weights=(1.5, 1.5, 2.0)`** is what SyncToolbox's own
  `sync_audio_audio` demo uses, and an earlier revision of this file adopted it.
  It measured neutral on a clean synthetic fixture and worse on real music, with
  either threshold. Do not re-adopt it without re-measuring.
* Shortening the **DLNCO decay** to about one subdivision, and lowering
  **`alpha`** to weight onsets over chroma, both measured neutral-to-harmful.

All remain flags so `sweep.py` can revisit them per song.

**On the reference render.** The `pretty_midi` fallback renders drum tracks as
silence and has no attack transients, so for a percussive arrangement a
soundfont should win by a wide margin. But it is not automatic: on *Monster* —
which has **no drum track**, only sustained pitched instruments — a full GM
soundfont measured *worse* than the sine fallback (median 7.3 vs 3.9 ms, 85 vs
31 slips), because General MIDI sax and brass patches have slow attacks and the
sine render's instantaneous ones localise better. What alignment wants is
attack sharpness, not timbral realism. Check `evaluate.py` both ways per song
rather than assuming.

Writes a JSON document (see align/schema.json). On any hard failure it still
writes JSON with "status":"failed" and a message, and exits non-zero.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import subprocess
import sys
import tempfile
import traceback
from dataclasses import dataclass, field, replace
from pathlib import Path

SR = 22050
#: Bump whenever a change here makes maps measurably better. The app re-aligns
#: songs whose map was made by an older version, once per device, so existing
#: songs pick up the improvement. Keep `ALIGNER_VERSION` in
#: features/player/data/alignerVersion.ts in step (a test checks).
#:   1  original release (threshold_rec 10000)
#:   2  threshold_rec 1e6
#:   3  beat-level refinement (refine.py) and ambiguity-based confidence
#:   4  judged on the finished map's match, not the first pass. The bass register by
#:      itself, recordings in another key, swing, endings that keep their pace, and
#:      recordings with a part cut out
ALIGNER_VERSION = 4
#: The finished map is judged on `refineMatch`, how well the tab and the recording match
#: along it. Under this they aren't the same music, or the map is in the wrong place, and
#: there is no map. Of 234 pairings the 106 right ones scored 0.176 or more, and the 128
#: wrong ones 0.109 or less. The closest were two songs with the same tempo.
MATCH_LIMIT = 0.13
#: Under this the map comes with a warning. None of those pairings fell in between.
SURE_MATCH = 0.16
#: Share of beats that would match better some beats earlier or later
#: (`refineElsewhereShare`). Up to 5% in a right map.
ELSEWHERE_LIMIT = 0.1
#: Over this there is no map either: it lost its way.
LOST_LIMIT = 0.25
#: Where the recording leaves out part of the tab, that part gets this much of the
#: recording, seconds. The player jumps over it (`SyncMap.holds`).
CUT_SEC = 0.005
DEFAULT_FEATURE_RATE = 50  # Hz, SyncToolbox's working rate
#: Feature rate used above FAST_BPM — 10 ms frames instead of 20.
FAST_FEATURE_RATE = 100
#: Tempo above which the fast-song profile kicks in.
FAST_BPM = 140
#: SyncToolbox's DLNCO decay length, in frames.
DEFAULT_DLNCO_DECAY = 10
#: The SyncToolbox library default. Its `sync_audio_audio` demo suggests
#: (1.5, 1.5, 2.0), which measured worse on real material (module docstring).
DEFAULT_STEP_WEIGHTS = (1.0, 1.0, 1.0)
#: Far above the library's 10000, which pins the fine path to the coarse one
#: (module docstring).
DEFAULT_THRESHOLD_REC = 10**6

_ALIGN_DIR = str(Path(__file__).resolve().parent)
if _ALIGN_DIR not in sys.path:
    sys.path.insert(0, _ALIGN_DIR)


@dataclass
class AlignConfig:
    """Everything the DTW stage can be tuned on. One object so `sweep.py` can
    vary a single field and re-use cached features for the rest."""

    feature_rate: int = DEFAULT_FEATURE_RATE
    alpha: float = 0.5
    step_weights: tuple[float, float, float] = DEFAULT_STEP_WEIGHTS
    threshold_rec: int = DEFAULT_THRESHOLD_REC
    #: DLNCO decay length in frames; `None` = SyncToolbox default (10).
    dlnco_decay_frames: int | None = None
    #: Score-axis spacing of the emitted grid, before bar/beat times are unioned in.
    grid_sec: float = 0.25
    snap: str = "off"  # off | bars | beats
    require_soundfont: bool = False

    def as_diagnostics(self) -> dict:
        return {
            "featureRate": self.feature_rate,
            "alpha": round(self.alpha, 3),
            "stepWeights": list(self.step_weights),
            "thresholdRec": self.threshold_rec,
            "dlncoDecayFrames": self.dlnco_decay_frames,
            "gridSec": self.grid_sec,
            "snapMode": self.snap,
        }


def fast_profile(config: AlignConfig, tempo_bpm: float | None, explicit=()) -> AlignConfig:
    """Raise the feature rate on fast songs.

    Only the feature rate is profiled. Lowering `alpha` and shortening the
    DLNCO decay were both measured as neutral-to-harmful (see the module
    docstring), so they stay at the library defaults and are left to `sweep.py`.

    ``explicit`` names fields the user set on the command line; those are never
    overridden.
    """
    if config.dlnco_decay_frames is None:
        config.dlnco_decay_frames = DEFAULT_DLNCO_DECAY
    if not tempo_bpm or tempo_bpm < FAST_BPM:
        return config
    if "feature_rate" not in explicit:
        # 10 ms frames instead of 20. A sixteenth at 170 BPM is 88 ms, which is
        # only 4.4 frames at 50 Hz — not much to place an attack within.
        config.feature_rate = FAST_FEATURE_RATE
    return config


def decay_frames_for(tempo_bpm: float | None, feature_rate: int) -> int:
    """DLNCO decay length ~= one sixteenth note, clamped to a sane range.

    Not used by the default profile — kept because it is the natural axis for
    `sweep.py` to search when revisiting the decay on dense material.
    """
    if not tempo_bpm or tempo_bpm <= 0:
        return DEFAULT_DLNCO_DECAY
    sixteenth_sec = (60.0 / tempo_bpm) / 4.0
    return int(max(3, min(DEFAULT_DLNCO_DECAY, round(sixteenth_sec * feature_rate))))


def subdivision_sec(tempo_bpm: float | None) -> float:
    """Sixteenth-note duration, the yardstick for "how far is one slip"."""
    if not tempo_bpm or tempo_bpm <= 0:
        return 0.125
    return (60.0 / tempo_bpm) / 4.0


@contextlib.contextmanager
def stdout_to_stderr():
    """Keep library chatter off stdout.

    SyncToolbox's pitch filterbanks print a dot per MIDI pitch *regardless of
    their `verbose` flag* (`feature/pitch.py:99`, `feature/pitch_onset.py:118`),
    and they print without a newline. This script's contract with
    `app/api/align/route.ts` is that stdout carries a JSON document, so those
    dots would run into the JSON and make it unparseable.
    """
    saved = sys.stdout
    sys.stdout = sys.stderr
    try:
        yield
    finally:
        sys.stdout = saved


def clock(sec: float) -> str:
    """Seconds as the player shows them: 205 -> 3:25."""
    whole = int(round(sec))
    return f"{whole // 60}:{whole % 60:02d}"


def die(out_path: str, message: str, stage: str = "align") -> None:
    doc = {"status": "failed", "stage": stage, "message": message}
    try:
        with open(out_path, "w") as fh:
            json.dump(doc, fh)
    except OSError:
        pass
    print(json.dumps(doc))
    sys.exit(1)


# --- reference render --------------------------------------------------------


def render_midi_to_wav(
    midi_path: str,
    soundfont: str | None,
    out_wav: str,
    require_soundfont: bool = False,
) -> str:
    """MIDI -> WAV. Prefer fluidsynth; fall back to pretty_midi sine render.

    Returns ``referenceRender``: ``"soundfont"`` or ``"sine-fallback"``.

    The fallback is much worse than it looks, which is why
    ``require_soundfont`` exists: `PrettyMIDI.synthesize` returns **silence for
    drum tracks** and pure sines with no attack transient for everything else.
    That deletes the percussive backbone DLNCO onset features depend on, and
    leaves DTW matching a smooth drumless render against a full band mix.
    """
    sf = soundfont or os.environ.get("ALIGN_SOUNDFONT")
    if sf and os.path.exists(sf):
        # fluidsynth CLI keeps this dependency-light and deterministic.
        # -R 0 / -C 0 disable reverb and chorus: both smear exactly the
        # transients the onset features need to localise.
        cmd = [
            "fluidsynth", "-ni", "-F", out_wav, "-r", str(SR), "-g", "1.0",
            "-R", "0", "-C", "0",
            sf, midi_path,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0 and os.path.exists(out_wav) and os.path.getsize(out_wav) > 1000:
            return "soundfont"
        if require_soundfont:
            raise RuntimeError(
                f"fluidsynth failed to render the reference ({proc.stderr.strip()[:300]}). "
                "Is fluid-synth installed and ALIGN_SOUNDFONT a valid .sf2?"
            )
        # fall through to the pure-python renderer
    elif require_soundfont:
        raise RuntimeError(
            "--require-soundfont was set but no soundfont is configured. "
            "Install fluidsynth and point ALIGN_SOUNDFONT (or --soundfont) at a "
            "General MIDI .sf2. See align/README.md."
        )

    try:
        import numpy as np
        import pretty_midi
        import soundfile as sf_lib

        pm = pretty_midi.PrettyMIDI(midi_path)
        audio = pm.synthesize(fs=SR)  # sine-ish; drums are silent
        if audio.size == 0:
            raise RuntimeError("empty synthesis")
        peak = float(np.max(np.abs(audio))) or 1.0
        sf_lib.write(out_wav, (audio / peak * 0.9).astype("float32"), SR)
        return "sine-fallback"
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(
            f"could not render reference audio (fluidsynth + pretty_midi both failed): {exc}"
        ) from exc


def load_audio(path: str):
    import librosa

    audio, _ = librosa.load(path, sr=SR, mono=True)
    return audio


def midi_onset_times(midi_path: str) -> list[float]:
    """Note-on times from the reference MIDI, seconds. Used to decide which
    grid points actually have a notated attack to snap onto."""
    try:
        import pretty_midi

        pm = pretty_midi.PrettyMIDI(midi_path)
        return sorted(n.start for inst in pm.instruments for n in inst.notes)
    except Exception:  # noqa: BLE001
        return []


# --- features ----------------------------------------------------------------


@dataclass
class Features:
    chroma: object
    dlnco: object
    tuning: float = 0.0
    #: Cached raw pitch-onset peaks; DLNCO can be recomputed from these with a
    #: different decay without re-running the (expensive) filterbank.
    peaks: object = field(default=None, repr=False)


def estimate_tuning_offset(audio) -> float:
    from synctoolbox.feature.utils import estimate_tuning

    return estimate_tuning(audio, SR)


def extract_chroma(audio, tuning_offset: float, feature_rate: int):
    """Quantized chroma at ``feature_rate``.

    MrMsDTW does its own multi-scale (CENS-like) downsampling internally, so it
    wants *quantized* chroma at the full feature rate — not pre-computed CENS.
    """
    from synctoolbox.feature.chroma import pitch_to_chroma, quantize_chroma
    from synctoolbox.feature.pitch import audio_to_pitch_features

    with stdout_to_stderr():
        f_pitch = audio_to_pitch_features(
            f_audio=audio, Fs=SR, tuning_offset=tuning_offset,
            feature_rate=feature_rate, verbose=False,
        )
    return quantize_chroma(f_chroma=pitch_to_chroma(f_pitch=f_pitch))


def extract_peaks(audio, tuning_offset: float):
    """Raw pitch-onset peaks (times in ms). Independent of feature rate and of
    the DLNCO decay, so a sweep extracts them once per signal."""
    from synctoolbox.feature.pitch_onset import audio_to_pitch_onset_features

    with stdout_to_stderr():
        return audio_to_pitch_onset_features(
            f_audio=audio, Fs=SR, tuning_offset=tuning_offset, verbose=False,
        )


def peaks_to_dlnco(peaks, feature_rate: int, length: int, decay_frames: int | None):
    """DLNCO onset features. ``decay_frames`` shortens SyncToolbox's decay tail.

    The library default is 10 frames — 200 ms at 50 Hz, which is more than two
    sixteenth notes at 170 BPM, so adjacent onsets merge into one ridge and the
    feature can no longer say *which* subdivision an attack belongs to.

    Both feature streams must share the frame count of the chroma or DLNCO's
    time index overruns the buffer.
    """
    import numpy as np
    from synctoolbox.feature.dlnco import pitch_onset_features_to_DLNCO

    kwargs = {}
    if decay_frames:
        kwargs["DLNCO_filtercoef"] = np.sqrt(1 / np.arange(1, int(decay_frames) + 1))
    return pitch_onset_features_to_DLNCO(
        f_peaks=peaks, feature_rate=feature_rate,
        feature_sequence_length=length, visualize=False, **kwargs,
    )


def extract_features(audio, config: AlignConfig, tuning_offset: float | None = None) -> Features:
    tuning = estimate_tuning_offset(audio) if tuning_offset is None else tuning_offset
    chroma = extract_chroma(audio, tuning, config.feature_rate)
    peaks = extract_peaks(audio, tuning)
    dlnco = peaks_to_dlnco(
        peaks, config.feature_rate, chroma.shape[1], config.dlnco_decay_frames
    )
    return Features(chroma=chroma, dlnco=dlnco, tuning=tuning, peaks=peaks)


# --- key ---------------------------------------------------------------------


def key_shift(ref: Features, rec: Features, feature_rate: int) -> int:
    """How many semitones the recording is above the tab, -6 to 5."""
    from synctoolbox.dtw.utils import compute_optimal_chroma_shift
    from synctoolbox.feature.chroma import quantized_chroma_to_CENS

    # One smoothed frame per second is plenty: a key is a matter of minutes.
    coarse = [
        quantized_chroma_to_CENS(f.chroma, 4 * feature_rate + 1, feature_rate, feature_rate)[0]
        for f in (ref, rec)
    ]
    down = int(compute_optimal_chroma_shift(*coarse))
    return (-down + 6) % 12 - 6


def transpose(feats: Features, semitones: int) -> Features:
    """The DTW features of the same music, `semitones` higher."""
    import numpy as np

    return replace(
        feats,
        chroma=np.roll(feats.chroma, semitones, axis=0),
        dlnco=np.roll(feats.dlnco, semitones, axis=0),
    )


# --- DTW ---------------------------------------------------------------------


def run_dtw(ref: Features, rec: Features, config: AlignConfig, anchor_pairs=None):
    """MrMsDTW over the two feature streams. Returns ``(warping_path, method)``."""
    import numpy as np
    from synctoolbox.dtw.mrmsdtw import (
        sync_via_mrmsdtw,
        sync_via_mrmsdtw_with_anchors,
    )

    common = dict(
        f_chroma1=ref.chroma,
        f_onset1=ref.dlnco,
        f_chroma2=rec.chroma,
        f_onset2=rec.dlnco,
        input_feature_rate=config.feature_rate,
        step_weights=np.array(config.step_weights, dtype=np.float64),
        threshold_rec=config.threshold_rec,
        alpha=config.alpha,
        verbose=False,
    )
    if anchor_pairs:
        # Region-wise refinement: each interval between consecutive trusted
        # anchors is solved independently, so a bad chorus or a transcription
        # error cannot drag the rest of the song with it.
        return sync_via_mrmsdtw_with_anchors(**common, anchor_pairs=anchor_pairs), "dtw:mrmsdtw+anchors"
    return sync_via_mrmsdtw(**common), "dtw:mrmsdtw"


# --- path -> points ----------------------------------------------------------


def build_points(wp, feature_rate: int, bars_doc=None, grid_sec: float = 0.25):
    """Warping path (2 x N feature frames) -> monotone {scoreTime, audioTime}.

    The grid is the union of a fine fixed ruler and every bar downbeat and beat
    from `bars.json`. Both halves matter:

    * The bar/beat vertices are exactly where the client resamples the curve
      when it builds alphaTab sync points, so the curve alphaTab follows
      reproduces the DTW path there instead of chording across it.
    * The fine ruler keeps sub-beat detail for the scoring clock, and stops a
      single bad vertex from tilting a whole bar.

    Collapsing onto bar downbeats alone (~1.4 s apart at 170 BPM) threw away
    most of the path's own 20 ms resolution.
    """
    import numpy as np
    from synctoolbox.dtw.utils import make_path_strictly_monotonic

    wp = make_path_strictly_monotonic(wp)
    t_score = wp[0] / feature_rate
    t_audio = wp[1] / feature_rate

    grid: list[float] = []
    if grid_sec > 0:
        grid.extend(np.arange(t_score[0], t_score[-1], grid_sec).tolist())
    grid.append(float(t_score[0]))
    grid.append(float(t_score[-1]))

    if bars_doc:
        for b in bars_doc.get("bars") or []:
            grid.append(float(b.get("startSec", b.get("scoreTime", 0))))
        for t in bars_doc.get("beats") or []:
            grid.append(float(t))
        end = bars_doc.get("endSec")
        if end is not None:
            grid.append(float(end))

    lo, hi = float(t_score[0]), float(t_score[-1])
    ordered = sorted(t for t in grid if lo - 1e-9 <= t <= hi + 1e-9)
    deduped: list[float] = []
    for t in ordered:
        if not deduped or t > deduped[-1] + 1e-3:
            deduped.append(t)
    if len(deduped) < 2:
        return [], t_score, t_audio

    grid_arr = np.array(deduped)
    audio_on_grid = np.interp(grid_arr, t_score, t_audio)

    # Force strict monotonicity after interpolation.
    for i in range(1, len(audio_on_grid)):
        if audio_on_grid[i] <= audio_on_grid[i - 1]:
            audio_on_grid[i] = audio_on_grid[i - 1] + 1e-3

    points = [
        {"scoreTime": round(float(s), 4), "audioTime": round(float(a), 4)}
        for s, a in zip(grid_arr, audio_on_grid)
    ]
    return points, t_score, t_audio


def _median_slope(points) -> float:
    """Typical audio-per-score slope, robust to a few pathological segments."""
    slopes = []
    for a, b in zip(points, points[1:]):
        dx = b["scoreTime"] - a["scoreTime"]
        if dx > 1e-9:
            slopes.append((b["audioTime"] - a["audioTime"]) / dx)
    if not slopes:
        return 1.0
    slopes.sort()
    return slopes[len(slopes) // 2]


def clip_to_score_end(points, score_end: float, rec_len: float, max_slope_factor: float = 3.0):
    """Trim the path to the score end, repairing DTW end-effects.

    Two things go wrong at the tail:

    * The reference render outlasts the score (release tails), so the path
      continues past the last bar.
    * The final frames often go near-vertical — the decay tail matching the
      recording's outro — so audio races ahead while the score barely moves.
      Extrapolating on that slope throws the terminal point seconds past the end
      of the recording, and the audio then finishes before the cursor does.

    So: drop the degenerate tail, extrapolate on the *median* slope, and never
    emit a point at or beyond the recording duration. A recording that stops before
    the tab does ends the map there, at the song's own pace: squeezing the rest of the
    tab into what is left made the last beats rush.
    """
    kept = [p for p in points if p["scoreTime"] <= score_end + 1e-6]
    if len(kept) < 2:
        return kept

    median = _median_slope(kept)

    # Drop trailing points whose slope is far outside the song's tempo ratio.
    while len(kept) > 2:
        dx = kept[-1]["scoreTime"] - kept[-2]["scoreTime"]
        if dx <= 1e-9:
            break
        slope = (kept[-1]["audioTime"] - kept[-2]["audioTime"]) / dx
        if slope <= median * max_slope_factor:
            break
        kept.pop()

    # The player folds what is left of the tab into the last few milliseconds.
    audio_max = rec_len - 0.010
    kept = [p for p in kept if p["audioTime"] <= audio_max]
    if len(kept) < 2:
        return kept

    last = kept[-1]
    end = min(score_end, last["scoreTime"] + (audio_max - last["audioTime"]) / median)
    if end > last["scoreTime"] + 1e-3:
        terminal = last["audioTime"] + (end - last["scoreTime"]) * median
        kept.append({"scoreTime": round(end, 4), "audioTime": round(terminal, 4)})
    return kept


# --- diagnostics -------------------------------------------------------------


def diagnose(points, method: str = "dtw:mrmsdtw") -> dict:
    """Shape statistics for the emitted curve.

    Computed on a **1 s resampling** of the curve rather than on the emitted
    points. `pathStability` counts segments whose local slope sits near the
    median, so it is sensitive to grid spacing: on the 0.25 s grid the same
    curve would score far worse than on the old 1 s grid purely because short
    segments amplify slope noise, and the `< 0.6` / `< 0.35` status gates below
    would start firing on healthy alignments. Resampling first keeps the
    numbers comparable across grid settings.
    """
    import numpy as np

    dense_s = np.array([p["scoreTime"] for p in points])
    dense_a = np.array([p["audioTime"] for p in points])
    if dense_s.size < 2:
        return {"method": method}

    step = 1.0
    grid = np.arange(dense_s[0], dense_s[-1], step)
    grid = np.append(grid, dense_s[-1])
    s = grid
    a = np.interp(grid, dense_s, dense_a)

    # Global linear fit (offset + single tempo ratio) -> residuals show the
    # nonlinearity a single-offset method would miss.
    A = np.vstack([s, np.ones_like(s)]).T
    slope, intercept = np.linalg.lstsq(A, a, rcond=None)[0]
    residual = a - (slope * s + intercept)
    # Local slopes.
    ds = np.diff(s)
    local = np.diff(a) / np.where(ds == 0, 1e-9, ds)
    med = float(np.median(local)) if local.size else 1.0
    stability = float(np.mean(np.abs(local - med) < 0.15)) if local.size else 0.0

    return {
        "method": method,
        "globalTempoRatio": round(float(slope), 5),
        "globalOffsetSec": round(float(intercept), 4),
        "residualRmsMs": round(float(np.sqrt(np.mean(residual ** 2)) * 1000), 1),
        "residualMaxMs": round(float(np.max(np.abs(residual)) * 1000), 1),
        "pathStability": round(stability, 3),
        "pathCoverageScoreSec": round(float(dense_s[-1] - dense_s[0]), 2),
    }


def unreliable(diag: dict) -> bool:
    """The path is too unstable to publish (different songs, or arrangements
    that differ a lot)."""
    return diag.get("pathStability", 0) < 0.35 or diag.get("residualRmsMs", 0) > 900


def parse_anchors(raw: str | None, ref_len: float, rec_len: float):
    """JSON anchors -> SyncToolbox `anchor_pairs` [(ref_sec, rec_sec), ...].

    SyncToolbox requires anchors strictly inside both signals and monotonically
    increasing; (0,0) and (len1,len2) are rejected by the library itself, so they
    are filtered here.
    """
    if not raw:
        return []
    try:
        items = json.loads(raw)
    except json.JSONDecodeError:
        return []
    pairs = []
    for a in items:
        try:
            s = float(a["scoreTime"])
            r = float(a["audioTime"])
        except (KeyError, TypeError, ValueError):
            continue
        if 0.05 < s < ref_len - 0.05 and 0.05 < r < rec_len - 0.05:
            pairs.append((s, r))
    pairs.sort()
    # strictly increasing on both axes
    out = []
    for p in pairs:
        if not out or (p[0] > out[-1][0] + 1e-3 and p[1] > out[-1][1] + 1e-3):
            out.append(p)
    return out


# --- orchestration -----------------------------------------------------------


def apply_refine(points, method, ref_audio, rec_audio, bars_doc, tempo, anchor_pairs,
                 score_end, rec_len, feats=None, semitones=0):
    """Re-decide every beat against the audio (refine.py). Returns
    ``(points, method, report)``; the DTW points unchanged when there is
    nothing to refine."""
    from refine import features, refine, transposed

    beats = bars_doc.get("beats") or []
    anchors = [{"scoreTime": float(s), "audioTime": float(a)} for s, a in (anchor_pairs or [])]
    ref_feats, rec_feats = feats if feats else (features(ref_audio), features(rec_audio))
    result = refine(transposed(ref_feats, semitones), rec_feats, beats, tempo or 120.0,
                    points, anchors)
    if result is None:
        return points, method, {"refineSkipped": "too few beats inside the recording"}
    beat_s, beat_a, _evidence, report = result
    refined = [{"scoreTime": round(float(s), 4), "audioTime": round(float(a), 4)}
               for s, a in zip(beat_s, beat_a)]
    refined = with_cuts(refined, 60 / (tempo or 120.0), report["refineTempoRatio"])
    refined = with_anchors(refined, anchors)
    if score_end:
        refined = clip_to_score_end(refined, score_end, rec_len)
    if len(refined) < 2:
        return points, method, {"refineSkipped": "refinement left < 2 points"}
    return refined, method + "+refine", report


def with_cuts(points: list[dict], beat_sec: float, ratio: float) -> list[dict]:
    """`points`, one per beat, with one more right before each place where the recording
    leaves out part of the tab, so that the tab keeps its pace up to there. Without it,
    all that the recording leaves out would rush by between two beats."""
    out = points[:1]
    for p in points[1:]:
        tab = p["scoreTime"] - out[-1]["scoreTime"]
        played = (p["audioTime"] - out[-1]["audioTime"]) / ratio
        if tab > 1.5 * beat_sec and tab - played > beat_sec / 2:
            # The first beat left out can land on the one that takes its place.
            if played < beat_sec / 2 and len(out) > 1:
                out.pop()
            last = out[-1]
            cut = p["audioTime"] - CUT_SEC
            if cut > last["audioTime"] + CUT_SEC:
                out.append({
                    "scoreTime": round(last["scoreTime"] + (cut - last["audioTime"]) / ratio, 4),
                    "audioTime": round(cut, 4),
                })
        out.append(p)
    return out


def with_anchors(points: list[dict], anchors: list[dict]) -> list[dict]:
    """`points` with each manual anchor added as a point of its own, so the
    curve passes exactly through it. Anchors win: a point that would leave the
    curve non-increasing next to one is dropped."""
    if not anchors:
        return points
    tagged = [(p["scoreTime"], p["audioTime"], False) for p in points]
    tagged += [(round(a["scoreTime"], 4), round(a["audioTime"], 4), True) for a in anchors]
    tagged.sort(key=lambda x: (x[0], not x[2]))
    anchor_at = [(s, a) for s, a, is_anchor in tagged if is_anchor]
    out: list[tuple[float, float, bool]] = []
    for s, a, is_anchor in tagged:
        if is_anchor:
            while out and not out[-1][2] and (out[-1][0] >= s - 1e-4 or out[-1][1] >= a - 1e-4):
                out.pop()
            if out and (out[-1][0] >= s - 1e-4 or out[-1][1] >= a - 1e-4):
                continue  # two anchors that disagree on order: keep the first
            out.append((s, a, True))
            continue
        if out and (s <= out[-1][0] + 1e-4 or a <= out[-1][1] + 1e-4):
            continue
        nxt = next(((ns, na) for ns, na in anchor_at if ns > s), None)
        if nxt and a >= nxt[1] - 1e-4:
            continue
        out.append((s, a, False))
    return [{"scoreTime": s, "audioTime": a} for s, a, _ in out]


def apply_snap(points, rec_audio, bars_doc, midi_path: str, config: AlignConfig, tempo: float | None):
    """Run the onset snapper according to ``config.snap``. Returns (points, stats)."""
    from snap import snap_points_to_onsets

    if config.snap == "off":
        return points, {"snapMode": "off"}

    candidates: list[float] = [
        float(b.get("startSec", 0)) for b in (bars_doc.get("bars") or [])
    ]
    if config.snap == "beats":
        candidates.extend(float(t) for t in (bars_doc.get("beats") or []))
    score_onsets = midi_onset_times(midi_path)
    if not score_onsets:
        return points, {"snapMode": config.snap, "snapSkipped": "no MIDI note onsets"}

    # Never search more than a fraction of a subdivision: a window that spans a
    # whole sixteenth is how the previous version snapped to the wrong note.
    window = min(0.08, 0.4 * subdivision_sec(tempo))
    snapped, stats = snap_points_to_onsets(
        points,
        rec_audio,
        SR,
        candidate_score_times=candidates,
        score_onset_times=score_onsets,
        window_sec=window,
    )
    stats["snapMode"] = config.snap
    stats["snapWindowMs"] = round(window * 1000, 1)
    return snapped, stats


def apply_swing(points, ref_audio, rec_audio, bars_doc, midi_path: str):
    """Move the sixteenths that the band plays late (swing.py). Returns
    ``(points, report)``."""
    import numpy as np

    from swing import bend, measure

    s = np.array([p["scoreTime"] for p in points])
    a = np.array([p["audioTime"] for p in points])
    beats = np.array(bars_doc.get("beats") or [], float)
    beats = beats[(beats >= s[0]) & (beats <= s[-1])]
    # Without the ones that the recording leaves out (`with_cuts`).
    to = np.clip(np.searchsorted(s, beats), 1, s.size - 1)
    cut = (np.diff(a)[to - 1] < 2 * CUT_SEC) & (beats < s[to] - 1e-3)
    beats = beats[~cut]
    onsets = midi_onset_times(midi_path)
    late, report = measure(ref_audio, rec_audio, SR, beats, np.interp(beats, s, a), onsets)
    return bend(points, beats, onsets, late), report


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--recording", required=True)
    ap.add_argument("--midi", required=True)
    ap.add_argument("--bars", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--soundfont", default=None)
    ap.add_argument(
        "--require-soundfont",
        action="store_true",
        help=(
            "Fail instead of falling back to the pretty_midi sine renderer. That "
            "fallback renders drum tracks as silence and has no attack "
            "transients, which costs a lot of accuracy on fast material."
        ),
    )
    ap.add_argument("--score-duration-sec", type=float, default=None)
    ap.add_argument("--feature-rate", type=int, default=None,
                    help="DTW feature rate in Hz (50 = 20 ms frames, 100 = 10 ms). "
                         f"Default {DEFAULT_FEATURE_RATE}, raised to {FAST_FEATURE_RATE} "
                         f"above {FAST_BPM} BPM by --fast-profile auto.")
    ap.add_argument("--alpha", type=float, default=0.5,
                    help="Chroma weight in the finest-level cost; 1-alpha goes to DLNCO onsets.")
    ap.add_argument("--step-weights", default=",".join(str(w) for w in DEFAULT_STEP_WEIGHTS),
                    help="Comma-separated DTW step weights for [1,0], [0,1], [1,1].")
    ap.add_argument("--threshold-rec", type=int, default=DEFAULT_THRESHOLD_REC)
    ap.add_argument("--dlnco-decay-frames", type=int, default=None,
                    help="DLNCO decay length in frames; default is derived from the score tempo.")
    ap.add_argument("--grid-sec", type=float, default=0.25,
                    help="Score-axis spacing of the emitted grid; bar and beat times are added on top.")
    ap.add_argument("--snap", choices=("off", "bars", "beats"), default="off",
                    help="Onset de-jittering of notated bar/beat positions. Off by default until measured.")
    ap.add_argument("--refine", choices=("on", "off"), default="on",
                    help="Re-decide each beat against the audio after DTW (refine.py).")
    ap.add_argument("--swing", choices=("on", "off"), default="on",
                    help="Move sixteenths that the band plays late (swing.py).")
    ap.add_argument("--fast-profile", choices=("auto", "off"), default="auto",
                    help="Derive fast-song defaults from the score tempo.")
    ap.add_argument(
        "--anchors",
        default=None,
        help=(
            'JSON list of trusted manual anchors, e.g. \'[{"scoreTime":82.14,'
            '"audioTime":83.72}]\'. When given, MrMsDTW solves each region '
            "*between* consecutive anchors instead of the whole song globally."
        ),
    )
    args = ap.parse_args()

    try:
        step_weights = tuple(float(w) for w in args.step_weights.split(","))
        if len(step_weights) != 3:
            raise ValueError("expected 3 comma-separated values")
    except ValueError as exc:
        die(args.out, f"bad --step-weights: {exc}", "args")

    config = AlignConfig(
        feature_rate=args.feature_rate or DEFAULT_FEATURE_RATE,
        alpha=args.alpha,
        step_weights=step_weights,
        threshold_rec=args.threshold_rec,
        dlnco_decay_frames=args.dlnco_decay_frames,
        grid_sec=args.grid_sec,
        snap=args.snap,
        require_soundfont=args.require_soundfont,
    )

    try:
        import librosa  # noqa: F401
        import numpy as np  # noqa: F401
        import synctoolbox  # noqa: F401
    except Exception as exc:  # noqa: BLE001
        die(args.out, f"missing python deps: {exc}. See align/README.md", "import")

    try:
        with open(args.bars) as fh:
            bars_doc = json.load(fh)
    except Exception as exc:  # noqa: BLE001
        die(args.out, f"could not read bars.json: {exc}", "bars")

    tempo = bars_doc.get("tempo")
    explicit = {"feature_rate"} if args.feature_rate is not None else set()
    if args.fast_profile == "auto":
        config = fast_profile(config, tempo, explicit)
    elif config.dlnco_decay_frames is None:
        config.dlnco_decay_frames = DEFAULT_DLNCO_DECAY

    with tempfile.TemporaryDirectory() as tmp:
        ref_wav = os.path.join(tmp, "ref.wav")
        reference_render = "unknown"
        try:
            reference_render = render_midi_to_wav(
                args.midi, args.soundfont, ref_wav, config.require_soundfont
            )
        except Exception as exc:  # noqa: BLE001
            die(args.out, str(exc), "render")

        try:
            ref_audio = load_audio(ref_wav)
            rec_audio = load_audio(args.recording)
        except Exception as exc:  # noqa: BLE001
            die(args.out, f"could not decode audio: {exc}", "decode")

        if ref_audio.size < SR or rec_audio.size < SR:
            die(args.out, "reference or recording shorter than 1 s", "decode")

        # The four feature passes are independent and spend most of their time
        # in numpy/scipy code that releases the GIL, so threads run them side
        # by side: about 30 s -> 16 s for a 4-minute song on 4+ cores.
        from concurrent.futures import ThreadPoolExecutor

        refine_feats = None
        try:
            with ThreadPoolExecutor(max_workers=4) as pool:
                ref_job = pool.submit(extract_features, ref_audio, config)
                rec_job = pool.submit(extract_features, rec_audio, config)
                refine_jobs = None
                if args.refine == "on":
                    from refine import features as refine_features

                    refine_jobs = (
                        pool.submit(refine_features, ref_audio),
                        pool.submit(refine_features, rec_audio),
                    )
                ref_feats = ref_job.result()
                rec_feats = rec_job.result()
                if refine_jobs:
                    try:
                        refine_feats = tuple(job.result() for job in refine_jobs)
                    except Exception:  # noqa: BLE001
                        refine_feats = None  # refinement retries, or reports why
            # A recording in another key matches the tab moved by that many
            # semitones. Both are tried, because this is only a guess.
            keys = [0]
            if args.refine == "on":
                keys.append(key_shift(ref_feats, rec_feats, config.feature_rate))
        except Exception as exc:  # noqa: BLE001
            die(args.out, f"feature extraction failed: {exc}\n{traceback.format_exc()}", "features")

        ref_len = ref_audio.size / SR
        rec_len = rec_audio.size / SR
        anchor_pairs = parse_anchors(args.anchors, ref_len, rec_len)

        score_end = args.score_duration_sec or bars_doc.get("endSec")

        def solve(semitones: int):
            """Both passes, with the tab moved by `semitones`. Returns ``(points,
            method, first pass usable?, second pass's report)``."""
            wp, method = run_dtw(
                transpose(ref_feats, semitones), rec_feats, config, anchor_pairs
            )
            points, _t_score, _t_audio = build_points(
                wp, config.feature_rate, bars_doc, config.grid_sec
            )
            # The DTW path lives in *rendered reference* time, which runs past the
            # score end by the synth's release tail, and its final frames are often a
            # degenerate near-vertical run. Repair both, and keep every point inside
            # the recording.
            if score_end:
                points = clip_to_score_end(points, float(score_end), rec_len)
            if len(points) < 2:
                raise ValueError("no alignment points inside the score range")
            usable = not unreliable(diagnose(points, method))

            report: dict = {}
            if args.refine == "on":
                try:
                    points, method, report = apply_refine(
                        points, method, ref_audio, rec_audio, bars_doc, tempo, anchor_pairs,
                        float(score_end) if score_end else None, rec_len, refine_feats,
                        semitones,
                    )
                except Exception as exc:  # noqa: BLE001
                    # The DTW map may still be good; keep it rather than fail the run.
                    report = {"refineSkipped": f"refinement failed: {exc}"}
            return points, method, usable, report

        solved = []
        for semitones in dict.fromkeys(keys):
            try:
                solved.append((semitones, *solve(semitones)))
            except Exception as exc:  # noqa: BLE001
                error = f"MrMsDTW failed: {exc}"
        if not solved:
            die(args.out, error, "dtw")
        semitones, points, method, usable, refine_report = max(
            solved, key=lambda s: s[-1].get("refineMatch", -1)
        )

        points, snap_stats = apply_snap(points, rec_audio, bars_doc, args.midi, config, tempo)

        diag = diagnose(points, method)
        misplaced = refine_report.pop("refineElsewhereRegions", [])
        # A good match overall can hide a stretch between two jumps that is in the wrong
        # place, so each has to be sure by itself.
        stretches = refine_report.pop("refineStretches", [])
        weak = [s for s in stretches if s["match"] < SURE_MATCH] if len(stretches) > 1 else []
        diag.update(refine_report)
        diag["recordingSemitones"] = semitones
        diag["referenceRender"] = reference_render
        diag.update(config.as_diagnostics())
        diag.update(snap_stats)

        # Judge the finished map, not the first pass: the second one repairs most of
        # what goes wrong there, and its match tells a wrong song from a bad start.
        match = diag.get("refineMatch")
        elsewhere = diag.get("refineElsewhereShare", 0)
        if match is None:
            refused = not usable or unreliable(diag)
        else:
            refused = match < MATCH_LIMIT or elsewhere > LOST_LIMIT

        # Swing is measured around the beats, so only a map that puts them in the right
        # place can show it.
        if args.swing == "on" and match is not None and not refused:
            try:
                points, swing_report = apply_swing(
                    points, ref_audio, rec_audio, bars_doc, args.midi
                )
            except Exception as exc:  # noqa: BLE001
                swing_report = {"swingSkipped": str(exc)}
            diag.update(swing_report)

        status = "ok"
        message = f"{len(points)} points; RMS {diag['residualRmsMs']} ms from linear fit."
        # Obvious-failure guards: refuse to emit a misleading map.
        if refused:
            status = "failed"
            # Shown in the player as it is.
            message = (
                f"The tab ({clock(score_end or ref_len)}) and the recording "
                f"({clock(rec_len)}) don't match. They may be different versions."
            )
        elif elsewhere > ELSEWHERE_LIMIT:
            status = "low-confidence"
            diag["suspectRegions"] = [
                dict(r, reason="matches better some beats away") for r in misplaced
            ]
            message = f"Aligned, but {elsewhere:.0%} of beats would match better some beats away."
        elif weak:
            status = "low-confidence"
            diag["suspectRegions"] = [
                {"scoreStart": s["scoreStart"], "scoreEnd": s["scoreEnd"],
                 "reason": f"matches weakly ({s['match']})"}
                for s in weak
            ]
            message = "Aligned, but part of the tab matches the recording only weakly."
        elif match is None or match < SURE_MATCH:
            status = "low-confidence"
            found = "wasn't checked" if match is None else f"is weak ({match})"
            message = f"Aligned, but the match between the tab and the recording {found}."
        elif reference_render == "sine-fallback":
            status = "low-confidence"
            message = (
                f"Aligned with sine-fallback reference (no soundfont; drums are "
                f"silent and there are no attack transients). Set ALIGN_SOUNDFONT "
                f"for better accuracy. {message}"
            )

        doc = {
            "status": status,
            "method": method,
            "message": message,
            # The app doesn't offer to try again: the answer would be the same.
            **({"reason": "mismatch"} if status == "failed" else {}),
            "alignerVersion": ALIGNER_VERSION,
            "featureRate": config.feature_rate,
            "anchorCount": len(anchor_pairs),
            "referenceDurationSec": round(ref_len, 3),
            "recordingDurationSec": round(rec_len, 3),
            "scoreDurationSec": score_end,
            # `points` is the single source of truth. The client derives alphaTab
            # FlatSyncPoints from it (sampled at bar/beat positions) so the curve
            # the cursor follows is provably the one scoring uses.
            "points": points if status != "failed" else [],
            "diagnostics": diag,
        }
        with open(args.out, "w") as fh:
            json.dump(doc, fh)
        print(json.dumps({k: doc[k] for k in ("status", "method", "message")}))
        sys.exit(0 if status != "failed" else 2)


if __name__ == "__main__":
    main()

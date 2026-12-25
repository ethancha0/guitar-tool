"use client";

/**
 * A small Web Audio synth that plays the notes of ONE score track in sync with
 * the original recording.
 *
 * Why not alphaTab's synthesizer? In `PlayerMode.EnabledExternalMedia` — which is
 * what keeps the cursor locked to the mp3 — alphaTab installs
 * `BackingTrackAudioSynthesizer`, whose synthesis methods are all no-ops. alphaTab
 * 1.8.4 has no mode that renders instruments *and* plays a backing track, so the
 * reference tone has to come from outside it.
 *
 * Note positions are score times, mapped through the same `SyncMap` the cursor
 * uses, then scheduled against `AudioContext.currentTime`. Where the recording is
 * on that clock comes from an `AudioClock`, as it does for scoring and the
 * metronome: the position read as playback starts runs 25-88 ms ahead of the
 * sound, so the clock measures it again a moment later and the synth moves with it.
 */

import { AudioClock, projectMediaTime, type Anchor } from "./audioClock";
import type { SyncMap } from "./syncMap";
import { getAudioContext, unlockAudio } from "./audioEngine";
import { BassVoices } from "./bassVoices";
import { sampleLick, strokeFor, type SettledSound, type Struck, type SynthTone } from "./synthTone";

export interface SynthNote {
  /** Onset on the score timeline, seconds. */
  scoreTime: number;
  /** Note length on the score timeline, seconds. */
  scoreDuration: number;
  /** MIDI pitch. */
  midi: number;
  /** 0..1 */
  velocity: number;
  /** Tab string, 1 = lowest-pitched (alphaTab's convention). Absent if unfretted. */
  string?: number;
  /** Fret number for `string`. */
  fret?: number;
  /** A muted (x) note: a percussive thud whose `midi` is not really heard. */
  dead?: boolean;
  /** Marked palm mute: short and dark. */
  palmMute?: boolean;
  /**
   * Where the note sits in the score model: bar (master bar index), voice and
   * beat index within that bar. With `string` this identifies the rendered
   * note, so overlays can find it again after a re-render. Repeated bars share
   * one position.
   */
  pos?: { bar: number; voice: number; beat: number };
  /** Where the note sits in the written bar, for the practice coach. */
  meta: NoteMeta;
  /**
   * How the note is reached, when not a plain pluck: from the note before
   * without a new pluck (hammer, pull, slide), or slapped / popped. Read by the
   * voice coach in tab mode.
   */
  technique?: "hammer" | "pull" | "slide" | "slap" | "pop";
}

/** A note's place in the written music, read from the tab during extraction. */
export interface NoteMeta {
  /** Onset within its bar, in quarter notes from the bar start. */
  beatInBar: number;
  /** Written length, in quarter notes. */
  durationBeats: number;
  /** The bar's time signature, e.g. [6, 8]. */
  timeSig: [number, number];
  /** Which time through this bar, counting repeats: 1 the first time. */
  occurrence: number;
  /** The written tempo where the note starts, quarter-note BPM. */
  bpm: number;
}

export interface TrackTab {
  notes: SynthNote[];
  /** Number of strings in the track's tuning (6 guitar, 4 bass, …). */
  stringCount: number;
  /** The track's name in the file, e.g. "Bass"; null when it has none. */
  trackName: string | null;
  /** The track's General MIDI instrument; 36 and 37 are the slap basses. */
  program?: number;
  /** Bars in the score (not counting repeats). */
  barCount: number;
  /** Each time-signature change, by 1-based bar number. */
  timeSignatures: Array<{ fromBar: number; sig: string }>;
  /** Named sections written in the file ("Intro", "Chorus"), by 1-based first bar. */
  sections?: Array<{ fromBar: number; name: string }>;
}

// --- extraction --------------------------------------------------------------

export interface TempoSegment {
  startTick: number;
  endTick: number;
  startSec: number;
  secPerTick: number;
}

export function buildTempoMap(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  masterBars: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  score: any,
  division: number,
): TempoSegment[] {
  const segments: TempoSegment[] = [];
  let sec = 0;
  // A bar with no tempo change keeps the tempo already in force; falling back to
  // the score's opening tempo would mistime every bar after a tempo change.
  let activeTempo = score.tempo;
  for (const b of masterBars) {
    const changes =
      b.tempoChanges && b.tempoChanges.length
        ? b.tempoChanges
        : [{ tick: b.start, tempo: activeTempo }];
    let segStart = b.start;
    for (let j = 0; j < changes.length; j++) {
      const segEnd = j + 1 < changes.length ? changes[j + 1].tick : b.end;
      const secPerTick = 60 / changes[j].tempo / division;
      segments.push({ startTick: segStart, endTick: segEnd, startSec: sec, secPerTick });
      sec += (segEnd - segStart) * secPerTick;
      segStart = segEnd;
      activeTempo = changes[j].tempo;
    }
  }
  return segments;
}

/** The tempo in force at `tick`, quarter-note BPM. */
export function tempoAtTick(segments: TempoSegment[], tick: number, division: number): number {
  const s = segmentAt(segments, tick);
  return s ? 60 / (s.secPerTick * division) : 120;
}

function segmentAt(segments: TempoSegment[], tick: number): TempoSegment | null {
  if (segments.length === 0) return null;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].startTick <= tick) lo = mid;
    else hi = mid - 1;
  }
  return segments[lo];
}

export function tickToSec(segments: TempoSegment[], tick: number): number {
  if (segments.length === 0) return 0;
  if (tick <= segments[0].startTick) return segments[0].startSec;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].startTick <= tick) lo = mid;
    else hi = mid - 1;
  }
  const s = segments[lo];
  return s.startSec + (tick - s.startTick) * s.secPerTick;
}

/**
 * Notes of one track, on the score timeline. Uses alphaTab's MIDI generator so
 * tick→time (including tempo changes) matches playback exactly.
 */
export async function extractTrackNotes(
  gpBytes: Uint8Array,
  trackIndex: number,
): Promise<SynthNote[]> {
  return (await extractTrackTab(gpBytes, trackIndex)).notes;
}

/** As {@link extractTrackNotes}, plus the tab geometry needed to draw a staff. */
export async function extractTrackTab(
  gpBytes: Uint8Array,
  trackIndex: number,
): Promise<TrackTab> {
  const alphaTab = await import("@coderline/alphatab");
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(gpBytes, settings);
  const midi = new alphaTab.midi.MidiFile();
  const gen = new alphaTab.midi.MidiFileGenerator(
    score,
    settings,
    new alphaTab.midi.AlphaSynthMidiFileHandler(midi),
  );
  gen.generate();

  const track = score.tracks[trackIndex];
  if (!track) {
    return { notes: [], stringCount: 6, trackName: null, barCount: 0, timeSignatures: [] };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lookupBars: any[] = (gen.tickLookup as any).masterBars;
  const segments = buildTempoMap(lookupBars, score, midi.division);

  const straight = alphaTab.model.TripletFeel.NoTripletFeel;
  const notes: SynthNote[] = [];
  /** Times each master bar has come round so far, staff by staff. */
  const seen = new Map<number, number>();
  // Walk PLAYBACK order, not score order: `lookupBars` expands repeats, and its
  // `start` ticks are the same space `buildTempoMap` measures. Iterating
  // `staff.bars` instead would emit each repeated bar once, at its first-pass
  // time, leaving the notes drifting against a bar grid that does expand.
  for (const staff of track.staves) {
    seen.clear();
    for (const lookupBar of lookupBars) {
      const bar = staff.bars[lookupBar.masterBar?.index ?? -1];
      if (!bar) continue;
      const occurrence = (seen.get(bar.index) ?? 0) + 1;
      seen.set(bar.index, occurrence);
      const swung =
        (lookupBar.masterBar?.tripletFeel ?? straight) === straight
          ? null
          : swungStarts(lookupBar);
      for (const voice of bar.voices) {
        for (const beat of voice.beats) {
          if (beat.isRest) continue;
          // `beat.playbackStart` is relative to its own bar; the occurrence's
          // own start tick is what places it on the playback timeline.
          const played = playedSpan(beat, swung);
          const startTick = lookupBar.start + played.start;
          const startSec = tickToSec(segments, startTick);
          const endSec = tickToSec(segments, lookupBar.start + played.end);
          for (const note of beat.notes) {
            // Ties continue the previous note.
            if (note.isTieDestination) continue;
            const midiPitch = note.realValue;
            if (!Number.isFinite(midiPitch)) continue;
            notes.push({
              scoreTime: startSec,
              scoreDuration: Math.max(0.05, endSec - startSec),
              midi: midiPitch,
              string: note.isStringed ? note.string : undefined,
              fret: note.isStringed ? note.fret : undefined,
              ...(note.isDead ? { dead: true } : null),
              ...(note.isPalmMute ? { palmMute: true } : null),
              ...techniqueOf(note, beat),
              pos: {
                bar: lookupBar.masterBar?.index ?? bar.index,
                voice: voice.index,
                beat: beat.index,
              },
              meta: {
                beatInBar: beat.playbackStart / midi.division,
                durationBeats: beat.playbackDuration / midi.division,
                timeSig: [
                  lookupBar.masterBar?.timeSignatureNumerator ?? 4,
                  lookupBar.masterBar?.timeSignatureDenominator ?? 4,
                ],
                occurrence,
                bpm: Math.round(tempoAtTick(segments, startTick, midi.division)),
              },
              // Guitar Pro dynamics run ppp(0)..fff(7).
              velocity: clamp(
                0.35 + (typeof beat.dynamics === "number" ? beat.dynamics : 5) * 0.08,
                0.2,
                1,
              ),
            });
          }
        }
      }
    }
  }
  notes.sort((a, b) => a.scoreTime - b.scoreTime);

  const stringCount =
    track.staves.reduce((n, st) => Math.max(n, st.tuning?.length ?? 0), 0) || 6;
  const timeSignatures: Array<{ fromBar: number; sig: string }> = [];
  for (const mb of score.masterBars) {
    const sig = `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`;
    if (timeSignatures[timeSignatures.length - 1]?.sig !== sig) {
      timeSignatures.push({ fromBar: mb.index + 1, sig });
    }
  }
  const sections = score.masterBars.flatMap((mb) => {
    const name = (mb.section?.text || mb.section?.marker || "").trim();
    return name ? [{ fromBar: mb.index + 1, name }] : [];
  });
  return {
    notes,
    stringCount,
    trackName: track.name || null,
    program: track.playbackInfo?.program,
    barCount: score.masterBars.length,
    timeSignatures,
    sections,
  };
}

/** A note's technique as the coach names it, from alphaTab's model. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function techniqueOf(note: any, beat: any): { technique?: SynthNote["technique"] } {
  const origin = note.hammerPullOrigin;
  if (origin && Number.isFinite(origin.realValue)) {
    return { technique: note.realValue >= origin.realValue ? "hammer" : "pull" };
  }
  // Shift (1) and legato (2) slides carry on into the target note unplucked.
  const from = note.slideOrigin;
  if (from && (from.slideOutType === 1 || from.slideOutType === 2)) return { technique: "slide" };
  if (beat.slap) return { technique: "slap" };
  if (beat.pop) return { technique: "pop" };
  return {};
}

/**
 * Where each beat of a swung bar really starts, in ticks from the bar start.
 * `beat.playbackStart` is the written, straight position; alphaTab only applies
 * the swing while generating MIDI, and its tick lookup keeps the result.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function swungStarts(lookupBar: any): Map<number, number> {
  const starts = new Map<number, number>();
  for (let slice = lookupBar.firstBeat; slice; slice = slice.nextBeat) {
    for (const item of slice.highlightedBeats) starts.set(item.beat.id, item.playbackStart);
  }
  return starts;
}

/** A beat's start and end in ticks from the bar start, with any swing applied. */
function playedSpan(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  beat: any,
  swung: Map<number, number> | null,
): { start: number; end: number } {
  const writtenEnd = beat.playbackStart + beat.playbackDuration;
  if (!swung) return { start: beat.playbackStart, end: writtenEnd };
  // A beat that runs up to the next one still does when that one moves.
  const next = beat.nextBeat;
  const end =
    next && next.voice === beat.voice && next.playbackStart === writtenEnd
      ? (swung.get(next.id) ?? writtenEnd)
      : writtenEnd;
  return { start: swung.get(beat.id) ?? beat.playbackStart, end };
}

/**
 * The score's opening tempo in BPM, or null if the file cannot be read. Used at
 * import so the library shows the song's real tempo instead of a placeholder.
 */
export async function readScoreTempo(gpBytes: Uint8Array): Promise<number | null> {
  try {
    const alphaTab = await import("@coderline/alphatab");
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
      gpBytes,
      new alphaTab.Settings(),
    );
    const bpm = Math.round(score.tempo);
    return Number.isFinite(bpm) && bpm > 0 ? bpm : null;
  } catch {
    return null;
  }
}

// --- playback ----------------------------------------------------------------

const LOOKAHEAD_SEC = 0.25;
const TICK_MS = 40;
/**
 * A note this late still sounds, so a busy moment doesn't swallow it. Nor does a better
 * reading of the position, which can put a note still to come up to 90 ms behind it.
 */
const LATE_SEC = 0.09;
/** A jump that lands this little past a note still plays it. */
const LANDED_PAST_SEC = 0.05;
/** A position this close to the expected one is the same play measured again, not a move. */
const SAME_PLAY_SEC = 0.12;

/** What a voice needs to know about a note. */
type Voiced = Struck & { velocity: number };

/** How loud the string sounds are before the limiter, close to the plain tone. */
const STRING_LEVEL = 0.085;

interface Voice {
  /** Takes it back before it has started. */
  cancel: () => void;
  /** Lets go of it while it may be sounding. */
  release: () => void;
  /** When it starts, in context time. */
  when: number;
  /** Which of the song's notes it is; -1 when sounded on its own. */
  index: number;
}

/**
 * Schedules `SynthNote`s onto a Web Audio graph, positioned via a `SyncMap` so
 * they land on the recording. `attach` it to the recording and it follows every
 * play, pause, jump, loop and speed change.
 */
export class TrackSynth {
  private ctx: AudioContext;
  private out: GainNode;
  private limiter: DynamicsCompressorNode;
  private trim: GainNode;
  private notes: SynthNote[] = [];
  private map: SyncMap | null = null;
  private clock: AudioClock | null = null;
  /** Where the recording is while it plays, for sounds (`forSounds`); null while it doesn't. */
  private anchor: Readonly<Anchor> | null = null;
  private nextIndex = 0;
  /** The last note known to have sounded since then. */
  private played = -1;
  private stopAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private voices: Voice[] = [];
  /** The string sounds; the plain tone below makes its own. */
  private strings: BassVoices;
  private sound: SettledSound = "finger";
  private stringCount = 4;

  constructor(ctx: AudioContext, destination?: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;

    // Safety limiter on the synth bus. Chords stack 6 voices and a resonant
    // filter adds more on top; without this a dense passage clips hard
    // (measured peak 6.8 before adding it).
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -12;
    this.limiter.knee.value = 3;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.12;

    // The compressor lets transients overshoot; a fixed trim after it keeps the
    // bus below full scale even at volume 1.0 (measured 1.10 peak without it).
    this.trim = ctx.createGain();
    this.trim.gain.value = 0.8;

    this.out.connect(this.limiter).connect(this.trim);
    this.trim.connect(destination ?? ctx.destination);
    this.strings = new BassVoices(ctx, this.out, STRING_LEVEL);
  }

  get output(): GainNode {
    return this.out;
  }

  get context(): AudioContext {
    return this.ctx;
  }

  /**
   * Start the audio hardware. Must be called from a real user gesture — browsers
   * create an `AudioContext` suspended and it stays that way otherwise.
   *
   * Delegated to `unlockAudio` when this synth runs on the shared context, so
   * the iOS silent-buffer kick happens here too; a synth built on its own
   * context (offline rendering in tests/diagnostics) just resumes.
   */
  resume(): void {
    if (this.ctx.state === "running" || typeof this.ctx.resume !== "function") {
      return;
    }
    if (this.ctx === getAudioContext()) {
      unlockAudio();
      return;
    }
    try {
      // `resume()` REJECTS (not throws) on an offline context, so the promise
      // must be handled or it surfaces as an unhandled rejection.
      const p = this.ctx.resume();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* already closed */
    }
  }

  setVolume(v: number): void {
    // Short ramp avoids clicks when dragging the slider.
    const g = this.out.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setTargetAtTime(clamp(v, 0, 1), this.ctx.currentTime, 0.015);
  }

  setNotes(notes: SynthNote[]): void {
    this.notes = notes;
    this.stringCount = notes.reduce((n, x) => Math.max(n, x.string ?? 0), 4);
    this.restart();
    this.prepareStrings();
  }

  /** The sound from the next note on. */
  setSound(sound: SettledSound): void {
    if (sound === this.sound) return;
    this.sound = sound;
    this.prepareStrings();
  }

  /** The tone sliders, which reach notes already ringing. */
  setTone(tone: SynthTone): void {
    this.strings.setTone(tone);
  }

  private prepareStrings(): void {
    const sound = this.sound;
    if (sound === "plain") return;
    this.strings.prepare(
      this.notes.map((n) => ({
        midi: n.midi,
        stroke: strokeFor(n, sound, this.stringCount),
        durationSec: n.scoreDuration,
      })),
    );
  }

  setSyncMap(map: SyncMap | null): void {
    this.map = map;
    this.requeue();
  }

  /** Recording time past which nothing sounds: the end of a loop. */
  setStopAt(audioTime: number | null): void {
    if (audioTime === this.stopAt) return;
    this.stopAt = audioTime;
    this.requeue();
  }

  /** Play along with `audio`. Returns a function that lets go of it. */
  attach(audio: HTMLAudioElement): () => void {
    this.detach();
    const clock = new AudioClock(audio, {
      context: this.ctx,
      onAnchor: (at, refined) => this.follow(clock.forSounds(at), refined),
    });
    this.clock = clock;
    this.follow(clock.forSounds(), false);
    return () => {
      if (this.clock === clock) this.detach();
    };
  }

  private detach(): void {
    this.clock?.dispose();
    this.clock = null;
    this.stop();
  }

  /** The recording is at `at`. `refined`: a better reading of the last position, not a move. */
  private follow(at: Readonly<Anchor>, refined: boolean): void {
    if (!at.running) {
      this.stop();
      return;
    }
    const was = this.anchor;
    this.anchor = { ...at };
    const now = this.ctx.currentTime;
    // Browsers say "playing" once more after a jump, which must not cut off the
    // first note of a loop just as it starts.
    const samePlay =
      was !== null &&
      was.rate === at.rate &&
      (refined ||
        Math.abs(projectMediaTime(at, now) - projectMediaTime(was, now)) < SAME_PLAY_SEC);
    if (samePlay) {
      this.requeue();
      return;
    }
    this.resume();
    this.restart();
  }

  /** Stop the notes, sounding or queued. */
  stop(): void {
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.anchor = null;
    this.stopVoices();
  }

  dispose(): void {
    this.detach();
    this.strings.dispose();
    try {
      this.out.disconnect();
      this.limiter.disconnect();
      this.trim.disconnect();
    } catch {
      /* noop */
    }
  }

  /** Sound one note on its own, outside the song. */
  audition(note: Struck, when: number, durationSec: number): void {
    this.stopVoices();
    this.playNote({ ...note, velocity: 1 }, when, durationSec);
  }

  /** From here on afresh, after a jump. */
  private restart(): void {
    this.stopVoices();
    this.played = -1;
    this.requeue();
  }

  /** A few notes in the current sound, to hear it without the song. */
  playSample(): void {
    this.resume();
    this.stopVoices();
    const first = this.ctx.currentTime + 0.06;
    for (const n of sampleLick(this.sound)) this.playNote(n, first + n.at, n.length);
  }

  /** Schedule again whatever hasn't started. What already sounds is left alone. */
  private requeue(): void {
    const now = this.ctx.currentTime;
    this.voices = this.voices.filter((v) => {
      if (v.index < 0) return true;
      if (v.when <= now) {
        this.played = Math.max(this.played, v.index);
        return true;
      }
      v.cancel();
      return false;
    });
    const { anchor, map } = this;
    if (!anchor || !map) return;
    // While the sound gets going, the position is a moment before the place it starts from.
    const startedAt = this.clock?.startedAt ?? 0;
    const position = Math.max(startedAt, projectMediaTime(anchor, now));
    const from = Math.max(position - LATE_SEC * anchor.rate, startedAt - LANDED_PAST_SEC * anchor.rate);
    let i = this.played + 1;
    while (i < this.notes.length && map.scoreTimeToAudioTime(this.notes[i].scoreTime) < from) i++;
    this.nextIndex = i;
    if (this.timer == null) this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  private pump(): void {
    const { anchor, map } = this;
    if (!map || !anchor) return;

    const now = this.ctx.currentTime;
    const horizon = projectMediaTime(anchor, now + LOOKAHEAD_SEC);
    while (this.nextIndex < this.notes.length) {
      const index = this.nextIndex;
      const note = this.notes[index];
      const audioTime = map.scoreTimeToAudioTime(note.scoreTime);
      if (audioTime > horizon) break;
      this.nextIndex++;
      // Notes the recording leaves out would all sound at once at its start or end.
      if (!map.holds(note.scoreTime)) continue;
      if (this.stopAt !== null && audioTime > this.stopAt - 0.01) continue;

      const when = anchor.ctxTime + (audioTime - anchor.mediaTime) / anchor.rate;
      if (when < now - LATE_SEC) continue; // missed it

      const audioEnd = map.scoreTimeToAudioTime(note.scoreTime + note.scoreDuration);
      const durationSec = Math.max(0.05, (audioEnd - audioTime) / anchor.rate);
      this.playNote(note, Math.max(when, now), durationSec, index);
    }
  }

  private playNote(note: Voiced, when: number, durationSec: number, index = -1): void {
    if (this.sound === "plain") {
      if (note.dead) this.playThud(note, when, index);
      else this.playPlain(note, when, durationSec, index);
      return;
    }
    const stroke = strokeFor(note, this.sound, this.stringCount);
    const voice: Voice = { when, index, cancel: () => {}, release: () => {} };
    voice.cancel = this.strings.play(
      { midi: note.midi, stroke, durationSec },
      note.velocity,
      when,
      () => this.ended(voice),
    );
    this.voices.push(voice);
  }

  /** The plain tone: triangle + detuned saw through a lowpass, plucked envelope. */
  private playPlain(note: Voiced, when: number, durationSec: number, index: number): void {
    const ctx = this.ctx;
    const freq = 440 * Math.pow(2, (note.midi - 69) / 12);
    const dur = Math.min(durationSec, 4);

    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    const lowRegister = note.midi < 45;

    // Brighter attack that settles — the classic plucked-string gesture. Bass
    // notes keep more upper harmonics so they survive laptop/phone speakers.
    filter.frequency.setValueAtTime(
      Math.min(7000, freq * (lowRegister ? 14 : 8)),
      when,
    );
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(lowRegister ? 360 : 200, freq * (lowRegister ? 7 : 3)),
      when + Math.min(0.25, dur),
    );
    // Q kept at ~0.7 (Butterworth): resonance here multiplies across voices.
    filter.Q.value = 0.7;

    const osc1 = ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(freq, when);
    const osc2 = ctx.createOscillator();
    osc2.type = "sawtooth";
    osc2.frequency.setValueAtTime(freq, when);
    osc2.detune.setValueAtTime(6, when);

    const mix2 = ctx.createGain();
    mix2.gain.value = lowRegister ? 0.42 : 0.25;

    osc1.connect(gain);
    osc2.connect(mix2).connect(gain);
    const oscillators = [osc1, osc2];
    const cleanupNodes: AudioNode[] = [filter, mix2];
    if (lowRegister) {
      const osc3 = ctx.createOscillator();
      osc3.type = "triangle";
      osc3.frequency.setValueAtTime(freq * 2, when);
      const octaveMix = ctx.createGain();
      octaveMix.gain.value = 0.18;
      osc3.connect(octaveMix).connect(gain);
      oscillators.push(osc3);
      cleanupNodes.push(octaveMix);
    }
    gain.connect(filter).connect(this.out);

    // Conservative per-voice level; the bus limiter catches dense chords.
    const peak = note.velocity * (lowRegister ? 0.16 : 0.12);
    const release = 0.09;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(
      Math.max(peak * 0.35, 1e-4),
      when + Math.min(0.35, dur),
    );
    gain.gain.setTargetAtTime(1e-4, when + dur, release / 3);

    const stopAt = when + dur + release;
    for (const osc of oscillators) {
      osc.start(when);
      osc.stop(stopAt);
    }

    this.addVoice(oscillators, gain, when, index, cleanupNodes);
  }

  private addVoice(
    osc: OscillatorNode[],
    gain: GainNode,
    when: number,
    index: number,
    alsoDisconnect: AudioNode[] = [],
  ): void {
    const voice: Voice = {
      when,
      index,
      cancel: () => {
        try {
          gain.disconnect();
          for (const o of osc) o.stop();
        } catch {
          /* already stopped */
        }
      },
      release: () => {
        try {
          const now = this.ctx.currentTime;
          gain.gain.cancelScheduledValues(now);
          gain.gain.setTargetAtTime(1e-4, now, 0.01);
          for (const o of osc) o.stop(now + 0.05);
        } catch {
          /* already stopped */
        }
      },
    };
    this.voices.push(voice);
    osc[0].onended = () => {
      this.ended(voice);
      try {
        gain.disconnect();
        for (const node of alsoDisconnect) node.disconnect();
      } catch {
        /* noop */
      }
    };
  }

  private ended(voice: Voice): void {
    const i = this.voices.indexOf(voice);
    if (i < 0) return;
    this.voices.splice(i, 1);
    this.played = Math.max(this.played, voice.index);
  }

  /**
   * A muted (x) note in the plain tone: a short thump that drops in pitch, so it marks the rhythm
   * without sounding like a note to find on the neck.
   */
  private playThud(note: Voiced, when: number, index: number): void {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(190, when);
    osc.frequency.exponentialRampToValueAtTime(70, when + 0.04);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(note.velocity * 0.16, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(1e-4, when + 0.07);
    osc.connect(gain).connect(this.out);
    osc.start(when);
    osc.stop(when + 0.08);

    this.addVoice([osc], gain, when, index);
  }

  private stopVoices(): void {
    this.strings.stop();
    for (const v of this.voices) v.release();
    this.voices = [];
  }
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

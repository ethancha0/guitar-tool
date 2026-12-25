"use client";

/**
 * The voice coach's session loop: talk → play → pause → feedback, with no
 * clicks once it starts. See docs/ai-coach.md for the flow and the rules.
 *
 *  - The bass input (Play Along's, with its saved device and timing) is heard
 *    all the time. Every note goes into the current take; the raw sound goes
 *    into a rolling buffer that never leaves the device.
 *  - A take ends after ~1.5 s of silence, when the exercise's click ends, or
 *    when the player speaks (with the wake phrase while the bass is sounding).
 *    It is measured here, then a compact summary goes to Claude.
 *  - Two voices, one loop. Quiet mode (the default) listens with the browser and
 *    speaks Claude's reply. Live mode (`liveVoice.ts`) holds a real conversation;
 *    takes are still judged here, and it hands questions to Claude. Everything
 *    is said through `mouth()`, whichever is on.
 *  - Replies are spoken as they stream. An exercise or section in the reply is
 *    counted in with a click once the coach stops talking.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioClock } from "@/features/player/data/audioClock";
import { getAudioContext, playLikeASong, unlockAudio } from "@/features/player/data/audioEngine";
import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import type { TrackTab } from "@/features/player/data/trackSynth";
import { makeClickTrack } from "@/features/drills/data/drills";
import { CLICK_UNDER_MUSIC, LEAD_BARS, runwayBars, SongBacking, type MusicRun } from "./backing";
import { goalNow, goalSaid, type Goal } from "./passing";
import { analyzeTake, habitReason, straysSoFar, type HandSample, type RawNote, type TakeResult } from "./analyzeTake";
import { loadUsage, reviewSession, streamCoach, type CoachUsage } from "./coachApi";
import { loadLastLesson, loadWeakSpots, saveLastLesson, saveLessonSoFar, saveSession, saveWeakSpots, type CoachSetup, type StoredTake } from "./coachStore";
import { expandExercise, expandGhosts, totalBars, withBpm, type Exercise, type ExpectedNote } from "./exercise";
import { capSentences, cutsIn, hasWake, heardDuring, isYes, parseIntent, speechCounts } from "./intents";
import type { HeardPhrase } from "./liveRules";
import { LiveVoice, LiveVoiceError, type LiveClosed } from "./liveVoice";
import { cutReplay, exampleNotes, exerciseKey, noteToReplay, renderNotes, replayIntro, type Demo, type TakeAudio } from "./demo";
import { addCandidate, addStill, handCrop, MAX_KEYFRAMES, spreadStills, type KeyframeCandidate, type Still } from "./keyframes";
import { heldSounds, LEVEL_AFTER_SEC, LEVEL_BEFORE_SEC, noteLevel, withoutHeld, type NoteLevel } from "./heldSound";
import { isUnnamed, matchTake, MATCH_WINDOW_MS, tooManyUnnamed, type NoteMatch } from "./match";
import { loadNoteModel, type NoteModel } from "./noteModel";
import { HAND_CHECKS, neckFrame, pickFrettingHand, readHand, type Hand, type HandReading } from "./posture";
import { countInBars, READY_PAUSE_MS } from "./pacing";
import type { LastLesson, LiveEvent, LiveRequest, Turn, WeakSpot } from "./protocol";
import {
  barResults, barStatus, cleanInRow, CLEAN_RUN, focusLine, lessonResult, openingLine, partAsked, partsNamed, sectionAsked, speedAsked, planContext, rangeName, recordTake, setGoal, setNote, todays,
  type Focus, type LessonResult, type PartNote, type SongView,
} from "./songPlan";
import { todayHere, useSongPlan } from "./songPlanStore";
import { QUIET_LEVEL, SampleRing, takeSound, TakeSegmenter } from "./takeBuffer";
import { silenceSec, takeIsOver } from "./takeEnd";
import { isObvious, Practice, type Step } from "./practice";
import { deadNotes, lessonSoFar, localVerdict, nextGo, nothingHeard, progressOf, takeBundle, takeLine, unsureNotes, type TakeBundle } from "./takeSummary";
import { clampSection, sectionExercise, tabContext, type Section } from "./tabSection";
import { chime, slipTick, useVoice } from "./useVoice";
import { addTurns, cutOff, gateWindowSec, isBump, median, OwedCountIn, PlayGate, TAKE_NOTES, trackTalk, TurnTimer, withoutTalk, type OpenTurn, type Talk, type TurnTiming } from "./turns";
import { mergeReview, spotLabel, spotsFor } from "./weakSpots";
import { captureFrame, trackHands } from "./handTracker";

export type CoachPhase = "off" | "listening" | "countin" | "playing" | "thinking" | "speaking" | "showing";

/** What the coach is playing: the exercise, their own take, or that spot played right. */
export type Showing = "example" | "yours" | "right";

/** Which voice is on. */
export type VoiceMode = "quiet" | "connecting" | "live";

export interface LogLine {
  id: number;
  who: "you" | "coach" | "app";
  text: string;
}

export interface TabSong {
  id: string;
  title: string;
  tab: TrackTab;
}

/** The one question a song lesson opens with, and what the buttons offer. */
/** Words show up on screen about this long after they're said, seconds. */
const WORDS_LAG_SEC = 1;

export interface Opening {
  focus: Focus;
  /** Their top weak spot, as a button. */
  spot: { label: string; issue: string } | null;
}

/** What the screen shows once a song lesson is over. */
export interface LessonEnd {
  result: LessonResult;
  notes: PartNote[];
}

export interface CoachSessionDeps {
  input: BassInput;
  inputLive: boolean;
  latencySec: () => number;
  setup: CoachSetup;
  video: () => HTMLVideoElement | null;
  cameraLive: boolean;
}

/** From the top they play on for this long, not just the four bars they'd practise. */
const TOP_BARS = 8;

/** A click take stops early after this long with nothing played and notes going by. */
const EARLY_STOP_SEC = 3;
/** Replies are cut to this many sentences, whatever the model writes. */
const MAX_SENTENCES = 2;
/** The coach glances at their hands on the first take with a camera, then every this many. */
const GLANCE_EVERY = 4;
/** Stills are kept this often while they play. */
const STILL_EVERY_MS = 1200;
/** The clock and the click disagree by more than reading them can explain. */
const CLOCK_DRIFT_SEC = 0.15;
/** Published live price, for the meter when the server's total can't be read. */
const LIVE_USD_PER_SEC = 0.05 / 60;

let nextLogId = 1;

export function useCoachSession(deps: CoachSessionDeps) {
  const { input, setup } = deps;
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const [phase, setPhaseState] = useState<CoachPhase>("off");
  const phaseRef = useRef<CoachPhase>("off");
  /** Read fresh after an await (TypeScript would otherwise keep an older narrowing). */
  const isOff = () => phaseRef.current === "off";
  const setPhase = (p: CoachPhase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const [mode, setModeState] = useState<"coach" | "tab">("coach");
  const modeRef = useRef<"coach" | "tab">("coach");
  const [song, setSongState] = useState<TabSong | null>(null);
  const songRef = useRef<TabSong | null>(null);
  const [section, setSectionState] = useState<Section | null>(null);
  const sectionRef = useRef<Section | null>(null);
  const [exercise, setExerciseState] = useState<Exercise | null>(null);
  const exerciseRef = useRef<Exercise | null>(null);
  const barOffsetRef = useRef(0);
  const writtenBpmRef = useRef(0);
  /** The open song's goal and progress. */
  const plan = useSongPlan(song);
  const planRef = useRef(plan);
  planRef.current = plan;
  /** What Claude is told about it: only remade when the goal changes, for caching. */
  const planCtxRef = useRef<ReturnType<typeof planContext> | null>(null);
  const goalProgressRef = useRef<string | null>(null);
  const viewAtStartRef = useRef<SongView | null>(null);
  const playedBarsRef = useRef(new Set<number>());
  const [opening, setOpeningState] = useState<Opening | null>(null);
  const openingRef = useRef<Opening | null>(null);
  const setOpening = (o: Opening | null) => {
    openingRef.current = o;
    setOpeningState(o);
  };
  const [lessonEnd, setLessonEnd] = useState<LessonEnd | null>(null);
  const [expected, setExpected] = useState<ExpectedNote[]>([]);
  const expectedRef = useRef<ExpectedNote[]>([]);
  const [live, setLive] = useState<NoteMatch[]>([]);
  const [beat, setBeat] = useState<number | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [caption, setCaption] = useState("");
  const [lastTake, setLastTake] = useState<TakeResult | null>(null);
  const lastBundleRef = useRef<TakeBundle | null>(null);
  const [guide, setGuide] = useState<{ string: number; fret: number } | null>(null);
  const [hand, setHand] = useState<HandReading | null>(null);
  const [handError, setHandError] = useState<string | null>(null);
  const [verdictOnly, setVerdictOnlyState] = useState(setup.verdictOnly);
  const verdictOnlyRef = useRef(setup.verdictOnly);
  // The saved choice loads after the first render.
  useEffect(() => {
    verdictOnlyRef.current = setup.verdictOnly;
    setVerdictOnlyState(setup.verdictOnly);
  }, [setup.verdictOnly]);
  /** No automatic count-in: they start by playing, or by saying go. */
  const [onCue, setOnCueState] = useState(setup.onCue);
  const onCueRef = useRef(setup.onCue);
  const setOnCue = (on: boolean) => {
    onCueRef.current = on;
    setOnCueState(on);
  };
  useEffect(() => setOnCue(setup.onCue), [setup.onCue]);
  const [music, setMusicState] = useState(setup.music);
  const musicRef = useRef(setup.music);
  useEffect(() => {
    musicRef.current = setup.music;
    setMusicState(setup.music);
  }, [setup.music]);
  const backingRef = useRef<{ id: string; got: SongBacking } | null>(null);
  /** Why there's no music although it's on. */
  const [musicNote, setMusicNote] = useState<string | null>(null);
  const [cleanRun, setCleanRun] = useState(0);
  const [slips, setSlips] = useState(0);
  /** Notes played that aren't in the tab, ms from its first beat. */
  const [strays, setStrays] = useState<number[]>([]);
  const clearLive = useCallback(() => {
    setLive([]);
    setStrays([]);
  }, []);
  const [voiceMode, setVoiceModeState] = useState<VoiceMode>("quiet");
  const voiceModeRef = useRef<VoiceMode>("quiet");
  const setVoiceMode = (v: VoiceMode) => {
    voiceModeRef.current = v;
    setVoiceModeState(v);
  };
  const liveRef = useRef<LiveVoice | null>(null);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [liveInterim, setLiveInterim] = useState("");
  /** Seconds of live voice in sessions already closed. */
  const liveDoneSecRef = useRef(0);
  const cleanRunRef = useRef(0);
  const practiceRef = useRef(new Practice());
  /** The bars the hard notes came from, while those are looped. */
  const wholeRef = useRef<{ section: Section | null; barOffset: number }>({ section: null, barOffset: 0 });
  const lastHeardRef = useRef("");
  const [usage, setUsage] = useState<CoachUsage | null>(null);
  const usageRef = useRef<CoachUsage | null>(null);
  const monthAtStartRef = useRef<number | null>(null);
  /** Claude's cost by our own count, for when the month's total can't be read. */
  const claudeUsdRef = useRef(0);
  const [sessionUsd, setSessionUsd] = useState(0);
  const [weakSpots, setWeakSpots] = useState<WeakSpot[]>([]);
  const allSpotsRef = useRef<WeakSpot[]>([]);
  const historyRef = useRef<Turn[]>([]);
  const takeLinesRef = useRef<string[]>([]);
  const storedTakesRef = useRef<StoredTake[]>([]);
  const flagCountsRef = useRef(new Map<string, number>());
  const startedAtRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Take state
  const ringRef = useRef<SampleRing | null>(null);
  const noteModelRef = useRef<NoteModel | null>(null);
  useEffect(() => void loadNoteModel().then((m) => (noteModelRef.current = m)), []);
  const segRef = useRef(new TakeSegmenter());
  const notesRef = useRef<RawNote[]>([]);
  const noteId = useRef(0);
  const takeStartRef = useRef<number | null>(null);
  const handsRef = useRef<HandSample[]>([]);
  const candidatesRef = useRef<KeyframeCandidate[]>([]);
  const lastCandidateAt = useRef(0);
  const clickRef = useRef<{ audio: HTMLAudioElement; clock: AudioClock; firstBeatSec: number; url: string; raf: number; done: boolean; music: MusicRun | null; top: boolean } | null>(null);
  const pendingArmRef = useRef(false);
  /** The same for the screen: whose move it is must never be a guess. */
  const [countInComing, setCountInComing] = useState(false);
  const setPending = (on: boolean) => {
    pendingArmRef.current = on;
    setCountInComing(on);
  };
  /** The next count-in is the song from its first bar. */
  const topRef = useRef(false);
  /** A count-in that found the player playing. It goes ahead when they stop. */
  const lateArmRef = useRef(false);
  const armNo = useRef(0);
  /** A count-in their question cancelled: it comes back after the answer. */
  const owedRef = useRef(new OwedCountIn());
  /** The bass has been heard this lesson, so silence isn't a cable. */
  const heardBassRef = useRef(false);
  /** The example or replay being heard. */
  const lastLessonRef = useRef<LastLesson | null>(null);
  const showRef = useRef<{ stop: () => void } | null>(null);
  const [showing, setShowing] = useState<Showing | null>(null);
  /** Exercises already played for them this session (`exerciseKey`). */
  const shownRef = useRef(new Set<string>());
  /** Exercises they've been counted into and started: the next count-in is shorter. */
  const startedRef = useRef(new Set<string>());
  /** The last take's sound, in memory only, so it can be played back. */
  const takeAudioRef = useRef<{ audio: TakeAudio; result: TakeResult } | null>(null);
  const stillsRef = useRef<Still[]>([]);
  const lastStillAt = useRef(0);
  const takeStillsRef = useRef<{ at: number; stills: Still[] }>({ at: 0, stills: [] });
  const cameraTakesRef = useRef(0);
  const lastHandsRef = useRef<Hand[]>([]);
  const gateRef = useRef(new PlayGate());
  /** The reply being written, and the one whose voice was cut by playing. */
  const openRef = useRef<{ turn: OpenTurn; abort: AbortController; frames: string[]; hand: boolean } | null>(null);
  const mutedRef = useRef<AbortController | null>(null);
  const timerRef = useRef(new TurnTimer());
  const [timings, setTimings] = useState<TurnTiming[]>([]);
  const mark = (what: "firstText" | "firstSound" | "countIn") => {
    const t = timerRef.current.mark(what, performance.now());
    if (t) setTimings((l) => [...l.filter((x) => x.id !== t.id), t].slice(-20));
  };

  const say = (who: LogLine["who"], text: string) => {
    const line = { id: nextLogId++, who, text };
    setLog((l) => [...l.slice(-60), line]);
  };

  const neck = useMemo(() => (HAND_CHECKS && setup.fret ? neckFrame(setup.fret) : null), [setup.fret]);
  const neckRef = useRef(neck);
  neckRef.current = neck;
  const setupRef = useRef(setup);
  setupRef.current = setup;

  // --- voice ---------------------------------------------------------------------
  const onPhraseRef = useRef<(text: string) => void>(() => {});
  /** The browser has understood them at least once, so its microphone works. */
  const [heardYou, setHeardYou] = useState(false);
  const voice = useVoice({
    headphones: setup.headphones,
    natural: usage?.liveAllowed === true && (usage.monthUsd ?? Infinity) < usage.capUsd,
    onPhrase: (t) => {
      setHeardYou(true);
      onPhraseRef.current(t);
    },
    onBargeIn: () => {
      if (phaseRef.current === "off") return;
      // Dropped, not just silenced: its exercise would count in while they're still talking.
      dropReply();
      if (pendingArmRef.current || showRef.current) owedRef.current.cancelled();
      setPending(false);
      voiceRef.current.hush();
      if (phaseRef.current === "speaking") setPhase("listening");
    },
    onSound: () => mark("firstSound"),
    // "Chorus 1" answers "Chorus 1 next?", but is also what the coach just said.
    expects: (t) => openingRef.current !== null && t.trim().split(/\s+/).length <= 3,
  });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  /** Whatever the coach says goes through here: the live voice when it's on, else the quiet one. */
  const mouth = () => liveRef.current ?? voiceRef.current;

  /**
   * Their voice can reach the bass input (a mic on the interface's other channel). It
   * then plays "notes" while they talk, which are neither a take nor a reason to ignore
   * what they said.
   */
  const talkRef = useRef<Talk[]>([]);
  /** They began a sentence in this count-in. It is often only complete after the first beat. */
  const talkedInCountInRef = useRef(false);
  const [hearsVoice, setHearsVoice] = useState(false);
  const interim = voiceMode === "live" ? liveInterim : voice.interim;
  const talking = interim !== "";
  useEffect(() => {
    const now = getAudioContext()?.currentTime;
    if (now === undefined) return;
    talkRef.current = trackTalk(talkRef.current, talking, now, WORDS_LAG_SEC);
    if (talking && phaseRef.current === "countin") talkedInCountInRef.current = true;
  }, [talking]);
  // Talking stops an example, or the count-in about to start, at the first words. Once the
  // click runs, what they said no longer counts, so waiting for the end of the phrase loses it.
  useEffect(() => {
    if (voiceMode === "live" || clickRef.current || !cutsIn(interim)) return;
    if (!showRef.current && !pendingArmRef.current) return;
    owedRef.current.cancelled();
    setPending(false);
    showRef.current?.stop();
  }, [interim, voiceMode]);
  /** Only with no click running: in a take, talking over real notes must not remove them. */
  const dropVoice = () => {
    const { played, voice: said } = withoutTalk(notesRef.current, talkRef.current);
    if (!said) return;
    notesRef.current = played;
    if (said >= TAKE_NOTES && !played.length) setHearsVoice(true);
    if (played.length >= TAKE_NOTES) return;
    notesRef.current = [];
    takeStartRef.current = null;
    segRef.current.stop();
    if (phaseRef.current === "playing") setPhase("listening");
  };

  // --- what it costs ----------------------------------------------------------------
  const liveSeconds = () => liveDoneSecRef.current + (liveRef.current?.seconds ?? 0);
  const refreshUsage = useCallback(async () => {
    const u = await loadUsage();
    if (u) {
      usageRef.current = u;
      setUsage(u);
    }
    const start = monthAtStartRef.current;
    // The month's own total covers every voice; our count is the fallback.
    const spent = u?.monthUsd != null && start !== null ? u.monthUsd - start : claudeUsdRef.current + liveSeconds() * LIVE_USD_PER_SEC;
    setSessionUsd(Math.max(0, spent));
    return Math.max(0, spent);
  }, []);
  useEffect(() => void refreshUsage(), [refreshUsage]);

  // --- exercise ------------------------------------------------------------------
  // Set while the last take is being talked about: its colours stay on screen, and
  // the next exercise is drawn when its count-in (or anything else) begins.
  const showNextRef = useRef<(() => void) | null>(null);
  const showNext = useCallback(() => {
    showNextRef.current?.();
    showNextRef.current = null;
  }, []);
  const applyExercise = useCallback((ex: Exercise | null, barOffset = 0, afterTalking = false) => {
    exerciseRef.current = ex;
    barOffsetRef.current = barOffset;
    const exp = ex ? expandExercise(ex, 4, barOffset) : [];
    expectedRef.current = exp;
    const show = () => {
      setExerciseState(ex);
      setExpected(exp);
      clearLive();
      setBeat(null);
    };
    showNextRef.current = afterTalking ? show : null;
    if (!afterTalking) show();
  }, []);

  const applySection = useCallback(
    (s: Section, afterTalking = false) => {
      const sg = songRef.current;
      if (!sg) return false;
      const clamped = clampSection(s, sg.tab.barCount);
      const built = sectionExercise(sg.tab, clamped, sg.title);
      if (!built) return false;
      sectionRef.current = clamped;
      setSectionState(clamped);
      writtenBpmRef.current = built.writtenBpm;
      topRef.current = false;
      applyExercise(built.exercise, built.barOffset, afterTalking);
      return true;
    },
    [applyExercise],
  );

  // --- the click -----------------------------------------------------------------
  const stopClick = useCallback(() => {
    const c = clickRef.current;
    if (!c) return;
    clickRef.current = null;
    cancelAnimationFrame(c.raf);
    c.music?.stop();
    c.audio.pause();
    c.clock.dispose();
    URL.revokeObjectURL(c.url);
    setBeat(null);
    liveRef.current?.hold(false);
  }, []);

  // --- the song's recording ---------------------------------------------------------
  /** Gets the open song's recording ready. Null when it is, else why it can't be played. */
  const readyMusic = useCallback(async (): Promise<string | null> => {
    const id = modeRef.current === "tab" ? songRef.current?.id : undefined;
    if (!id) return "Open a song first, then I can play it.";
    if (backingRef.current?.id === id) return null;
    const got = await SongBacking.load(id).catch(() => "The recording couldn't be opened.");
    if (typeof got === "string") return got;
    // Another song was opened meanwhile, or two loads crossed.
    const now: { id: string } | null = backingRef.current;
    if (songRef.current?.id !== id || now?.id === id) {
      got.dispose();
      return null;
    }
    backingRef.current?.got.dispose();
    backingRef.current = { id, got };
    return null;
  }, []);
  const turnMusic = useCallback(async (on: boolean): Promise<string | null> => {
    musicRef.current = on;
    setMusicState(on);
    setMusicNote(null);
    if (!on) {
      const c = clickRef.current;
      c?.music?.stop();
      if (c) {
        c.music = null;
        c.audio.volume = 1;
      }
      return null;
    }
    const why = await readyMusic();
    if (musicRef.current) setMusicNote(why);
    return why;
  }, [readyMusic]);
  useEffect(() => {
    setMusicNote(null);
    if (music && song) void readyMusic().then((why) => musicRef.current && songRef.current?.id === song.id && setMusicNote(why));
  }, [music, song, readyMusic]);
  /** For the take about to be counted in. The hard notes on their own aren't a place in the song. */
  const beginMusic = (ex: Exercise, top: boolean): { run: MusicRun; bars: number } | null => {
    const sg = songRef.current;
    const sec = sectionRef.current;
    const b = backingRef.current;
    if (!musicRef.current || modeRef.current !== "tab" || !sg || !sec || b?.id !== sg.id) return null;
    const built = sectionExercise(sg.tab, sec, sg.title);
    if (!built) return null;
    const ratio = ex.bpm / built.writtenBpm;
    const before = runwayBars(built.startSec, (ex.beatsPerBar * 60) / built.writtenBpm, ratio);
    return { run: b.got.begin(built.startSec, ratio), bars: Math.max(LEAD_BARS, top ? before : 0) };
  };

  // --- showing: the coach plays --------------------------------------------------------
  const stopShow = useCallback(() => showRef.current?.stop(), []);

  /** Plays some sound. True when it was heard to the end, false when stopped. */
  const playDemo = useCallback((what: Showing, demo: Demo, bpm: number | null) => {
    stopShow();
    const ctx = unlockAudio() ?? getAudioContext();
    if (!ctx || isOff()) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const buffer = ctx.createBuffer(1, demo.samples.length, demo.sampleRate);
      buffer.copyToChannel(demo.samples as Float32Array<ArrayBuffer>, 0);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      let raf = 0;
      const at = ctx.currentTime + 0.05;
      const finish = (heard: boolean) => {
        if (showRef.current !== me) return;
        showRef.current = null;
        cancelAnimationFrame(raf);
        src.onended = null;
        if (!heard) src.stop();
        src.disconnect();
        setShowing(null);
        setBeat(null);
        liveRef.current?.hold(false);
        if (phaseRef.current === "showing") setPhase("listening");
        resolve(heard);
      };
      const me = { stop: () => finish(false) };
      showRef.current = me;
      liveRef.current?.hold(true);
      setShowing(what);
      setPhase("showing");
      src.onended = () => finish(true);
      src.start(at);
      const tick = () => {
        if (showRef.current !== me) return;
        if (bpm) setBeat(((ctx.currentTime - at - demo.firstBeatSec) * bpm) / 60);
        raf = requestAnimationFrame(tick);
      };
      if (bpm) tick();
    });
  }, [stopShow]);

  const playExample = useCallback(async () => {
    const ex = exerciseRef.current;
    if (!ex) return false;
    showNext();
    clearLive();
    shownRef.current.add(exerciseKey(ex));
    return playDemo("example", renderNotes(exampleNotes(ex, barOffsetRef.current), { bpm: ex.bpm, beatsPerBar: ex.beatsPerBar, click: true }), ex.bpm);
  }, [playDemo, showNext]);

  /** Their own sound at the spot, then the same notes played right. */
  const playReplay = useCallback(async (noteId: number | null) => {
    const last = takeAudioRef.current;
    const ex = last?.result.measurements.exercise;
    if (!last?.result.match || !ex) return false;
    const own = last.result.measurements.ownTempoBpm;
    const cut = cutReplay(last.audio, last.result.match, noteId, own ? ex.bpm / own : 1);
    if (!cut) return false;
    if (!(await playDemo("yours", cut.mine, null))) return false;
    await new Promise((r) => setTimeout(r, 350));
    if (isOff() || showRef.current || clickRef.current || segRef.current.playing) return false;
    return playDemo("right", renderNotes(cut.right, { bpm: ex.bpm }), null);
  }, [playDemo]);

  const finishTakeRef = useRef<(opts: { words?: string | null; complete: boolean; heard?: HeardPhrase }) => void>(() => {});

  const startClick = useCallback(() => {
    const ex = exerciseRef.current;
    if (!ex || clickRef.current) return;
    const ctx = unlockAudio() ?? getAudioContext();
    if (!ctx) return;
    mouth().hush();
    stopShow();
    showNext();
    mark("countIn");
    lateArmRef.current = false;
    owedRef.current.clear();
    talkedInCountInRef.current = false;
    gateRef.current.reset();
    liveRef.current?.hold(true);
    const top = topRef.current;
    topRef.current = false;
    const song = beginMusic(ex, top);
    const lead = song?.bars ?? countInBars(ex.beatsPerBar, startedRef.current.has(exerciseKey(ex)));
    const sound = makeClickTrack({ bpm: ex.bpm, beatsPerBar: ex.beatsPerBar, bars: totalBars(ex) }, { countInBars: lead });
    const url = URL.createObjectURL(new Blob([sound.bytes as BlobPart], { type: "audio/wav" }));
    const audio = new Audio(url);
    audio.preload = "auto";
    playLikeASong(audio);
    const clock = new AudioClock(audio, { context: ctx, settle: true });
    const c = { audio, clock, firstBeatSec: sound.firstBeatSec, url, raf: 0, done: false, music: song?.run ?? null, top };
    clickRef.current = c;
    // A fresh take begins with the click.
    notesRef.current = [];
    handsRef.current = [];
    candidatesRef.current = [];
    stillsRef.current = [];
    takeStartRef.current = ctx.currentTime;
    segRef.current.stop();
    clearLive();
    setPhase("countin");
    const beatMsLen = 60000 / ex.bpm;
    const barMs = beatMsLen * ex.beatsPerBar;
    const slipped = new Set<string>();
    const levels = new Map<number, NoteLevel>();
    const ghosts = expandGhosts(ex);
    const last = expectedRef.current[expectedRef.current.length - 1];
    const lastNoteMs = last ? last.timeMs + last.lengthMs : 0;
    let quietFrom: number | null = null;

    const tick = () => {
      if (clickRef.current !== c) return;
      // Some outputs (Bluetooth waking up) say "playing" and then stand still. The
      // clock would run ahead of the click and shift every grade, so it's checked
      // against the sound while there is still count-in left to correct it in.
      if (phaseRef.current === "countin" && Math.abs(clock.now() - audio.currentTime) > CLOCK_DRIFT_SEC) clock.remeasure();
      const nowMs = (clock.now() - c.firstBeatSec) * 1000;
      setBeat(nowMs / beatMsLen);
      // Loud for the bar that counts them in, under the music otherwise.
      if (c.music) audio.volume = c.music.tick(nowMs / 1000) && (nowMs >= 0 || nowMs < -barMs) ? CLICK_UNDER_MUSIC : 1;
      // A long runway isn't part of the take.
      if (nowMs < -LEAD_BARS * barMs) takeStartRef.current = ctx.currentTime;
      if (nowMs >= 0 && phaseRef.current === "countin") {
        setPhase("playing");
        startedRef.current.add(exerciseKey(ex));
        // They've played it now, so nobody needs to play it for them.
        shownRef.current.add(exerciseKey(ex));
      }
      const played = notesRef.current.filter((n) => n.timeMs !== null).map((n) => ({ id: n.id, timeMs: n.timeMs!, midi: n.midi, kind: n.kind }));
      for (const n of notesRef.current) {
        if (levels.has(n.id) || !ringRef.current) continue;
        const { samples, startTime } = takeSound(ringRef.current, n.ctx - LEVEL_BEFORE_SEC, depsRef.current.latencySec(), n.ctx + depsRef.current.latencySec() + LEVEL_AFTER_SEC);
        if (samples.length) levels.set(n.id, noteLevel(samples, ringRef.current.sampleRate, n.ctx - startTime));
      }
      const sure = withoutHeld(played, heldSounds(played, levels, expectedRef.current));
      const match = matchTake(expectedRef.current, sure, nowMs, ghosts);
      const marks = match.notes;
      const extra = straysSoFar(match, sure, new Map([...levels].map(([id, l]) => [id, l.at])), nowMs);
      // Nothing heard yet: no colours. Silence isn't a row of mistakes, and a tab full of them reads as a take.
      const heard = notesRef.current.length > 0;
      setLive(heard ? marks : []);
      setStrays((was) => (was.length === extra.length && was.every((t, i) => t === extra[i].timeMs) ? was : extra.map((n) => n.timeMs)));
      // A note is only called wrong or missed once its time has passed.
      const past = marks.filter((n) => n.final);
      // One note nobody could name is let go; strumming gives nothing else.
      const vague = tooManyUnnamed(past.filter(isUnnamed).length, past.length);
      const bad = heard ? [...past.filter((n) => n.verdict !== "hit" || (vague && isUnnamed(n))).map((n) => `n${n.expected.id}`), ...extra.map((n) => `x${n.id}`)] : [];
      const fresh = bad.filter((k) => !slipped.has(k));
      if (fresh.length) {
        fresh.forEach((k) => slipped.add(k));
        setSlips((n) => n + 1);
        if (setupRef.current.slipSound) slipTick(ctx);
      }
      // Stopped early: nothing for a while, and notes have gone by unplayed.
      const lastPlayed = played.length ? played[played.length - 1].timeMs : null;
      // Generous, so a stumble and a restart don't end the take.
      if (lastPlayed !== null && nowMs - lastPlayed > EARLY_STOP_SEC * 1000) {
        const skipped = expectedRef.current.filter((e) => e.timeMs > lastPlayed + MATCH_WINDOW_MS && e.timeMs + MATCH_WINDOW_MS < nowMs).length;
        if (skipped >= 3) {
          finishTakeRef.current({ complete: false });
          return;
        }
      }
      // No need to wait for the click track's own silent tail.
      quietFrom = input.level > QUIET_LEVEL ? null : (quietFrom ?? nowMs);
      const sounding = quietFrom === null || nowMs - quietFrom < 200;
      if (audio.ended || takeIsOver({ marks, nowMs, bpm: ex.bpm, sounding }) || nowMs > lastNoteMs + 3000 + beatMsLen) {
        finishTakeRef.current({ complete: true });
        return;
      }
      c.raf = requestAnimationFrame(tick);
    };
    audio.addEventListener("play", () => (c.raf = requestAnimationFrame(tick)), { once: true });
    audio.play().catch(() => {
      stopClick();
      setPhase("listening");
    });
  }, [stopClick, showNext, stopShow, input]);

  /**
   * After the coach finishes talking, count the exercise in. A replay comes first,
   * if there is one; notes they haven't met yet are played for them.
   */
  const armAfterSpeech = useCallback(async (replay?: { noteId: number | null }) => {
    setPending(true);
    const no = ++armNo.current;
    const wanted = () => pendingArmRef.current && no === armNo.current && !isOff();
    await mouth().flush();
    if (!wanted()) return;
    if (replay && !segRef.current.playing) await playReplay(replay.noteId);
    if (!wanted()) return;
    const key = exerciseRef.current ? exerciseKey(exerciseRef.current) : null;
    if (key && !segRef.current.playing && !shownRef.current.has(key) && !verdictOnlyRef.current) {
      // The wait for the count-in now holds music, so it isn't counted as lag.
      timerRef.current.stop();
      await playExample();
    }
    if (!wanted()) return;
    if (onCueRef.current && !topRef.current) {
      // Theirs to start: playing begins the take, "go" begins the count-in.
      setPending(false);
      timerRef.current.stop();
      if (!segRef.current.playing && !clickRef.current) setPhase("listening");
      return;
    }
    // Time to put hands on the bass. Saying something in it still cancels the click.
    await new Promise((r) => setTimeout(r, READY_PAUSE_MS));
    if (!wanted()) return;
    setPending(false);
    if (segRef.current.playing) {
      lateArmRef.current = true;
      return;
    }
    // A click that began some other way is being played to: its notes stay as they are.
    if (clickRef.current) return;
    startClick();
  }, [startClick, playExample, playReplay]);

  // --- talking to Claude ----------------------------------------------------------
  const ask = useCallback(
    async (kind: LiveRequest["kind"], words: string | null, opts: { take?: TakeBundle | null; clicked?: boolean; late?: boolean; frames?: string[]; hand?: boolean; labels?: string[]; userLine?: string; heard?: HeardPhrase; step?: Step } = {}) => {
      abortRef.current?.abort();
      stopShow();
      showNext();
      const abort = new AbortController();
      abortRef.current = abort;
      lateArmRef.current = false;
      // A turn that was still being answered: joined to this one, or remembered.
      const open = openRef.current;
      openRef.current = null;
      if (open) {
        const cut = cutOff(open.turn, words);
        if (words !== cut.words) {
          words = cut.words;
          opts = { ...opts, frames: opts.frames?.length ? opts.frames : open.frames, hand: opts.hand || open.hand };
        }
        historyRef.current = addTurns(historyRef.current, ...cut.turns);
      }
      const turn: OpenTurn = { kind, words, userLine: opts.userLine ?? words ?? "", heard: "" };
      openRef.current = { turn, abort, frames: opts.frames ?? [], hand: opts.hand ?? false };
      const muted = () => mutedRef.current === abort;
      liveRef.current?.answer(opts.heard?.delegation ?? null);
      setPhase("thinking");
      const sg = songRef.current;
      const req: LiveRequest = {
        kind,
        personality: setupRef.current.personality,
        quiet: verdictOnlyRef.current,
        mode: modeRef.current,
        history: historyRef.current,
        words,
        take: opts.take ?? (kind === "question" ? lastBundleRef.current : null),
        takeLines: takeLinesRef.current.slice(-10),
        weakSpots: spotsFor(allSpotsRef.current, modeRef.current === "tab" ? (sg?.id ?? null) : null),
        exercise: exerciseRef.current,
        tab: modeRef.current === "tab" && sg ? tabContext(sg.tab, sg.title, practiceRef.current.drilling(exerciseRef.current) ? wholeRef.current.section : sectionRef.current) : null,
        frames: opts.frames ?? [],
        handQuestion: opts.hand ?? false,
        frameLabels: opts.labels,
        level: setupRef.current.level,
        last: lastLessonRef.current,
        plan: modeRef.current === "tab" ? planCtxRef.current : null,
        goalProgress: opts.take ? goalProgressRef.current : null,
      };
      let text = "";
      let raw = "";
      let capped = false;
      let arm = false;
      let example = false;
      let replay: { noteId: number | null } | null = null;
      let failed = false;
      let song: { top: boolean } | null = null;
      const maxSentences = verdictOnlyRef.current ? 1 : MAX_SENTENCES;
      setCaption("");
      await streamCoach(
        req,
        (e: LiveEvent) => {
          if (abort.signal.aborted) return;
          if (e.type === "text") {
            if (capped) return;
            if (phaseRef.current === "thinking" && !muted()) setPhase("speaking");
            // Hard cap on length: the rest is dropped, spoken and shown alike.
            raw += e.delta;
            const cut = capSentences(raw, maxSentences);
            capped = cut.done;
            const next = cut.text;
            const delta = next.slice(text.length);
            text = next;
            turn.heard = text;
            setCaption(text);
            mark("firstText");
            if (delta && !muted()) mouth().feed(delta);
          } else if (e.type === "text_end") {
            if (!muted()) void mouth().flush();
          } else if (e.type === "exercise") {
            setOpening(null);
            if (modeRef.current === "tab") sectionRef.current = null;
            applyExercise(e.exercise, 0, !!opts.take);
            arm = true;
          } else if (e.type === "section") {
            setOpening(null);
            arm = applySection(e.section, !!opts.take) || arm;
          } else if (e.type === "music") {
            song = { top: e.top };
          } else if (e.type === "guide") {
            setGuide(e.guide);
          } else if (e.type === "example") {
            example = true;
          } else if (e.type === "replay") {
            replay = { noteId: e.noteId };
          } else if (e.type === "goal") {
            saveGoal(e);
          } else if (e.type === "done") {
            claudeUsdRef.current += e.costUsd;
          } else if (e.type === "error") {
            failed = true;
          }
        },
        abort.signal,
        () => void refreshUsage(),
      );
      if (abort.signal.aborted) return;
      openRef.current = null;
      const userLine = turn.userLine;
      if (failed && !text) {
        // Claude can't be reached: the browser's own verdict, and the lesson goes on by itself.
        const go = (opts.step && practiceRef.current.alone(opts.step)) ?? (opts.take ? nextGo(localVerdict(lastTakeMeasurementsRef.current!), exerciseRef.current?.bpm ?? null, ceiling()) : null);
        text = go?.say ?? "I can't reach the coach right now. Ask me again in a bit.";
        setCaption(text);
        say("coach", text);
        if (!muted()) {
          setPhase("speaking");
          mouth().feed(`${text} `);
        }
        if (go && go.bpm !== null && opts.clicked && exerciseRef.current) {
          setUp(go);
          arm = true;
        }
      } else {
        say("coach", text.trim() || (arm ? "Here's the click." : "…"));
      }
      const exNote = arm && exerciseRef.current ? ` [set: ${exerciseRef.current.label} @ ${exerciseRef.current.bpm} bpm ×${exerciseRef.current.reps}]` : "";
      historyRef.current = addTurns(
        historyRef.current,
        { role: "user", text: userLine.slice(0, 1500) || "(take)" },
        { role: "assistant", text: (text.trim() + exNote).slice(0, 1500) || "(no reply)" },
      );
      const stored = storedTakesRef.current;
      if (opts.take && stored.length) stored[stored.length - 1].feedbackText = text.trim();
      if (phaseRef.current === "off") return;
      if (arm && exerciseRef.current) {
        const ex = exerciseRef.current;
        liveRef.current?.note(`The app set the next exercise: ${ex.label} at ${ex.bpm} bpm. It counts them in by itself.`);
      }
      if (example && exerciseRef.current) {
        shownRef.current.delete(exerciseKey(exerciseRef.current));
        arm = true;
      }
      const wants = song as { top: boolean } | null;
      if (wants) {
        const why = await turnMusic(true);
        if (abort.signal.aborted || isOff()) return;
        if (why) {
          say("coach", why);
          setCaption(why);
          if (!muted()) mouth().feed(`${why} `);
        } else if (wants.top) arm = setTopRef.current(null) !== null || arm;
        else arm ||= exerciseRef.current !== null;
      }
      // They began before the count-in, so the lesson still owes them one. It stopped there, and
      // the owner asked "is this on me, or are you gonna count me in?"
      if (opts.late && !words && !arm && exerciseRef.current) arm = true;
      // After hearing the mistake, it's their turn to fix it.
      if (replay && exerciseRef.current) arm = true;
      const resume = owedRef.current.due({ exercise: exerciseRef.current !== null, armed: arm }) && kind === "question";
      if (arm || resume) await armAfterSpeech(replay ?? undefined);
      else {
        await mouth().flush();
        if (pendingArmRef.current) return;
        if (phaseRef.current === "speaking" || phaseRef.current === "thinking") setPhase("listening");
      }
    },
    [applyExercise, applySection, armAfterSpeech, refreshUsage, showNext, stopShow, turnMusic],
  );
  const lastTakeMeasurementsRef = useRef<TakeResult["measurements"] | null>(null);

  // --- the song's plan ---------------------------------------------------------------
  const saveGoal = (g: Extract<LiveEvent, { type: "goal" }>) => {
    const h = planRef.current;
    if (!h || modeRef.current !== "tab") return;
    const v = h.now();
    const parts = g.parts.length ? partsNamed(v, g.parts) : v.parts.map((p) => p.from);
    const today = todayHere();
    if (!parts || g.by <= today) return say("app", parts ? "That date has passed, so the goal wasn't changed." : "Those parts aren't in this song, so the goal wasn't changed.");
    h.update((p) => setGoal(h.song, p, { parts, speed: g.speedPercent, by: g.by }, today));
    planCtxRef.current = planContext(h.now(), today);
    say("app", `Goal saved: ${planCtxRef.current.goal}.`);
  };

  /** Adds a take to the song's progress. True when it finished learning these bars. */
  const track = (result: TakeResult): boolean => {
    const h = planRef.current;
    const m = result.measurements;
    goalProgressRef.current = null;
    if (!h || !m.section || !m.match || !m.exercise || !writtenBpmRef.current) return false;
    const { fromBar, toBar } = m.section;
    const bars = barResults(m.match, { bpm: m.exercise.bpm, beatsPerBar: m.exercise.beatsPerBar, barOffset: fromBar - 1, complete: m.complete, unsure: unsureNotes(m), dead: deadNotes(m) });
    if (!bars.length) return false;
    bars.forEach((b) => playedBarsRef.current.add(b.bar));
    const speed = Math.round(((m.ownTempoBpm ?? m.exercise.bpm) / writtenBpmRef.current) * 1000) / 10;
    const done = (v: SongView) => {
      for (let b = fromBar; b <= toBar; b++) if (["new", "learning"].includes(barStatus(v, b))) return false;
      return true;
    };
    const before = done(h.now());
    const today = todayHere();
    h.update((p) => recordTake({ ...h.now(), plan: p }, bars, speed, today));
    const v = h.now();
    const learned = !before && done(v);
    const what = `Bars ${fromBar}-${toBar} (${rangeName(v, fromBar, toBar)})`;
    const next = todays(v, today).focus;
    const missed = bars.filter((b) => !b.clean).map((b) => b.bar);
    goalProgressRef.current = learned
      ? `${what}: ${CLEAN_RUN} of ${CLEAN_RUN}, learned now. Next up: bars ${next.from}-${next.to} (${next.name}) at ${next.speed}%.`
      : `${what}: ${done(v) ? "already learned" : `${cleanInRow(v, fromBar, toBar)} of ${CLEAN_RUN} clean takes in a row at goal speed`}. Goal speed ${v.speed}% = ${goalBpm()} bpm; this take ${Math.round(speed)}%${missed.length ? `, not clean in bar ${missed.join(", ")}` : ""}.`;
    return learned;
  };
  const goalBpm = () => Math.round((writtenBpmRef.current * (planRef.current?.now().speed ?? 100)) / 100);
  /** The local loop speeds up after a clean take, but not past this (`nextGo`). */
  const ceiling = () => (sectionRef.current && planRef.current ? goalBpm() : null);

  /**
   * Says a verdict the browser worked out itself, then counts in what follows: one path for
   * one-word mode, live mode and Claude not answering. The count-in is asked for before the
   * words are spoken, so "stop" said over them cancels it. Asked for afterwards, it began anyway.
   */
  const sayLocal = (line: string, o: { countIn: boolean }) => {
    setCaption(line);
    setPhase("speaking");
    mouth().feed(`${line} `);
    if (o.countIn) return void armAfterSpeech();
    void mouth()
      .flush()
      .then(() => {
        if (phaseRef.current === "speaking") setPhase("listening");
      });
  };

  /**
   * Puts the first bars with bass on the stand, to be led into by the song from its first bar.
   * At their goal speed unless they named one: much slower, a recording is hard to listen to.
   * The name of the part they join at, or null when there's no song to do it with.
   */
  const setTop = (speed: number | null): string | null => {
    const h = planRef.current;
    const first = h && modeRef.current === "tab" ? h.song.playable.findIndex(Boolean) + 1 : 0;
    if (!h || !first) return null;
    const v = h.now();
    const part = v.parts.findLast((p) => p.from <= first);
    setOpening(null);
    if (!applySection({ fromBar: first, toBar: Math.min(part?.to ?? first, first + TOP_BARS - 1), speedPercent: speed ?? v.speed })) return null;
    topRef.current = true;
    // The song shows them how it goes.
    if (exerciseRef.current) shownRef.current.add(exerciseKey(exerciseRef.current));
    return part?.name ?? `bar ${first}`;
  };
  const setTopRef = useRef(setTop);
  setTopRef.current = setTop;

  /** The song from its first bar; they join when the bass comes in. */
  const startTop = async (speed: number | null = null) => {
    dropReply();
    setOpening(null);
    mouth().hush();
    stopShow();
    setPending(false);
    const asked = ++topAsked.current;
    const why = await turnMusic(true);
    // Something else was asked for while the recording loaded.
    if (isOff() || clickRef.current || openRef.current || asked !== topAsked.current) return;
    const where = why ? null : setTop(speed);
    const line = where ? `From the top. Listen, and come in at ${where}.` : (why ?? "Open a song first, then I can play it.");
    say("coach", line);
    historyRef.current = addTurns(historyRef.current, { role: "user", text: "(asked for the song from the top)" }, { role: "assistant", text: line });
    sayLocal(line, { countIn: where !== null });
  };
  const topAsked = useRef(0);

  /** Straight into these bars, with no wait for Claude. `asked`: they named a speed. */
  const startFocus = async (f: Focus, asked = false) => {
    setOpening(null);
    if (!applySection({ fromBar: f.from, toBar: f.to, speedPercent: f.speed })) {
      return ask("question", "[app] Pick a short section to start on and call set_section. One short sentence.", { userLine: "(start)" });
    }
    const goal = planRef.current?.now().speed ?? 100;
    const named = asked ? `${f.name.replace(/^./, (c) => c.toUpperCase())} at ${f.speed} percent.` : focusLine(f, goal);
    // What passing means is said once a lesson; the screen keeps showing it.
    const line = goalSaidRef.current || verdictOnlyRef.current ? named : `${named} ${goalSaid(f.speed >= goal)}`;
    goalSaidRef.current = true;
    say("coach", line);
    setCaption(line);
    historyRef.current = addTurns(historyRef.current, { role: "user", text: `(chose ${f.name})` }, { role: "assistant", text: `${line} [set: bars ${f.from}-${f.to} at ${f.speed}%]` });
    setPhase("speaking");
    mouth().feed(`${line} `);
    await armAfterSpeech();
  };

  const goalSaidRef = useRef(false);

  const answerOpening = (choice: "focus" | "spot" | "pick") => {
    const o = openingRef.current;
    if (!o) return;
    // The question stays up while something else is answered, so a reply may still be coming.
    dropReply();
    setOpening(null);
    mouth().hush();
    if (choice === "focus") void startFocus(o.focus);
    else if (choice === "spot" && o.spot) void ask("question", `Let's work on this: ${o.spot.issue}`, { userLine: o.spot.label });
    else void ask("question", "[app] They left it to you. Set plan.next, or something for their top weak spot, and say what it is. One short sentence.", { userLine: "You pick." });
  };

  // --- finishing a take ------------------------------------------------------------
  finishTakeRef.current = ({ words = null, complete, heard }) => {
    const ctx = getAudioContext();
    const ring = ringRef.current;
    const clicked = clickRef.current;
    const exerciseMode = clicked !== null;
    stopClick();
    segRef.current.stop();
    if (!exerciseMode) dropVoice();
    const notes = notesRef.current;
    notesRef.current = [];
    if (notes.length) heardBassRef.current = true;
    const start = takeStartRef.current;
    takeStartRef.current = null;
    // A count-in that waited for them to stop playing around.
    const late = lateArmRef.current;
    lateArmRef.current = false;
    if (!ctx || !ring || (!notes.length && !words)) {
      if (phaseRef.current !== "off") setPhase("listening");
      if (late && !words && phaseRef.current !== "off") void armAfterSpeech();
      if (exerciseMode && phaseRef.current !== "off") {
        clearLive();
        const none = nothingHeard(heardBassRef.current);
        say("coach", none);
        setCaption(none);
        setPhase("speaking");
        void mouth()
          .speak(none)
          .then(() => {
            if (phaseRef.current === "speaking") setPhase("listening");
          });
      }
      return;
    }
    // Timed from the last note they played, which is when they start waiting.
    if (notes.length) timerRef.current.start("take", performance.now() - Math.max(0, ctx.currentTime - Math.max(...notes.map((n) => n.ctx))) * 1000);
    if (!notes.length && words) {
      // Spoke during a click without playing: just a question.
      handlePhrase(words, heard);
      return;
    }
    const first = notes.reduce((m, n) => Math.min(m, n.ctx), Infinity);
    const sliceFrom = Math.min(first, start ?? first) - 0.2;
    const { samples, startTime } = takeSound(ring, sliceFrom, depsRef.current.latencySec(), ctx.currentTime);
    // Without the click, a take is still checked against the exercise if it
    // lines up with it (played at their own tempo); otherwise it's free play.
    // Something else is already on the stand while the screen still shows what they just played
    // again: that isn't an attempt at notes they haven't seen.
    const unseen = !exerciseMode && showNextRef.current !== null && (!exercise || !exerciseRef.current || exerciseKey(exercise) !== exerciseKey(exerciseRef.current));
    const ex = unseen ? null : exerciseRef.current;
    const sec = modeRef.current === "tab" && ex ? sectionRef.current : null;
    const result = analyzeTake({
      mode: ex ? (sec ? "tab" : "coach") : "free",
      exercise: ex,
      expected: ex ? expectedRef.current : null,
      align: !exerciseMode && ex ? { notesPerRep: ex.notes.length } : undefined,
      section: sec && songRef.current ? { song: songRef.current.title, ...sec } : null,
      notes,
      samples,
      sampleRate: ring.sampleRate,
      samplesStart: startTime,
      durationSec: ctx.currentTime - (start ?? first),
      reference: setupRef.current.reference,
      neck: neckRef.current,
      cameraOn: depsRef.current.cameraLive,
      hands: handsRef.current,
      candidates: candidatesRef.current,
      complete,
      noteModel: noteModelRef.current,
    });
    handsRef.current = [];
    // A knocked string isn't their last take: "how was that?" must still mean the real one.
    if (isBump({ notes: notes.length, clicked: exerciseMode, matched: result.match !== null }) && (!words || lastBundleRef.current)) {
      stillsRef.current = [];
      candidatesRef.current = [];
      timerRef.current.stop();
      if (words) return handlePhrase(words, heard);
      if (phaseRef.current !== "off") setPhase("listening");
      if (late) void armAfterSpeech();
      return;
    }
    // Played before the count-in: the tab must be the one it was checked against.
    showNext();
    const progress = progressOf(takeAudioRef.current?.result.measurements ?? null, result.measurements);
    if (result.match) takeAudioRef.current = { audio: { samples, sampleRate: ring.sampleRate, startTime, notes }, result };
    takeStillsRef.current = { at: performance.now(), stills: stillsRef.current };
    stillsRef.current = [];
    setLastTake(result);
    if (result.match) {
      setLive(result.match.notes);
      setStrays(result.match.extras.map((n) => n.timeMs));
    }
    const m = result.measurements;
    const attempt = result.match !== null;
    lastTakeMeasurementsRef.current = m;
    const bundle: TakeBundle = { ...takeBundle(m), progress };
    lastBundleRef.current = bundle;
    const line = takeLine(m);
    takeLinesRef.current = [...takeLinesRef.current, line].slice(-30);
    for (const h of m.posture.habits) bump(habitReason(h.flag, h.finger));
    for (const [k, v] of Object.entries(m.sound.counts)) bump(`sound: ${k}`, v ?? 0);
    // A first note missed or late means the start caught them out: a longer count-in next time.
    const opened = result.match?.notes[0];
    if (exerciseMode && ex && opened && (opened.verdict !== "hit" || opened.band === "off")) startedRef.current.delete(exerciseKey(ex));
    const s = m.match?.summary;
    storedTakesRef.current.push({
      exercise: m.exercise,
      barStart: m.section?.fromBar ?? null,
      barEnd: m.section?.toBar ?? null,
      bpm: m.ownTempoBpm ?? m.exercise?.bpm ?? null,
      meanAbsMs: s?.meanAbsMs ?? null,
      biasMs: s?.biasMs ?? null,
      missCount: s ? s.missed + s.wrong : 0,
      extraCount: s?.extras ?? 0,
      techniqueFlags: m.techniques?.counts ?? {},
      postureFlags: m.posture.habits,
      feedbackText: "",
    });

    // Playing around isn't a take to judge: no comment unless asked. A
    // question ("how was that?") still gets this take with it.
    if (!attempt && !words) {
      say("app", line);
      liveRef.current?.note(`They played on their own, not the exercise: ${line}. Don't comment unless they ask.`);
      if (phaseRef.current !== "off") setPhase("listening");
      if (late) void armAfterSpeech();
      return;
    }
    // Kept now, not only at "that's it for today": a closed tab is how most lessons end.
    saveLessonSoFar({ at: Date.now(), ...lessonSoFar(storedTakesRef.current.length, m) }, storedTakesRef.current.length);
    const learnedNow = track(result);
    const looping = practiceRef.current.drilling(m.exercise);
    cleanRunRef.current = attempt && !looping && localVerdict(m).fix === "clean" ? cleanRunRef.current + 1 : 0;
    setCleanRun(cleanRunRef.current);
    // Started on their own cue: the lesson goes on, but at their tempo, so there's no speed to raise.
    const cued = !exerciseMode && attempt && onCueRef.current;
    const flows = exerciseMode || cued || (late && attempt);
    const plainGo = () => {
      const v = localVerdict(m);
      const now = exerciseRef.current?.bpm ?? null;
      return cued && v.fix === "clean" ? { say: "Clean.", bpm: now } : nextGo(v, now, ceiling());
    };
    // Without the click there is no next take to change.
    let step = attempt && !words && exerciseMode ? practiceRef.current.after(m, ceiling()) : null;
    // Claude is never asked in one-word mode.
    if (step && verdictOnlyRef.current) step = practiceRef.current.alone(step);
    if (step?.stuck) bundle.stuck = step.stuck;

    if (verdictOnlyRef.current && !words) {
      const v = localVerdict(m);
      chime(ctx, v.word === "Clean");
      // These bars are learned, so this mode moves to the next ones by itself.
      const onto = learnedNow ? todays(planRef.current!.now(), todayHere()).focus : null;
      const line = onto ? `${v.word}. Now ${onto.name}.` : (step?.word ?? v.word);
      say("coach", line);
      // This mode keeps the loop going on its own: faster when clean, slower when not.
      const go = step ?? (exerciseRef.current ? plainGo() : null);
      if (flows && onto) applySection({ fromBar: onto.from, toBar: onto.to, speedPercent: onto.speed }, true);
      else if (go) setUp(go);
      sayLocal(line, { countIn: flows && (onto !== null || (go !== null && go.bpm !== null)) });
      return;
    }
    // The verdict is already known here, so it's said at once instead of waiting for Claude:
    // always in live mode, and in quiet mode when it's plain. Claude picks what comes after a run
    // of clean takes, learned bars or a mistake that won't go away.
    const forClaude = !!words || learnedNow || cleanRunRef.current >= CLEAN_RUN || step?.stuck != null;
    const live = liveRef.current !== null;
    // A glance at their hands now and then, the way a teacher looks up from the sound.
    const stills = takeStillsRef.current.stills;
    const habits = m.posture.habits.length > 0;
    // Not on the way into a loop of hard notes or back out: that's decided, and Claude doesn't know.
    const moving = !forClaude && step?.exercise != null;
    const glance = !moving && !cued && (forClaude || !live) && !habits && stills.length > 0 && cameraTakesRef.current++ % GLANCE_EVERY === 0;
    if (!forClaude && (live || cued || moving || (step && isObvious(step) && !habits && !glance))) {
      // The sentence names the tempo the click will play, which a song's goal speed can hold back.
      const go = step ?? plainGo();
      say("app", line);
      liveRef.current?.note(`Measured, the last take: ${line}`);
      say("coach", go.say);
      historyRef.current = addTurns(historyRef.current, { role: "user", text: `Take: ${line}` }, { role: "assistant", text: go.say + (step?.exercise ? ` [set: ${step.exercise.label} @ ${step.exercise.bpm} bpm]` : "") });
      storedTakesRef.current[storedTakesRef.current.length - 1].feedbackText = go.say;
      setUp(go);
      sayLocal(go.say, { countIn: flows && exerciseRef.current !== null && go.bpm !== null });
      return;
    }
    // Passed. The dots stay full until the next take is judged.
    if (cleanRunRef.current >= CLEAN_RUN) cleanRunRef.current = 0;
    let frames = habits ? result.keyframes.slice(0, MAX_KEYFRAMES).map((k) => k.dataUrl) : [];
    let labels = frames.map((_, i) => `during the take: ${result.keyframes[i].reason}`);
    if (glance) {
      frames = spreadStills(stills, 2).map((s) => s.dataUrl);
      labels = frames.map(() => "a glance during the take");
    }
    say("app", line);
    if (words && !heard) say("you", words);
    void ask("take", words, { take: bundle, clicked: exerciseMode, late: late && attempt, frames, labels, heard, step: step ?? undefined, userLine: `Take: ${line}${words ? `. Player said: "${words}"` : ""}` });
  };

  /**
   * Puts what comes next on the stand, another speed or other notes. It's there at once, so
   * whatever cuts the coach off, "again" or a question, the next click plays it. The screen
   * follows when the coach has finished talking: the last take's colours stay up until then.
   */
  const setUp = (s: { bpm: number | null; exercise?: Exercise | null; change?: Step["change"] }): void => {
    if (!s.exercise) {
      const ex = exerciseRef.current;
      if (ex && s.bpm !== null && s.bpm !== ex.bpm) applyExercise(withBpm(ex, s.bpm), barOffsetRef.current, true);
      return;
    }
    if (s.change === "drill") {
      wholeRef.current = { section: sectionRef.current, barOffset: barOffsetRef.current };
      sectionRef.current = null;
      applyExercise(s.exercise, 0, true);
    } else {
      sectionRef.current = wholeRef.current.section;
      applyExercise(s.exercise, wholeRef.current.barOffset, true);
    }
  };
  const bump = (k: string, n = 1) => flagCountsRef.current.set(k, (flagCountsRef.current.get(k) ?? 0) + n);

  /**
   * Drops the reply still being written, and remembers it as cut off. Otherwise
   * the exercise it was about to set arrives in the middle of what they asked for
   * instead, and a running click is graded against the wrong notes.
   */
  const dropReply = () => {
    const open = openRef.current;
    if (!open) return;
    open.abort.abort();
    openRef.current = null;
    historyRef.current = addTurns(historyRef.current, ...cutOff(open.turn, null).turns);
  };

  // --- what the player says ----------------------------------------------------------
  const endSessionRef = useRef<() => void>(() => {});
  /**
   * `heard` is set for live mode, where the voice has already heard the words
   * too: it answers small things itself, and only what it hands over is ours.
   */
  const handlePhrase = (raw: string, heard?: HeardPhrase) => {
    if (phaseRef.current === "off") return;
    const settle = () => heard?.delegation && liveRef.current?.settle(heard.delegation);
    if (!clickRef.current) dropVoice();
    const intent = parseIntent(raw);
    const o = openingRef.current;
    if (o && !clickRef.current && planRef.current && intent?.type !== "top") {
      const v = planRef.current.now();
      const named = partAsked(v, raw);
      if (isYes(raw) || named !== null) {
        // Playing around when they answered: the answer is what matters.
        segRef.current.stop();
        notesRef.current = [];
        takeStartRef.current = null;
        say("you", raw);
        settle();
        // Any part they name is started here, so it can't turn into something else.
        const there = named === null || v.parts.findLast((p) => p.from <= o.focus.from)?.from === named;
        if (!there) openingRef.current = { ...o, focus: todays(v, todayHere(), named).focus };
        return answerOpening("focus");
      }
    }
    const v = modeRef.current === "tab" && (intent?.type === "ask" || intent?.type === "music" || intent?.type === "top") ? planRef.current?.now() : undefined;
    // "Verse one at 75 percent" needs no thought, so it doesn't wait for any.
    const asked = v ? sectionAsked(v, raw) : null;
    const command = intent !== null && (intent.type !== "ask" || asked !== null);
    if (heard) {
      if (raw.trim() && !heard.repeat) {
        lastHeardRef.current = raw;
        say("you", raw);
      }
      // A command was carried out when it was first heard.
      if (heard.repeat && command) return void settle();
    }
    // Without headphones the singer is in the mic too, and would stop the song by singing.
    if (clickRef.current?.music && !setupRef.current.headphones && !command && !hasWake(raw) && !heard?.delegation) return void settle();
    const bassActive = segRef.current.playing || clickRef.current !== null;
    // Nothing is being played in the count-in, so what's said there is for the coach.
    const where = heardDuring({ click: clickRef.current !== null, countIn: phaseRef.current === "countin" || talkedInCountInRef.current, notes: notesRef.current.length, around: bassActive });
    // Live mode has the player's own mic, so a plain command counts mid-click.
    if (!speechCounts(raw, where) && !(heard && command && !(where === "take" && intent.type === "ask"))) return void settle();
    // Not handed over (yet): the live voice may be answering it. It must not cost them the count-in.
    // It did: "okay, let me redo it" stopped the click and got "No rush" for an answer.
    if (heard && !heard.delegation && intent && !command) return;
    // A question stops the count-in, or the one about to start. It comes back after the answer.
    if (command) owedRef.current.clear();
    else if (where === "countin" || pendingArmRef.current || showRef.current) owedRef.current.cancelled();
    // Speaking ends a take that's under way.
    if (bassActive && !command) {
      const ours = !heard || heard.delegation !== null;
      if (heard?.delegation) liveRef.current?.answer(heard.delegation);
      const again = heard && ours ? { ...heard, repeat: true } : undefined;
      finishTakeRef.current({ words: ours && intent?.type === "ask" ? intent.text : null, complete: false, heard: again });
      return;
    }
    const wasTop = clickRef.current?.top === true && phaseRef.current === "countin";
    if (bassActive) {
      stopClick();
      segRef.current.stop();
      notesRef.current = [];
      takeStartRef.current = null;
      setPhase("listening");
    }
    if (!intent) {
      if (heard?.delegation) {
        liveRef.current?.answer(heard.delegation);
        void mouth().speak("Didn't catch that.");
      }
      return;
    }
    if (!heard || command) mouth().hush();
    stopShow();
    setPending(false);
    lateArmRef.current = false;
    if (command) timerRef.current.stop();
    else timerRef.current.start("question", performance.now());
    if (command) settle();
    const you = (text: string) => !heard && say("you", text);
    switch (intent.type) {
      case "end":
        you(raw);
        endSessionRef.current();
        return;
      case "verdict":
        you(raw);
        verdictOnlyRef.current = intent.on;
        setVerdictOnlyState(intent.on);
        void mouth().speak(intent.on ? "Okay, one word." : "Okay, full answers.");
        return;
      case "live":
        you(raw);
        if (intent.on) void goLive();
        else void goQuiet();
        return;
      case "cue":
        you(raw);
        setOnCue(intent.on);
        // A setting, not a new request: what the coach is about to set still comes, started this way.
        if (openRef.current) return;
        if (intent.on) return sayLocal("Okay. Start whenever you're ready.", { countIn: false });
        return sayLocal("Okay, I'll count you in.", { countIn: exerciseRef.current !== null });
      case "music":
        you(raw);
        if (asked) dropReply();
        void turnMusic(intent.on).then((why) => {
          if (isOff() || clickRef.current || openRef.current) return;
          if (asked && !why) return startAsked(asked);
          sayLocal(why ?? (intent.on ? "Music's on." : "Music's off."), { countIn: exerciseRef.current !== null });
        });
        return;
      case "top": {
        you(raw);
        if (modeRef.current !== "tab" || !songRef.current) return sayLocal("Open a song first, then I can play it.", { countIn: false });
        // "Start with the intro", and the intro has bass in it: those bars, as with any part.
        const part = asked && !musicRef.current && asked.from !== null ? v!.parts.find((p) => p.from === asked.from) : undefined;
        if (part && planRef.current!.song.playable.slice(part.from - 1, part.to).some(Boolean)) {
          dropReply();
          return startAsked(asked!);
        }
        return void startTop(speedAsked(raw));
      }
      case "again":
        if (!exerciseRef.current) return void ask("question", raw);
        // With the song playing, "from the top" is the top of the song.
        if (musicRef.current && modeRef.current === "tab" && /\bfrom the (top|start|beginning)\b/i.test(raw)) return void startTop(sectionRef.current?.speedPercent ?? null);
        dropReply();
        if (wasTop) topRef.current = true;
        startClick();
        return;
      case "example":
        you(raw);
        if (!exerciseRef.current) return void ask("question", raw);
        dropReply();
        shownRef.current.delete(exerciseKey(exerciseRef.current));
        void armAfterSpeech();
        return;
      case "replay": {
        you(raw);
        dropReply();
        const t = takeAudioRef.current?.result.match;
        if (!t) return void mouth().speak("Play something first, then I'll play it back.");
        // Same path as a replay the coach chose: hear it, then it's their turn.
        setPhase("speaking");
        const intro = replayIntro(noteToReplay(t, null));
        setCaption(intro);
        void mouth().speak(intro);
        void armAfterSpeech({ noteId: null });
        return;
      }
      case "stop":
        dropReply();
        stopClick();
        setPhase("listening");
        return;
      case "ask": {
        you(intent.text);
        if (asked) {
          dropReply();
          return startAsked(asked);
        }
        if (intent.hand && depsRef.current.cameraLive) {
          void askAboutHands(intent.text, heard);
        } else {
          void ask("question", intent.text, { heard });
        }
      }
    }
  };
  onPhraseRef.current = handlePhrase;

  /** A part, a speed or both, straight onto the stand. */
  const startAsked = (a: { from: number | null; speed: number | null }): void => {
    const v = planRef.current!.now();
    const s = sectionRef.current ?? wholeRef.current.section;
    const f = a.from === null && s ? { ...todays(v, todayHere()).focus, from: s.fromBar, to: s.toBar, name: rangeName(v, s.fromBar, s.toBar) } : todays(v, todayHere(), a.from ?? undefined).focus;
    void startFocus({ ...f, speed: a.speed === null ? f.speed : Math.max(40, Math.min(100, a.speed)) }, a.speed !== null);
  };

  const askAboutHands = async (text: string, heard?: HeardPhrase) => {
    // The live voice says its own "Okay."
    if (!liveRef.current) {
      setPhase("speaking");
      void voiceRef.current.speak("Let me look.");
    }
    const v = depsRef.current.video();
    // They stopped playing to ask, so what matters is mostly in the pictures from the take.
    const recent = performance.now() - takeStillsRef.current.at < 90_000;
    const kf = recent ? (lastTake?.keyframes ?? []).slice(0, 1).map((k) => ({ url: k.dataUrl, label: `while playing: ${k.reason}` })) : [];
    const played = recent ? spreadStills(takeStillsRef.current.stills, 2).map((s) => ({ url: s.dataUrl, label: "while playing" })) : [];
    const pics = [...kf, ...played];
    const now = v ? captureFrame(v, handCrop(lastHandsRef.current, v.videoWidth, v.videoHeight)) : null;
    if (now) pics.push({ url: now, label: "just now" });
    const sent = pics.slice(-MAX_KEYFRAMES);
    await ask("question", text, { frames: sent.map((p) => p.url), labels: sent.map((p) => p.label), hand: true, heard });
  };

  // --- live and quiet ------------------------------------------------------------------
  /** What the live voice should know when it joins. */
  const liveContext = () => {
    const sg = modeRef.current === "tab" ? songRef.current : null;
    const ex = exerciseRef.current;
    return [
      sg ? `They are practising the song "${sg.title}".` : "They are practising bass exercises.",
      ...(sg && planCtxRef.current?.goal ? [`Their goal: ${planCtxRef.current.goal}.`] : []),
      ex ? `Current exercise: ${ex.label} at ${ex.bpm} bpm.` : "No exercise is set yet.",
      ...takeLinesRef.current.slice(-5).map((l) => `Earlier take: ${l}`),
      ...spotsFor(allSpotsRef.current, sg?.id ?? null, 5).map((w) => `Known weak spot: ${w.issue}`),
    ].join("\n");
  };

  const goLiveNo = useRef(0);
  const goLive = async () => {
    const audio = getAudioContext();
    if (voiceModeRef.current !== "quiet" || !audio || isOff()) return;
    if (!usageRef.current?.liveAllowed) {
      setLiveNote("Live mode isn't on for this account. It needs OPENAI_API_KEY and COACH_LIVE_USERS on the server.");
      void voiceRef.current.speak("Live mode isn't set up yet.");
      return;
    }
    setLiveNote(null);
    setVoiceMode("connecting");
    // Ending the session or going quiet while it connects must win.
    const no = ++goLiveNo.current;
    const wanted = () => no === goLiveNo.current && !isOff() && voiceModeRef.current === "connecting";
    try {
      const opened: LiveVoice = await LiveVoice.open({
        audio,
        bassId: input.deviceId,
        micId: setupRef.current.voiceMicId,
        personality: setupRef.current.personality,
        context: liveContext(),
        onPhrase: (p) => handlePhraseRef.current(p.text, p),
        // A line the live voice never says is said by the quiet one.
        unsaid: { say: (text) => voiceRef.current.speak(text), stop: () => voiceRef.current.hush() },
        onInterim: setLiveInterim,
        onCaption: setCaption,
        onSpeaking: (on) => {
          if (on) mark("firstSound");
          if (on && phaseRef.current === "listening") setPhase("speaking");
          else if (!on && phaseRef.current === "speaking" && !pendingArmRef.current) setPhase("listening");
        },
        onSaid: (text, own) => {
          if (!own) return;
          // Its own small talk: logged, and told to Claude with the next question.
          say("coach", text);
          historyRef.current = addTurns(
            historyRef.current,
            { role: "user", text: lastHeardRef.current.slice(0, 1500) || "(nothing)" },
            { role: "assistant", text: text.slice(0, 1500) },
          );
        },
        onSpent: () => void refreshUsage(),
        onClosed: (why) => backToQuiet(why, opened),
      });
      // The session ended, or was switched back, while it was connecting.
      if (!wanted()) {
        void opened.close();
        return;
      }
      voiceRef.current.hush();
      voiceRef.current.stop();
      liveRef.current = opened;
      if (clickRef.current) opened.hold(true);
      else void opened.speak("I'm live.");
      setVoiceMode("live");
    } catch (err) {
      if (!wanted()) return;
      setVoiceMode("quiet");
      setLiveNote(err instanceof LiveVoiceError ? err.message : "Live mode couldn't start.");
      void voiceRef.current.speak("Live mode couldn't start. I'm still here.");
    }
  };

  /** The live voice is gone: the browser listens and speaks again. */
  const backToQuiet = (why: LiveClosed, from: LiveVoice) => {
    if (liveRef.current !== from) return;
    liveRef.current = null;
    liveDoneSecRef.current += from.seconds;
    setLiveInterim("");
    setVoiceMode("quiet");
    if (isOff()) return;
    voiceRef.current.start();
    if (phaseRef.current === "speaking") setPhase("listening");
    const reason = {
      asked: null,
      idle: "Back in quiet mode after 3 minutes without a question.",
      cap: "Back in quiet mode: this month's limit is used up, or the cost can't be tracked.",
      lost: "The live connection dropped. Back in quiet mode.",
    }[why];
    setLiveNote(reason);
    if (!clickRef.current && !segRef.current.playing) void voiceRef.current.speak("Going quiet.");
  };

  const goQuiet = async () => {
    if (voiceModeRef.current === "connecting") return setVoiceMode("quiet");
    const lv = liveRef.current;
    if (!lv) return;
    backToQuiet("asked", lv);
    await lv.close();
    void refreshUsage();
  };
  const handlePhraseRef = useRef(handlePhrase);
  handlePhraseRef.current = handlePhrase;

  // --- listening to the bass -------------------------------------------------------------
  useEffect(() => {
    if (!deps.inputLive) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    ringRef.current ??= new SampleRing(ctx.sampleRate);
    const ring = ringRef.current;
    const lat = () => depsRef.current.latencySec();
    const addNote = (time: number, midi: number | null, cents: number, kind: RawNote["kind"]) => {
      if (phaseRef.current === "off") return;
      const t = time - lat();
      const c = clickRef.current;
      // During the count-in, notes are ignored.
      const media = c ? c.clock.mediaTimeAt(t) : null;
      const timeMs = c && media !== null ? (media - c.firstBeatSec) * 1000 : null;
      if (c && timeMs !== null && timeMs < -MATCH_WINDOW_MS) return;
      notesRef.current.push({ id: noteId.current++, ctx: t, timeMs, midi, cents, kind });
    };
    const offs = [
      input.onSamples((s, t) => ring.push(s, t)),
      input.onPluck((e) => addNote(e.time, e.midi, e.cents, e.kind)),
      input.onUnclear((t) => addNote(t, null, 0, "pluck")),
      input.onOnset((t) => {
        if (phaseRef.current === "off") return;
        if (clickRef.current) return;
        let from = t - lat();
        // Playing stops the coach mid-sentence; a hand landing on the strings
        // doesn't. The reply is only silenced: its exercise still gets set, and
        // counts in once they stop.
        if (mouth().speakingRef.current || showRef.current || (pendingArmRef.current && !segRef.current.playing)) {
          if (!segRef.current.playing) {
            const began = gateRef.current.note(from, gateWindowSec(exerciseRef.current?.bpm ?? null));
            if (began === null) return;
            from = began;
          }
          mutedRef.current = openRef.current?.abort ?? null;
          mouth().hush();
          stopShow();
        }
        const ev = segRef.current.note(from);
        segRef.current.note(t - lat());
        if (ev?.type === "start") {
          notesRef.current = notesRef.current.filter((n) => n.ctx >= from - 0.05);
          handsRef.current = [];
          candidatesRef.current = [];
          stillsRef.current = [];
          takeStartRef.current = from;
          setPhase("playing");
        }
      }),
    ];
    const id = window.setInterval(() => {
      if (clickRef.current || phaseRef.current === "off") return;
      const ev = segRef.current.tick(ctx.currentTime - lat(), input.level, silenceSec(exerciseRef.current, notesRef.current, pendingArmRef.current || lateArmRef.current));
      if (ev?.type === "end") finishTakeRef.current({ complete: true });
    }, 50);
    return () => {
      offs.forEach((off) => off());
      window.clearInterval(id);
    };
  }, [deps.inputLive, input]);

  // --- watching the fretting hand ------------------------------------------------------------
  useEffect(() => {
    if (!deps.cameraLive || phase === "off") return;
    const v = deps.video();
    if (!v) return;
    const stop = trackHands(
      v,
      (f) => {
        const ctx = getAudioContext();
        const nf = neckRef.current;
        if (!ctx) return;
        // The picture lags the sound by about a frame or two.
        const t = ctx.currentTime - 0.08;
        handsRef.current.push({ ctx: t, hands: f.hands });
        if (handsRef.current.length > 1200) handsRef.current.splice(0, 300);
        lastHandsRef.current = f.hands;
        const taking = segRef.current.playing || clickRef.current !== null;
        if (taking && f.hands.length && f.at - lastStillAt.current > STILL_EVERY_MS) {
          lastStillAt.current = f.at;
          const url = captureFrame(v, handCrop(f.hands, f.width, f.height));
          if (url) stillsRef.current = addStill(stillsRef.current, { time: t, dataUrl: url });
        }
        if (!nf) {
          setHand(null);
          return;
        }
        const reading = readHand(nf, pickFrettingHand(nf, f.hands));
        setHand(reading);
        if (taking && reading.ok && reading.flags.length && f.at - lastCandidateAt.current > 400) {
          lastCandidateAt.current = f.at;
          const url = captureFrame(v, handCrop(f.hands, f.width, f.height));
          if (url) {
            for (const fl of reading.flags.slice(0, 1)) {
              candidatesRef.current = addCandidate(candidatesRef.current, {
                time: t,
                reason: habitReason(fl.flag, fl.finger),
                score: reading.score,
                noteId: null,
                dataUrl: url,
              });
            }
          }
        }
      },
      (msg) => setHandError(msg),
    );
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps.cameraLive, phase === "off"]);

  // A hidden tab is slowed down by the browser, so what it measured can't be trusted.
  useEffect(() => {
    if (phase === "off") return;
    const onShow = () => {
      if (document.visibilityState === "visible") say("app", "This tab was hidden for a while. Keep it in front, or notes get missed.");
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [phase]);

  // --- session ------------------------------------------------------------------------------
  /** `straight`: they asked to keep playing, so the opening question is skipped. So it is when their goal is one part: they've already said what they want. */
  const start = useCallback(async ({ straight = false } = {}) => {
    unlockAudio();
    setLessonEnd(null);
    setOpening(null);
    setCaption("");
    goalProgressRef.current = null;
    playedBarsRef.current = new Set();
    const h = modeRef.current === "tab" ? planRef.current : null;
    viewAtStartRef.current = h?.now() ?? null;
    planCtxRef.current = h ? planContext(h.now(), todayHere()) : null;
    historyRef.current = [];
    openRef.current = null;
    setTimings([]);
    takeLinesRef.current = [];
    storedTakesRef.current = [];
    flagCountsRef.current = new Map();
    cleanRunRef.current = 0;
    setCleanRun(0);
    goalSaidRef.current = false;
    practiceRef.current = new Practice();
    // The last lesson's take isn't "that" any more.
    lastBundleRef.current = null;
    shownRef.current = new Set();
    startedRef.current = new Set();
    takeAudioRef.current = null;
    takeStillsRef.current = { at: 0, stills: [] };
    cameraTakesRef.current = 0;
    claudeUsdRef.current = 0;
    liveDoneSecRef.current = 0;
    monthAtStartRef.current = usageRef.current?.monthUsd ?? null;
    setSessionUsd(0);
    setLiveNote(null);
    startedAtRef.current = Date.now();
    heardBassRef.current = false;
    owedRef.current.clear();
    lastLessonRef.current = loadLastLesson(Date.now());
    setLog([]);
    setPhase("listening");
    voiceRef.current.start();
    allSpotsRef.current = await loadWeakSpots();
    const sg = songRef.current;
    setWeakSpots(spotsFor(allSpotsRef.current, modeRef.current === "tab" ? (sg?.id ?? null) : null));
    if (isOff()) return;
    if (h && sg && h.song.playable.some(Boolean)) {
      const { focus } = todays(h.now(), todayHere());
      if (straight || h.now().goalParts.length === 1) return startFocusRef.current(focus);
      const top = spotsFor(allSpotsRef.current, sg.id)[0];
      const line = openingLine(h.now(), todayHere());
      setOpening({ focus, spot: top ? { label: spotLabel(top), issue: top.issue } : null });
      say("coach", line);
      setCaption(line);
      historyRef.current = addTurns(historyRef.current, { role: "user", text: "(opened the song)" }, { role: "assistant", text: line });
      setPhase("speaking");
      await voiceRef.current.speak(line);
      if (phaseRef.current === "speaking" && openingRef.current) setPhase("listening");
    } else if (modeRef.current === "tab" && sg) {
      // Hands-free from the start: the coach picks where to begin.
      await ask("question", "[app] The player opened this song in tab mode. Pick a short section to start on and call set_section. One short sentence.", {
        userLine: "(opened the song)",
      });
    } else if (setupRef.current.level) {
      // A teacher starts the lesson; the player shouldn't have to know what to ask for.
      await ask("question", "[app] The lesson is starting. Set the first exercise yourself: something they can get right within a try or two, or their top weak spot if there is one. One short sentence.", {
        userLine: "(the lesson started)",
      });
    } else {
      say("coach", "I'm listening. Ask me anything, or play.");
      await voiceRef.current.speak("I'm listening.");
    }
  }, [ask]);

  const startFocusRef = useRef(startFocus);
  startFocusRef.current = startFocus;

  const end = useCallback(async () => {
    abortRef.current?.abort();
    setOpening(null);
    stopClick();
    segRef.current.stop();
    setPending(false);
    lateArmRef.current = false;
    // The whole exercise goes back on the stand, not the few notes they were looping.
    if (practiceRef.current.drilling(exerciseRef.current)) setUp({ bpm: null, exercise: practiceRef.current.leave(), change: "whole" });
    showNext();
    openRef.current = null;
    if (voiceModeRef.current === "connecting") setVoiceMode("quiet");
    mouth().hush();
    stopShow();
    // The recap takes a while to write, so the goodbye doesn't wait for it.
    if (takeLinesRef.current.length) void mouth().speak("Good work today.");
    setPhase("thinking");
    const sg = songRef.current;
    const tabId = modeRef.current === "tab" ? (sg?.id ?? null) : null;
    const minutes = Math.round((Date.now() - startedAtRef.current) / 60000);
    let recap = "See you next time.";
    const h = tabId ? planRef.current : null;
    const played = [...playedBarsRef.current].sort((a, b) => a - b);
    const result = h && viewAtStartRef.current ? lessonResult({ ...h.now(), plan: { ...h.now().plan, bars: viewAtStartRef.current.plan.bars } }, h.now(), played) : null;
    const newNotes: PartNote[] = [];
    if (h && result) h.update((p) => ({ ...p, lastGain: result.gain }));
    if (takeLinesRef.current.length) {
      const reply = await reviewSession({
        personality: setupRef.current.personality,
        mode: modeRef.current,
        song: sg && modeRef.current === "tab" ? sg.title : null,
        tabId,
        minutes,
        takeLines: takeLinesRef.current,
        flags: [...flagCountsRef.current.entries()].map(([what, count]) => ({ what, count })).slice(0, 40),
        weakSpots: spotsFor(allSpotsRef.current, tabId, 30),
        parts: h?.now().parts.map((p) => ({ name: p.name, bars: `${p.from}-${p.to}`, note: h.now().plan.notes.find((n) => n.from === p.from)?.text ?? null })),
      });
      if (reply) {
        recap = capSentences(reply.recap, MAX_SENTENCES).text;
        const merged = mergeReview(allSpotsRef.current, reply, tabId, Date.now());
        allSpotsRef.current = merged;
        setWeakSpots(spotsFor(merged, tabId));
        void saveWeakSpots(merged);
        for (const n of reply.partNotes ?? []) {
          const from = h && partsNamed(h.now(), [n.part])?.[0];
          const part = from ? h.now().parts.find((p) => p.from === from)! : null;
          // Only about parts they played: a note on anything else would be made up.
          if (!h || !part || !n.note.trim() || !played.some((b) => b >= part.from && b <= part.to)) continue;
          h.update((p) => setNote(p, part.from, n.note));
          newNotes.push({ from: part.from, text: n.note.trim() });
        }
        const ex = exerciseRef.current;
        saveLastLesson({ at: Date.now(), recap, exercise: ex ? `${ex.label} @ ${ex.bpm} bpm` : null });
      } else {
        recap = `${takeLinesRef.current.length} takes today.`;
      }
    }
    say("coach", recap);
    setCaption(recap);
    setPhase("speaking");
    const saved = {
      mode: modeRef.current,
      tabId,
      startedAt: startedAtRef.current,
      endedAt: Date.now(),
      personality: setupRef.current.personality,
      recap,
      liveMinutes: Math.round((liveSeconds() / 60) * 10) / 10,
      takes: storedTakesRef.current,
    };
    // Saved while the recap is spoken, so closing the tab then loses nothing.
    void refreshUsage().then((usd) => saveSession({ ...saved, costUsd: Math.round(usd * 10000) / 10000 }));
    await mouth().speak(recap);
    const lv = liveRef.current;
    liveRef.current = null;
    if (result) setLessonEnd({ result, notes: newNotes });
    setPhase("off");
    setVoiceMode("quiet");
    setLiveInterim("");
    voiceRef.current.stop();
    if (lv) {
      await lv.close();
      liveDoneSecRef.current += lv.seconds;
    }
    void refreshUsage();
  }, [stopClick, stopShow, refreshUsage]);
  endSessionRef.current = () => void end();

  useEffect(
    () => () => {
      abortRef.current?.abort();
      stopShow();
      phaseRef.current = "off";
      void liveRef.current?.close();
      liveRef.current = null;
      const c = clickRef.current;
      if (c) {
        c.music?.stop();
        c.audio.pause();
        c.clock.dispose();
      }
      backingRef.current?.got.dispose();
      backingRef.current = null;
    },
    [],
  );

  const setMode = useCallback(
    (m: "coach" | "tab") => {
      modeRef.current = m;
      setModeState(m);
      if (m === "coach") {
        sectionRef.current = null;
        setSectionState(null);
      }
      applyExercise(null);
    },
    [applyExercise],
  );

  const setSong = useCallback(
    (s: TabSong | null) => {
      songRef.current = s;
      setSongState(s);
      sectionRef.current = null;
      setSectionState(null);
      applyExercise(null);
      setLessonEnd(null);
    },
    [applyExercise],
  );

  // What they're on and what passing it takes, for the screen.
  const goalFor = (ex: Exercise): Goal => {
    const v = mode === "tab" ? plan?.now() : undefined;
    const sec = sectionRef.current;
    return goalNow({
      what: v && sec ? rangeName(v, sec.fromBar, sec.toBar).replace(/^./, (c) => c.toUpperCase()) : ex.label,
      looping: practiceRef.current.drilling(ex),
      bpm: ex.bpm,
      goalBpm: v && sec ? goalBpm() : null,
      cleanRun: v && sec ? cleanInRow(v, sec.fromBar, sec.toBar) : cleanRun,
    });
  };

  return {
    goal: exercise ? goalFor(exercise) : null,
    onCue,
    setOnCue,
    music,
    musicNote,
    setMusic: (on: boolean) => void turnMusic(on),
    fromTop: () => void startTop(),
    countInComing,
    /** The open song's parts, goal and progress; null until loaded. */
    plan,
    opening,
    answerOpening,
    lessonEnd,
    closeLessonEnd: () => setLessonEnd(null),
    phase,
    mode,
    setMode,
    song,
    setSong,
    section,
    chooseSection: (s: Section) => applySection(s),
    exercise,
    expected,
    live,
    beat,
    showing,
    log,
    caption,
    lastTake,
    /** How long the player waited, per turn; medians in ms. */
    lag: {
      turns: timings.length,
      firstText: median(timings.map((t) => t.firstText)),
      firstSound: median(timings.map((t) => t.firstSound)),
      countIn: median(timings.map((t) => t.countIn)),
      last: timings[timings.length - 1] ?? null,
    },
    guide,
    clearGuide: () => setGuide(null),
    hand,
    handError,
    neck,
    verdictOnly,
    setVerdictOnly: (on: boolean) => {
      verdictOnlyRef.current = on;
      setVerdictOnlyState(on);
    },
    /** Goes up by one each time a note is wrong or missed during the click. */
    slips,
    strays,
    voiceMode,
    goLive: () => void goLive(),
    goQuiet: () => void goQuiet(),
    /** Why live mode stopped or didn't start. */
    liveNote,
    interim,
    /** Talking shows up as notes: the wrong input or channel is picked. */
    hearsVoice,
    heardYou,
    clearHearsVoice: () => setHearsVoice(false),
    usage,
    sessionUsd,
    weakSpots,
    voice,
    start,
    end,
    /** Typed instead of spoken: same path as a phrase. */
    type: (text: string) => handlePhrase(text),
    again: () => {
      timerRef.current.stop();
      if (!exerciseRef.current) return;
      dropReply();
      setPending(false);
      startClick();
    },
    /** Stop talking: the rest of the reply, and the count-in it was leading to, are dropped. */
    quiet: () => {
      dropReply();
      setPending(false);
      mouth().hush();
      stopShow();
      if (phaseRef.current === "speaking") setPhase("listening");
    },
    stopClick: () => {
      dropReply();
      setPending(false);
      stopShow();
      stopClick();
      setPhase(phaseRef.current === "off" ? "off" : "listening");
    },
    setExercise: (ex: Exercise | null) => applyExercise(ex),
  };
}

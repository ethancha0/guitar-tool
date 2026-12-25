"use client";

/**
 * Wires a live bass input to the score player: builds the scored notes from the
 * visible track, stamps each pluck on the recording's clock, judges it, and
 * hands the player marks, live numbers and "stopped early" decisions.
 *
 * The player passes in what it already owns (the backing `<audio>`, the sync
 * map, speed, loop state) and a few verbs (pause, seek, loop, speed); this hook
 * never reaches into alphaTab itself.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { base64ToBytes } from "@/features/library/data/tabFile";
import { pickBassTrackIndex } from "@/features/practice/data/buildChart";
import { AudioClock } from "@/features/player/data/audioClock";
import { getAudioContext, useMediaVolumeSettable } from "@/features/player/data/audioEngine";
import type { SyncMap } from "@/features/player/data/syncMap";
import { extractTrackTab, type NoteMeta } from "@/features/player/data/trackSynth";
import {
  BassInput,
  describeInputError,
  InputError,
  listInputDevices,
  type InputDevice,
} from "./bassInput";
import { GIVE_UP_SEC, midiToFreq, type PitchReading, type PluckEvent } from "./pluckDetector";
import {
  noteKey,
  PlayAlongSession,
  START_SLACK_SEC,
  TIMING_WINDOW_CONFIG,
  type NoteResult,
  type ScoreNote,
  type Summary,
} from "./playAlongSession";
import {
  DEFAULT_PLAY_ALONG_SETTINGS,
  loadPlayAlongSettings,
  sanitizePlayAlongSettings,
  savePlayAlongSettings,
  type PlayAlongSettings,
} from "./playAlongSettings";
import type { Attempt, AttemptContext } from "./coach";
import { TakeRecorder, type TakeAudio } from "./takeRecorder";
import { makeTake, MAX_TAKES, type Take } from "./takes";
import { addRecording, makeRecording, type Recording } from "./recordings";
import { inputName, isKnownInput, rememberInput } from "./recordSetup";
import { folderLibrary, useFolder } from "./folder";
import { askToPersist } from "./recordingStore";
import { takeStore } from "./takeStore";
import { VideoTakeRecorder, videoStartSec, type VideoClip } from "./videoTake";
import {
  diagnoseStop,
  fasterSpeed,
  isCleanPass,
  slowerSpeed,
  STOP_LIMITS,
  StabilityMonitor,
  verdictWeight,
  type StopCause,
} from "./stability";

export type InputStatus = "off" | "starting" | "live" | "error";

/** What the stop sheet needs to say and offer. */
export interface StopInfo {
  cause: StopCause;
  /** Slow notes' typical offset for the "lag" cause, ms. */
  medianOffsetMs: number | null;
  offCount: number;
  ofCount: number;
  /** Bar where the recent trouble started. */
  fromBar: number | null;
  /** Consecutive stops, this one included. */
  stops: number;
  /** After three, suggest a break. */
  rest: boolean;
  slowerPercent: number;
  weakRange: { from: number; to: number } | null;
}

export interface LastResult {
  verdict: NoteResult["verdict"];
  offsetMs: number | null;
  playedMidi: number | null;
  wantedMidi: number;
  /** The written note is a muted (x) one, so it has no pitch to name. */
  muted: boolean;
}

interface Args {
  enabled: boolean;
  /** Recordings are kept on this device per song and part. */
  songId?: string;
  /** Turns a recording over a cut into one of the song, before it is kept. */
  onSong?: (rec: Recording) => Recording;
  /** The camera, when Record video is on: each recording gets a clip. */
  cameraRef?: { readonly current: MediaStream | null };
  /**
   * The Record button is on: keep what is played as a recording. Works with
   * Play Along off too, as long as the input is open.
   */
  recording?: boolean;
  /** Build the notes before turning on, e.g. while the setup dialog is open. */
  prepare?: boolean;
  tabData: string;
  selectedTrack: number;
  /** Open-string MIDI numbers of the shown part, so the tuner hears every string. */
  tuning?: readonly number[];
  syncMap: SyncMap | null;
  audioRef: RefObject<HTMLAudioElement | null>;
  hasBacking: boolean;
  /** Playback speed as a multiplier (1 = 100%). */
  speed: number;
  looping: boolean;
  /** Where the looped section ends on the score, seconds. Null without one. */
  loopEndSec: number | null;
  pausePlayback: () => void;
  resumePlayback: () => void;
  setSpeedPercent: (percent: number) => void;
  seekToBar: (bar: number) => void;
  loopBars: (from: number, to: number) => void;
  showTrack: (index: number) => void;
}

export interface ScoredNote extends ScoreNote {
  key: string;
  /** Tab string, 1 = lowest-pitched. */
  string?: number;
  fret?: number;
  meta: NoteMeta;
}

/** What the coach needs to know about the part being played. */
export interface TrackInfo {
  name: string | null;
  barCount: number;
  timeSignatures: Array<{ fromBar: number; sig: string }>;
}

const MIN_FREQ_FLOOR = 24;
/**
 * Worklet messages can arrive behind a dense render frame. Keep timing-only
 * notes live long enough to score their original audio-context timestamp
 * instead of finalising them as misses first.
 */
const TIMING_ONLY_GRACE_SEC = 0.35;
/** An attempt and the take that ended with it are made this close together. */
const ATTEMPT_PAIR_SEC = 0.75;
/** The rewind that follows a loop wrap lands well within this. */
const WRAP_SEEK_MS = 2000;

export function usePlayAlong(a: Args) {
  const [settings, setSettings] = useState<PlayAlongSettings>(DEFAULT_PLAY_ALONG_SETTINGS);
  const settable = useMediaVolumeSettable();
  // Again once it is known which delays count here; see `latencyClock`.
  useEffect(() => setSettings(loadPlayAlongSettings()), [settable]);

  const [input] = useState(() => new BassInput());
  const [inputStatus, setInputStatus] = useState<InputStatus>("off");
  const [inputError, setInputError] = useState<InputError | null>(null);
  const [devices, setDevices] = useState<InputDevice[]>([]);

  const [notes, setNotes] = useState<ScoredNote[]>([]);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const [trackInfo, setTrackInfo] = useState<TrackInfo | null>(null);
  const [bassTrack, setBassTrack] = useState<number | null>(null);
  const [marks, setMarks] = useState<ReadonlyMap<string, NoteResult>>(new Map());
  const [lastResult, setLastResult] = useState<LastResult | null>(null);
  const [stats, setStats] = useState({ streak: 0, accuracy: 0, judged: 0, steady: 1 });
  const [stop, setStopState] = useState<StopInfo | null>(null);
  /** The latest loop pass, for the strip's "Last pass" line. */
  const [lastPass, setLastPass] = useState<Attempt | null>(null);
  /** The latest finished stretch of playing, for the coach. */
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  /** The player's own bass from the latest stretches of playing, newest first. */
  const [takes, setTakes] = useState<readonly Take[]>([]);
  const takeIdRef = useRef(0);
  /** Takes made with Record, newest first. */
  const [recordings, setRecordings] = useState<readonly Recording[]>([]);
  /** Recordings dropped to make room, since the panel last said so. */
  const [recordingsDropped, setRecordingsDropped] = useState(0);
  const recordingCountRef = useRef(0);
  const recordingsRef = useRef(recordings);
  recordingsRef.current = recordings;
  /** Recording ids count down from -1, across loads, so they never repeat. */
  const recordingIdRef = useRef(0);
  /** A recording couldn't be kept on this device: it's gone after a reload. */
  const [recordingSaveFailed, setRecordingSaveFailed] = useState(false);
  const partRef = useRef({ songId: a.songId, track: a.selectedTrack });
  partRef.current = { songId: a.songId, track: a.selectedTrack };
  /** Pass of the current press of Record. */
  const passRef = useRef(0);
  /** Starts or arms a take when Record is pressed with the song already playing. */
  const armRef = useRef<(() => void) | null>(null);

  /** Inputs the player said to record from anyway, until the page is left. */
  const [acceptedInputs, setAcceptedInputs] = useState<readonly string[]>([]);
  const liveInput = inputName(inputStatus === "live" ? input.deviceLabel : "");
  /**
   * The open input's name when it isn't one that was set up: the interface is
   * unplugged and the browser took the microphone. Nothing is recorded from it
   * until the player says so.
   */
  const unknownInput =
    liveInput &&
    !acceptedInputs.includes(liveInput) &&
    !isKnownInput(settings, { label: liveInput, deviceId: input.deviceId })
      ? liveInput
      : null;
  const recording = a.recording === true && unknownInput === null;

  // Everything the audio callbacks read lives in refs so they never go stale.
  const args = useRef(a);
  args.current = { ...a, recording };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const sessionRef = useRef<PlayAlongSession | null>(null);
  const monitorRef = useRef(new StabilityMonitor(settings.stopMode));
  const keyById = useRef(new Map<number, string>());
  const noteById = useRef(new Map<number, ScoredNote>());
  const stopsRef = useRef(0);
  const sinceStopRef = useRef(0);
  const tripLockRef = useRef(false);
  /** A stop that tripped inside a loop: shown at the wrap, with its attempt. */
  const pendingStopRef = useRef<{ info: StopInfo; attempt: Attempt } | null>(null);
  /** Mirrors `stop`, for the audio callbacks. Written only by `setStop`. */
  const stopRef = useRef<StopInfo | null>(null);
  const setStop = useCallback((info: StopInfo | null) => {
    stopRef.current = info;
    setStopState(info);
  }, []);
  const attemptIdRef = useRef(0);
  /** When each recent attempt was made, on the audio clock, to pair it with its take. */
  const attemptTimesRef = useRef<Array<{ id: number; ctxTime: number }>>([]);
  const targetPercentRef = useRef(Math.round(a.speed * 100));
  const selfSpeedRef = useRef<number | null>(null);
  const pluckTimesRef = useRef<number[]>([]);
  const dirtyRef = useRef(false);
  const flushRafRef = useRef(0);
  /** Ends the pass when the player loops; set while a run is being scored. */
  const loopWrappedRef = useRef<(() => boolean) | null>(null);

  // --- settings ------------------------------------------------------------

  const updateSettings = useCallback((patch: Partial<PlayAlongSettings>) => {
    setSettings((prev) => {
      const next = sanitizePlayAlongSettings({ ...prev, ...patch });
      savePlayAlongSettings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    monitorRef.current.setMode(settings.stopMode);
  }, [settings.stopMode]);

  // --- input ---------------------------------------------------------------

  // Low enough for the song's lowest note and for every open string, or the
  // tuner cannot hear a low E that the song happens not to use.
  const minFreq = (() => {
    const low = Math.min(...notes.map((n) => n.midi), ...(a.tuning ?? []));
    if (!Number.isFinite(low)) return 30;
    return Math.max(MIN_FREQ_FLOOR, midiToFreq(low) * 0.85);
  })();
  const minFreqRef = useRef(minFreq);
  minFreqRef.current = minFreq;

  const openInput = useCallback(
    async (override?: Partial<Pick<PlayAlongSettings, "deviceId" | "channel">>) => {
      const s = { ...settingsRef.current, ...override };
      setInputStatus("starting");
      try {
        await input.start({
          deviceId: s.deviceId,
          channel: s.channel,
          minFreq: minFreqRef.current,
        });
        setInputError(null);
        setInputStatus("live");
      } catch (err) {
        setInputError(describeInputError(err));
        setInputStatus("error");
      }
      // Names only appear once permission has been given.
      try {
        setDevices(await listInputDevices());
      } catch {
        setDevices([]);
      }
    },
    [input],
  );

  const closeInput = useCallback(async () => {
    await input.stop();
    setInputStatus("off");
  }, [input]);

  const selectDevice = useCallback(
    async (deviceId: string) => {
      updateSettings({ deviceId });
      await openInput({ deviceId });
      // Picked by hand, so it is one of the player's own from now on.
      if (input.deviceLabel) {
        updateSettings({
          recordInputs: rememberInput(settingsRef.current.recordInputs, input.deviceLabel),
        });
      }
    },
    [input, openInput, updateSettings],
  );

  const selectChannel = useCallback(
    (channel: PlayAlongSettings["channel"]) => {
      updateSettings({ channel });
      input.setChannel(channel);
    },
    [input, updateSettings],
  );

  useEffect(
    () =>
      input.onEnded(() => {
        setInputError(new InputError("no-device", "The input was unplugged."));
        setInputStatus("error");
      }),
    [input],
  );
  useEffect(() => () => void input.stop(), [input]);

  const deviceKey = () => input.deviceId || settingsRef.current.deviceId || "default";
  /** Round-trip delay to subtract from every pluck, seconds. */
  const latencySec = () => {
    const saved = settingsRef.current.latencyMs[deviceKey()];
    return saved !== undefined ? saved / 1000 : input.estimatedLatencySec;
  };
  /**
   * Time after a note's window before it is called missed. Checking notes has
   * to wait for a pluck whose pitch never came clear, which is only reported
   * once the detector gives up on it.
   */
  const graceSec = () =>
    (settingsRef.current.checkNotes ? GIVE_UP_SEC + 0.08 : TIMING_ONLY_GRACE_SEC) + latencySec();

  // --- notes ---------------------------------------------------------------

  // Takes belong to one part of one song. Recordings saved on this device for
  // it come back.
  useEffect(() => {
    setTakes([]);
    recordingsRef.current = [];
    setRecordings([]);
    setRecordingsDropped(0);
    setRecordingSaveFailed(false);
    const store = takeStore();
    // Known at once, so a take made while the saved ones load gets its own number.
    recordingCountRef.current = (a.songId && store?.lastNumber(a.songId, a.selectedTrack)) || 0;
  }, [a.songId, a.tabData, a.selectedTrack]);

  const { status: folderStatus } = useFolder();
  /** Opening the folder part way through brings its takes. */
  const folderShut = folderStatus === "ask" || folderStatus === "missing";
  useEffect(() => {
    const store = takeStore();
    if (!store || !a.songId) return;
    let cancelled = false;
    store
      .load(a.songId, a.selectedTrack)
      .then(({ recordings: saved, lastNumber }) => {
        if (cancelled || !saved.length) return;
        recordingCountRef.current = Math.max(recordingCountRef.current, lastNumber);
        // Any made while loading stay in front.
        const made = new Set(recordingsRef.current.map((r) => r.recordedAt));
        const list = [
          ...recordingsRef.current,
          ...saved.filter((r) => !made.has(r.recordedAt)).map((r) => ({ ...r, id: --recordingIdRef.current })),
        ].sort((x, y) => (y.recordedAt ?? 0) - (x.recordedAt ?? 0));
        recordingsRef.current = list;
        setRecordings(list);
      })
      .catch((err) => console.warn("[recordings] could not load saved takes", err));
    return () => {
      cancelled = true;
    };
  }, [a.songId, a.tabData, a.selectedTrack, folderShut]);

  /** `over` are past the limit; `removed` are ones the player deleted. */
  const storeRecordingChange = useCallback((
    added: Recording | null,
    { removed = [], over = [] }: { removed?: readonly Recording[]; over?: readonly Recording[] } = {},
  ) => {
    const store = takeStore();
    const { songId, track } = partRef.current;
    if (!store || !songId) return;
    if (added) askToPersist();
    const jobs = [
      ...(added
        ? [
            store.save(songId, track, added).then((clip) => {
              if (!clip) return;
              const list = recordingsRef.current.map((r) =>
                r.id === added.id && r.video ? { ...r, video: { ...r.video, blob: clip } } : r,
              );
              recordingsRef.current = list;
              setRecordings(list);
            }),
          ]
        : []),
      ...removed.map((r) => store.remove(songId, track, r)),
      ...(over.length
        ? [store.drop(songId, track, over).then((n) => void (n && setRecordingsDropped((d) => d + n)))]
        : []),
    ];
    Promise.all(jobs).catch((err) => {
      console.warn("[recordings] could not save on this device", err);
      if (added) setRecordingSaveFailed(true);
    });
  }, []);

  /**
   * Keep a finished stretch as a recording; `scored` is Play Along's take of
   * it, `video` the camera's clip of it.
   */
  const keepRecording = useCallback(
    async (pass: number, sound: TakeAudio, scored: Take | null, video?: Promise<VideoClip | null>) => {
      // Clips saved from a session, in another tab, take numbers too.
      const known = takeStore()?.lastNumber(partRef.current.songId ?? "", partRef.current.track) ?? 0;
      recordingCountRef.current = Math.max(recordingCountRef.current, known) + 1;
      const id = --recordingIdRef.current;
      const number = recordingCountRef.current;
      const notesNow = notesRef.current;
      const part = partRef.current;
      const recordedAt = Date.now();
      const clip = video ? await video : null;
      // The song or part changed while the camera was stopping.
      if (partRef.current.songId !== part.songId || partRef.current.track !== part.track) return;
      const made = makeRecording(id, number, pass, sound, notesNow, scored);
      const rec = args.current.onSong?.(made) ?? made;
      rec.recordedAt = recordedAt;
      if (clip) {
        rec.video = { blob: clip.blob, mimeType: clip.mimeType, startSec: videoStartSec(clip, sound) };
      }
      const before = recordingsRef.current;
      const { list } = addRecording(before, rec);
      recordingsRef.current = list;
      setRecordings(list);
      storeRecordingChange(rec, { over: before.filter((r) => !list.includes(r)) });
    },
    [storeRecordingChange],
  );

  const deleteRecording = useCallback(
    (id: number) => {
      const gone = recordingsRef.current.filter((r) => r.id === id);
      const list = recordingsRef.current.filter((r) => r.id !== id);
      recordingsRef.current = list;
      setRecordings(list);
      storeRecordingChange(null, { removed: gone });
    },
    [storeRecordingChange],
  );

  /** Rename or pin a recording; it is saved again on this device. */
  const updateRecording = useCallback(
    (id: number, patch: Partial<Pick<Recording, "name" | "pinned">>) => {
      const old = recordingsRef.current.find((r) => r.id === id);
      if (!old) return;
      const next = { ...old, ...patch };
      const list = recordingsRef.current.map((r) => (r.id === id ? next : r));
      recordingsRef.current = list;
      setRecordings(list);
      storeRecordingChange(next);
    },
    [storeRecordingChange],
  );

  // Moving a video to the player's folder waits until they stop.
  useEffect(() => {
    if (!recording) return;
    folderLibrary()?.hold(true);
    return () => folderLibrary()?.hold(false);
  }, [recording]);

  // A new press of Record starts counting passes again.
  useEffect(() => {
    if (!recording) return;
    passRef.current = 0;
    armRef.current?.();
  }, [recording]);

  useEffect(() => {
    if (!(a.enabled || a.prepare || a.recording) || !a.syncMap || !a.hasBacking) return;
    let cancelled = false;
    const map = a.syncMap;
    const bytes = base64ToBytes(a.tabData);
    extractTrackTab(bytes, a.selectedTrack)
      .then((tab) => {
        if (cancelled) return;
        const out: ScoredNote[] = [];
        tab.notes.forEach((n, id) => {
          // What the recording leaves out can't be played along to.
          if (!n.pos || !map.holds(n.scoreTime)) return;
          out.push({
            id,
            scoreTime: n.scoreTime,
            audioTime: map.scoreTimeToAudioTime(n.scoreTime),
            midi: n.midi,
            timingOnly: n.dead,
            bar: n.pos.bar + 1,
            key: noteKey(n.pos.bar, n.pos.voice, n.pos.beat, n.string ?? 0),
            string: n.string,
            fret: n.fret,
            meta: n.meta,
          });
        });
        setNotes(out);
        setTrackInfo({
          name: tab.trackName,
          barCount: tab.barCount,
          timeSignatures: tab.timeSignatures,
        });
      })
      .catch((err) => {
        console.error("[playAlong] could not read the track", err);
        if (!cancelled) {
          setNotes([]);
          setTrackInfo(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [a.enabled, a.prepare, a.recording, a.syncMap, a.hasBacking, a.tabData, a.selectedTrack]);

  // Is the visible track the bass? Offer the right one if not.
  useEffect(() => {
    if (!(a.enabled || a.prepare)) return;
    let cancelled = false;
    pickBassTrackIndex(base64ToBytes(a.tabData))
      .then((i) => !cancelled && setBassTrack(i))
      .catch(() => !cancelled && setBassTrack(null));
    return () => {
      cancelled = true;
    };
  }, [a.enabled, a.prepare, a.tabData]);

  // --- marks ---------------------------------------------------------------

  const flush = useCallback(() => {
    dirtyRef.current = false;
    flushRafRef.current = 0;
    const session = sessionRef.current;
    if (!session) return;
    const next = new Map<string, NoteResult>();
    for (const r of session.allResults()) {
      const key = keyById.current.get(r.id);
      if (key) next.set(key, r);
    }
    setMarks(next);
    const sum = session.summary();
    const st = monitorRef.current.state();
    setStats({
      streak: sum.currentStreak,
      accuracy: sum.accuracy,
      judged: sum.judged,
      steady: st.steady,
    });
  }, []);

  const scheduleFlush = useCallback(() => {
    dirtyRef.current = true;
    if (!flushRafRef.current) flushRafRef.current = requestAnimationFrame(flush);
  }, [flush]);

  // --- session -------------------------------------------------------------

  useEffect(() => {
    keyById.current = new Map(notes.map((n) => [n.id, n.key]));
    noteById.current = new Map(notes.map((n) => [n.id, n]));
    sessionRef.current = notes.length
      ? new PlayAlongSession(notes, TIMING_WINDOW_CONFIG[settingsRef.current.timingWindow])
      : null;
    monitorRef.current.reset();
    setMarks(new Map());
    setLastResult(null);
    setStats({ streak: 0, accuracy: 0, judged: 0, steady: 1 });
  }, [notes]);

  // Scoring settings apply to the running session straight away.
  useEffect(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.setWindows(TIMING_WINDOW_CONFIG[settings.timingWindow]);
    session.setGrace(graceSec());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.timingWindow, settings.checkNotes, notes]);

  const buildStop = useCallback((): StopInfo => {
    const s = settingsRef.current;
    const monitor = monitorRef.current;
    const recent = monitor.notes();
    const heard = pluckTimesRef.current.some((t) => performance.now() - t < 10000);
    const diag = diagnoseStop(recent, heard);
    stopsRef.current += 1;
    const off = recent.filter((n) => verdictWeight(n.verdict) > 0);
    // Where it started: the bar of the earliest slipping note in the window.
    const session = sessionRef.current;
    let fromBar: number | null = null;
    if (session) {
      const bars = session
        .allResults()
        .filter((r) => r.final && verdictWeight(r.verdict) > 0)
        .map((r) => noteById.current.get(r.id)?.bar)
        .filter((b): b is number => b !== undefined);
      if (bars.length) fromBar = Math.min(...bars.slice(-Math.max(1, off.length)));
    }
    return {
      cause: diag.cause,
      medianOffsetMs: diag.medianOffsetMs,
      offCount: off.length,
      ofCount: recent.length,
      fromBar,
      stops: stopsRef.current,
      rest: stopsRef.current >= 3,
      slowerPercent: slowerSpeed(Math.round(args.current.speed * 100)),
      weakRange: session?.summary().weakRange ?? null,
    };
  }, []);

  const showStop = useCallback(
    (info: StopInfo) => {
      args.current.pausePlayback();
      setStop(info);
    },
    [setStop],
  );

  /** Snapshot the session as one attempt, before anything resets it. */
  const makeAttempt = useCallback(
    (
      context: AttemptContext,
      opts: { stop?: StopInfo | null; percent?: number; rampedTo?: number | null } = {},
    ): Attempt | null => {
      const session = sessionRef.current;
      if (!session) return null;
      const results = session.allResults();
      const bars = results
        .filter((r) => r.final)
        .map((r) => noteById.current.get(r.id)?.bar)
        .filter((b): b is number => b !== undefined);
      attemptIdRef.current += 1;
      const now = getAudioContext()?.currentTime;
      if (now !== undefined) {
        attemptTimesRef.current = [
          ...attemptTimesRef.current.slice(-7),
          { id: attemptIdRef.current, ctxTime: now },
        ];
      }
      return {
        id: attemptIdRef.current,
        context,
        summary: session.summary(),
        results,
        coveredBars: bars.length ? { from: Math.min(...bars), to: Math.max(...bars) } : null,
        playbackSpeedPercent: opts.percent ?? Math.round(args.current.speed * 100),
        targetSpeedPercent: targetPercentRef.current,
        rampedTo: opts.rampedTo ?? null,
        stop: opts.stop
          ? { cause: opts.stop.cause, fromBar: opts.stop.fromBar, stops: opts.stop.stops }
          : null,
      };
    },
    [],
  );

  /**
   * Show new results and fold the final ones into the stability monitor. With
   * `settled`, results that only became final were already shown at the pluck.
   */
  const applyChanges = useCallback(
    (changed: NoteResult[], settled = false) => {
      if (!changed.length) return;
      const monitor = monitorRef.current;
      let tripped = false;
      for (const r of changed) {
        if (!settled || r.verdict === "miss") {
          const note = noteById.current.get(r.id);
          setLastResult({
            verdict: r.verdict,
            offsetMs: r.offsetMs,
            playedMidi: r.playedMidi,
            wantedMidi: note?.midi ?? 0,
            muted: note?.timingOnly ?? false,
          });
        }
        if (!r.final) continue;
        const st = monitor.push({ verdict: r.verdict, offsetMs: r.offsetMs });
        sinceStopRef.current += 1;
        const limit = STOP_LIMITS[settingsRef.current.stopMode];
        // Got through the rough patch: the run of stops is over.
        if (sinceStopRef.current >= 16 && st.sum <= limit / 3) stopsRef.current = 0;
        if (st.tripped && !tripLockRef.current) tripped = true;
      }
      scheduleFlush();
      if (!tripped) return;
      tripLockRef.current = true;
      sinceStopRef.current = 0;
      const info = buildStop();
      const att = makeAttempt("stopped", { stop: info });
      // Inside a loop the pass is played out: the stop lands at the wrap.
      if (args.current.looping && att) pendingStopRef.current = { info, attempt: att };
      else {
        showStop(info);
        if (att) setAttempt(att);
      }
    },
    [buildStop, makeAttempt, scheduleFlush, showStop],
  );

  // --- audio events --------------------------------------------------------

  useEffect(() => {
    const audio = a.audioRef.current;
    const ctx = getAudioContext();
    if (!a.enabled || !audio || !ctx || !sessionRef.current || inputStatus !== "live") return;
    const session = sessionRef.current;
    const recorder = new TakeRecorder(ctx.sampleRate);
    // The same position measurements the notes are scored with.
    const clock = new AudioClock(audio, {
      context: ctx,
      settle: true,
      onAnchor: (p, refined) => recorder.mark({ ...p }, refined),
    });
    let raf = 0;
    let started = false;
    let lastMedia = audio.currentTime;
    /** Set at a loop wrap until the rewind lands, by `performance.now()`. */
    let wrapAt: number | null = null;
    /** Plucks struck before this context time belong to the pass that ended. */
    let pluckFrom = -Infinity;
    /** Plucks for the next pass's first note, struck just before the rewind. */
    let carried: Array<{ afterEnd: number; midi: number | null }> = [];
    /**
     * Where the loop ends in the recording. The playhead overshoots it a
     * little, far enough to reach the first note of the bar after the loop, so
     * the pass is cut off here rather than wherever the rewind caught it.
     */
    const loopEnd = (): number | null => {
      const { looping, loopEndSec, syncMap } = args.current;
      return looping && loopEndSec !== null && syncMap
        ? syncMap.scoreTimeToAudioTime(loopEndSec) - START_SLACK_SEC
        : null;
    };
    const rewinding = () => wrapAt !== null && performance.now() - wrapAt < WRAP_SEEK_MS;

    const rate = () => audio.playbackRate || 1;
    const syncGrace = () => session.setGrace(graceSec());
    syncGrace();
    session.setRate(rate());

    const begin = () => {
      session.begin(audio.currentTime, rate());
      monitorRef.current.reset();
      tripLockRef.current = false;
      sinceStopRef.current = 0;
      started = true;
      scheduleFlush();
    };

    /** The take running now is also a recording. */
    let armed = false;
    const video = cameraTakes(ctx, () => args.current.cameraRef?.current);
    const startTake = () => {
      armed = !!args.current.recording;
      recorder.begin({ ...clock.position });
      if (armed) video.begin();
    };
    // Record pressed while already playing: this take counts from here on.
    armRef.current = () => {
      if (!recorder.recording) return;
      armed = true;
      video.begin();
    };
    /** Results are copied now: the next loop pass clears the session's. */
    const endTake = () => {
      const results = session.allResults();
      const pass = armed && recorder.recording ? ++passRef.current : 0;
      armed = false;
      const clip = video.end();
      recorder.finish(ctx.currentTime, latencySec(), (sound) => {
        const take = makeTake(takeIdRef.current + 1, sound, notes, results);
        if (pass) void keepRecording(pass, sound, take, clip);
        if (!take) return;
        // The attempt made as this take ended, if any (a plain pause makes none).
        const paired = attemptTimesRef.current
          .filter((t) => Math.abs(t.ctxTime - sound.endCtx) < ATTEMPT_PAIR_SEC)
          .pop();
        if (paired) take.attemptId = paired.id;
        takeIdRef.current += 1;
        setTakes((prev) => [take, ...prev].slice(0, MAX_TAKES));
      });
    };

    const tick = () => {
      if (audio.paused) return;
      if (!rewinding()) {
        lastMedia = clock.now();
        applyChanges(session.advance(lastMedia), true);
      }
      raf = requestAnimationFrame(tick);
    };

    const onPlay = () => {
      syncGrace();
      session.setRate(rate());
      // Playing on from a stop counts as "Keep going": without this the trip
      // lock stays set and the run could never stop again.
      if (stopRef.current) {
        monitorRef.current.reset();
        tripLockRef.current = false;
        pendingStopRef.current = null;
        setStop(null);
      }
      if (!started) begin();
      if (!recorder.recording) startTake();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      cancelAnimationFrame(raf);
      // At the song's end the last notes are settled first; see `onEnded`.
      if (!audio.ended) endTake();
    };
    // Before the position changes, so a jump never ends up inside a take.
    const onSeeking = () => endTake();
    const onRate = () => session.setRate(rate());

    const passEnded = (summary: Summary) => {
      const percent = Math.round(args.current.speed * 100);
      let rampedTo: number | null = null;
      // A clean pass earns a step back toward the speed you started from.
      if (isCleanPass(summary) && percent < targetPercentRef.current) {
        rampedTo = fasterSpeed(percent, targetPercentRef.current);
        selfSpeedRef.current = rampedTo / 100;
        args.current.setSpeedPercent(rampedTo);
        stopsRef.current = 0;
      }
      const pass = makeAttempt("loop_pass", { percent, rampedTo });
      if (pass) {
        setLastPass(pass);
        setAttempt(pass);
      }
    };

    // The player says when it loops. Guessing from the seek missed every pass
    // with a count-in, which pauses the recording before the rewind.
    loopWrappedRef.current = () => {
      if (!started || rewinding()) return false;
      if (!audio.paused) lastMedia = clock.now();
      wrapAt = performance.now();
      const end = Math.min(lastMedia, loopEnd() ?? Infinity);
      pluckFrom = ctx.currentTime - (lastMedia - end) / rate() - session.wrapLeadSec(end);
      applyChanges(session.settleBefore(end), true);
      endTake();
      passEnded(session.summary());
      const pending = pendingStopRef.current;
      pendingStopRef.current = null;
      if (!pending) return false;
      showStop(pending.info);
      setAttempt(pending.attempt);
      return true;
    };

    const onSeeked = () => {
      const t = audio.currentTime;
      const wrapped = rewinding();
      if (wrapped) session.begin(t, rate());
      else {
        session.seek(t, rate());
        pluckFrom = -Infinity;
      }
      wrapAt = null;
      if (!audio.paused) startTake();
      monitorRef.current.reset();
      tripLockRef.current = false;
      pendingStopRef.current = null;
      // With a count-in the pass starts over instead of running on.
      if (wrapped && !audio.paused) {
        for (const c of carried) {
          applyChanges(session.pluck({ mediaTime: t + c.afterEnd, midi: c.midi }));
        }
      }
      carried = [];
      lastMedia = t;
      scheduleFlush();
    };

    const onEnded = () => {
      applyChanges(session.finish(), true);
      endTake();
      if (session.summary().judged > 0) {
        const att = makeAttempt("song_end");
        if (att) setAttempt(att);
      }
      started = false;
      stopsRef.current = 0;
    };

    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ratechange", onRate);
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("seeked", onSeeked);
    audio.addEventListener("ended", onEnded);
    if (!audio.paused) onPlay();

    // Every listener stays attached and asks the setting each time, so switching
    // between timing only and checking notes never restarts the run.
    const judge = (time: number, midi: number | null) => {
      pluckTimesRef.current.push(performance.now());
      if (pluckTimesRef.current.length > 32) pluckTimesRef.current.shift();
      const struck = time - latencySec();
      // Heard late, from before the loop rewound: not the new pass's first note.
      if (struck < pluckFrom) return;
      const media = clock.mediaTimeAt(struck);
      const end = loopEnd();
      if (end !== null && media > end - session.wrapLeadSec(end) * rate()) {
        carried.push({ afterEnd: media - end - START_SLACK_SEC, midi });
        return;
      }
      if (rewinding()) return;
      applyChanges(session.pluck({ mediaTime: media, midi }));
    };
    const checking = () => settingsRef.current.checkNotes;
    const offs = [
      input.onSamples((samples, time) => recorder.push(samples, time)),
      input.holdChannelWhile(() => recorder.busy),
      // Timing only: every attack counts, judged the instant it is heard.
      input.onOnset((time) => {
        if (!audio.paused && !checking()) judge(time, null);
      }),
      input.onPluck((ev: PluckEvent) => {
        if (audio.paused) return;
        if (checking()) judge(ev.time, ev.midi);
        // A hammer-on or slide has no attack, so timing only counts it here.
        else if (ev.kind === "change") judge(ev.time, null);
      }),
      // Heard, but the note never came clear: judge it on timing, not as wrong.
      input.onUnclear((time) => {
        if (!audio.paused && checking()) judge(time, null);
      }),
    ];

    return () => {
      offs.forEach((off) => off());
      endTake();
      recorder.flush();
      loopWrappedRef.current = null;
      armRef.current = null;
      cancelAnimationFrame(raf);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ratechange", onRate);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("ended", onEnded);
      clock.dispose();
    };
    // `notes` is in the deps because the session is rebuilt with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.enabled, a.audioRef, inputStatus, notes, input, applyChanges, makeAttempt, scheduleFlush, showStop, keepRecording]);

  // Record with Play Along off: only the sound, no scoring. The same take rules
  // as above: a take ends on pause, seek, loop wrap and song end.
  useEffect(() => {
    const audio = a.audioRef.current;
    const ctx = getAudioContext();
    if (a.enabled || !audio || !ctx || inputStatus !== "live") return;
    const recorder = new TakeRecorder(ctx.sampleRate);
    const clock = new AudioClock(audio, {
      context: ctx,
      settle: true,
      onAnchor: (p, refined) => recorder.mark({ ...p }, refined),
    });
    const video = cameraTakes(ctx, () => args.current.cameraRef?.current);
    const startTake = () => {
      if (!args.current.recording || recorder.recording) return;
      recorder.begin({ ...clock.position });
      video.begin();
    };
    const endTake = () => {
      if (!recorder.recording) return;
      const pass = ++passRef.current;
      const clip = video.end();
      recorder.finish(ctx.currentTime, latencySec(), (sound) => void keepRecording(pass, sound, null, clip));
    };
    armRef.current = () => {
      if (!audio.paused) startTake();
    };
    const onPlay = () => startTake();
    const onPause = () => endTake();
    const onSeeked = () => {
      if (!audio.paused) startTake();
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("seeking", endTake);
    audio.addEventListener("seeked", onSeeked);
    audio.addEventListener("ended", endTake);
    if (!audio.paused) startTake();
    const off = input.onSamples((samples, time) => recorder.push(samples, time));
    const letGo = input.holdChannelWhile(() => recorder.busy);
    return () => {
      off();
      letGo();
      endTake();
      recorder.flush();
      armRef.current = null;
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("seeking", endTake);
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("ended", endTake);
      clock.dispose();
    };
    // latencySec reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.enabled, a.audioRef, inputStatus, input, keepRecording]);

  // Cancel any queued frame on unmount.
  useEffect(() => () => cancelAnimationFrame(flushRafRef.current), []);

  // A manual speed change becomes the speed to climb back to.
  useEffect(() => {
    if (selfSpeedRef.current !== null && Math.abs(selfSpeedRef.current - a.speed) < 1e-6) {
      selfSpeedRef.current = null;
      return;
    }
    targetPercentRef.current = Math.round(a.speed * 100);
  }, [a.speed]);

  // Turning it off clears every mark and sheet.
  useEffect(() => {
    if (a.enabled) return;
    setMarks(new Map());
    setStop(null);
    setLastPass(null);
    setAttempt(null);
    stopsRef.current = 0;
  }, [a.enabled, setStop]);

  /** Move this device's saved input delay by `offsetMs` (positive = notes were late). */
  const shiftLatency = useCallback(
    (offsetMs: number) => {
      const key = deviceKey();
      const cur = settingsRef.current.latencyMs[key] ?? Math.round(input.estimatedLatencySec * 1000);
      updateSettings({
        latencyMs: { ...settingsRef.current.latencyMs, [key]: cur + offsetMs },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, updateSettings],
  );

  // --- stop sheet actions --------------------------------------------------

  const resume = useCallback(
    (opts: { bar?: number | null; percent?: number } = {}) => {
      monitorRef.current.reset();
      tripLockRef.current = false;
      pendingStopRef.current = null;
      setStop(null);
      if (opts.percent !== undefined) {
        selfSpeedRef.current = opts.percent / 100;
        args.current.setSpeedPercent(opts.percent);
      }
      if (opts.bar) args.current.seekToBar(opts.bar);
      args.current.resumePlayback();
    },
    [setStop],
  );

  const stopActions = {
    /** Try again, a bit slower, from where the trouble started. */
    retrySlower: (info: StopInfo) => resume({ bar: info.fromBar, percent: info.slowerPercent }),
    /** Loop the weakest bars. */
    loopWeakest: (info: StopInfo) => {
      const r = info.weakRange ?? (info.fromBar ? { from: info.fromBar, to: info.fromBar } : null);
      if (!r) return resume();
      args.current.loopBars(r.from, r.to);
      resume({ bar: r.from });
    },
    keepGoing: () => resume(),
    takeBreak: () => {
      stopsRef.current = 0;
      monitorRef.current.reset();
      tripLockRef.current = false;
      setStop(null);
    },
    /** Setup delay, not sloppy playing: shift the timing and carry on. */
    adjustTiming: (info: StopInfo) => {
      if (info.medianOffsetMs !== null) shiftLatency(info.medianOffsetMs);
      stopsRef.current = 0;
      resume({ bar: info.fromBar });
    },
    dismiss: () => {
      setStop(null);
      tripLockRef.current = false;
      monitorRef.current.reset();
    },
  };

  return {
    settings,
    updateSettings,
    input,
    inputStatus,
    inputError,
    devices,
    openInput,
    closeInput,
    selectDevice,
    selectChannel,
    /** The open input's name, or "" when closed. */
    inputName: liveInput,
    unknownInput,
    /** Record from the unknown input this time; it isn't remembered. */
    acceptInput: () => liveInput && setAcceptedInputs((l) => [...l, liveInput]),
    /** The open input is the player's own: Record goes straight to it from now on. */
    rememberInput: () =>
      updateSettings({ recordInputs: rememberInput(settingsRef.current.recordInputs, liveInput) }),
    notes,
    trackInfo,
    ready: inputStatus === "live" && notes.length > 0,
    bassTrack,
    marks,
    lastResult,
    stats,
    stop,
    stopActions,
    attempt,
    /** Coach "Adjust timing": shift the input delay without touching playback. */
    adjustTimingBy: shiftLatency,
    /**
     * A coach speed change. Like "Try again slower", it keeps the speed you
     * started from as the one clean passes climb back to.
     */
    setPracticeSpeed: (percent: number) => {
      selfSpeedRef.current = percent / 100;
      args.current.setSpeedPercent(percent);
    },
    lastPass,
    takes,
    recordings,
    recordingsDropped,
    clearRecordingsDropped: () => setRecordingsDropped(0),
    deleteRecording,
    updateRecording,
    recordingSaveFailed,
    /**
     * Call as the player loops back, before it rewinds. Ends the pass; true
     * when it was held for the stop sheet, so nothing should start playing.
     */
    loopWrapped: () => loopWrappedRef.current?.() ?? false,
    deviceKey,
    latencySec,
    /** This input's delay was never measured, so every score may be shifted. */
    needsTiming: inputStatus === "live" && settings.latencyMs[deviceKey()] === undefined,
  };
}

/** Level and pitch at ~20 Hz for meters and the tuner, without re-rendering the player. */
export function useInputMeter(input: BassInput, active: boolean) {
  const [meter, setMeter] = useState<{ level: number; reading: PitchReading | null; tooLoud: boolean }>({
    level: 0,
    reading: null,
    tooLoud: false,
  });
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(
      () => setMeter({ level: input.level, reading: input.reading, tooLoud: input.tooLoud }),
      50,
    );
    return () => window.clearInterval(id);
  }, [input, active]);
  return meter;
}

/**
 * The camera's side of a take: a clip from `begin` to `end`, when the camera is
 * on. A new recorder whenever the camera's stream changes.
 */
function cameraTakes(ctx: AudioContext, stream: () => MediaStream | null | undefined) {
  let rec: VideoTakeRecorder | null = null;
  let recStream: MediaStream | null = null;
  return {
    begin() {
      const s = stream();
      if (!s) return;
      if (s !== recStream) {
        rec = new VideoTakeRecorder(s, () => ctx.currentTime);
        recStream = s;
      }
      rec!.begin();
    },
    end(): Promise<VideoClip | null> | undefined {
      return rec?.recording ? rec.end() : undefined;
    },
  };
}

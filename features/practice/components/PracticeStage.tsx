"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, SlidersHorizontal } from "lucide-react";
import { Button, engagedKey } from "@/components/ui/Button";
import { AnimatePresence } from "motion/react";
import { Message } from "@/components/ui/Message";
import { Panel } from "@/components/ui/Panel";
import { PanelSection } from "@/components/ui/PanelSection";
import { Select } from "@/components/ui/Select";
import { SongBar } from "@/components/layout/SongBar";
import { cn } from "@/lib/cn";
import type { Song } from "@/features/library/types/song";
import {
  AUDIO_SYNC_EVENT,
  AUDIO_SYNC_KEY,
  getAudioSync,
  getPreferredTrackIndex,
  patchAudioSync,
  setPreferredTrackIndex,
  type AudioSyncSettings,
  type StoredSyncMap,
} from "@/features/library/data/songStore";
import { base64ToBytes } from "@/features/library/data/tabFile";
import { AudioOffsetControl } from "@/features/player/components/AudioOffsetControl";
import { LevelControl } from "@/features/player/components/LevelControl";
import { SyncDiagnostics } from "@/features/player/components/SyncDiagnostics";
import { AlignmentStatus } from "@/features/player/components/AlignmentStatus";
import {
  queueAlignment,
  recoverAlignment,
  useAlignmentJob,
} from "@/features/player/data/alignmentQueue";
import { getBackingAudio } from "@/features/player/data/audioStore";
import { buildPlaybackSyncMap } from "@/features/player/data/buildSyncMap";
import { AudioClock } from "@/features/player/data/audioClock";
import {
  getAudioContext,
  unlockAudio,
} from "@/features/player/data/audioEngine";
import { OffsetSyncGenerator } from "@/features/player/data/syncGenerator";
import { useSyncDiagnosticsEnabled } from "@/features/player/data/syncDiagnosticsFlag";
import type { SyncMap } from "@/features/player/data/syncMap";
import {
  extractTrackNotes,
  TrackSynth,
} from "@/features/player/data/trackSynth";
import { decodeAudio } from "@/features/player/data/waveform";
import { LEVEL_NAMES, type Level } from "@/features/versions/data/bars";
import { levelOfPart, partOfLevel } from "@/features/versions/data/parts";
import { useSongVersions } from "@/features/versions/data/versionStore";
import type { TabSource } from "@/features/versions/data/writeVersions";
import {
  buildChart,
  practiceParts,
  UnsupportedTrackError,
} from "../data/buildChart";
import {
  applyHitCondition,
  applyMissCondition,
  findNearestNote,
  judgeOffset,
  scoreForJudgement,
} from "../data/judge";
import { LANE_COLORS } from "../data/laneColors";
import {
  DEFAULT_PRACTICE_SETTINGS,
  getPracticeBest,
  getPracticeSettings,
  laneForKey as laneForBindingKey,
  recordPracticeRun,
  setPracticeSettings,
  type PracticeSettings,
} from "../data/practiceSettings";
import {
  EMPTY_JUDGE_COUNTS,
  type JudgeFlash,
  type JudgementPop,
  type NoteJudgement,
  type PracticeChart,
  type PracticeNote,
  type RunPhase,
} from "../types/practice";
import { StrikeSynth } from "../data/strikeSynth";
import { JudgementFlashOverlay } from "./JudgementFlashOverlay";
import { KeyRow } from "./KeyRow";
import { NoteHighway } from "./NoteHighway";
import { PracticeHud } from "./PracticeHud";
import { PracticeSettingsDialog } from "./PracticeSettingsDialog";
import { PracticeTransport } from "./PracticeTransport";
import { RunSummary, type RunSummaryData } from "./RunSummary";

const LEAD_IN_SEC = 1.2;
const WEAK_WINDOW_BARS = 4;
const BAR_PASS_THRESHOLD = 70;
const POP_LIFETIME_SEC = 0.6;
const OFFSET_CLAMP_MS = 5000;
const SYNC_PERSIST_DEBOUNCE_MS = 400;

/** Open-string MIDI pitches (E1/A1/D2/G2), lane-indexed — the fallback note
 * for a whiff, so an off-beat press still sounds like *that string*, not a
 * generic click, letting the player hear how far off they landed. */
const OPEN_STRING_MIDI: readonly [number, number, number, number] = [
  28, 33, 38, 43,
];

const SYNC_SOURCE_LABEL: Record<"dtw" | "offset" | "none", string> = {
  dtw: "Aligned",
  offset: "Single offset",
  none: "Not synced",
};

const JUDGEMENT_LABEL: Record<NoteJudgement, string> = {
  perfect: "Perfect",
  good: "Good",
  early: "Early",
  late: "Late",
  miss: "Miss",
};

export function PracticeStage({
  songId,
  song,
  tabData,
}: {
  songId: string;
  song: Song;
  tabData: string;
}) {
  const router = useRouter();
  const [levelsOpen, setLevelsOpen] = useState(false);

  // --- chart -----------------------------------------------------------------
  const [chart, setChart] = useState<PracticeChart | null>(null);
  const [chartError, setChartError] = useState<string | null>(null);
  // The song's bass and the versions made of it, by part number (`parts.ts`).
  const [parts, setParts] = useState<{ bass: number; levels: Level[] } | null>(
    null,
  );
  // What the chart is built from — the reference synth has to play the same
  // part the lanes are asking for, not the file's default track. It holds on to
  // its notes, so versions that arrive during a run don't change them.
  const [chosen, setChosen] = useState<{
    tabData: string;
    tab: TabSource;
    part: number;
  } | null>(null);
  const versions = useSongVersions(songId);
  const level = chosen && levelOfPart(chosen.part);

  useEffect(() => {
    if (versions === undefined) return;
    let cancelled = false;
    const tab = { bytes: base64ToBytes(tabData), versions };
    // Practice mode plays whichever track actually reads as the bass part,
    // not whatever track the score player happens to be showing — a song's
    // default track is very often a guitar or vocal part, and picking that
    // blindly rejected the song even when a perfectly good bass track sat
    // right next to it in the same file. A version is always of the bass.
    practiceParts(tab)
      .then(({ bass, levels }) => {
        if (cancelled) return;
        if (bass === null) {
          setChartError("This song has no 4-string bass track to practice.");
          return;
        }
        setParts({ bass, levels });
        const shown = getPreferredTrackIndex(songId) ?? bass;
        const version = levels.some((l) => partOfLevel(l) === shown);
        setChosen((now) =>
          now?.tabData === tabData
            ? now
            : { tabData, tab, part: version ? shown : bass },
        );
      })
      .catch(() => {
        if (!cancelled)
          setChartError("Could not build a rhythm chart for this song.");
      });
    return () => {
      cancelled = true;
    };
  }, [songId, tabData, versions]);

  useEffect(() => {
    if (!chosen) return;
    let cancelled = false;
    setChart(null);
    setChartError(null);
    buildChart(chosen.tab, chosen.part)
      .then((c) => {
        if (!cancelled) setChart(c);
      })
      .catch((err) => {
        if (cancelled) return;
        setChartError(
          err instanceof UnsupportedTrackError
            ? err.message
            : "Could not build a rhythm chart for this song.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [chosen]);

  // --- audio + sync ------------------------------------------------------------
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioClockRef = useRef<AudioClock | null>(null);
  const syncMapRef = useRef<SyncMap | null>(null);
  const [hasBacking, setHasBacking] = useState(false);

  // Three candidate recording lengths, least trustworthy last — same priority
  // the player uses. `<audio>.duration` is a bitrate-header estimate for a VBR
  // mp3 read from a blob URL and is routinely off by a couple of seconds; DTW
  // was computed against the *decoded* duration, so trusting the element's
  // guess here fed `sanitize()` a different tail cutoff than the player used,
  // which is exactly the kind of mismatch that drifts the last stretch of a
  // song even though both views share the same underlying alignment.
  const [decodedDurationSec, setDecodedDurationSec] = useState(0);
  const [elementDurationSec, setElementDurationSec] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    let cleanup: (() => void) | undefined;
    setHasBacking(false);
    setDecodedDurationSec(0);
    setElementDurationSec(0);
    getBackingAudio(songId).then((blob) => {
      if (cancelled || !blob || !audioRef.current) return;
      const typed =
        blob.type && blob.type.startsWith("audio/")
          ? blob
          : new Blob([blob], { type: "audio/mpeg" });
      url = URL.createObjectURL(typed);
      const audio = audioRef.current;
      audio.src = url;
      audio.load();
      setHasBacking(true);

      decodeAudio(typed)
        .then((decoded) => {
          if (!cancelled && decoded.duration > 0)
            setDecodedDurationSec(decoded.duration);
        })
        .catch((err) =>
          console.error("[PracticeStage] could not decode the recording", err),
        );

      const onMeta = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setElementDurationSec(audio.duration);
        }
      };
      audio.addEventListener("loadedmetadata", onMeta);
      audio.addEventListener("durationchange", onMeta);
      cleanup = () => {
        audio.removeEventListener("loadedmetadata", onMeta);
        audio.removeEventListener("durationchange", onMeta);
      };
    });
    return () => {
      cancelled = true;
      cleanup?.();
      if (url) URL.revokeObjectURL(url);
    };
  }, [songId]);

  // --- sync settings (offset / DTW map) -----------------------------------------
  //
  // The same persisted settings the score player reads and writes
  // (`getAudioSync` / `patchAudioSync`), so DTW alignment run from an import or
  // from the player carries straight over here, and an offset nudge made in
  // practice mode is visible back in the player too.
  const [offsetMs, setOffsetMs] = useState(0);
  const [storedSyncMap, setStoredSyncMap] = useState<StoredSyncMap | null>(
    null,
  );
  const storedDurationSec = storedSyncMap?.audioDurationSec ?? 0;
  const audioDurationSec =
    decodedDurationSec || storedDurationSec || elementDurationSec;
  const [dtwStatus, setDtwStatus] = useState<AudioSyncSettings["dtwStatus"]>();
  const [syncSettingsLoaded, setSyncSettingsLoaded] = useState(false);
  const [autoAligning, setAutoAligning] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | undefined>();
  const selfWritingSyncRef = useRef(false);
  const offsetPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Three channels. The recording and the reference tone are the *same* stored
  // fields the player's mixer reads and writes, so a level set in either place
  // carries over; the strike channel is practice-only and has fields of its
  // own, because "how loud am I" and "how loud is the tab" have to be balanced
  // against each other and a single level cannot do both.
  const [backingVol, setBackingVol] = useState(0.85);
  const [backingMuted, setBackingMuted] = useState(false);
  const [synthVol, setSynthVol] = useState(0.6);
  const [synthMuted, setSynthMuted] = useState(false);
  const [strikeVol, setStrikeVol] = useState(0.6);
  const [strikeMuted, setStrikeMuted] = useState(false);
  const mixerPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSyncSettingsLoaded(false);
    const sync = getAudioSync(songId);
    setOffsetMs(sync?.offsetMs ?? 0);
    setStoredSyncMap(sync?.syncMap ?? null);
    setDtwStatus(sync?.dtwStatus);
    if (typeof sync?.backingVol === "number") setBackingVol(sync.backingVol);
    if (typeof sync?.backingMuted === "boolean")
      setBackingMuted(sync.backingMuted);
    if (typeof sync?.synthVol === "number") setSynthVol(sync.synthVol);
    if (typeof sync?.synthMuted === "boolean") setSynthMuted(sync.synthMuted);
    if (typeof sync?.strikeVol === "number") setStrikeVol(sync.strikeVol);
    if (typeof sync?.strikeMuted === "boolean")
      setStrikeMuted(sync.strikeMuted);
    setSyncSettingsLoaded(true);
  }, [songId]);

  // The sync-debug page and the score player write to the same store — reload
  // whenever a DTW run lands or an offset/anchor changes elsewhere, so a chart
  // already open here picks up the real alignment instead of the offset
  // fallback it may have started with.
  useEffect(() => {
    const reload = () => {
      if (selfWritingSyncRef.current) return;
      const sync = getAudioSync(songId);
      setOffsetMs(sync?.offsetMs ?? 0);
      setStoredSyncMap(sync?.syncMap ?? null);
      setDtwStatus(sync?.dtwStatus);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== AUDIO_SYNC_KEY) return;
      reload();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(AUDIO_SYNC_EVENT, reload);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(AUDIO_SYNC_EVENT, reload);
    };
  }, [songId]);

  // Practice can be the first thing to open a song on this device, so it looks
  // for a missing mapping just as the player does.
  const syncRecoveryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!syncSettingsLoaded || !hasBacking) return;
    if (syncRecoveryRef.current === songId) return;
    syncRecoveryRef.current = songId;
    void recoverAlignment(songId, () => base64ToBytes(tabData));
  }, [songId, tabData, hasBacking, syncSettingsLoaded]);

  const persistSync = useCallback(
    (patch: Partial<AudioSyncSettings>) => {
      selfWritingSyncRef.current = true;
      try {
        patchAudioSync(songId, patch);
      } finally {
        selfWritingSyncRef.current = false;
      }
    },
    [songId],
  );

  const { syncMap, syncSource, syncWarning, anchors } = useMemo(() => {
    if (!chart) {
      return {
        syncMap: null,
        syncSource: "none" as const,
        syncWarning: undefined,
        anchors: [],
      };
    }
    return buildPlaybackSyncMap({
      stored: storedSyncMap,
      offsetMs,
      scoreEndSec: chart.durationSec,
      audioDurationSec,
    });
  }, [chart, storedSyncMap, offsetMs, audioDurationSec]);
  syncMapRef.current = syncMap;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !hasBacking) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    const clock = new AudioClock(audio, { context: ctx });
    audioClockRef.current = clock;
    return () => {
      clock.dispose();
      audioClockRef.current = null;
    };
  }, [hasBacking]);

  // Recording level -> the <audio> element, persisted (debounced) to the
  // same store the player's mixer uses.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = backingMuted ? 0 : Math.min(1, backingVol);
    if (mixerPersistTimer.current) clearTimeout(mixerPersistTimer.current);
    mixerPersistTimer.current = setTimeout(() => {
      persistSync({
        backingVol,
        backingMuted,
        synthVol,
        synthMuted,
        strikeVol,
        strikeMuted,
      });
    }, SYNC_PERSIST_DEBOUNCE_MS);
    return () => {
      if (mixerPersistTimer.current) clearTimeout(mixerPersistTimer.current);
    };
  }, [
    backingVol,
    backingMuted,
    synthVol,
    synthMuted,
    strikeVol,
    strikeMuted,
    hasBacking,
    persistSync,
  ]);

  // --- strike synth: the note *you* played, the instant you played it -----------
  const strikeSynthRef = useRef<StrikeSynth | null>(null);
  // The mixer level, readable without waiting for an effect, so a synth built
  // before the stored settings land doesn't start at the class default.
  const strikeLevelRef = useRef(0.6);
  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    const synth = new StrikeSynth(ctx);
    synth.setVolume(strikeLevelRef.current);
    strikeSynthRef.current = synth;
    return () => {
      synth.dispose();
      strikeSynthRef.current = null;
    };
  }, []);
  useEffect(() => {
    strikeLevelRef.current = strikeMuted ? 0 : strikeVol;
    strikeSynthRef.current?.setVolume(strikeLevelRef.current);
  }, [strikeVol, strikeMuted]);

  // --- reference synth: the same tab, played perfectly ---------------------------
  //
  // The player's `TrackSynth`, on the same `<audio>` element and the same sync
  // map, so the bass line sounds exactly where the score says it should. Against
  // the strike synth above — which fires the moment a key goes down — the gap
  // between the two *is* the timing error, heard as flam rather than read off a
  // judgement label. Two channels, because hearing that gap means being able to
  // balance "me" against "the tab".
  const refSynthRef = useRef<TrackSynth | null>(null);
  const refLevelRef = useRef(0.6);
  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    const synth = new TrackSynth(ctx);
    synth.setVolume(refLevelRef.current);
    refSynthRef.current = synth;
    return () => {
      synth.stop();
      synth.dispose();
      refSynthRef.current = null;
    };
  }, []);
  useEffect(() => {
    refLevelRef.current = synthMuted ? 0 : synthVol;
    refSynthRef.current?.setVolume(refLevelRef.current);
  }, [synthVol, synthMuted]);

  /** Start or stop the reference synth to match the recording's transport. */
  const syncRefPlayback = useCallback(() => {
    const synth = refSynthRef.current;
    const audio = audioRef.current;
    if (!synth || !audio) return;
    if (!audio.paused && !audio.ended) {
      synth.start(audio.currentTime, audio.playbackRate || 1);
    } else {
      synth.stop();
    }
  }, []);

  useEffect(() => {
    if (!chosen) return;
    let cancelled = false;
    extractTrackNotes(chosen.tab, chosen.part)
      .then((notes) => {
        if (cancelled) return;
        // The chart leaves muted (x) notes out, so the reference tone does too.
        refSynthRef.current?.setNotes(notes.filter((n) => !n.dead));
        syncRefPlayback();
      })
      .catch((err) => {
        console.error("[PracticeStage] reference track notes failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [chosen, syncRefPlayback]);

  useEffect(() => {
    refSynthRef.current?.setSyncMap(syncMap);
    syncRefPlayback();
  }, [syncMap, syncRefPlayback]);

  // Re-anchor on every transport event, so a seek (which is how a run starts
  // and restarts), a pause or a speed change never leaves the reference
  // playing against a stale time reference.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !hasBacking) return;
    const events = [
      "play",
      "playing",
      "pause",
      "seeked",
      "ratechange",
      "ended",
    ];
    for (const ev of events) audio.addEventListener(ev, syncRefPlayback);
    syncRefPlayback();
    return () => {
      for (const ev of events) audio.removeEventListener(ev, syncRefPlayback);
      refSynthRef.current?.stop();
    };
  }, [hasBacking, syncRefPlayback]);

  // A song whose DTW mapping is still being solved isn't ready to practice
  // against — the highway would track a straight-line guess and then jump
  // when the real alignment lands mid-run, same as the player's own guard.
  const waitingForAlignment = dtwStatus === "pending" || dtwStatus === "queued";
  const canPlay =
    hasBacking && syncMap != null && syncSettingsLoaded && !waitingForAlignment;

  const handleOffsetChange = useCallback(
    (nextMs: number) => {
      const clamped = Math.max(
        -OFFSET_CLAMP_MS,
        Math.min(OFFSET_CLAMP_MS, Math.round(nextMs)),
      );
      const deltaSec = (clamped - offsetMs) / 1000;
      setOffsetMs(clamped);

      // A nudge on top of a DTW map slides the whole curve (points and
      // anchors together) so manual trim still works over the real alignment.
      let nextMap = storedSyncMap;
      if (storedSyncMap && deltaSec !== 0) {
        nextMap = {
          ...storedSyncMap,
          points: storedSyncMap.points.map((p) => ({
            ...p,
            audioTime: Math.max(0, p.audioTime + deltaSec),
          })),
          anchors: storedSyncMap.anchors?.map((a) => ({
            ...a,
            audioTime: Math.max(0, a.audioTime + deltaSec),
          })),
        };
        setStoredSyncMap(nextMap);
      }

      if (offsetPersistTimer.current) clearTimeout(offsetPersistTimer.current);
      offsetPersistTimer.current = setTimeout(() => {
        persistSync({
          offsetMs: clamped,
          ...(nextMap ? { syncMap: nextMap } : {}),
        });
      }, SYNC_PERSIST_DEBOUNCE_MS);
    },
    [offsetMs, storedSyncMap, persistSync],
  );

  const handleOffsetReset = useCallback(() => {
    setStoredSyncMap(null);
    setOffsetMs(0);
    setSyncMessage(undefined);
    persistSync({ offsetMs: 0, syncMap: undefined });
  }, [persistSync]);

  /** Fast in-browser alignment: first-onset offset + global linear fit. */
  const handleAutoAlign = useCallback(async () => {
    setAutoAligning(true);
    setSyncMessage(undefined);
    try {
      const blob = await getBackingAudio(songId);
      if (!blob) return;
      const result = await new OffsetSyncGenerator().generate({
        songId,
        gpBytes: base64ToBytes(tabData),
        audioBlob: blob,
        scoreDurationSec: chart?.durationSec ?? 0,
        audioDurationSec,
      });
      const offsetSec =
        (result.diagnostics?.offsetSec as number | undefined) ?? 0;
      setStoredSyncMap(null);
      handleOffsetChange(Math.round(offsetSec * 1000));
      if (result.status === "low-confidence") setSyncMessage(result.message);
    } finally {
      setAutoAligning(false);
    }
  }, [songId, tabData, chart, audioDurationSec, handleOffsetChange]);

  /**
   * Re-run offline DTW alignment via the shared queue — the same path a
   * background job started at import time takes. The result lands in the
   * `learn-bass.audio-sync` store, which the reload effect above picks up
   * live, so the diagnostics panel updates the moment it finishes without a
   * page reload.
   */
  const handleDtwAlign = useCallback(async () => {
    setSyncMessage(undefined);
    const blob = await getBackingAudio(songId);
    if (!blob) {
      setSyncMessage("No recording to align against.");
      return;
    }
    await queueAlignment({
      songId,
      gpBytes: base64ToBytes(tabData),
      audioBlob: blob,
      scoreDurationSec: chart?.durationSec ?? 0,
      audioDurationSec,
      anchors: storedSyncMap?.anchors ?? [],
      force: true,
    });
  }, [songId, tabData, chart, audioDurationSec, storedSyncMap]);

  // Alignment runs in a shared queue, so a job started elsewhere (e.g. the
  // import dialog, or the player in another tab) before this page mounted
  // shows up here too.
  const alignmentJob = useAlignmentJob(songId);
  const dtwRunning =
    alignmentJob?.state === "queued" || alignmentJob?.state === "running";
  useEffect(() => {
    if (alignmentJob?.message) setSyncMessage(alignmentJob.message);
  }, [alignmentJob]);

  // --- sync diagnostics panel --------------------------------------------------
  const diagEnabled = useSyncDiagnosticsEnabled();
  const [diagOpen, setDiagOpen] = useState(false);
  const diagOpenRef = useRef(diagOpen);
  diagOpenRef.current = diagOpen;

  useEffect(() => {
    return () => {
      if (offsetPersistTimer.current) clearTimeout(offsetPersistTimer.current);
    };
  }, []);

  // --- settings ----------------------------------------------------------------
  const [settings, setSettingsState] = useState<PracticeSettings>(
    DEFAULT_PRACTICE_SETTINGS,
  );
  useEffect(() => setSettingsState(getPracticeSettings()), []);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  function updateSettings(next: PracticeSettings) {
    setSettingsState(next);
    setPracticeSettings(next);
  }

  // --- run state -----------------------------------------------------------------
  const [phase, setPhase] = useState<RunPhase>("idle");
  const [t, setT] = useState(-LEAD_IN_SEC);
  const [speed, setSpeed] = useState(1);
  const [notes, setNotes] = useState<PracticeNote[]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [condition, setCondition] = useState(100);
  const [judged, setJudged] = useState(0);
  const [hits, setHits] = useState(0);
  const [judgeCounts, setJudgeCounts] = useState(EMPTY_JUDGE_COUNTS);
  const [pressed, setPressed] = useState<[boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
  const [pops, setPops] = useState<JudgementPop[]>([]);
  const [flash, setFlash] = useState<JudgeFlash | null>(null);
  const [runNumber, setRunNumber] = useState(0);
  const [meanSum, setMeanSum] = useState(0);
  const [meanCount, setMeanCount] = useState(0);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const conditionRef = useRef(condition);
  conditionRef.current = condition;
  const comboRef = useRef(combo);
  comboRef.current = combo;
  const notesRef = useRef(notes);
  notesRef.current = notes;

  useEffect(() => {
    if (chart) setNotes(chart.notes.map((n) => ({ ...n })));
  }, [chart]);

  const startScoreTime = useCallback(() => {
    const firstNote = chart?.notes[0];
    return Math.max(0, (firstNote?.t ?? 0) - LEAD_IN_SEC);
  }, [chart]);

  const resetRun = useCallback(() => {
    if (!chart) return;
    setNotes(chart.notes.map((n) => ({ ...n })));
    setScore(0);
    setCombo(0);
    setBestCombo(0);
    setCondition(100);
    setJudged(0);
    setHits(0);
    setJudgeCounts(EMPTY_JUDGE_COUNTS);
    setPops([]);
    setFlash(null);
    setMeanSum(0);
    setMeanCount(0);
    const start = startScoreTime();
    setT(start);
    const audio = audioRef.current;
    const map = syncMapRef.current;
    if (audio && map) {
      audio.pause();
      audio.currentTime = Math.max(0, map.scoreTimeToAudioTime(start));
    }
  }, [chart, startScoreTime]);

  const registerJudgement = useCallback(
    (
      judgement: NoteJudgement,
      lane: number,
      offsetSec: number,
      atScoreTime: number,
    ) => {
      setJudged((j) => j + 1);
      setJudgeCounts((jc) => ({ ...jc, [judgement]: jc[judgement] + 1 }));
      if (judgement === "miss") {
        setCombo(0);
        setCondition((c) => applyMissCondition(c));
        setFlash({
          text: JUDGEMENT_LABEL.miss,
          judgement: "miss",
          at: atScoreTime,
        });
      } else {
        setHits((h) => h + 1);
        setScore((s) => s + scoreForJudgement(judgement, comboRef.current));
        setCombo((c) => {
          const next = c + 1;
          setBestCombo((b) => Math.max(b, next));
          return next;
        });
        setCondition((c) => applyHitCondition(c));
        setMeanSum((s) => s + offsetSec * 1000);
        setMeanCount((n) => n + 1);
        setFlash({
          text: JUDGEMENT_LABEL[judgement],
          judgement,
          at: atScoreTime,
        });
      }
      setPops((prev) => [
        ...prev.filter((p) => atScoreTime - p.at < POP_LIFETIME_SEC),
        {
          id: `${lane}-${atScoreTime.toFixed(3)}-${Math.random().toString(36).slice(2, 6)}`,
          lane: lane as PracticeNote["lane"],
          text: JUDGEMENT_LABEL[judgement],
          judgement,
          at: atScoreTime,
        },
      ]);
    },
    [],
  );

  const endRun = useCallback((result: "completed" | "failed") => {
    audioRef.current?.pause();
    setPhase(result);
  }, []);

  const beginRun = useCallback(() => {
    if (!chart || !canPlay) return;
    unlockAudio();
    resetRun();
    setRunNumber((n) => n + 1);
    setPhase("running");
    void audioRef.current?.play();
  }, [chart, canPlay, resetRun]);

  const handlePrimaryAction = useCallback(() => {
    const p = phaseRef.current;
    if (p === "idle" || p === "completed" || p === "failed") {
      beginRun();
    } else if (p === "paused") {
      unlockAudio();
      setPhase("running");
      void audioRef.current?.play();
    } else if (p === "running") {
      audioRef.current?.pause();
      setPhase("paused");
    }
  }, [beginRun]);

  const handleRestart = useCallback(() => {
    audioRef.current?.pause();
    resetRun();
    setPhase("idle");
  }, [resetRun]);

  /** The original or one of its versions, from the start. */
  function choosePart(part: number) {
    handleRestart();
    const bytes = base64ToBytes(tabData);
    setChosen({ tabData, tab: { bytes, versions: versions ?? null }, part });
    setPreferredTrackIndex(songId, part);
  }

  const handleSpeedChange = useCallback((next: number) => {
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed, hasBacking]);

  // --- lane strikes ------------------------------------------------------------
  const strikeLane = useCallback(
    (lane: number) => {
      setPressed((p) => {
        const next = [...p] as [boolean, boolean, boolean, boolean];
        next[lane] = true;
        return next;
      });
      // A keystroke is a user gesture, and the only one this screen is
      // guaranteed to get: the context is built at mount, before any gesture,
      // so it is suspended unless the origin has an autoplay allowance (which
      // localhost, visited constantly, tends to have and a production domain
      // does not). Unlocking here rather than only at run start means the
      // strike tone is never silent while the recording plays on regardless.
      unlockAudio();
      const synth = strikeSynthRef.current;
      const clock = audioClockRef.current;
      const map = syncMapRef.current;
      const scoring =
        phaseRef.current === "running" && clock != null && map != null;
      // Idle, paused, or mid-strike with nothing in the hit window: no combo
      // break, but still an audible, pitched note (the lane's open string) so
      // a keystroke always sounds and a whiff is heard, not just seen.
      const openString = () => synth?.playNote(OPEN_STRING_MIDI[lane], 0.55);
      if (!scoring) {
        openString();
        return;
      }
      const now = clock.scoreNow(map);
      const target = findNearestNote(
        notesRef.current,
        lane,
        now,
        settingsRef.current.hitWindowSec,
      );
      if (!target) {
        openString();
        return;
      }
      const offset = now - target.t;
      const judgement = judgeOffset(offset);
      setNotes((prev) =>
        prev.map((n) => (n.id === target.id ? { ...n, state: judgement } : n)),
      );
      registerJudgement(judgement, lane, offset, now);
      synth?.playNote(target.midi);
    },
    [registerJudgement],
  );

  const releaseLane = useCallback((lane: number) => {
    setPressed((p) => {
      const next = [...p] as [boolean, boolean, boolean, boolean];
      next[lane] = false;
      return next;
    });
  }, []);

  // --- keyboard ------------------------------------------------------------------
  const hasFocusRef = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // The lane keys only work while the highway has focus, so a run started from
  // the transport has to hand it over.
  useEffect(() => {
    if (phase === "running") containerRef.current?.focus();
  }, [phase]);

  useEffect(() => {
    function isEditable(target: EventTarget | null): boolean {
      return (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      );
    }
    function laneForKey(key: string): number {
      return laneForBindingKey(settingsRef.current, key);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.repeat || isEditable(e.target) || !hasFocusRef.current) return;
      if (e.key === " ") {
        e.preventDefault();
        handlePrimaryAction();
        return;
      }
      const lane = laneForKey(e.key);
      if (lane === -1) return;
      strikeLane(lane);
    }
    function onKeyUp(e: KeyboardEvent) {
      const lane = laneForKey(e.key);
      if (lane === -1) return;
      releaseLane(lane);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [handlePrimaryAction, strikeLane, releaseLane]);

  // --- game clock: advance t, detect misses, end the run ------------------------
  useEffect(() => {
    if (phase !== "running" || !chart) return;
    let raf: number;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const clock = audioClockRef.current;
      const map = syncMapRef.current;
      if (clock && map) {
        const now = clock.scoreNow(map);
        setT(now);

        // The diagnostics panel keeps the transport running (so its live
        // offset readout stays meaningful) but suspends the fail/miss
        // bookkeeping below — the player has stepped away from the highway
        // to read the panel, not to get punished for notes they can no
        // longer see coming.
        if (!diagOpenRef.current) {
          const hitWindow = settingsRef.current.hitWindowSec;
          const missed = notesRef.current.filter(
            (n) => n.state === null && now > n.t + hitWindow,
          );
          if (missed.length > 0) {
            const missedIds = new Set(missed.map((n) => n.id));
            setNotes((prev) =>
              prev.map((n) =>
                missedIds.has(n.id) ? { ...n, state: "miss" } : n,
              ),
            );
            for (const n of missed) registerJudgement("miss", n.lane, 0, now);
          }

          if (conditionRef.current <= 0) {
            endRun("failed");
          } else if (now >= chart.durationSec) {
            endRun("completed");
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [phase, chart, registerJudgement, endRun]);

  // --- run summary -----------------------------------------------------------------
  const accuracy = judged > 0 ? (hits / judged) * 100 : 0;

  const runSummaryData = useMemo<RunSummaryData | null>(() => {
    if (!chart || (phase !== "completed" && phase !== "failed")) return null;

    const barHits = new Array(chart.bars).fill(0);
    const barJudged = new Array(chart.bars).fill(0);
    const laneHits = [0, 0, 0, 0];
    const laneJudged = [0, 0, 0, 0];
    for (const n of notes) {
      if (n.state === null) continue;
      const idx = n.bar - 1;
      if (idx >= 0 && idx < chart.bars) {
        barJudged[idx]++;
        if (n.state !== "miss") barHits[idx]++;
      }
      laneJudged[n.lane]++;
      if (n.state !== "miss") laneHits[n.lane]++;
    }
    const perBarAccuracy = barJudged.map((count, i) =>
      count > 0 ? (barHits[i] / count) * 100 : 100,
    );
    const barsFailed = perBarAccuracy.filter(
      (pct, i) => barJudged[i] > 0 && pct < BAR_PASS_THRESHOLD,
    ).length;

    let weakBarRange: { start: number; end: number } | null = null;
    if (chart.bars > 0) {
      const windowSize = Math.min(WEAK_WINDOW_BARS, chart.bars);
      let bestAvg = Infinity;
      let bestStart = 0;
      for (let start = 0; start + windowSize <= chart.bars; start++) {
        const avg =
          perBarAccuracy
            .slice(start, start + windowSize)
            .reduce((a, b) => a + b, 0) / windowSize;
        if (avg < bestAvg) {
          bestAvg = avg;
          bestStart = start;
        }
      }
      // A clean run has nothing to recommend.
      if (bestAvg < 100) {
        weakBarRange = { start: bestStart + 1, end: bestStart + windowSize };
      }
    }

    let weakestString: { name: string; accuracy: number } | null = null;
    for (const lane of LANE_COLORS) {
      if (laneJudged[lane.lane] === 0) continue;
      const acc = (laneHits[lane.lane] / laneJudged[lane.lane]) * 100;
      if (!weakestString || acc < weakestString.accuracy) {
        weakestString = { name: lane.name, accuracy: acc };
      }
    }

    const best = getPracticeBest(songId, level);

    return {
      songTitle: song.title,
      artist: song.artist,
      bars: chart.bars,
      bpm: chart.bpm,
      speed,
      runNumber,
      accuracy,
      isNewBest: !best || score > best.score,
      notesHit: hits,
      notesTotal: chart.notes.length,
      bestCombo,
      score,
      meanTimingMs: meanCount > 0 ? meanSum / meanCount : 0,
      barsFailed,
      judgeCounts,
      weakestString,
      perBarAccuracy: perBarAccuracy.map((pct, i) =>
        barJudged[i] > 0 ? pct : null,
      ),
      weakBarRange,
    };
  }, [
    chart,
    phase,
    notes,
    songId,
    level,
    song,
    speed,
    runNumber,
    accuracy,
    hits,
    bestCombo,
    score,
    meanSum,
    meanCount,
    judgeCounts,
  ]);

  useEffect(() => {
    if (!runSummaryData) return;
    recordPracticeRun(songId, level, {
      accuracy: runSummaryData.accuracy,
      score: runSummaryData.score,
      bestCombo: runSummaryData.bestCombo,
    });
  }, [runSummaryData, songId, level]);

  const currentBar = useMemo(() => {
    if (!chart) return 1;
    let bar = 1;
    for (let i = 0; i < chart.barStartSec.length; i++) {
      if (chart.barStartSec[i] <= t) bar = i + 1;
      else break;
    }
    return bar;
  }, [chart, t]);

  const finished = phase === "completed" || phase === "failed";
  const playable = chart && canPlay;

  return (
    <div className="dark relative flex min-h-0 flex-1 flex-col bg-ground text-ink">
      <SongBar
        songId={songId}
        title={song.title}
        subtitle={song.artist}
        view="practice"
        leading={
          parts &&
          parts.levels.length > 0 &&
          chosen && (
            <Select
              variant="glass"
              aria-label="Version"
              value={chosen.part}
              onChange={choosePart}
              options={[
                { value: parts.bass, label: "Original" },
                ...parts.levels.map((l) => ({
                  value: partOfLevel(l),
                  label: LEVEL_NAMES[l],
                })),
              ]}
              className="hidden md:inline-flex [&>button]:h-12"
            />
          )
        }
        actions={
          finished ? undefined : (
            <>
              {hasBacking && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Levels and timing"
                  title="Levels and timing"
                  aria-expanded={levelsOpen}
                  className={cn(levelsOpen && "bg-ink/[0.11]")}
                  onClick={() => setLevelsOpen((o) => !o)}
                >
                  <SlidersHorizontal className="h-5 w-5" strokeWidth={1.75} />
                </Button>
              )}
              <PracticeSettingsDialog
                settings={settings}
                onChange={updateSettings}
              />
              {diagEnabled && hasBacking && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={
                    dtwRunning
                      ? "Aligning… (sync diagnostics)"
                      : "Sync diagnostics"
                  }
                  title="Sync diagnostics"
                  aria-pressed={diagOpen}
                  className={cn((diagOpen || dtwRunning) && engagedKey)}
                  onClick={() => setDiagOpen((o) => !o)}
                >
                  <Activity
                    className={cn("h-5 w-5", dtwRunning && "animate-pulse")}
                    strokeWidth={1.75}
                  />
                </Button>
              )}
            </>
          )
        }
      />
      {phase === "idle" && (
        // Floats under the header rather than taking a row, which on a short
        // screen pushes the transport off the bottom. Only before a run: it
        // sits over the combo counter, which is 0 until then.
        <div className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+72px)] z-30 flex justify-center px-3">
          <AlignmentStatus
            songId={songId}
            syncSource={syncSource}
            waiting={waitingForAlignment}
            onRetry={() => void handleDtwAlign()}
          />
        </div>
      )}

      {finished ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {runSummaryData && (
            <RunSummary
              data={runSummaryData}
              onLoopBars={
                runSummaryData.weakBarRange
                  ? () =>
                      router.push(
                        `/player/${songId}?loopStart=${runSummaryData.weakBarRange!.start}&loopEnd=${runSummaryData.weakBarRange!.end}`,
                      )
                  : null
              }
              onRunAgain={beginRun}
            />
          )}
        </div>
      ) : !playable ? (
        chartError ? (
          <Message
            title="Could not build the chart"
            detail={chartError}
            backToLibrary
          />
        ) : !hasBacking && chart ? (
          <Message
            title="No recording yet"
            detail="Rhythm practice needs an imported recording for this song."
            backToLibrary
          />
        ) : chart && waitingForAlignment ? (
          <Message
            title="Getting this song ready"
            detail="Matching the tab to the recording. This can take a few minutes."
          />
        ) : (
          <Message title="Building the chart…" />
        )
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col justify-between gap-4 overflow-y-auto px-6 pb-6 pt-5">
            <div className="relative flex flex-col gap-3">
              <PracticeHud
                score={score}
                combo={combo}
                accuracy={accuracy}
                condition={condition}
                bar={currentBar}
                totalBars={chart.bars}
              />
              {/* Capped by height as well as width so the keys and transport
                  stay on screen: 340px is everything else in this column. */}
              <div className="mx-auto flex w-full max-w-[min(1140px,max(480px,calc((100dvh-340px)*1240/520)))] flex-col gap-1">
                <NoteHighway
                  notes={notes}
                  t={t}
                  lookaheadSec={settings.noteSpeedSec}
                  beatSec={chart.beatSec}
                  barStartSec={chart.barStartSec}
                  pops={pops}
                  phase={phase}
                  score={score}
                  accuracy={accuracy}
                  bestCombo={bestCombo}
                  keys={settings.keys}
                  showFretNumbers={settings.showFretNumbers}
                  onPrimaryAction={handlePrimaryAction}
                  containerRef={containerRef}
                  onFocusSurface={() => containerRef.current?.focus()}
                  onFocusChange={(focused) => {
                    hasFocusRef.current = focused;
                  }}
                />
                <KeyRow
                  keys={settings.keys}
                  altKeys={settings.altKeys}
                  pressed={pressed}
                />
              </div>
              <JudgementFlashOverlay flash={flash} t={t} />
            </div>
            <PracticeTransport
              playing={phase === "running"}
              positionSec={t}
              durationSec={chart.durationSec}
              speed={speed}
              onTogglePlay={handlePrimaryAction}
              onRestart={handleRestart}
              onSpeedChange={handleSpeedChange}
            />
          </div>

          <AnimatePresence>
            {levelsOpen && hasBacking && (
              <Panel
                key="levels"
                title="Levels and timing"
                onClose={() => setLevelsOpen(false)}
              >
                <PanelSection title="Levels">
                  <LevelControl
                    label="Recording"
                    volume={backingVol}
                    muted={backingMuted}
                    onVolume={setBackingVol}
                    onMuteToggle={() => setBackingMuted((m) => !m)}
                    disabled={!syncSettingsLoaded}
                  />
                  <LevelControl
                    label="Your notes"
                    volume={strikeVol}
                    muted={strikeMuted}
                    onVolume={setStrikeVol}
                    onMuteToggle={() => setStrikeMuted((m) => !m)}
                    disabled={!syncSettingsLoaded}
                  />
                  <LevelControl
                    label="Tab, played perfectly"
                    volume={synthVol}
                    muted={synthMuted}
                    onVolume={setSynthVol}
                    onMuteToggle={() => setSynthMuted((m) => !m)}
                    disabled={!syncSettingsLoaded}
                  />
                </PanelSection>
                <PanelSection title="Timing">
                  <div className="flex justify-between gap-3 text-sm leading-5">
                    <span>Sync</span>
                    <span className="text-ink-muted">
                      {SYNC_SOURCE_LABEL[syncSource]}
                    </span>
                  </div>
                  <AudioOffsetControl
                    offsetMs={offsetMs}
                    onChange={handleOffsetChange}
                    onReset={handleOffsetReset}
                    onAutoAlign={handleAutoAlign}
                    autoAligning={autoAligning}
                    disabled={!syncSettingsLoaded}
                  />
                  {syncMessage && (
                    <p
                      role="status"
                      className="text-[13px] leading-[18px] text-accent"
                    >
                      {syncMessage}
                    </p>
                  )}
                </PanelSection>
              </Panel>
            )}
          </AnimatePresence>
        </div>
      )}
      {diagEnabled && diagOpen && (
        <SyncDiagnostics
          songId={songId}
          map={syncMap}
          method={syncMap?.diagnostics?.method ?? "offset"}
          syncSource={syncSource}
          syncWarning={syncWarning}
          scoreDurationSec={chart?.durationSec ?? 0}
          audioDurationSec={audioDurationSec}
          appliedPointCount={syncMap?.points.length ?? 0}
          scoreTimeSec={t}
          audioTimeSec={
            audioClockRef.current?.now() ?? audioRef.current?.currentTime ?? 0
          }
          anchors={anchors}
          onVerifyTransfer={() => ({
            error:
              "Practice mode reads the sync map directly for its game clock — there's no alphaTab hand-off to verify here. The curve and live error above are the real check.",
          })}
          onRunDtw={handleDtwAlign}
          dtwRunning={dtwRunning}
          message={syncMessage}
          onClose={() => setDiagOpen(false)}
        />
      )}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={audioRef} preload="auto" className="hidden" />
    </div>
  );
}

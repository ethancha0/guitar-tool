"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as AlphaTab from "@coderline/alphatab";
import {
  Activity,
  AudioWaveform,
  ChartNoAxesColumnIncreasing,
  ChevronUp,
  ListMusic,
  Music,
  Printer,
  SkipBack,
  SlidersHorizontal,
  Timer,
} from "lucide-react";
import { Button, engagedKey } from "@/components/ui/Button";
import { AnimatePresence } from "motion/react";
import { SongBar } from "@/components/layout/SongBar";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import { Select } from "@/components/ui/Select";
import { SymbolSwap } from "@/components/ui/SymbolSwap";
import { Slider } from "@/components/ui/Slider";
import { cn } from "@/lib/cn";
import { useIsDark } from "@/lib/useIsDark";
import { useIsMobile } from "@/lib/useMediaQuery";
import { base64ToBytes } from "@/features/library/data/tabFile";
import {
  getPreferredTrackIndex,
  setPreferredTrackIndex,
  getTabOnly,
  getStoredTabOnly,
  setTabOnly,
  getShowCounts,
  setShowCounts,
  DEFAULT_SCORE_APPEARANCE,
  getScoreAppearance,
  resolveScoreColors,
  sanitizeScoreAppearance,
  setScoreAppearance,
  getCountIn,
  setCountIn,
  getMetronome,
  setMetronome,
  type StoredMetronome,
  AUDIO_SYNC_KEY,
  AUDIO_SYNC_EVENT,
  getAudioSync,
  patchAudioSync,
  type AudioSyncSettings,
  type ScoreAppearance,
  type StoredSyncMap,
} from "@/features/library/data/songStore";
import { getBackingAudio } from "@/features/player/data/audioStore";
import {
  SPEED_PERCENT_STEP,
  clampSpeed,
  percentToSpeed,
  speedToPercent,
  speedToSliderPercent,
} from "@/features/player/data/playbackSpeed";
import {
  useBackingSync,
  setPreservesPitch,
} from "@/features/player/data/backingSync";
import {
  SyncMap,
  toAlphaTabBarSyncPoints,
  toAlphaTabFlatSyncPoints,
  type BarTimeline,
} from "@/features/player/data/syncMap";
import { buildPlaybackSyncMap } from "@/features/player/data/buildSyncMap";
import { decodeAudio } from "@/features/player/data/waveform";
import { extractScoreTimeline } from "@/features/player/data/scoreTimeline";
import { OffsetSyncGenerator } from "@/features/player/data/syncGenerator";
import {
  queueAlignment,
  recoverAlignment,
  useAlignmentJob,
} from "@/features/player/data/alignmentQueue";
import { installSyncDebug } from "@/features/player/data/syncDebug";
import { verifySyncTransfer } from "@/features/player/data/syncVerify";
import {
  TrackSynth,
  extractTrackNotes,
  type SynthNote,
} from "@/features/player/data/trackSynth";
import {
  barAtTick,
  barRangeEndSec,
  barRangeToTicks,
  barTickRangesFromLookup,
  clampBarRange,
  ticksToBarRange,
  type BarRange,
  type BarTickRange,
} from "@/features/player/data/loopRange";
import { buildCountInPlan } from "@/features/player/data/countIn";
import {
  captureMediaElement,
  getAudioContext,
  mediaVolumeIsSettable,
  unlockAudio,
  useAudioContextState,
} from "@/features/player/data/audioEngine";
import { playCountIn } from "@/features/player/data/clickTrack";
import {
  buildClickGrid,
  heardBpm as heardBpmAt,
  SongMetronome,
} from "@/features/player/data/metronome";
import { Mixer, type MixerTrack } from "./Mixer";
import { PlayAlongOverlay } from "./playAlong/PlayAlongOverlay";
import { CountingOverlay } from "./CountingOverlay";
import { PlayAlongSetupDialog } from "./playAlong/PlayAlongSetupDialog";
import { PlayAlongStrip } from "./playAlong/PlayAlongStrip";
import { TakeReview } from "./playAlong/TakeReview";
import {
  RecordingsPanel,
  type RecordingListen,
  type VideoSaving,
} from "./playAlong/RecordingsPanel";
import { LivePreview } from "./playAlong/CameraSection";
import { RecordNotice, RecordOptions } from "./playAlong/RecordOptions";
import { needsRecordSetup } from "@/features/player/data/playAlong/recordSetup";
import { useCamera } from "@/features/player/data/playAlong/useCamera";
import { exportVideo, VideoExportCancelled } from "@/features/player/data/playAlong/videoExport";
import { videoExtension } from "@/features/player/data/playAlong/videoTake";
import {
  formatSec,
  recordingSec,
  recordState,
  type Recording,
} from "@/features/player/data/playAlong/recordings";
import { useCleanBass } from "@/features/player/data/playAlong/useCleanBass";
import { floatToPcm } from "@/features/player/data/playAlong/cleanBassRender";
import { encodeWav } from "@/features/player/data/playAlong/wav";
import { takeForFile } from "@/features/player/data/playAlong/takeRecorder";
import { SongSoundPanel } from "./playAlong/SongSoundPanel";
import { useTakeAnalyses } from "@/features/player/data/playAlong/useTakeAnalyses";
import { soundTip } from "@/features/player/data/playAlong/soundTip";
import { useRouter } from "next/navigation";
import { usePlayhead } from "@/features/player/data/playAlong/usePlayhead";
import { takeRate } from "@/features/player/data/playAlong/takeRecorder";
import {
  savePracticeSession,
  sessionFromAnalysis,
} from "@/features/progress/data/practiceSessions";
import { CoachCard, type CoachContext } from "./playAlong/CoachCard";
import type { CoachAction } from "@/features/player/data/playAlong/coach";
import { usePlayAlong } from "@/features/player/data/playAlong/usePlayAlong";
import { useTakePlayer, type ListenMode } from "@/features/player/data/playAlong/useTakePlayer";
import type { TakeNote } from "@/features/player/data/playAlong/takes";
import { LoopControl } from "./LoopControl";
import { SpeedStepper } from "./SpeedStepper";
import { SyncDiagnostics } from "./SyncDiagnostics";
import { AlignmentStatus } from "./AlignmentStatus";
import { useSyncDiagnosticsEnabled } from "@/features/player/data/syncDiagnosticsFlag";
import type { Level, SongVersions } from "@/features/versions/data/bars";
import {
  PART_NAMES,
  existingPart,
  fileTracks,
  findSongBass,
  levelOfPart,
  partOfLevel,
  trackOfPart,
  versionsIn,
} from "@/features/versions/data/parts";
import { changeVersions } from "@/features/versions/data/playerVersions";
import { loadVersionsToOpen, useSongVersions } from "@/features/versions/data/versionStore";
import { useVersionsJob } from "@/features/versions/data/versionsJob";
import { loadTab } from "@/features/versions/data/writeVersions";
import { VersionsPanel } from "@/features/versions/components/VersionsPanel";

/** Gates the console debug handles only; the panel has its own opt-in. */
const IS_DEV = process.env.NODE_ENV !== "production";

// alphaTab's worker/worklet scripts must be same-origin, so its runtime assets
// (script, worker, worklet, music font) are copied to `public/alphatab` and
// served locally. See README.
const ALPHATAB_ASSETS = "/alphatab";

const OFFSET_CLAMP_MS = 5000;
const PERSIST_DEBOUNCE_MS = 400;
/**
 * alphaTab draws at CSS-pixel scale, so on a phone a staff sized for a 1000px
 * sheet leaves fret numbers around 7px tall. Enlarging the notation (and
 * letting alphaTab reflow fewer bars per system) is what makes the tab
 * readable at arm's length — see the Songsterr mobile layout.
 */
const MOBILE_NOTATION_SCALE = 1.35;
// alphaTab's space under each line of music, and with room for the counting
// line ("1 & 2 &") that `CountingOverlay` draws there.
const SYSTEM_PADDING_DEFAULT = 10;
const SYSTEM_PADDING_WITH_COUNTS = 24;
/**
 * alphaTab's Gourlay spacing springs are tuned for a wide sheet, so on a phone
 * a bar of eighth notes stretches across the whole width and a system holds one
 * bar. Weakening the springs packs the notes tighter *without* shrinking the
 * glyphs, which is how Songsterr fits two bars per row at a comparable size.
 */
const MOBILE_STRETCH_FORCE = 0.55;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/** The track on screen: one of the file, or a version of its bass. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function shownTrack(api: any, part: number): AlphaTab.model.Track | undefined {
  return api?.score?.tracks[trackOfPart(api.score, part) ?? -1];
}

const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Height the song bar covers at the top of the score. */
const SONG_BAR_PX = 76;

function LoadingScoreOverlay({
  title,
  detail,
  error,
}: {
  title: string;
  detail?: string;
  error?: boolean;
}) {
  return (
    <div
      className="absolute inset-0 z-10 flex items-center justify-center overflow-hidden bg-paper px-6 text-ink"
      role={error ? "alert" : "status"}
      aria-live="polite"
    >
      <div className="relative flex w-full max-w-md flex-col items-center gap-5 text-center">
        <div className="sync-loading-score" aria-hidden="true">
          <div className="sync-loading-staff">
            <span className="sync-loading-line" />
            <span className="sync-loading-line" />
            <span className="sync-loading-line" />
            <span className="sync-loading-line" />
            <span className="sync-loading-line" />
            {!error && <span className="sync-loading-playhead" />}
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span key={i} className={`sync-loading-note note-${i + 1}`} />
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <p className="text-xl font-bold tracking-[-0.02em]">{title}</p>
          {detail && (
            <p className="text-[15px] leading-[22px] text-ink-muted">
              {detail}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

interface AlphaTabPlayerProps {
  /** Song id, used to load the backing track and remember per-song settings. */
  songId: string;
  /** Base64-encoded Guitar Pro / PowerTab file bytes. */
  tabData: string;
  /**
   * Reports score metadata the masthead shows (tuning, metre). Only alphaTab
   * knows these, and they arrive asynchronously as the score loads.
   */
  onScoreMeta?: (meta: ScoreMeta) => void;
  /** What the song bar says. */
  heading: { title: string; subtitle: string; mobileSubtitle?: string };
  /** The song's own title and artist, for the coach. */
  songInfo?: { title: string; artist: string };
  /**
   * A bar range to loop as soon as the score is ready — e.g. "Loop bars
   * 13–16" from a rhythm-practice run summary. Applied once, on the first
   * load; a later change is ignored so it doesn't fight a range the user
   * picks by hand afterwards.
   */
  initialLoopRange?: { startBar: number; endBar: number };
}

/** Metadata the player lifts out of the loaded score for the page masthead. */
export interface ScoreMeta {
  /** Space-separated open strings, low to high, e.g. `E A D G`. */
  tuning?: string;
  /** Time signature of the opening bar, e.g. `4/4`. */
  metre?: string;
}

/**
 * Renders an imported multi-track tab with alphaTab in `EnabledExternalMedia`
 * mode: the imported mp3 is the time source and alphaTab's cursor is locked to
 * it (see `backingSync.ts`). Includes an instrument picker (drives which staff is
 * shown), a per-song alignment offset (Auto-align + nudge), and a prominent
 * recording-volume control. alphaTab's synthesizer is silent in this mode.
 */
export function AlphaTabPlayer({
  songId,
  tabData,
  onScoreMeta,
  heading,
  songInfo,
  initialLoopRange,
}: AlphaTabPlayerProps) {
  // Held in a ref so a new callback identity from the parent can't restart the
  // alphaTab setup effect.
  const onScoreMetaRef = useRef(onScoreMeta);
  onScoreMetaRef.current = onScoreMeta;

  const hostRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const backingAudioRef = useRef<HTMLAudioElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const apiRef = useRef<any>(null);
  // The loaded alphaTab module, kept for its enums after setup.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const alphaTabRef = useRef<any>(null);
  // Read by the position listener so a drag doesn't fight the playhead.
  const scrubbingRef = useRef(false);
  const offsetPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backingPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  // True while *we* are writing sync settings, so the same-tab change event we
  // just caused doesn't bounce back and overwrite state a drag is still editing.
  const selfWritingSyncRef = useRef(false);

  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [playerReady, setPlayerReady] = useState(false);
  const [audioMetaReady, setAudioMetaReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [speed, setSpeed] = useState(1);

  // Loop section. `loopTicks` is what alphaTab actually plays; the bar numbers
  // shown in the UI are derived from it, so a range picked by dragging on the
  // score and one typed into the control are the same state.
  const [looping, setLooping] = useState(false);
  const [loopTicks, setLoopTicks] = useState<{
    startTick: number;
    endTick: number;
  } | null>(null);
  const [barTicks, setBarTicks] = useState<BarTickRange[]>([]);

  // Count-in: a bar of clicks before playback starts (see `countIn.ts`).
  const [countInEnabled, setCountInEnabled] = useState(false);
  const [countInLeft, setCountInLeft] = useState(0);
  const cancelCountInRef = useRef<(() => void) | null>(null);
  const countInTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // The click during the song (see `metronome.ts`).
  const [metronome, setMetronomeState] = useState<StoredMetronome>({
    on: false,
    volume: 0.7,
    eighths: false,
  });
  const metronomeRef = useRef<SongMetronome | null>(null);
  const playerFinishedRef = useRef<() => void>(() => {});
  // Set only where `audio.volume` is ignored (iOS): the recording's level then
  // comes from this gain node instead. See the level effect below.
  const backingGainRef = useRef<GainNode | null>(null);

  // Instrument / track state
  const [tracks, setTracks] = useState<MixerTrack[]>([]);
  const [trackNames, setTrackNames] = useState<string[]>([]);
  const [tuning, setTuning] = useState<string>("");
  // A part number: a track of the file, or a version of its bass (`parts.ts`).
  const [selectedTrack, setSelectedTrack] = useState(0);
  // Easier and harder versions: the song's, and those the open score has.
  const songVersions = useSongVersions(songId);
  const [inScore, setInScore] = useState<{
    versions: SongVersions | null;
    levels: Level[];
  } | null>(null);
  const parts = useMemo(
    () => [
      ...trackNames.map((label, value) => ({ value, label })),
      ...(inScore?.levels ?? []).map((level) => ({
        value: partOfLevel(level),
        label: PART_NAMES[level],
      })),
    ],
    [trackNames, inScore],
  );
  /** For reading the shown part again: only a version needs the versions. */
  const shownVersions = levelOfPart(selectedTrack)
    ? (inScore?.versions ?? null)
    : null;
  // Read from localStorage after mount so the server and client agree on the
  // first render; the renderer itself is configured from the stored value.
  const [tabOnly, setTabOnlyState] = useState(false);
  // The counting line under the tab; read after mount like tab-only.
  const [showCounts, setShowCountsState] = useState(true);
  const isMobile = useIsMobile();
  // What the renderer is currently configured with, so screen-size changes
  // don't trigger a re-render of the whole sheet on every unrelated state pass.
  const appliedDisplayRef = useRef({
    tabOnly: false,
    scale: 1,
    stretch: 1,
    tabNumberSize: DEFAULT_SCORE_APPEARANCE.tabNumberSize,
    barNumberSize: DEFAULT_SCORE_APPEARANCE.barNumberSize,
    numberFontFamily: DEFAULT_SCORE_APPEARANCE.numberFontFamily,
    inkColor: DEFAULT_SCORE_APPEARANCE.inkColor,
    staffLineColor: DEFAULT_SCORE_APPEARANCE.staffLineColor,
    barNumberColor: DEFAULT_SCORE_APPEARANCE.barNumberColor,
  });
  const [scoreAppearance, setScoreAppearanceState] = useState<ScoreAppearance>(
    DEFAULT_SCORE_APPEARANCE,
  );
  const isDark = useIsDark();
  const scoreColors = useMemo(
    () => resolveScoreColors(scoreAppearance, isDark),
    [scoreAppearance, isDark],
  );

  // Recording + calibration state
  // The panel beside the score, one at a time.
  const [panel, setPanel] = useState<
    "mixer" | "recordings" | "versions" | null
  >(null);
  const togglePanel = (name: "mixer" | "recordings" | "versions") =>
    setPanel((open) => (open === name ? null : name));
  const [diagOpen, setDiagOpen] = useState(false);
  // Development, `NEXT_PUBLIC_SYNC_DIAGNOSTICS=1`, or `?diag=1` in this browser.
  const diagEnabled = useSyncDiagnosticsEnabled();
  const [hasBacking, setHasBacking] = useState(false);
  const [backingVol, setBackingVol] = useState(0.85);
  const [backingMuted, setBackingMuted] = useState(false);
  const [offsetMs, setOffsetMs] = useState(0);
  const [storedSyncMap, setStoredSyncMap] = useState<StoredSyncMap | null>(
    null,
  );
  const [dtwStatus, setDtwStatus] = useState<AudioSyncSettings["dtwStatus"]>();
  const [syncSettingsLoaded, setSyncSettingsLoaded] = useState(false);
  const [barTimeline, setBarTimeline] = useState<BarTimeline | null>(null);

  // Three candidate recording lengths, least trustworthy last. `<audio>.duration`
  // is an estimate from the bitrate header for VBR mp3s read from a blob URL, and
  // `SyncMap.sanitize()` drops sync points that map past it — so trusting it here
  // deleted end-of-song anchors that the sync-debug page (which decodes the file)
  // had happily applied. That mismatch is why a correction could look applied in
  // the debugger and do nothing during playback.
  const [decodedDurationSec, setDecodedDurationSec] = useState(0);
  const [storedDurationSec, setStoredDurationSec] = useState(0);
  const [elementDurationSec, setElementDurationSec] = useState(0);
  const audioDurationSec =
    decodedDurationSec || storedDurationSec || elementDurationSec;

  // Synthesized reference tone for the displayed track (see trackSynth.ts).
  const [synthVol, setSynthVol] = useState(0.6);
  const [synthMuted, setSynthMuted] = useState(false);
  const [synthNoteCount, setSynthNoteCount] = useState(0);
  const synthRef = useRef<TrackSynth | null>(null);
  const audioContextState = useAudioContextState();
  const synthPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [autoAligning, setAutoAligning] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | undefined>();
  // Alignment runs in a shared queue, so a job started by the import dialog
  // before this player mounted shows up here too.
  const alignmentJob = useAlignmentJob(songId);
  const dtwRunning =
    alignmentJob?.state === "queued" || alignmentJob?.state === "running";

  // Score length: prefer the bar timeline (known as soon as the score loads);
  // `playerPositionChanged.endTime` only arrives once playback/seek happens, and
  // building the map from a 0 there silently produced a 1:1 mapping.
  const scoreDurationSec =
    barTimeline?.endSec ?? (durationMs > 0 ? durationMs / 1000 : 0);

  /**
   * The canonical score↔audio mapping, plus *why* it is what it is. `syncSource`
   * is surfaced in the UI so a fallback can never be mistaken for a real
   * alignment (previously a stored map that failed validation fell back to a
   * straight line with no indication).
   */
  /**
   * Persist sync settings. `patchAudioSync` dispatches its change event
   * synchronously, so flagging the write here is enough for our own listener to
   * ignore the echo.
   */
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
    return buildPlaybackSyncMap({
      stored: storedSyncMap,
      offsetMs,
      scoreEndSec: scoreDurationSec,
      audioDurationSec,
    });
  }, [storedSyncMap, offsetMs, scoreDurationSec, audioDurationSec]);

  // Manual anchors are vertices alphaTab has to be told about explicitly:
  // neither bar-downbeat sampling nor Douglas–Peucker simplification would keep
  // a mid-bar correction on its own.
  const anchorScoreTimes = useMemo(
    () => anchors.map((a) => a.scoreTime),
    [anchors],
  );

  const flatSyncPoints = useMemo(() => {
    if (!syncMap || !barTimeline) return null;
    if (syncSource === "dtw") {
      return toAlphaTabBarSyncPoints(syncMap, barTimeline, {
        requiredScoreTimes: anchorScoreTimes,
      });
    }
    return toAlphaTabFlatSyncPoints(
      syncMap.simplify(0.02, { protectedScoreTimes: anchorScoreTimes }),
      barTimeline,
    );
  }, [syncMap, barTimeline, syncSource, anchorScoreTimes]);

  // alphaTab's own score clock for the points it currently holds. Read back so
  // the offsets can be re-derived against it — see `compensateFlatSyncPoints`.
  const readGeneratedSyncPoints = useCallback(() => {
    const score = apiRef.current?.score;
    const generator = alphaTabRef.current?.midi?.MidiFileGenerator;
    if (!score || !generator?.generateSyncPoints) return null;
    return generator.generateSyncPoints(score);
  }, []);

  const { onStateChanged, applySync } = useBackingSync({
    songId,
    apiRef,
    audioRef: backingAudioRef,
    syncMap,
    flatSyncPoints,
    trustedAudioDurationSec: audioDurationSec || null,
    playerReady,
    audioMetaReady,
    getGeneratedSyncPoints: readGeneratedSyncPoints,
  });

  const renderTrack = useCallback((part: number) => {
    const api = apiRef.current;
    const track = shownTrack(api, part);
    if (!track) return;
    api.renderTracks([track]);

    const staff = track.staves?.[0];
    const midi: number[] = staff?.tuning ?? [];
    const nextTuning = midi.length
      ? [...midi]
          .reverse()
          .map((m) => NOTE_NAMES[((m % 12) + 12) % 12])
          .join(" ")
      : "";
    setTuning(nextTuning);
    onScoreMetaRef.current?.({ tuning: nextTuning || undefined });
  }, []);

  const syncSynthPlayback = useCallback((forcePlaying = false) => {
    const synth = synthRef.current;
    const audio = backingAudioRef.current;
    if (!synth || !audio) return;
    const shouldPlay = forcePlaying || (!audio.paused && !audio.ended);
    if (shouldPlay) {
      synth.start(audio.currentTime, audio.playbackRate || 1);
    } else {
      synth.stop();
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let api: any; // eslint-disable-line @typescript-eslint/no-explicit-any

    (async () => {
      try {
        const [alphaTab, versions] = await Promise.all([
          import("@coderline/alphatab"),
          loadVersionsToOpen(songId),
        ]);
        if (disposed || !hostRef.current) return;
        alphaTabRef.current = alphaTab;

        // Turbopack rewrites `import.meta.url` inside alphaTab's ESM build so it
        // fails to recognise itself as a browser module, then falls back to a
        // classic worker that `importScripts()` an ES module and silently hangs.
        // Force the module-worker code path and point its worker/worklet lookups
        // at the copies we serve from `public/alphatab`.
        const NativeURL = window.URL;
        const env = alphaTab.Environment as unknown as { webPlatform: number };
        env.webPlatform = alphaTab.WebPlatform.BrowserModule;
        Object.defineProperty(alphaTab.Environment, "alphaTabUrl", {
          configurable: true,
          get() {
            return function alphaTabUrl(relative: string, base: string) {
              if (
                typeof relative === "string" &&
                /alphaTab\.(worker|worklet)/.test(relative)
              ) {
                return new NativeURL(
                  `${ALPHATAB_ASSETS}/${relative.replace(/^\.?\//, "")}`,
                  window.location.origin,
                );
              }
              return new NativeURL(relative, base);
            };
          },
        });

        api = new alphaTab.AlphaTabApi(hostRef.current, {
          core: {
            fontDirectory: `${ALPHATAB_ASSETS}/font/`,
            scriptFile: `${ALPHATAB_ASSETS}/alphaTab.min.mjs`,
            // Render the whole sheet up front; the lazy viewport-based renderer
            // draws nothing inside this fixed-height scroll container.
            enableLazyLoading: false,
            // Where each fret number sits, so play-along marks can sit on them.
            includeNoteBounds: true,
          },
          display: {
            staveProfile: getTabOnly()
              ? alphaTab.StaveProfile.Tab
              : alphaTab.StaveProfile.Default,
            systemPaddingBottom: getShowCounts()
              ? SYSTEM_PADDING_WITH_COUNTS
              : SYSTEM_PADDING_DEFAULT,
          },
          notation: {
            // Stems, beams and rests under the tab numbers, so how long a note
            // lasts and where the gaps are can be read without standard
            // notation. "Automatic" would hide them whenever the file has a
            // standard staff, even when tab-only hides that staff. "Bars"
            // beams the notes that share a beat, so two 8ths under one click
            // read as a pair; "Beams" left each 8th flagged on its own.
            rhythmMode: alphaTab.TabRhythmMode.ShowWithBars,
          },
          player: {
            // The imported mp3 is the clock; alphaTab follows it and its own
            // synthesizer stays silent. See `backingSync.ts`.
            playerMode: alphaTab.PlayerMode.EnabledExternalMedia,
            enableCursor: true,
            enableAnimatedBeatCursor: true,
            enableElementHighlighting: true,
            scrollElement: viewportRef.current ?? undefined,
            nativeBrowserSmoothScroll: true,
            // Keeps the line being played clear of the floating song bar.
            scrollOffsetY: -SONG_BAR_PX,
          },
        });
        apiRef.current = api;
        const storedAppearance = getScoreAppearance();
        setScoreAppearanceState(storedAppearance);
        appliedDisplayRef.current = {
          tabOnly: getTabOnly(),
          scale: 0,
          stretch: 0,
          tabNumberSize: 0,
          barNumberSize: 0,
          numberFontFamily: "",
          inkColor: "",
          staffLineColor: "",
          barNumberColor: "",
        };
        if (process.env.NODE_ENV !== "production") {
          // Debug handle for manual sync inspection in the browser console.
          (window as unknown as { __alphaTabApi?: unknown }).__alphaTabApi =
            api;
        }

        api.error.on((err: unknown) => {
          console.error("[AlphaTabPlayer] alphaTab error", err);
          if (!disposed) setStatus("error");
        });
        api.renderFinished.on(() => {
          if (!disposed) setStatus("ready");
        });
        api.playerReady.on(() => {
          if (!disposed) setPlayerReady(true);
        });
        // Also fires on every loop wrap, which is where the per-repeat
        // count-in hangs off. Through a ref because this handler is registered
        // once per song but has to see the current loop/count-in settings.
        api.playerFinished.on(() => {
          if (!disposed) playerFinishedRef.current();
        });
        api.playerStateChanged.on((e: { state: number }) => {
          if (disposed) return;
          const isPlaying = e.state === 1;
          setPlaying(isPlaying);
          onStateChanged(isPlaying);
          syncSynthPlayback(isPlaying);
        });
        api.playerPositionChanged.on(
          (e: { currentTime: number; endTime: number; isSeek: boolean }) => {
            if (disposed) return;
            setDurationMs(e.endTime);
            if (!scrubbingRef.current) setPositionMs(e.currentTime);
          },
        );
        // Fires for our own range changes *and* for alphaTab's built-in
        // drag-across-the-score selection, so both land in the same state.
        api.playbackRangeChanged.on(
          (e: {
            playbackRange: { startTick: number; endTick: number } | null;
          }) => {
            if (disposed) return;
            setLoopTicks(
              e.playbackRange
                ? {
                    startTick: e.playbackRange.startTick,
                    endTick: e.playbackRange.endTick,
                  }
                : null,
            );
          },
        );

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        api.scoreLoaded.on((score: any) => {
          if (disposed) return;
          const scoreTracks = fileTracks(score);
          const names = scoreTracks.map(
            (t, i) => t.name || t.shortName || `Track ${i + 1}`,
          );
          setTrackNames(names);
          setTracks(
            scoreTracks.map((t, i) => ({
              index: i,
              name: names[i],
              volume: 1,
              muted: Boolean(t.playbackInfo?.isMute),
              soloed: Boolean(t.playbackInfo?.isSolo),
            })),
          );

          // Metre is read off the opening bar; a score with none reports
          // nothing and the masthead shows an em dash.
          const firstBar = score.masterBars?.[0];
          const num = firstBar?.timeSignatureNumerator;
          const den = firstBar?.timeSignatureDenominator;
          if (num && den) {
            onScoreMetaRef.current?.({ metre: `${num}/${den}` });
          }

          const stored = getPreferredTrackIndex(songId) ?? 0;
          const initial = existingPart(score, stored) ?? 0;
          setInScore({ versions, levels: versionsIn(score) });
          setSelectedTrack(initial);
          renderTrack(initial);
        });

        const tab = { bytes: base64ToBytes(tabData), versions };
        api.renderScore(loadTab(alphaTab, tab, api.settings));
      } catch (err) {
        console.error("[AlphaTabPlayer] setup failed", err);
        if (!disposed) setStatus("error");
      }
    })();

    return () => {
      disposed = true;
      try {
        api?.destroy();
      } catch {
        /* noop */
      }
      apiRef.current = null;
      alphaTabRef.current = null;
      setInScore(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabData, songId]);

  // The bass that versions are made from: once there are some, the one they
  // came from. Read again only while the panel is there to use it.
  const versionsOpen = panel === "versions";
  const songBass = useMemo(() => {
    const score = apiRef.current?.score;
    if (!versionsOpen || !score || !inScore) return null;
    return findSongBass(
      score,
      inScore.levels.length ? inScore.versions?.track : selectedTrack,
    );
  }, [versionsOpen, inScore, selectedTrack]);
  const versionsJob = useVersionsJob(songId);
  const versionsRunning = versionsJob?.state === "running";
  // Versions that came, or failed to, while the panel was closed.
  const [newVersions, setNewVersions] = useState(false);
  useEffect(() => {
    if (versionsOpen) setNewVersions(false);
  }, [versionsOpen, inScore]);
  const versionsDetail = versionsRunning
    ? `${versionsJob.done}/${versionsJob.total || "…"}`
    : versionsOpen
      ? ""
      : versionsJob
        ? "not finished"
        : newVersions
          ? "new"
          : "";

  // Versions that were made, or came from the account, while the song is open.
  useEffect(() => {
    const api = apiRef.current;
    const alphaTab = alphaTabRef.current;
    if (!api?.score || !alphaTab || !inScore) return;
    if (songVersions === undefined || songVersions === inScore.versions) return;
    changeVersions(alphaTab, api, songVersions);
    setInScore({ versions: songVersions, levels: versionsIn(api.score) });
    setNewVersions(songVersions !== null);
    if (!levelOfPart(selectedTrack)) return;
    const next = existingPart(api.score, selectedTrack) ?? 0;
    setSelectedTrack(next);
    renderTrack(next);
  }, [songVersions, inScore, selectedTrack, renderTrack]);

  // Bar → tick table for the loop section. alphaTab builds its tick cache when
  // it generates the MIDI, which is after `scoreLoaded`, so this waits for the
  // player instead.
  useEffect(() => {
    if (!playerReady) return;
    setBarTicks(barTickRangesFromLookup(apiRef.current?.tickCache?.masterBars));
  }, [playerReady, tabData]);

  /** Push notation size + stave profile into alphaTab, re-rendering only on a
   *  real change (each render redraws the whole sheet). */
  const applyDisplay = useCallback(
    (
      next: {
        tabOnly: boolean;
        scale: number;
        stretch: number;
      } & Pick<
        ScoreAppearance,
        | "tabNumberSize"
        | "barNumberSize"
        | "numberFontFamily"
        | "inkColor"
        | "staffLineColor"
        | "barNumberColor"
      >,
    ) => {
      const api = apiRef.current;
      const alphaTab = alphaTabRef.current;
      if (!api || !alphaTab) return;
      const applied = appliedDisplayRef.current;
      if (
        applied.tabOnly === next.tabOnly &&
        applied.scale === next.scale &&
        applied.stretch === next.stretch &&
        applied.tabNumberSize === next.tabNumberSize &&
        applied.barNumberSize === next.barNumberSize &&
        applied.numberFontFamily === next.numberFontFamily &&
        applied.inkColor === next.inkColor &&
        applied.staffLineColor === next.staffLineColor &&
        applied.barNumberColor === next.barNumberColor
      )
        return;
      appliedDisplayRef.current = next;
      api.settings.display.staveProfile = next.tabOnly
        ? alphaTab.StaveProfile.Tab
        : alphaTab.StaveProfile.Default;
      api.settings.display.scale = next.scale;
      api.settings.display.stretchForce = next.stretch;
      const resources = api.settings.display.resources;
      resources.tablatureFont = new alphaTab.model.Font(
        next.numberFontFamily,
        next.tabNumberSize,
      );
      resources.barNumberFont = new alphaTab.model.Font(
        next.numberFontFamily,
        next.barNumberSize,
      );
      resources.mainGlyphColor = alphaTab.model.Color.fromJson(next.inkColor);
      resources.scoreInfoColor = alphaTab.model.Color.fromJson(next.inkColor);
      resources.staffLineColor = alphaTab.model.Color.fromJson(
        next.staffLineColor,
      );
      resources.barNumberColor = alphaTab.model.Color.fromJson(
        next.barNumberColor,
      );
      // Otherwise these two stay near-black and vanish on a dark sheet.
      resources.barSeparatorColor = resources.staffLineColor;
      resources.secondaryGlyphColor = resources.mainGlyphColor;
      api.updateSettings();
      api.render();
    },
    [],
  );

  // Phones get bigger notation, and tab-only by default: two staves per system
  // halves the size of the one that matters. An explicit preference wins.
  // `status` is a dependency so this still lands when the viewport is measured
  // before alphaTab finishes loading.
  useEffect(() => {
    const nextTabOnly = getStoredTabOnly() ?? isMobile;
    setTabOnlyState(nextTabOnly);
    applyDisplay({
      tabOnly: nextTabOnly,
      scale: scoreAppearance.scale * (isMobile ? MOBILE_NOTATION_SCALE : 1),
      stretch: scoreAppearance.stretch * (isMobile ? MOBILE_STRETCH_FORCE : 1),
      tabNumberSize: scoreAppearance.tabNumberSize,
      barNumberSize: scoreAppearance.barNumberSize,
      numberFontFamily: scoreAppearance.numberFontFamily,
      inkColor: scoreColors.inkColor,
      staffLineColor: scoreColors.staffLineColor,
      barNumberColor: scoreColors.barNumberColor,
    });
  }, [isMobile, status, scoreAppearance, scoreColors, applyDisplay]);

  function updateScoreAppearance(next: ScoreAppearance) {
    const sanitized = sanitizeScoreAppearance(next);
    setScoreAppearanceState(sanitized);
    setScoreAppearance(sanitized);
  }

  function resetScoreAppearance() {
    updateScoreAppearance(DEFAULT_SCORE_APPEARANCE);
  }

  // Room under each line of music for the counting line.
  useEffect(() => {
    setShowCountsState(getShowCounts());
  }, []);
  function toggleShowCounts() {
    const next = !showCounts;
    setShowCountsState(next);
    setShowCounts(next);
    const api = apiRef.current;
    if (!api) return;
    api.settings.display.systemPaddingBottom = next
      ? SYSTEM_PADDING_WITH_COUNTS
      : SYSTEM_PADDING_DEFAULT;
    api.updateSettings();
    api.render();
  }

  function toggleTabOnly() {
    const next = !tabOnly;
    setTabOnlyState(next);
    setTabOnly(next);
    applyDisplay({
      tabOnly: next,
      scale: appliedDisplayRef.current.scale,
      stretch: appliedDisplayRef.current.stretch,
      tabNumberSize: scoreAppearance.tabNumberSize,
      barNumberSize: scoreAppearance.barNumberSize,
      numberFontFamily: scoreAppearance.numberFontFamily,
      inkColor: scoreColors.inkColor,
      staffLineColor: scoreColors.staffLineColor,
      barNumberColor: scoreColors.barNumberColor,
    });
  }

  // Load the imported mp3 backing track + persisted per-song settings.
  useEffect(() => {
    let url: string | undefined;
    let cancelled = false;
    let metaTimer: ReturnType<typeof setTimeout> | undefined;
    let cleanupAudio: (() => void) | undefined;

    setSyncSettingsLoaded(false);
    const sync = getAudioSync(songId);
    const storedDurationKnown = (sync?.syncMap?.audioDurationSec ?? 0) > 0;
    if (sync) {
      setOffsetMs(sync.offsetMs ?? 0);
      setStoredSyncMap(sync.syncMap ?? null);
      setDtwStatus(sync.dtwStatus);
      setStoredDurationSec(sync.syncMap?.audioDurationSec ?? 0);
      if (typeof sync.backingVol === "number") setBackingVol(sync.backingVol);
      if (typeof sync.backingMuted === "boolean")
        setBackingMuted(sync.backingMuted);
      if (typeof sync.synthVol === "number") setSynthVol(sync.synthVol);
      if (typeof sync.synthMuted === "boolean") setSynthMuted(sync.synthMuted);
    } else {
      setOffsetMs(0);
      setStoredSyncMap(null);
      setDtwStatus(undefined);
      setStoredDurationSec(0);
    }
    setSyncSettingsLoaded(true);

    getBackingAudio(songId).then((blob) => {
      if (cancelled) return;
      if (!blob || !backingAudioRef.current) {
        // No recording stored (e.g. a legacy import) — nothing to wait for.
        setAudioMetaReady(true);
        return;
      }
      // Re-wrap so the object URL always carries a decodable MIME type.
      const typed =
        blob.type && blob.type.startsWith("audio/")
          ? blob
          : new Blob([blob], { type: "audio/mpeg" });
      url = URL.createObjectURL(typed);
      const audio = backingAudioRef.current;
      audio.src = url;
      setPreservesPitch(audio);
      audio.load();
      setHasBacking(true);

      // Ground truth for the recording length is the decoded PCM. A stored
      // length was itself measured that way (by the aligner), so decoding is
      // only worth the memory when there isn't one. Runs in the background
      // either way, so the controls are never gated on it.
      if (!storedDurationKnown) {
        decodeAudio(typed)
          .then((decoded) => {
            if (!cancelled && decoded.duration > 0) {
              setDecodedDurationSec(decoded.duration);
            }
          })
          .catch((err) =>
            console.error(
              "[AlphaTabPlayer] could not decode the recording",
              err,
            ),
          );
      }

      const readDuration = () => {
        setAudioMetaReady(true);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setElementDurationSec(audio.duration);
        }
      };
      audio.addEventListener("loadedmetadata", readDuration);
      // Chrome refines an estimated VBR duration later; alphaTab anchors its
      // final segment to this number, so keep taking the latest value.
      audio.addEventListener("durationchange", readDuration);
      cleanupAudio = () => {
        audio.removeEventListener("loadedmetadata", readDuration);
        audio.removeEventListener("durationchange", readDuration);
      };
      // Some browsers stall metadata for blob mp3s; don't block controls forever.
      metaTimer = setTimeout(readDuration, 4000);
    });

    return () => {
      cancelled = true;
      if (metaTimer) clearTimeout(metaTimer);
      cleanupAudio?.();
      if (url) URL.revokeObjectURL(url);
    };
  }, [songId]);

  // The sync-debug page writes anchors and DTW maps to the same store. Arriving
  // back here by navigation remounts the player, which re-reads them — but a
  // player left open in another tab would otherwise keep a stale map *and*
  // write it back over the edit on its next persist. `storage` only fires in
  // the tabs that did not do the writing, so this can't loop with our own
  // persists or fight a slider mid-drag.
  //
  // `patchAudioSync` also fires a same-tab event, which is what makes an anchor
  // edit audible immediately instead of only after a reload.
  useEffect(() => {
    const reload = () => {
      if (selfWritingSyncRef.current) return;
      const sync = getAudioSync(songId);
      setOffsetMs(sync?.offsetMs ?? 0);
      setStoredSyncMap(sync?.syncMap ?? null);
      setDtwStatus(sync?.dtwStatus);
      setStoredDurationSec(sync?.syncMap?.audioDurationSec ?? 0);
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

  // Make sure an opened song ends up with a real mapping: the account's, or a
  // run that never happened. Once per song, and nothing here cancels it; see
  // `recoverAlignment` for why that matters.
  const syncRecoveryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!syncSettingsLoaded || !hasBacking || !tabData) return;
    if (syncRecoveryRef.current === songId) return;
    syncRecoveryRef.current = songId;
    void recoverAlignment(songId, () => base64ToBytes(tabData));
  }, [songId, tabData, hasBacking, syncSettingsLoaded]);

  // Alignment progress reaches the UI through the same message channel as the
  // manual controls, so whichever acted last is what the panel shows.
  useEffect(() => {
    if (alignmentJob?.message) setSyncMessage(alignmentJob.message);
  }, [alignmentJob]);

  useEffect(() => {
    scrubbingRef.current = scrubbing;
  }, [scrubbing]);

  // localStorage is read after mount so the server and client first renders agree.
  useEffect(() => {
    setCountInEnabled(getCountIn());
    setMetronomeState(getMetronome());
  }, []);

  // --- synthesized reference tone -------------------------------------------

  // iOS will not start the audio hardware until something is played through
  // the context from inside a user gesture, and a gesture anywhere on the page
  // counts — so the whole player unlocks it, not just the play button. Kept
  // live (rather than `once`) because iOS parks the context in `interrupted`
  // after a call or a screen lock, and only another gesture brings it back.
  useEffect(() => {
    const unlock = () => unlockAudio();
    const events = ["pointerdown", "touchend", "keydown"] as const;
    for (const ev of events) {
      window.addEventListener(ev, unlock, { passive: true });
    }
    document.addEventListener("visibilitychange", unlock);
    return () => {
      for (const ev of events) window.removeEventListener(ev, unlock);
      document.removeEventListener("visibilitychange", unlock);
    };
  }, []);

  // Take the recording's output over once — and only once — the context is
  // actually running. Capturing an element is a one-way door: from then on it
  // plays *only* through the graph, so doing it against a suspended context
  // would silence the recording outright.
  useEffect(() => {
    if (mediaVolumeIsSettable() || backingGainRef.current) return;
    if (audioContextState !== "running") return;
    const audio = backingAudioRef.current;
    if (!audio || !hasBacking) return;
    const gain = captureMediaElement(audio);
    if (!gain) return;
    gain.gain.value = backingMuted ? 0 : Math.min(1, backingVol);
    backingGainRef.current = gain;
    if (IS_DEV) {
      (window as unknown as { __backingGain?: GainNode }).__backingGain = gain;
    }
    // The element's own volume is meaningless now; leave it wide open so the
    // gain node is the only thing attenuating.
    audio.volume = 1;
  }, [audioContextState, hasBacking, backingVol, backingMuted]);

  // One synth for the life of the player, on the context shared with the
  // recording — see `audioEngine.ts`.
  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    const synth = new TrackSynth(ctx);
    synthRef.current = synth;
    if (IS_DEV) {
      // Debug handles: the live instance, plus the class so the engine can be
      // rendered offline (see docs/sync-audit-2.md "verifying the synth").
      const w = window as unknown as {
        __trackSynth?: unknown;
        __TrackSynth?: unknown;
      };
      w.__trackSynth = synth;
      w.__TrackSynth = TrackSynth;
    }
    const click = new SongMetronome(ctx);
    metronomeRef.current = click;
    return () => {
      synth.dispose();
      synthRef.current = null;
      click.dispose();
      metronomeRef.current = null;
    };
  }, []);

  // The metronome follows the recording through the same mapping as the cursor.
  useEffect(() => {
    if (!barTimeline) return;
    metronomeRef.current?.setClicks(
      buildClickGrid(
        barTimeline.beatSec ?? [],
        barTimeline.bars,
        { eighths: metronome.eighths },
      ),
    );
  }, [barTimeline, metronome.eighths]);
  useEffect(() => {
    metronomeRef.current?.setSyncMap(syncMap);
  }, [syncMap]);
  useEffect(() => {
    const click = metronomeRef.current;
    click?.setVolume(metronome.volume);
    click?.setEnabled(metronome.on);
  }, [metronome.on, metronome.volume]);
  useEffect(() => {
    const audio = backingAudioRef.current;
    const click = metronomeRef.current;
    if (!audio || !click || !hasBacking) return;
    return click.attach(audio);
  }, [hasBacking]);

  // Notes follow whichever track is on screen.
  useEffect(() => {
    let cancelled = false;
    const tab = { bytes: base64ToBytes(tabData), versions: shownVersions };
    extractTrackNotes(tab, selectedTrack)
      .then((notes: SynthNote[]) => {
        if (cancelled) return;
        synthRef.current?.setNotes(notes);
        setSynthNoteCount(notes.length);
        syncSynthPlayback();
      })
      .catch((err) => {
        console.error("[AlphaTabPlayer] track notes failed", err);
        if (!cancelled) setSynthNoteCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [tabData, selectedTrack, shownVersions, syncSynthPlayback]);

  // The synth is positioned by the same mapping as the cursor.
  useEffect(() => {
    synthRef.current?.setSyncMap(syncMap);
    syncSynthPlayback();
  }, [syncMap, syncSynthPlayback]);

  useEffect(() => {
    synthRef.current?.setVolume(synthMuted ? 0 : synthVol);
    if (synthPersistTimer.current) clearTimeout(synthPersistTimer.current);
    synthPersistTimer.current = setTimeout(() => {
      persistSync({ synthVol, synthMuted });
    }, PERSIST_DEBOUNCE_MS);
  }, [synthVol, synthMuted, persistSync]);

  // Re-anchor on every transport event so seeks, loop wraps and speed changes
  // never leave the synth running against a stale time reference.
  useEffect(() => {
    const audio = backingAudioRef.current;
    if (!audio) return;
    const sync = () => syncSynthPlayback();
    for (const ev of [
      "play",
      "playing",
      "pause",
      "seeked",
      "ratechange",
      "ended",
    ]) {
      audio.addEventListener(ev, sync);
    }
    sync();
    return () => {
      for (const ev of [
        "play",
        "playing",
        "pause",
        "seeked",
        "ratechange",
        "ended",
      ]) {
        audio.removeEventListener(ev, sync);
      }
    };
  }, [hasBacking, syncSynthPlayback]);

  // Bar/tempo timeline straight from the GP file. Needed to place sync points on
  // (barIndex, barPosition) and to know the score length before playback starts.
  useEffect(() => {
    let cancelled = false;
    extractScoreTimeline(base64ToBytes(tabData))
      .then((tl) => {
        if (cancelled) return;
        setBarTimeline({
          bars: tl.bars.map((b) => ({
            barIndex: b.barIndex,
            occurence: b.occurence,
            startSec: b.scoreTimeSec,
            beats: b.beats,
            denominator: b.denominator,
            andAt: b.andAt,
          })),
          endSec: tl.endSec,
          // Beat-level sync points: alphaTab interpolates linearly between
          // consecutive points, so bar downbeats alone leave a whole 1.4 s bar
          // (at 170 BPM) modelled as one constant tempo.
          beatSec: tl.beatSec,
        });
      })
      .catch((err) =>
        console.error("[AlphaTabPlayer] score timeline failed", err),
      );
    return () => {
      cancelled = true;
    };
  }, [tabData]);

  // Dev-only `window.__syncDebug()` for measuring alignment error.
  const syncMapRef = useRef<SyncMap | null>(syncMap);
  const positionMsRef = useRef(positionMs);
  const syncSourceRef = useRef(syncSource);
  const scoreDurRef = useRef(scoreDurationSec);
  const audioDurRef = useRef(audioDurationSec);
  const barTimelineRef = useRef(barTimeline);
  syncMapRef.current = syncMap;
  positionMsRef.current = positionMs;
  syncSourceRef.current = syncSource;
  scoreDurRef.current = scoreDurationSec;
  audioDurRef.current = audioDurationSec;
  barTimelineRef.current = barTimeline;

  /**
   * Reads the points back out of alphaTab and diffs them against the map they
   * came from. A faithful transfer means any remaining error is alignment
   * quality; a lossy one means points are being dropped or mis-addressed on the
   * way in — which is exactly how manual anchors used to disappear.
   */
  const verifyTransfer = useCallback(() => {
    const map = syncMapRef.current;
    const timeline = barTimelineRef.current;
    if (!map) return { error: "no sync map yet" };
    if (!timeline) return { error: "no bar timeline yet" };
    return verifySyncTransfer(
      apiRef.current,
      map,
      timeline,
      readGeneratedSyncPoints(),
    );
  }, [readGeneratedSyncPoints]);

  useEffect(() => {
    return installSyncDebug({
      getMap: () => syncMapRef.current,
      getScoreTimeSec: () => positionMsRef.current / 1000,
      getAudioTimeSec: () => backingAudioRef.current?.currentTime ?? 0,
      getSource: () => syncSourceRef.current,
      getScoreDurationSec: () => scoreDurRef.current,
      getAudioDurationSec: () => audioDurRef.current,
      verifyTransfer,
    });
  }, [verifyTransfer]);

  // Per-instrument mix (kept for a possible future synth mode; inert while the
  // recording is the clock, but harmless).
  useEffect(() => {
    const api = apiRef.current;
    if (!api?.score) return;
    for (const t of tracks) {
      const track = api.score.tracks[t.index];
      if (!track) continue;
      api.changeTrackVolume([track], t.volume);
      api.changeTrackMute([track], t.muted);
      api.changeTrackSolo([track], t.soloed);
    }
  }, [tracks, playerReady]);

  // Recording level → the <audio> element, and persist (debounced).
  //
  // iOS ignores writes to `audio.volume` (level is the hardware buttons' job
  // there), which left the recording slider and its mute button doing nothing
  // on a phone. Where the write doesn't stick, the element is routed through
  // the Web Audio graph instead and a `GainNode` carries the level.
  useEffect(() => {
    const audio = backingAudioRef.current;
    const level = backingMuted ? 0 : Math.min(1, backingVol);
    const gain = backingGainRef.current;
    if (gain) {
      const ctx = getAudioContext()!;
      gain.gain.setTargetAtTime(level, ctx.currentTime, 0.015);
    } else if (audio) {
      audio.volume = level;
    }

    if (backingPersistTimer.current) clearTimeout(backingPersistTimer.current);
    backingPersistTimer.current = setTimeout(() => {
      persistSync({ backingVol, backingMuted });
    }, PERSIST_DEBOUNCE_MS);
  }, [backingVol, backingMuted, hasBacking, playerReady, persistSync]);

  useEffect(() => {
    return () => {
      if (offsetPersistTimer.current) clearTimeout(offsetPersistTimer.current);
      if (backingPersistTimer.current)
        clearTimeout(backingPersistTimer.current);
    };
  }, []);

  const countingIn = countInLeft > 0;
  // Both in-flight states hold the player. A song whose mapping is still being
  // solved is not ready to practise against: the cursor would track a straight
  // line and then jump when the real map lands mid-phrase.
  const waitingForImportAlignment =
    dtwStatus === "pending" || dtwStatus === "queued";
  const controlsDisabled =
    !playerReady ||
    !audioMetaReady ||
    !syncSettingsLoaded ||
    waitingForImportAlignment;

  const cancelCountIn = useCallback(() => {
    cancelCountInRef.current?.();
    cancelCountInRef.current = null;
    for (const t of countInTimers.current) clearTimeout(t);
    countInTimers.current = [];
    setCountInLeft(0);
  }, []);

  /**
   * Click the count-in, then start playback. Returns false when no count-in
   * could be built (no tempo grid, or a nonsensical one), so the caller can
   * just start playing.
   */
  const startCountIn = useCallback(() => {
    const api = apiRef.current;
    const ctx = synthRef.current?.context;
    if (!api || !ctx || !barTimeline?.beatSec?.length) return false;

    const startScoreSec = (api.timePosition ?? 0) / 1000;
    const bar = [...barTimeline.bars]
      .reverse()
      .find((b) => b.startSec <= startScoreSec + 1e-3);
    const plan = buildCountInPlan({
      beatSec: barTimeline.beatSec,
      barStartSec: barTimeline.bars.map((b) => b.startSec),
      startScoreSec,
      beats: bar?.beats ?? 4,
      toAudioTime: syncMap
        ? (t: number) => syncMap.scoreTimeToAudioTime(t)
        : undefined,
      playbackRate: backingAudioRef.current?.playbackRate || speed,
    });
    if (!plan) return false;

    setCountInLeft(plan.clicks.length);
    // Purely cosmetic countdown; the clicks themselves are on the audio clock.
    plan.clicks.forEach((c, i) => {
      const delayMs = (plan.durationSec - c.leadSec) * 1000;
      countInTimers.current.push(
        setTimeout(
          () => setCountInLeft(plan.clicks.length - i),
          Math.max(0, delayMs),
        ),
      );
    });
    cancelCountInRef.current = playCountIn(ctx, plan.clicks, {
      onComplete: () => {
        cancelCountInRef.current = null;
        for (const t of countInTimers.current) clearTimeout(t);
        countInTimers.current = [];
        setCountInLeft(0);
        apiRef.current?.playPause();
      },
    });
    return true;
  }, [barTimeline, syncMap, speed]);

  /**
   * Count the loop back in on every repeat, not just the first play.
   *
   * alphaTab fires `playerFinished` on each wrap and *then* rewinds to the
   * start of the loop, so the recording is paused here and the count-in is
   * built a tick later, once the playhead is back at the top of the section.
   */
  playerFinishedRef.current = () => {
    const api = apiRef.current;
    if (!api || !looping) return;
    // First, so a speed-up the pass earned is in the count-in's tempo.
    const held = pa.loopWrapped();
    if (held || !countInEnabled) return;
    api.pause();
    countInTimers.current.push(
      setTimeout(() => {
        // No usable count-in (odd tempo map) — just carry on looping.
        if (!startCountIn()) apiRef.current?.playPause();
      }, 0),
    );
  };

  const togglePlay = useCallback(() => {
    if (controlsDisabled) return;
    // Start the audio hardware on the click itself. Browsers create the context
    // suspended, and the path click → alphaTab → <audio> play event is too many
    // async hops to reliably keep the user activation that unlocking needs.
    unlockAudio();
    // Pressing play again during the count-in aborts it rather than stacking a
    // second one on top.
    if (cancelCountInRef.current) {
      cancelCountIn();
      return;
    }
    if (!playing && countInEnabled && startCountIn()) return;
    apiRef.current?.playPause();
  }, [controlsDisabled, playing, countInEnabled, startCountIn, cancelCountIn]);

  const stop = useCallback(() => {
    cancelCountIn();
    const api = apiRef.current;
    api?.stop();
    synthRef.current?.stop();
    const audio = backingAudioRef.current;
    if (audio) {
      audio.pause();
      // alphaTab rewinds to the start of the loop section (or to 0 without
      // one) and seeks the recording with it; forcing 0 here would drop the
      // playhead out of the section the user is practising.
      if (!api?.playbackRange) audio.currentTime = 0;
    }
    setPositionMs(api?.timePosition ?? 0);
  }, [cancelCountIn]);

  // A count-in left running past unmount would start playback on a dead api.
  useEffect(() => cancelCountIn, [cancelCountIn]);

  const loopRange = useMemo(
    () => ticksToBarRange(barTicks, loopTicks),
    [barTicks, loopTicks],
  );

  /**
   * Paint alphaTab's own selection markers over the looped bars, so a range
   * typed into the control looks identical to one dragged out on the score.
   * Best-effort: the markers are cosmetic, the range itself is the tick range.
   */
  const highlightBars = useCallback(
    (range: BarRange) => {
      const api = apiRef.current;
      const staff = shownTrack(api, selectedTrack)?.staves[0];
      if (!api?.highlightPlaybackRange || !staff) return;
      const beatsIn = (barNumber: number) =>
        staff.bars?.[barNumber - 1]?.voices?.[0]?.beats ?? [];
      const startBeat = beatsIn(range.startBar)[0];
      const endBeats = beatsIn(range.endBar);
      const endBeat = endBeats[endBeats.length - 1];
      if (!startBeat || !endBeat) return;
      api.highlightPlaybackRange(startBeat, endBeat);
    },
    [selectedTrack],
  );

  /** Loop the given bars. Setting the range also seeks alphaTab to its start. */
  const applyLoopRange = useCallback(
    (range: BarRange) => {
      const api = apiRef.current;
      const alphaTab = alphaTabRef.current;
      if (!api || !alphaTab) return;
      const clamped = clampBarRange(barTicks, range);
      const ticks = clamped && barRangeToTicks(barTicks, clamped);
      if (!clamped || !ticks) return;
      const playbackRange = new alphaTab.synth.PlaybackRange();
      playbackRange.startTick = ticks.startTick;
      playbackRange.endTick = ticks.endTick;
      api.playbackRange = playbackRange;
      highlightBars(clamped);
    },
    [barTicks, highlightBars],
  );

  const clearLoopRange = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    api.playbackRange = null;
    api.clearPlaybackRangeHighlight?.();
    setLoopTicks(null);
  }, []);

  function toggleLoop() {
    const api = apiRef.current;
    const next = !looping;
    setLooping(next);
    if (!api) return;
    api.isLooping = next;
    if (next) {
      // Looping the whole song is rarely what's wanted while practising, so
      // with no section picked yet the bar under the cursor becomes the loop.
      if (!loopTicks) {
        const bar = barAtTick(barTicks, api.tickPosition ?? 0);
        if (bar !== null) applyLoopRange({ startBar: bar, endBar: bar });
      }
    } else {
      // A playback range restricts playback whether or not it loops, so leaving
      // it behind would look like the song had silently got shorter.
      clearLoopRange();
    }
  }

  // Apply an incoming "Loop bars N–M" range (e.g. from a rhythm-practice run
  // summary) once the bar/tick table is ready. Guarded by a ref rather than a
  // dependency on the range itself, so it fires exactly once per song load and
  // never re-applies over a range the user has since changed by hand.
  const appliedInitialLoopRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialLoopRange || barTicks.length === 0) return;
    if (appliedInitialLoopRef.current === songId) return;
    appliedInitialLoopRef.current = songId;
    applyLoopRange(initialLoopRange);
    setLooping(true);
    if (apiRef.current) apiRef.current.isLooping = true;
  }, [initialLoopRange, barTicks, songId, applyLoopRange]);

  function changeMetronome(next: StoredMetronome) {
    unlockAudio();
    setMetronomeState(next);
    setMetronome(next);
  }

  function toggleCountIn() {
    const next = !countInEnabled;
    setCountInEnabled(next);
    setCountIn(next);
  }

  const changeSpeed = useCallback((value: number) => {
    const next = clampSpeed(value);
    setSpeed(next);
    // alphaTab forwards the rate to our media handler (which keeps pitch).
    if (apiRef.current) apiRef.current.playbackSpeed = next;
  }, []);

  const adjustSpeed = useCallback((direction: "slower" | "faster") => {
    setSpeed((prev) => {
      const delta =
        direction === "slower" ? -SPEED_PERCENT_STEP : SPEED_PERCENT_STEP;
      const next = percentToSpeed(speedToPercent(prev) + delta);
      if (apiRef.current) apiRef.current.playbackSpeed = next;
      return next;
    });
  }, []);

  // --- play along ---------------------------------------------------------
  const [playAlongOn, setPlayAlongOn] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  /** What the setup dialog was opened for: Play Along or Record. */
  const [setupPurpose, setSetupPurpose] = useState<"play-along" | "record">("play-along");
  // --- recorder: the Record button and the Recordings panel ---------------
  const [recordArmed, setRecordArmed] = useState(false);
  const [recordOptionsOpen, setRecordOptionsOpen] = useState(false);
  /** Record was pressed and the input wouldn't open. */
  const [recordFailed, setRecordFailed] = useState(false);
  const tuningMidi = useMemo(() => {
    const t = shownTrack(apiRef.current, selectedTrack)?.staves[0]?.tuning ?? [];
    return t.length ? [...t].reverse() : [28, 33, 38, 43];
    // The score model is stable once rendered; the track picks the tuning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTrack, tuning]);
  const loopEndScoreSec = barTimeline
    ? barRangeEndSec(barTimeline.bars, barTimeline.endSec, loopRange)
    : null;
  // No clicks past the end of a loop: the rewind comes a moment after it.
  useEffect(() => {
    metronomeRef.current?.setStopAt(
      looping && loopEndScoreSec !== null && syncMap
        ? syncMap.scoreTimeToAudioTime(loopEndScoreSec)
        : null,
    );
  }, [looping, loopEndScoreSec, syncMap]);
  /** The camera's stream for Record video, read when a take starts. */
  const cameraRef = useRef<MediaStream | null>(null);
  const pa = usePlayAlong({
    enabled: playAlongOn,
    recording: recordArmed,
    songId,
    cameraRef,
    prepare: setupOpen,
    tabData,
    selectedTrack,
    versions: shownVersions,
    tuning: tuningMidi,
    syncMap,
    audioRef: backingAudioRef,
    hasBacking,
    speed,
    looping,
    loopEndSec: loopEndScoreSec,
    pausePlayback: () => apiRef.current?.pause(),
    resumePlayback: () => apiRef.current?.play(),
    setSpeedPercent: (p) => changeSpeed(percentToSpeed(p)),
    seekToBar: (bar) => {
      const r = barTicks.find((b) => b.barNumber === bar);
      if (r && apiRef.current) apiRef.current.tickPosition = r.startTick;
    },
    loopBars: (from, to) => {
      applyLoopRange({ startBar: from, endBar: to });
      setLooping(true);
      if (apiRef.current) apiRef.current.isLooping = true;
    },
    showTrack: selectTrack,
  });

  // Reviewing a take: hearing back what was just played.
  const takePlayer = useTakePlayer(backingAudioRef);
  const [reviewId, setReviewId] = useState<number | null>(null);
  const [reviewNote, setReviewNote] = useState<TakeNote | null>(null);
  const [listenMode, setListenMode] = useState<ListenMode>("bass");
  const reviewing = playAlongOn ? (pa.takes.find((t) => t.id === reviewId) ?? null) : null;
  const reviewMarks = useMemo(
    () => reviewing && new Map(reviewing.notes.map((n) => [n.note.key, n.result])),
    [reviewing],
  );
  const stopTake = takePlayer.stop;
  // Every take is measured as it arrives: timing, volume and length per note.
  const takeAnalyses = useTakeAnalyses(pa.takes);
  const reviewPlayhead = usePlayhead(takePlayer.position, takePlayer.sounding !== null);
  const router = useRouter();
  // The take that ended the coach's current attempt, and how it sounded.
  const attemptTake = pa.attempt ? pa.takes.find((t) => t.attemptId === pa.attempt!.id) : undefined;
  const attemptAnalysis = attemptTake ? takeAnalyses.get(attemptTake.id) : undefined;
  const attemptSound = useMemo(
    () => (attemptAnalysis ? { analysis: attemptAnalysis, tip: soundTip(attemptAnalysis) } : null),
    [attemptAnalysis],
  );
  const reviewIndex = reviewing ? pa.takes.indexOf(reviewing) : -1;
  const previousTake = reviewIndex >= 0 ? pa.takes[reviewIndex + 1] : undefined;
  // ...and saved as a practice session, for the progress charts.
  const savedTakes = useRef(new Set<number>());
  useEffect(() => {
    for (const take of pa.takes) {
      const analysis = takeAnalyses.get(take.id);
      if (!analysis || savedTakes.current.has(take.id)) continue;
      savedTakes.current.add(take.id);
      if (analysis.notes.length < 8) continue;
      const rate = takeRate(take) ?? speed;
      const first = take.notes[0].note;
      const heard =
        barTimeline?.beatSec?.length
          ? heardBpmAt(
              barTimeline.beatSec,
              first.scoreTime,
              (t) => (syncMap ? syncMap.scoreTimeToAudioTime(t) : t),
              rate,
            )
          : null;
      void savePracticeSession(
        sessionFromAnalysis(analysis, {
          songId,
          bpm: heard ?? first.meta.bpm * rate,
          speedPercent: Math.round(rate * 100),
          bars: take.bars,
          title: songInfo?.title ?? heading.title,
          version: levelOfPart(selectedTrack),
        }),
      );
    }
    // Only new analyses matter; the rest is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeAnalyses]);
  const closeReview = useCallback(() => {
    stopTake();
    setReviewId(null);
    setReviewNote(null);
  }, [stopTake]);
  const openReview = (id: number) => {
    stopTake();
    setReviewId(id);
    setReviewNote(null);
  };
  const hearNote = (n: TakeNote, mode = listenMode) => {
    if (!reviewing) return;
    setReviewNote(n);
    void takePlayer.play(reviewing, n, mode);
  };
  // Playing the song again, or leaving play along, ends the review.
  useEffect(() => {
    if (playing || countInLeft > 0 || !playAlongOn) closeReview();
  }, [playing, countInLeft, playAlongOn, closeReview]);

  const coachContext = useMemo<CoachContext>(
    () => ({
      songId,
      song: { title: songInfo?.title ?? heading.title, artist: songInfo?.artist ?? "" },
      version: levelOfPart(selectedTrack),
      track: pa.trackInfo,
      sync: syncMap?.diagnostics
        ? { method: syncMap.diagnostics.method, suspectRegions: syncMap.diagnostics.suspectRegions }
        : null,
      timingWindow: pa.settings.timingWindow,
      latencyCalibrated: pa.settings.latencyMs[pa.deviceKey()] !== undefined,
      profile: pa.settings.profile,
    }),
    // deviceKey reads the live device; the settings object changes when it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [songId, songInfo?.title, songInfo?.artist, heading.title, selectedTrack, pa.trackInfo, syncMap, pa.settings],
  );

  /** A coach button: only ever runs on the player's click. */
  const handleCoachAction = (action: CoachAction) => {
    switch (action.type) {
      case "set_speed":
        pa.setPracticeSpeed(action.speedPercent);
        break;
      case "loop_bars":
        applyLoopRange({ startBar: action.fromBar, endBar: action.toBar });
        setLooping(true);
        if (apiRef.current) apiRef.current.isLooping = true;
        break;
      case "enable_count_in":
        if (!countInEnabled) toggleCountIn();
        break;
      case "adjust_timing":
        pa.adjustTimingBy(action.offsetMs);
        break;
      case "retry":
        stop();
        break;
      case "open_drill":
        stop();
        router.push(`/drills/${action.drill}`);
        break;
    }
  };
  const recordNeedsSetup = needsRecordSetup(pa.settings);
  // Release the input once play along and Record are off and the setup and
  // Record's menu are closed. A moment later, so a take that just stopped gets its last note.
  useEffect(() => {
    if (playAlongOn || setupOpen || recordArmed || recordOptionsOpen || pa.inputStatus !== "live") return;
    const t = setTimeout(() => void pa.closeInput(), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playAlongOn, setupOpen, recordArmed, recordOptionsOpen, pa.inputStatus]);
  // Record's menu shows the input's level, so it opens the input. Not before
  // setup, which is where the browser's permission is asked for.
  useEffect(() => {
    if (recordOptionsOpen && !recordNeedsSetup && pa.inputStatus === "off") void pa.openInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordOptionsOpen, recordNeedsSetup, pa.inputStatus]);

  // Record video: the camera is open while recording, and while Record's menu
  // is open so you can line yourself up. It stays on a moment after, so the
  // take that just stopped gets its last frames.
  const videoOn = pa.settings.recordVideo;
  const cameraWanted = recordArmed || recordOptionsOpen;
  const [cameraLinger, setCameraLinger] = useState(false);
  useEffect(() => {
    if (cameraWanted) return setCameraLinger(true);
    const t = setTimeout(() => setCameraLinger(false), 1500);
    return () => clearTimeout(t);
  }, [cameraWanted]);
  const camera = useCamera(videoOn && (cameraWanted || cameraLinger));
  cameraRef.current = camera.stream;

  /** Record was pressed and playback hasn't been started for it yet. */
  const recordStartPending = useRef(false);
  /** Playback ran since Record was pressed, so a stop now ends the recording. */
  const recordSawPlaying = useRef(false);
  // A side panel takes ~360 px from the playback bar: drop the button labels
  // until the window is wide enough for both.
  // Speed and count-in are in the mixer too, so they go first.
  const panelOpen = panel !== null;
  const barLabel = panelOpen ? "hidden 2xl:inline" : "hidden lg:inline";
  const recState = recordState({
    armed: recordArmed,
    inputStatus: pa.inputStatus,
    countingIn,
    playing,
  });

  const beginRecording = () => {
    setRecordFailed(false);
    setRecordOptionsOpen(false);
    recordStartPending.current = true;
    setRecordArmed(true);
    if (pa.inputStatus !== "live" && pa.inputStatus !== "starting") void pa.openInput();
  };

  const stopRecording = useCallback(() => {
    recordStartPending.current = false;
    cancelCountIn();
    apiRef.current?.pause();
    setRecordArmed(false);
    setPanel("recordings");
  }, [cancelCountIn]);

  const openRecordSetup = () => {
    recordStartPending.current = false;
    setRecordArmed(false);
    setRecordFailed(false);
    setRecordOptionsOpen(false);
    setSetupPurpose("record");
    setSetupOpen(true);
  };

  function toggleRecord() {
    unlockAudio();
    if (recordArmed) {
      // Still asking about the input: nothing was recorded, so nothing to show.
      if (pa.unknownInput) {
        recordStartPending.current = false;
        setRecordArmed(false);
        return;
      }
      return stopRecording();
    }
    if (controlsDisabled || !hasBacking) return;
    // One press once it has been set up. The first time, setup comes first.
    if (recordNeedsSetup) openRecordSetup();
    else beginRecording();
  }

  // Once the input is live, start the song (with the count-in, if on).
  useEffect(() => {
    if (!recordArmed || !recordStartPending.current) return;
    if (pa.inputStatus === "error") {
      recordStartPending.current = false;
      setRecordArmed(false);
      setRecordFailed(true);
      return;
    }
    if (pa.inputStatus !== "live") return;
    // Not the input that was set up: `RecordNotice` asks first.
    if (pa.unknownInput) return;
    if (pa.settings.recordInputs.length === 0) pa.rememberInput();
    // Wait for the camera too, or the take's first seconds have no picture.
    if (videoOn && (camera.status === "starting" || camera.status === "off")) return;
    recordStartPending.current = false;
    // Already playing: the take starts now (see `usePlayAlong`).
    if (playing || countingIn) return;
    if (countInEnabled && startCountIn()) return;
    apiRef.current?.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordArmed, pa.inputStatus, pa.unknownInput, camera.status]);

  // Playback stopping (pause, song end, a stop sheet) ends the recording. Not
  // at once: a loop with a count-in pauses for a moment between passes.
  useEffect(() => {
    if (!recordArmed) {
      recordSawPlaying.current = false;
      return;
    }
    if (playing || countingIn) {
      recordSawPlaying.current = true;
      return;
    }
    if (!recordSawPlaying.current) return;
    const t = setTimeout(() => {
      setRecordArmed(false);
      setPanel("recordings");
    }, 400);
    return () => clearTimeout(t);
  }, [recordArmed, playing, countingIn]);

  // How long this recording has run, for the button.
  const [recElapsed, setRecElapsed] = useState(0);
  useEffect(() => {
    if (recState !== "recording") return;
    const started = performance.now();
    setRecElapsed(0);
    const id = window.setInterval(() => setRecElapsed((performance.now() - started) / 1000), 250);
    return () => window.clearInterval(id);
  }, [recState]);

  // Playing a recording back.
  const [recSelectedId, setRecSelectedId] = useState<number | null>(null);
  const [recCursor, setRecCursor] = useState(0);
  const [recListen, setRecListen] = useState<RecordingListen>("song");
  const selectedRec: Recording | null =
    pa.recordings.find((r) => r.id === recSelectedId) ?? pa.recordings[0] ?? null;
  // A new take is the one shown.
  const newestRecId = pa.recordings[0]?.id;
  useEffect(() => {
    if (newestRecId === undefined) return;
    setRecSelectedId(newestRecId);
    setRecCursor(0);
  }, [newestRecId]);
  const cleanBass = useCleanBass(pa.recordings, panel === "recordings" ? selectedRec : null);
  const cleanOn = pa.settings.cleanBass;
  const recPlaying =
    selectedRec !== null &&
    takePlayer.sounding?.takeId === selectedRec.id &&
    takePlayer.sounding.note === "all";
  const recPlayhead = usePlayhead(takePlayer.position, recPlaying);
  const recPosition = recPlaying ? (recPlayhead ?? recCursor) : recCursor;
  useEffect(() => {
    takePlayer.setSongLevel(pa.settings.recordingSongLevel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pa.settings.recordingSongLevel]);

  const playRecording = (rec: Recording, fromSec: number, listen = recListen) => {
    const from = fromSec < recordingSec(rec) - 0.2 ? fromSec : 0;
    setRecCursor(from);
    void takePlayer.play(rec, "all", listen, {
      fromSec: from,
      clean: cleanBass.clean,
      cleanOn,
    });
  };
  const pauseRecording = () => {
    setRecCursor(takePlayer.position() ?? recCursor);
    takePlayer.stop();
  };
  // The song starting, or a new recording, stops a take playing back.
  useEffect(() => {
    if ((playing || countingIn || recordArmed) && takePlayer.sounding?.takeId !== undefined) {
      if (takePlayer.sounding.takeId < 0) takePlayer.stop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, countingIn, recordArmed]);
  // A take that played to its end starts from the top next time.
  useEffect(() => {
    if (!recPlaying && selectedRec && recCursor >= recordingSec(selectedRec) - 0.2) setRecCursor(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recPlaying]);

  /** "Song - take 3", for file names. */
  function recordingFileBase(rec: Recording) {
    const song =
      (songInfo?.title ?? heading.title).replace(/[\\/:*?"<>|]+/g, " ").trim() || "Song";
    const name = rec.name?.replace(/[\\/:*?"<>|]+/g, " ").trim();
    return name ? `${song} - ${name}` : `${song} - take ${rec.number}`;
  }

  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  const [videoSaving, setVideoSaving] = useState<VideoSaving>(null);
  const [videoSaveError, setVideoSaveError] = useState<string | null>(null);
  const videoAbort = useRef<AbortController | null>(null);

  async function saveVideo(rec: Recording) {
    const ctx = unlockAudio() ?? getAudioContext();
    if (!rec.video || videoAbort.current || !ctx) return;
    const ac = new AbortController();
    videoAbort.current = ac;
    setVideoSaveError(null);
    setVideoSaving({ progress: 0 });
    setRecCursor(0);
    const clean = cleanOn && rec.id === selectedRec?.id ? cleanBass.clean : null;
    let shown = 0;
    try {
      const { blob, mimeType } = await exportVideo({
        ctx,
        video: rec.video,
        durationSec: recordingSec(rec),
        play: (tap) =>
          void takePlayer.play(rec, "all", recListen, { fromSec: 0, clean, cleanOn: clean !== null, tap }),
        position: takePlayer.position,
        onProgress: (p) => {
          const pct = Math.floor(p * 100);
          if (pct === shown) return;
          shown = pct;
          setVideoSaving({ progress: p });
        },
        signal: ac.signal,
      });
      const bars = rec.barRange ? `, bars ${rec.barRange.from}-${rec.barRange.to}` : "";
      const sound = `${clean ? "clean" : "raw"}${recListen === "song" ? " with song" : ""}`;
      download(blob, `${recordingFileBase(rec)} (${sound})${bars}.${videoExtension(mimeType)}`);
    } catch (err) {
      if (!(err instanceof VideoExportCancelled)) {
        console.warn("[video] could not save the video", err);
        setVideoSaveError("The video couldn’t be saved in this browser.");
      }
    } finally {
      videoAbort.current = null;
      takePlayer.stop();
      setVideoSaving(null);
    }
  }

  function saveRecording(rec: Recording) {
    const clean = cleanOn ? cleanBass.clean : null;
    const samples = clean && rec.id === selectedRec?.id ? floatToPcm(clean) : rec.samples;
    const { pcm, aligned } = takeForFile({ ...rec, samples });
    const bars = rec.barRange ? `, bars ${rec.barRange.from}-${rec.barRange.to}` : "";
    const kind = samples === rec.samples ? "raw" : "clean";
    download(
      new Blob([encodeWav(pcm, rec.sampleRate)], { type: "audio/wav" }),
      `${recordingFileBase(rec)} (${kind})${bars}${aligned ? "" : " (slowed)"}.wav`,
    );
  }

  function togglePlayAlong() {
    unlockAudio();
    if (playAlongOn) setPlayAlongOn(false);
    else {
      setSetupPurpose("play-along");
      setSetupOpen(true);
    }
  }

  function selectTrack(part: number) {
    setSelectedTrack(part);
    setPreferredTrackIndex(songId, part);
    renderTrack(part);
  }

  function handleOffsetChange(nextMs: number) {
    const clamped = Math.max(
      -OFFSET_CLAMP_MS,
      Math.min(OFFSET_CLAMP_MS, Math.round(nextMs)),
    );
    const deltaSec = (clamped - offsetMs) / 1000;
    setOffsetMs(clamped);

    // When a nonlinear map is loaded, a nudge slides the whole curve (points and
    // anchors together) so manual trim still works on top of DTW.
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
    applySync();

    if (offsetPersistTimer.current) clearTimeout(offsetPersistTimer.current);
    offsetPersistTimer.current = setTimeout(() => {
      persistSync({
        offsetMs: clamped,
        ...(nextMap ? { syncMap: nextMap } : {}),
      });
    }, PERSIST_DEBOUNCE_MS);
  }

  function handleOffsetReset() {
    setStoredSyncMap(null);
    persistSync({ offsetMs: 0, syncMap: undefined });
    setOffsetMs(0);
    setSyncMessage(undefined);
    applySync();
  }

  /** Fast in-browser alignment: first-onset offset + global linear fit. */
  async function handleAutoAlign() {
    setAutoAligning(true);
    setSyncMessage(undefined);
    try {
      const blob = await getBackingAudio(songId);
      if (!blob) return;
      const result = await new OffsetSyncGenerator().generate({
        songId,
        gpBytes: base64ToBytes(tabData),
        audioBlob: blob,
        scoreDurationSec,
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
  }

  /**
   * Re-run offline DTW alignment via the shared queue. The result is written to
   * the sync store, which this player reloads through `AUDIO_SYNC_EVENT` —
   * the same path a background job started at import time takes.
   */
  async function handleDtwAlign() {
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
      scoreDurationSec,
      audioDurationSec,
      // Existing manual anchors are sent along so the refiner can solve
      // between them instead of re-solving the whole song globally.
      anchors: storedSyncMap?.anchors ?? [],
      force: true,
    });
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (controlsDisabled || isEditableTarget(e.target)) return;

      switch (e.code) {
        case "Space":
          e.preventDefault();
          togglePlay();
          return;
        case "Backspace":
          e.preventDefault();
          stop();
          return;
        case "Minus":
        case "NumpadSubtract":
          e.preventDefault();
          adjustSpeed("slower");
          return;
        case "Equal":
        case "NumpadAdd":
          e.preventDefault();
          adjustSpeed("faster");
          return;
        default:
          return;
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controlsDisabled, togglePlay, stop, adjustSpeed]);

  const overlayVisible =
    status === "error" ||
    status !== "ready" ||
    !audioMetaReady ||
    !syncSettingsLoaded ||
    waitingForImportAlignment;
  const overlayText =
    status === "error"
      ? "Could not render this tab file."
      : status !== "ready"
        ? "Rendering tab…"
        : !audioMetaReady || !syncSettingsLoaded
          ? "Loading recording…"
          : "Aligning tab to recording…";
  const overlayDetail =
    status === "error"
      ? "Try importing the tab again."
      : waitingForImportAlignment
        ? // The queue's own words when it has them — "Aligning on CI…" reads
          // very differently from a stall, and this wait can run to minutes.
          (alignmentJob?.message ??
          (dtwStatus === "queued"
            ? "Aligning on CI. This usually takes a few minutes."
            : "Preparing synced playback."))
        : undefined;
  const seekProgress =
    durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;
  /** Changes when the sheet shows other notes, for what is drawn over it. */
  const layoutKey = `${selectedTrack}:${shownVersions?.madeAt}:${tabOnly}:${status}`;

  // alphaTab prints with the on-screen colours, so a dark sheet would come out
  // as pale ink on white paper.
  function printScore() {
    const alphaTab = alphaTabRef.current;
    if (!alphaTab) return;
    const onPaper = resolveScoreColors(scoreAppearance, false);
    const color = (hex: string) => alphaTab.model.Color.fromJson(hex);
    apiRef.current?.print(undefined, {
      display: {
        resources: {
          mainGlyphColor: color(onPaper.inkColor),
          secondaryGlyphColor: color(onPaper.inkColor),
          scoreInfoColor: color(onPaper.inkColor),
          staffLineColor: color(onPaper.staffLineColor),
          barSeparatorColor: color(onPaper.staffLineColor),
          barNumberColor: color(onPaper.barNumberColor),
        },
      },
    });
  }

  const seekTo = (input: HTMLInputElement) => {
    // A key-up can arrive here from tabbing onto the slider.
    if (!scrubbing) return;
    setScrubbing(false);
    if (apiRef.current) apiRef.current.timePosition = Number(input.value);
  };

  // Placed twice, once per layout; only one is ever displayed.
  const scrubber = (
    <div className="flex items-center gap-3 px-0 text-[13px] md:px-3">
      <span className="w-9 shrink-0 font-semibold">{formatMs(positionMs)}</span>
      <Slider
        scrub
        min={0}
        max={durationMs || 1}
        value={Math.min(positionMs, durationMs || 1)}
        disabled={controlsDisabled || durationMs === 0}
        onPointerDown={() => setScrubbing(true)}
        onKeyDown={() => setScrubbing(true)}
        onChange={(e) => setPositionMs(Number(e.target.value))}
        onPointerUp={(e) => seekTo(e.currentTarget)}
        onPointerCancel={(e) => seekTo(e.currentTarget)}
        onKeyUp={(e) => seekTo(e.currentTarget)}
        onBlur={() => setScrubbing(false)}
        aria-label="Position"
        aria-valuetext={formatMs(positionMs)}
      />
      <span className="w-9 shrink-0 text-right text-ink-muted">
        {formatMs(durationMs)}
      </span>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div
          aria-hidden
          className="scroll-edge absolute inset-x-0 top-0 z-10 h-[calc(env(safe-area-inset-top)+92px)]"
        />
        {/* Out of flow: the score scrolls underneath. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
          <SongBar
            songId={songId}
            {...heading}
            view="score"
            leading={
              parts.length > 0 && (
                <>
                  <Select
                    variant="glass"
                    aria-label="Part"
                    value={selectedTrack}
                    onChange={selectTrack}
                    options={parts}
                    className="hidden md:inline-flex [&>button]:h-12"
                  />
                  <Button
                    variant="glass"
                    title="Easier and harder versions"
                    aria-label={["Versions", versionsDetail].filter(Boolean).join(", ")}
                    aria-expanded={panel === "versions"}
                    // Beside a panel there is only room for it on a wide window.
                    className={cn("hidden h-12 px-4", panelOpen ? "xl:inline-flex" : "md:inline-flex")}
                    onClick={() => togglePanel("versions")}
                  >
                    <ChartNoAxesColumnIncreasing className="h-5 w-5" strokeWidth={1.75} />
                    <span className={cn("text-sm tabular-nums", barLabel)}>
                      Versions{versionsRunning && ` ${versionsDetail}`}
                    </span>
                    {versionsDetail && !versionsRunning && (
                      <span aria-hidden className="h-2 w-2 rounded-full bg-accent" />
                    )}
                  </Button>
                </>
              )
            }
            actions={
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Tab only (hide standard notation)"
                  title="Tab only"
                  aria-pressed={tabOnly}
                  disabled={status !== "ready"}
                  className={cn(tabOnly && engagedKey)}
                  onClick={toggleTabOnly}
                >
                  <Music className="h-5 w-5" strokeWidth={1.75} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Print"
                  title="Print"
                  disabled={status !== "ready"}
                  onClick={printScore}
                >
                  <Printer className="h-5 w-5" strokeWidth={1.75} />
                </Button>
              </>
            }
          />
          {playAlongOn && (
            <div className="px-2 md:px-5">
              {reviewing ? (
                <TakeReview
                  takes={pa.takes}
                  take={reviewing}
                  selected={reviewNote}
                  mode={listenMode}
                  sounding={takePlayer.sounding}
                  title={heading.title}
                  onTake={openReview}
                  onMode={(m) => {
                    setListenMode(m);
                    if (reviewNote) hearNote(reviewNote, m);
                    else stopTake();
                  }}
                  onNote={(n) => hearNote(n)}
                  onPlayAll={() =>
                    // There is no written version of a whole take to play.
                    void takePlayer.play(reviewing, "all", listenMode === "song" ? "song" : "bass")
                  }
                  onStop={stopTake}
                  onClose={closeReview}
                />
              ) : null}
              {reviewing ? (
                <SongSoundPanel
                  take={reviewing}
                  analysis={takeAnalyses.get(reviewing.id) ?? null}
                  previous={previousTake ? (takeAnalyses.get(previousTake.id) ?? null) : null}
                  selected={reviewNote}
                  onNote={(n) => hearNote(n)}
                  playheadSec={reviewPlayhead}
                />
              ) : (
              <PlayAlongStrip
                input={pa.input}
                status={pa.inputStatus}
                lastResult={pa.lastResult}
                stats={pa.stats}
                lastPass={pa.lastPass}
                wrongTrack={
                  pa.bassTrack !== null && pa.bassTrack !== selectedTrack && !levelOfPart(selectedTrack)
                }
                needsTiming={pa.needsTiming}
                onOpenSetup={() => setSetupOpen(true)}
                onShowBass={() => pa.bassTrack !== null && selectTrack(pa.bassTrack)}
                canReview={!playing && !countingIn && pa.takes.length > 0}
                onReview={() => openReview(pa.takes[0].id)}
              />
              )}
            </div>
          )}
        </div>

        <div className="relative min-h-0 flex-1">
          {/* Isolated so alphaTab's cursors (z-index 1000) stay under our controls. */}
          <div
            ref={viewportRef}
            className={cn(
              "isolate absolute inset-0 overflow-auto overscroll-contain pb-48 pt-[calc(env(safe-area-inset-top)+76px)] md:pb-36",
              playAlongOn && "pt-[calc(env(safe-area-inset-top)+148px)]",
            )}
            style={{ backgroundColor: scoreColors.sheetColor }}
          >
            {/* The padding sits outside the host: alphaTab sizes the sheet to
                the host's full width, padding included. */}
            <div className="mx-auto max-w-[1288px] p-1 md:px-6 md:py-3">
              <div className="relative">
                <div
                  ref={hostRef}
                  className={cn("alphatab-host", overlayVisible && "invisible")}
                />
                {playAlongOn && (
                  <PlayAlongOverlay
                    apiRef={apiRef}
                    marks={reviewMarks ?? pa.marks}
                    selectedKey={reviewNote?.note.key}
                    onSelect={
                      reviewing
                        ? (key) => {
                            // A repeated bar holds several; step on through them.
                            const same = reviewing.notes.filter((n) => n.note.key === key);
                            const at = same.findIndex((n) => n.note.id === reviewNote?.note.id);
                            const n = same[(at + 1) % same.length];
                            if (n) hearNote(n);
                          }
                        : undefined
                    }
                    layoutKey={layoutKey}
                  />
                )}
                {showCounts && status === "ready" && !overlayVisible && (
                  <CountingOverlay
                    apiRef={apiRef}
                    layoutKey={layoutKey}
                    inkColor={scoreColors.inkColor}
                    scale={
                      scoreAppearance.scale *
                      (isMobile ? MOBILE_NOTATION_SCALE : 1)
                    }
                  />
                )}
              </div>
            </div>
          </div>
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+76px)] z-10 flex justify-center px-3",
              // Below the play-along strip, not over it.
              playAlongOn && "top-[calc(env(safe-area-inset-top)+148px)]",
            )}
          >
            <AlignmentStatus
              songId={songId}
              syncSource={syncSource}
              waiting={overlayVisible}
              onRetry={() => void handleDtwAlign()}
            />
          </div>
          {overlayVisible && (
            <LoadingScoreOverlay
              title={overlayText}
              detail={overlayDetail}
              error={status === "error"}
            />
          )}
          {countInLeft > 0 && (
            <div
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
              role="status"
              aria-live="assertive"
              aria-label={`Count-in, ${countInLeft} to go`}
            >
              <span className="flex h-28 w-28 items-center justify-center glass rounded-full text-6xl font-bold tracking-[-0.04em] text-accent">
                <SymbolSwap id={`${countInLeft}`}>{countInLeft}</SymbolSwap>
              </span>
            </div>
          )}
        </div>

        {/* A glass capsule over the score; on a phone two rows, scrubber first,
            with the buttons under the thumb. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-20 px-2 md:bottom-5 md:px-5">
          {(recordOptionsOpen || recordFailed || (recordArmed && pa.unknownInput)) && (
            <div className="mx-auto mb-3 flex max-w-[1040px] justify-end">
              {recordOptionsOpen ? (
                <RecordOptions
                  pa={pa}
                  needsSetup={recordNeedsSetup}
                  videoOn={videoOn}
                  camera={camera}
                  onVideo={() => pa.updateSettings({ recordVideo: !videoOn })}
                  onChangeInput={openRecordSetup}
                  onClose={() => setRecordOptionsOpen(false)}
                />
              ) : recordFailed ? (
                <RecordNotice
                  title="Record couldn’t start"
                  detail={pa.inputError?.message ?? "The input isn’t working."}
                  action="Try again"
                  onAction={beginRecording}
                  onChangeInput={openRecordSetup}
                  onClose={() => setRecordFailed(false)}
                />
              ) : (
                <RecordNotice
                  title={`This would record from ${pa.unknownInput}`}
                  detail="That isn’t the input you set up. If your interface is unplugged, plug it in and press Record again."
                  action="Record anyway"
                  onAction={pa.acceptInput}
                  onChangeInput={openRecordSetup}
                  onClose={toggleRecord}
                />
              )}
            </div>
          )}
          <div
            role="group"
            aria-label="Playback"
            className="glass pointer-events-auto mx-auto flex max-w-[1040px] flex-col rounded-xl px-5 pb-3 pt-2 md:flex-row md:items-center md:gap-1.5 md:rounded-full md:px-3 md:py-2.5"
          >
            <div className="order-last flex items-center justify-between gap-2 md:contents">
              {/* No speed readout on a phone: Record took its place. Speed is
                  in the mixer. */}
              <Button
                variant="ghost"
                size="icon"
                aria-label="Back to start"
                title="Back to start"
                disabled={controlsDisabled}
                onClick={stop}
              >
                <SkipBack className="h-5 w-5 fill-current" strokeWidth={1.75} />
              </Button>
              <Button
                size="icon"
                aria-label={
                  countingIn ? "Cancel count-in" : playing ? "Pause" : "Play"
                }
                disabled={controlsDisabled}
                onClick={togglePlay}
                className="h-16 w-16 md:h-14 md:w-14"
              >
                {/* Playback is armed during the count-in, so the button reads
                    as "stop what's happening" rather than "start again". */}
                <PlayPauseSymbol playing={playing || countingIn} />
              </Button>

              <div className="hidden min-w-0 flex-1 md:block">{scrubber}</div>

              <div className={cn("hidden", panelOpen ? "2xl:block" : "md:block")}>
                <SpeedStepper
                  percent={speedToPercent(speed)}
                  onSlower={() => adjustSpeed("slower")}
                  onFaster={() => adjustSpeed("faster")}
                  disabled={controlsDisabled}
                />
              </div>
              <LoopControl
                looping={looping}
                onToggle={toggleLoop}
                range={loopRange}
                onRangeChange={applyLoopRange}
                onClear={clearLoopRange}
                firstBar={barTicks[0]?.barNumber ?? 1}
                lastBar={barTicks[barTicks.length - 1]?.barNumber ?? 1}
                disabled={controlsDisabled || barTicks.length === 0}
              />
              <Button
                variant="ghost"
                aria-label={
                  recState === "recording" || recState === "counting"
                    ? "Stop recording"
                    : recState === "starting"
                      ? "Starting to record. Press to cancel"
                      : recState === "error"
                        ? `Record. ${pa.inputError?.message ?? "The input isn’t working."}`
                        : "Record your bass with the song"
                }
                title={
                  !hasBacking
                    ? "Record needs the song’s recording"
                    : recState === "error"
                      ? (pa.inputError?.message ?? "Record")
                      : "Record"
                }
                aria-pressed={recordArmed}
                disabled={!recordArmed && (controlsDisabled || !hasBacking)}
                className={cn(
                  "px-3 md:-mr-1.5",
                  recordArmed && "bg-accent text-paper hover:bg-accent/90",
                )}
                onClick={toggleRecord}
              >
                {recordArmed ? (
                  <span aria-hidden className="h-3 w-3 rounded-[3px] bg-paper" />
                ) : (
                  <span aria-hidden className="h-3.5 w-3.5 rounded-full bg-accent" />
                )}
                <span
                  className={cn(
                    "text-sm tabular-nums",
                    recState === "recording" ? "inline" : barLabel,
                  )}
                >
                  {recState === "recording"
                    ? formatSec(recElapsed)
                    : recState === "starting" || recState === "counting"
                      ? "Starting"
                      : "Record"}
                </span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                data-record-options
                aria-label="Recording options"
                title="Recording options"
                aria-expanded={recordOptionsOpen}
                disabled={recordArmed || controlsDisabled || !hasBacking}
                className={cn("hidden w-8 md:inline-flex", recordOptionsOpen && "bg-ink/[0.09]")}
                onClick={() => {
                  unlockAudio();
                  setRecordFailed(false);
                  setRecordOptionsOpen((o) => !o);
                }}
              >
                <ChevronUp className="h-4 w-4" strokeWidth={2.25} />
              </Button>
              <Button
                variant="ghost"
                aria-label={`Recordings, ${pa.recordings.length}`}
                title="Recordings"
                aria-expanded={panel === "recordings"}
                className={cn(
                  "hidden px-3 md:inline-flex",
                  panel === "recordings" && "bg-ink/[0.09]",
                )}
                onClick={() => togglePanel("recordings")}
              >
                <ListMusic className="h-5 w-5" strokeWidth={1.75} />
                {pa.recordings.length > 0 && (
                  <span className="text-sm tabular-nums">{pa.recordings.length}</span>
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Count-in before playing"
                title="Count-in before playing"
                aria-pressed={countInEnabled}
                disabled={controlsDisabled}
                className={cn(
                  "hidden",
                  panelOpen ? "2xl:inline-flex" : "md:inline-flex",
                  countInEnabled && engagedKey,
                )}
                onClick={toggleCountIn}
              >
                <Timer className="h-5 w-5" strokeWidth={1.75} />
              </Button>
              <Button
                variant="ghost"
                aria-label="Play along with your bass"
                title="Play along"
                aria-pressed={playAlongOn}
                disabled={controlsDisabled}
                className={cn("px-3 md:px-4", playAlongOn && engagedKey)}
                onClick={togglePlayAlong}
              >
                <AudioWaveform className="h-5 w-5" strokeWidth={1.75} />
                <span className={cn("text-sm", barLabel)}>Play along</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Mixer"
                title="Mixer"
                aria-expanded={panel === "mixer"}
                className={cn(panel === "mixer" && "bg-ink/[0.09]")}
                onClick={() => togglePanel("mixer")}
              >
                <SlidersHorizontal className="h-5 w-5" strokeWidth={1.75} />
              </Button>
              {/* Beside the mixer because the alignment it reports is what you
                  reach for when playback sounds out of step with the score. */}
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
            </div>
            <div className="md:hidden">{scrubber}</div>
          </div>
        </div>

        {playAlongOn && (
          <CoachCard
            attempt={pa.attempt}
            stop={pa.stop}
            stopActions={pa.stopActions}
            notes={pa.notes}
            tuning={tuningMidi}
            checkNotes={pa.settings.checkNotes}
            quickTips={pa.settings.quickTips}
            countInEnabled={countInEnabled}
            diagOpen={diagEnabled && diagOpen}
            hidden={reviewing !== null}
            coach={coachContext}
            sound={attemptSound}
            soundPending={pa.attempt !== null && !attemptAnalysis}
            onOpenSetup={() => {
              pa.stopActions.dismiss();
              setSetupPurpose("play-along");
              setSetupOpen(true);
            }}
            onAction={handleCoachAction}
          />
        )}
      </div>

      <AnimatePresence>
        {panel === "mixer" && (
          <Mixer
            key="mixer"
            speedPercent={speedToPercent(speed)}
            speedSliderPercent={speedToSliderPercent(speed)}
            onSpeedPercent={(p) => changeSpeed(percentToSpeed(p))}
            speedDisabled={controlsDisabled}
            tabOnly={tabOnly}
            onTabOnlyToggle={toggleTabOnly}
            tabOnlyDisabled={status !== "ready"}
            showCounts={showCounts}
            onShowCountsToggle={toggleShowCounts}
            scoreAppearance={scoreAppearance}
            scoreColors={scoreColors}
            onScoreAppearance={updateScoreAppearance}
            onScoreAppearanceReset={resetScoreAppearance}
            countIn={countInEnabled}
            onCountInToggle={toggleCountIn}
            countInDisabled={controlsDisabled}
            metronome={metronome}
            onMetronome={changeMetronome}
            heardBpm={
              barTimeline?.beatSec?.length
                ? heardBpmAt(
                    barTimeline.beatSec,
                    positionMs / 1000,
                    (t) => (syncMap ? syncMap.scoreTimeToAudioTime(t) : t),
                    speed,
                  )
                : null
            }
            offsetMs={offsetMs}
            onOffsetChange={handleOffsetChange}
            onOffsetReset={handleOffsetReset}
            onAutoAlign={handleAutoAlign}
            autoAligning={autoAligning}
            hasBacking={hasBacking}
            backing={backingVol}
            backingMuted={backingMuted}
            onBacking={setBackingVol}
            onBackingMute={setBackingMuted}
            hasSynth={synthNoteCount > 0}
            synth={synthVol}
            synthMuted={synthMuted}
            onSynth={setSynthVol}
            onSynthMute={setSynthMuted}
            synthTrackName={parts.find((p) => p.value === selectedTrack)?.label}
            parts={parts}
            shownPart={selectedTrack}
            onShowPart={selectTrack}
            onClose={() => setPanel(null)}
            versions={
              inScore
                ? { detail: versionsDetail, onOpen: () => setPanel("versions") }
                : undefined
            }
            recordings={{
              count: pa.recordings.length,
              onOpen: () => setPanel("recordings"),
              onOptions: hasBacking
                ? () => {
                    unlockAudio();
                    setPanel(null);
                    setRecordOptionsOpen(true);
                  }
                : undefined,
            }}
          />
        )}
        {panel === "versions" && (
          <VersionsPanel
            key="versions"
            song={{
              id: songId,
              title: songInfo?.title ?? heading.title,
              artist: songInfo?.artist || null,
            }}
            bass={songBass}
            versions={inScore?.levels.length ? inScore.versions : null}
            shownPart={selectedTrack}
            onShow={selectTrack}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "recordings" && (
          <RecordingsPanel
            key="recordings"
            recordings={pa.recordings}
            selected={selectedRec}
            playing={recPlaying}
            positionSec={recPosition}
            listen={recListen}
            songLevel={pa.settings.recordingSongLevel}
            cleanOn={cleanOn}
            clean={{ ready: cleanBass.clean !== null, failed: cleanBass.failed }}
            recordingNow={recordArmed}
            dropped={pa.recordingsDropped}
            saveFailed={pa.recordingSaveFailed}
            videoSaving={videoSaving}
            videoSaveError={videoSaveError}
            onSaveVideo={(r) => void saveVideo(r)}
            onCancelSaveVideo={() => videoAbort.current?.abort()}
            onSelect={(id) => {
              takePlayer.stop();
              setRecSelectedId(id);
              setRecCursor(0);
            }}
            onPlay={() => selectedRec && playRecording(selectedRec, recCursor)}
            onPause={pauseRecording}
            onSeek={(sec) => {
              if (recPlaying && selectedRec) playRecording(selectedRec, sec);
              else setRecCursor(sec);
            }}
            onListen={(m) => {
              setRecListen(m);
              if (recPlaying && selectedRec) playRecording(selectedRec, recPosition, m);
            }}
            onSongLevel={(v) => pa.updateSettings({ recordingSongLevel: v })}
            onClean={() => {
              pa.updateSettings({ cleanBass: !cleanOn });
              takePlayer.setClean(!cleanOn);
            }}
            onSave={saveRecording}
            onDelete={(r) => {
              if (takePlayer.sounding?.takeId === r.id) takePlayer.stop();
              pa.deleteRecording(r.id);
            }}
            onRename={(r, name) => pa.updateRecording(r.id, { name })}
            onPin={(r) => pa.updateRecording(r.id, { pinned: !r.pinned })}
            onDismissDropped={pa.clearRecordingsDropped}
            onClose={() => {
              videoAbort.current?.abort();
              setPanel(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* Recording on camera: a small picture to stay in frame. */}
      {recordArmed && !pa.unknownInput && camera.stream && (
        <div
          className={cn(
            "pointer-events-none fixed bottom-28 right-4 z-30 w-40 overflow-hidden rounded-lg shadow-lg ring-1 ring-rule md:w-56",
            panelOpen && "md:right-[372px]",
          )}
        >
          <LivePreview stream={camera.stream} className="rounded-none" />
          <span className="absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-accent" />
            Rec
          </span>
        </div>
      )}

      {diagEnabled && diagOpen && (
        <SyncDiagnostics
          songId={songId}
          map={syncMap}
          method={syncMap?.diagnostics?.method ?? "offset"}
          syncSource={syncSource}
          syncWarning={syncWarning}
          scoreDurationSec={scoreDurationSec}
          audioDurationSec={audioDurationSec}
          appliedPointCount={flatSyncPoints?.length ?? 0}
          scoreTimeSec={positionMs / 1000}
          audioTimeSec={backingAudioRef.current?.currentTime ?? 0}
          anchors={anchors}
          onVerifyTransfer={verifyTransfer}
          onRunDtw={handleDtwAlign}
          dtwRunning={dtwRunning}
          message={syncMessage}
          onClose={() => setDiagOpen(false)}
        />
      )}

      <PlayAlongSetupDialog
        open={setupOpen}
        onOpenChange={setSetupOpen}
        pa={pa}
        tuning={tuningMidi}
        hasBacking={hasBacking}
        trackReady={pa.notes.length > 0}
        purpose={setupPurpose}
        onStart={() => {
          setSetupOpen(false);
          pa.rememberInput();
          if (setupPurpose === "record") beginRecording();
          else setPlayAlongOn(true);
        }}
      />

      <audio ref={backingAudioRef} preload="auto" className="hidden" />
    </div>
  );
}

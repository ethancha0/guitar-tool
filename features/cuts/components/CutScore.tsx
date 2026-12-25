"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { AlphaTabApi } from "@coderline/alphatab";

import {
  DEFAULT_SCORE_APPEARANCE,
  getScoreAppearance,
  getStoredTabOnly,
  resolveScoreColors,
  type ScoreAppearance,
} from "@/features/library/data/songStore";
import {
  ALPHATAB_ASSETS,
  loadAlphaTab,
  MOBILE_NOTATION_SCALE,
  MOBILE_STRETCH_FORCE,
  paperSettings,
} from "@/features/player/data/alphaTabSetup";
import { BackingMediaSync } from "@/features/player/data/backingSync";
import { SyncMap, toAlphaTabBarSyncPoints, type BarTimeline } from "@/features/player/data/syncMap";
import { cn } from "@/lib/cn";
import { useIsDark } from "@/lib/useIsDark";
import { useIsMobile } from "@/lib/useMediaQuery";
import type { CutTab } from "../data/cutTab";
import { cutSyncPoints, type CutTimeline } from "../data/cutTimeline";
import type { CutTransport } from "../data/cutTransport";
import type { SongGrid } from "../data/songGrid";

/** Opens the tab on screen in a print window, which can also save it as a PDF. */
export function printTab({ api, alphaTab }: ScoreHandle): void {
  api.print(undefined, paperSettings(alphaTab, resolveScoreColors(getScoreAppearance(), false)));
}

/** alphaTab itself, for printing. */
export interface ScoreHandle {
  api: AlphaTabApi;
  alphaTab: Awaited<ReturnType<typeof loadAlphaTab>>;
}

/**
 * The cut's bars as a tab, with the cursor on the cut. alphaTab is told where each beat is in
 * cut time and follows the transport. It never drives it: its own play, pause and seeks go
 * nowhere, and a tap on a beat comes back through `onSeek`.
 */
export function CutScore({
  tab,
  timeline,
  grid,
  trackIndex,
  transport,
  onSeek,
  onHandle,
  className,
}: {
  tab: CutTab | null;
  timeline: CutTimeline;
  grid: SongGrid;
  trackIndex: number;
  transport: CutTransport;
  onSeek: (cutSec: number) => void;
  onHandle?: (handle: ScoreHandle | null) => void;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<ScoreHandle | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [failed, setFailed] = useState(false);

  const isDark = useIsDark();
  const isMobile = useIsMobile();
  const [appearance, setAppearance] = useState<ScoreAppearance>(DEFAULT_SCORE_APPEARANCE);
  useEffect(() => setAppearance(getScoreAppearance()), []);
  const colors = useMemo(() => resolveScoreColors(appearance, isDark), [appearance, isDark]);

  // Cut time of every beat, for alphaTab. A tab from before the last edit has other bars.
  const fits = tab !== null && tab.timeline.bars.length === timeline.bars.length;
  const sync = useMemo(() => {
    if (!tab || !fits || !timeline.bars.length) return null;
    const t = tab.timeline;
    const bars: BarTimeline = {
      bars: t.bars.map((b) => ({
        barIndex: b.barIndex,
        occurence: b.occurence,
        startSec: b.scoreTimeSec,
        beats: b.beats,
        denominator: b.denominator,
        andAt: b.andAt,
      })),
      endSec: t.endSec,
      beatSec: t.beatSec,
    };
    const map = SyncMap.fromPoints(
      cutSyncPoints(timeline, grid, t.bars.map((b) => b.scoreTimeSec), t.endSec),
    );
    return { map, points: toAlphaTabBarSyncPoints(map, bars) };
  }, [tab, fits, timeline, grid]);

  const live = useRef({ sync, timeline, tab, trackIndex, onSeek, onHandle });
  live.current = { sync, timeline, tab, trackIndex, onSeek, onHandle };
  const controller = useRef<BackingMediaSync | null>(null);

  // One alphaTab for as long as the page is open.
  useEffect(() => {
    let disposed = false;
    let api: AlphaTabApi | null = null;
    let media: BackingMediaSync | null = null;
    const cleanups: Array<() => void> = [];

    void (async () => {
      try {
        const alphaTab = await loadAlphaTab();
        if (disposed || !hostRef.current) return;
        const look = getScoreAppearance();
        const mobile = window.matchMedia("(max-width: 767px)").matches;
        const tabOnly = getStoredTabOnly() ?? mobile;
        api = new alphaTab.AlphaTabApi(hostRef.current, {
          core: {
            fontDirectory: `${ALPHATAB_ASSETS}/font/`,
            scriptFile: `${ALPHATAB_ASSETS}/alphaTab.min.mjs`,
            enableLazyLoading: false,
          },
          display: {
            staveProfile: tabOnly ? alphaTab.StaveProfile.Tab : alphaTab.StaveProfile.Default,
            scale: look.scale * (mobile ? MOBILE_NOTATION_SCALE : 1),
            stretchForce: look.stretch * (mobile ? MOBILE_STRETCH_FORCE : 1),
          },
          notation: { rhythmMode: alphaTab.TabRhythmMode.ShowWithBars },
          player: {
            playerMode: alphaTab.PlayerMode.EnabledExternalMedia,
            enableCursor: true,
            enableAnimatedBeatCursor: true,
            enableElementHighlighting: true,
            // A tap seeks through `onSeek`, in cut time.
            enableUserInteraction: false,
            scrollElement: viewportRef.current ?? undefined,
            nativeBrowserSmoothScroll: true,
            scrollOffsetY: -12,
          },
        });
        const at = api;

        at.error.on((err) => {
          console.error("[CutScore] alphaTab error", err);
          if (!disposed) setFailed(true);
        });
        at.renderFinished.on(() => !disposed && setDrawn(true));
        at.scoreLoaded.on((score) => {
          if (disposed) return;
          const track = score.tracks[live.current.trackIndex] ?? score.tracks[0];
          at.renderTracks([track]);
        });

        // What alphaTab sees as its recording: it can look, not touch.
        const shown = {
          get currentTime() {
            // At the very end alphaTab would stop and go back to the start.
            return Math.min(transport.currentTime, live.current.timeline.musicEnd - 0.03);
          },
          set currentTime(_) {},
          get duration() {
            return live.current.timeline.musicEnd;
          },
          get playbackRate() {
            return 1;
          },
          set playbackRate(_) {},
          volume: 1,
          readyState: 4,
          play: () => Promise.resolve(),
          pause: () => {},
          addEventListener: transport.addEventListener.bind(transport),
          removeEventListener: transport.removeEventListener.bind(transport),
        };
        media = new BackingMediaSync({
          getAudio: () => shown as unknown as HTMLAudioElement,
          getApi: () => at,
          getSyncMap: () => live.current.sync?.map ?? null,
          getFlatSyncPoints: () => live.current.sync?.points ?? null,
          getGeneratedSyncPoints: () =>
            at.score ? alphaTab.midi.MidiFileGenerator.generateSyncPoints(at.score) : null,
          getTrustedAudioDurationSec: () => live.current.timeline.musicEnd || null,
        });
        controller.current = media;
        const attach = () => {
          if (disposed || !media?.attach()) return;
          media.applySync();
          if (!transport.paused) at.play();
        };
        at.playerReady.on(attach);
        at.midiLoaded.on(attach);

        const onPlay = () => {
          at.play();
          media?.onStateChanged(true);
        };
        const onPause = () => {
          media?.onStateChanged(false);
          at.pause();
        };
        transport.addEventListener("playing", onPlay);
        transport.addEventListener("pause", onPause);
        cleanups.push(() => {
          transport.removeEventListener("playing", onPlay);
          transport.removeEventListener("pause", onPause);
        });

        at.beatMouseDown.on((beat) => {
          const { sync: s, tab: t } = live.current;
          const bar = beat.voice.bar.index;
          const start = t?.timeline.bars[bar]?.scoreTimeSec;
          if (!s || !t || start === undefined) return;
          const end = t.timeline.bars[bar + 1]?.scoreTimeSec ?? t.timeline.endSec;
          const length = beat.voice.bar.masterBar.calculateDuration();
          const into = length > 0 ? beat.playbackStart / length : 0;
          live.current.onSeek(s.map.scoreTimeToAudioTime(start + (end - start) * into));
        });

        if (process.env.NODE_ENV !== "production") {
          // For looking at the cursor and the sound from the browser console.
          (window as unknown as { __cuts?: unknown }).__cuts = { api: at, transport, live };
        }
        setHandle({ api: at, alphaTab });
      } catch (err) {
        console.error("[CutScore] setup failed", err);
        if (!disposed) setFailed(true);
      }
    })();

    return () => {
      disposed = true;
      for (const c of cleanups) c();
      media?.dispose();
      controller.current = null;
      try {
        api?.destroy();
      } catch {
        /* noop */
      }
    };
  }, [transport]);

  useEffect(() => {
    live.current.onHandle?.(handle);
    return () => live.current.onHandle?.(null);
  }, [handle]);

  useEffect(() => {
    if (!handle || !tab) return;
    setDrawn(false);
    handle.api.load(tab.bytes);
  }, [handle, tab, trackIndex]);

  // A nudge moves the beats without changing the tab.
  useEffect(() => {
    if (handle?.api.score && sync) controller.current?.applySync();
  }, [handle, sync]);

  // Same look as the song's own score.
  useEffect(() => {
    if (!handle) return;
    const { api, alphaTab } = handle;
    const { display } = api.settings;
    const color = (c: string) => alphaTab.model.Color.fromJson(c)!;
    display.scale = appearance.scale * (isMobile ? MOBILE_NOTATION_SCALE : 1);
    display.stretchForce = appearance.stretch * (isMobile ? MOBILE_STRETCH_FORCE : 1);
    const r = display.resources;
    r.tablatureFont = new alphaTab.model.Font(appearance.numberFontFamily, appearance.tabNumberSize);
    r.barNumberFont = new alphaTab.model.Font(appearance.numberFontFamily, appearance.barNumberSize);
    r.mainGlyphColor = r.scoreInfoColor = r.secondaryGlyphColor = color(colors.inkColor);
    r.staffLineColor = r.barSeparatorColor = color(colors.staffLineColor);
    r.barNumberColor = color(colors.barNumberColor);
    api.updateSettings();
    if (api.score) api.render();
  }, [handle, appearance, colors, isMobile]);

  return (
    <div className={cn("relative min-h-0", className)}>
      <div
        ref={viewportRef}
        className="absolute inset-0 isolate overflow-auto overscroll-contain"
        style={{ backgroundColor: colors.sheetColor }}
      >
        <div className="mx-auto max-w-[1288px] p-1 md:px-6 md:py-3">
          <div ref={hostRef} className={cn("alphatab-host", (!tab || !drawn) && "invisible")} />
        </div>
      </div>
      {failed && (
        <p role="alert" className="absolute inset-0 flex items-center justify-center px-6 text-center text-[15px] text-ink-muted">
          The tab couldn’t be drawn. The cut still plays.
        </p>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, Minus, Play, Plus, Square } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { SwitchRow } from "@/components/ui/Switch";
import { SoundReport } from "@/features/player/components/playAlong/SoundReport";
import { compareLine } from "@/features/player/components/playAlong/TargetBoxes";
import { isHit } from "@/features/player/data/playAlong/playAlongSession";
import { SPEED_UP_GREEN_PCT } from "@/features/player/data/playAlong/soundTip";
import type { NoteSound } from "@/features/player/data/playAlong/takeAnalysis";
import { usePlayhead } from "@/features/player/data/playAlong/usePlayhead";
import { useTakePlayer } from "@/features/player/data/playAlong/useTakePlayer";
import { usePracticeTime } from "@/features/progress/data/practiceLog";
import { ProgressChart } from "@/features/progress/components/ProgressChart";
import {
  savePracticeSession,
  sessionFromAnalysis,
  usePracticeSessions,
} from "@/features/progress/data/practiceSessions";
import { cn } from "@/lib/cn";
import { BPM_STEP, buildDrill, clampBpm, cueAt, DRILLS, type DrillId } from "../data/drills";
import { useDrillInput } from "../data/useDrillInput";
import { useDrillRun, type DrillResult } from "../data/useDrillRun";
import { DrillInputCard } from "./DrillInputCard";

const BPM_KEY = "learn-bass.drill-bpm";
const EIGHTHS_KEY = "learn-bass.drill-eighths";

function loadBpm(id: DrillId): number {
  try {
    const saved = JSON.parse(window.localStorage.getItem(BPM_KEY) ?? "{}")[id];
    return typeof saved === "number" ? clampBpm(saved) : DRILLS[id].defaultBpm;
  } catch {
    return DRILLS[id].defaultBpm;
  }
}

function saveBpm(id: DrillId, bpm: number): void {
  try {
    const all = JSON.parse(window.localStorage.getItem(BPM_KEY) ?? "{}");
    window.localStorage.setItem(BPM_KEY, JSON.stringify({ ...all, [id]: bpm }));
  } catch {
    /* storage full or blocked: the speed just isn't remembered */
  }
}

/** Where a note sits, in words: "Bar 3, beat 2", "Bar 3, beat 2 and". */
function drillNoteLabel(result: DrillResult | null, n: NoteSound): string {
  const note = result?.score.notes.find((x) => x.id === n.id);
  if (!note || !result) return "This note";
  const bar = Math.floor(note.beat / result.score.beatsPerBar) + 1;
  const inBar = note.beat - (bar - 1) * result.score.beatsPerBar;
  const beat = Math.floor(inBar) + 1;
  return `Bar ${bar}, beat ${beat}${inBar % 1 >= 0.5 ? " and" : ""}`;
}

export function DrillStage({ id }: { id: DrillId }) {
  const info = DRILLS[id];
  const d = useDrillInput();
  const run = useDrillRun(d.input, d.latencySec);
  usePracticeTime({ key: `drill:${id}`, input: d.input, inputLive: d.status === "live" });
  const [bpm, setBpmState] = useState(info.defaultBpm);
  const [eighths, setEighths] = useState(false);
  useEffect(() => {
    // A link from the coach can ask for a speed: /drills/even-eighths?bpm=80
    const asked = Number(new URLSearchParams(window.location.search).get("bpm"));
    setBpmState(asked > 0 ? clampBpm(asked) : loadBpm(id));
    setEighths(window.localStorage.getItem(EIGHTHS_KEY) === "1");
  }, [id]);
  const setBpm = (next: number) => {
    const v = clampBpm(next);
    setBpmState(v);
    saveBpm(id, v);
  };
  const score = useMemo(() => buildDrill(id, bpm), [id, bpm]);

  // The take before this one, for the dashed comparison line.
  const [previous, setPrevious] = useState<DrillResult | null>(null);
  const shown = useRef<DrillResult | null>(null);
  const [compareOn, setCompareOn] = useState(false);
  const result = run.result;
  useEffect(() => {
    if (!result || result === shown.current) return;
    setPrevious(shown.current);
    shown.current = result;
    // Every graded take is a session, unless almost nothing was played.
    if (result.analysis.notes.length >= 8) {
      void savePracticeSession(
        sessionFromAnalysis(result.analysis, {
          drill: id,
          bpm: result.score.bpm,
          fingerGapDb: result.fingerGapDb,
        }),
      );
    }
  }, [result, id]);

  // Drills have no song to play under the bass.
  const noSong = useRef<HTMLAudioElement | null>(null);
  const player = useTakePlayer(noSong);
  const [selected, setSelected] = useState<NoteSound | null>(null);
  useEffect(() => setSelected(null), [result]);
  const playhead = usePlayhead(player.position, player.sounding !== null);
  const hear = useCallback(
    (n: NoteSound) => {
      setSelected(n);
      const note = result?.take.notes.find((t) => t.note.id === n.id);
      if (result && note) void player.play(result.take, note, "bass");
    },
    [result, player],
  );

  const busy = run.phase === "counting" || run.phase === "playing";
  const live = d.status === "live";
  const sessions = usePracticeSessions({ drill: id });

  const start = () => {
    player.stop();
    run.start(score, { eighths });
  };
  const fasterBpm = result ? clampBpm(result.score.bpm + BPM_STEP) : bpm;
  const earnedSpeedUp =
    result !== null && result.complete && result.analysis.greenPct >= SPEED_UP_GREEN_PCT && fasterBpm > result.score.bpm;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/drills" className="press -mb-3 inline-flex items-center gap-1 self-start text-sm font-semibold text-accent">
        <ChevronLeft className="h-4 w-4" />
        Drills
      </Link>
      <PageHeader title={info.title} subtitle={info.does} />

      <DrillInputCard d={d} disabled={busy} />

      <section className="flex flex-col gap-4 rounded-lg border border-rule p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[17px] font-semibold">Speed</h2>
            <p className="text-sm text-ink-muted">Start slow. Go up 5 when it’s clean; drop 10 if it falls apart.</p>
          </div>
          <div className="flex items-center gap-1" role="group" aria-label="Beats per minute">
            <Button variant="secondary" size="icon" aria-label="Slower" disabled={busy} onClick={() => setBpm(bpm - BPM_STEP)}>
              <Minus className="h-4 w-4" />
            </Button>
            <span className="w-[92px] text-center text-2xl font-bold tabular-nums" aria-live="polite">
              {bpm}
              <span className="ml-1 text-sm font-semibold text-ink-muted">BPM</span>
            </span>
            <Button variant="secondary" size="icon" aria-label="Faster" disabled={busy} onClick={() => setBpm(bpm + BPM_STEP)}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <SwitchRow
          label="Click the 8th notes too"
          detail="A softer click halfway between beats"
          checked={eighths}
          disabled={busy}
          onChange={() => {
            setEighths(!eighths);
            window.localStorage.setItem(EIGHTHS_KEY, eighths ? "0" : "1");
          }}
        />
        <p className="text-sm text-ink-muted">{info.why} One bar of count-in first. Headphones keep the click out of your bass.</p>
        <div className="flex items-center gap-3">
          {busy ? (
            <Button onClick={run.stop}>
              <Square className="h-4 w-4 fill-current" />
              Stop
            </Button>
          ) : (
            <Button disabled={!live || d.measuring !== null || run.phase === "grading"} onClick={start}>
              <Play className="h-4 w-4 fill-current" />
              {result ? "Go again" : "Start"}
            </Button>
          )}
          {run.phase === "grading" && <span className="text-sm text-ink-muted">Listening back…</span>}
        </div>
      </section>

      {busy && <RunView score={score} beat={run.beat} marks={run.marks} />}

      {result && run.phase === "done" && (
        <section className="flex flex-col gap-4 rounded-lg border border-rule p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[17px] font-semibold">
              {result.analysis.greenPct}% of notes good at {result.score.bpm} BPM
              {!result.complete && <span className="font-normal text-ink-muted"> (stopped early)</span>}
            </h2>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => (player.sounding ? player.stop() : void player.play(result.take, "all", "bass"))}>
                {player.sounding?.note === "all" ? "Stop" : "Hear my take"}
              </Button>
              {earnedSpeedUp && (
                <Button
                  size="sm"
                  onClick={() => {
                    setBpm(fasterBpm);
                    player.stop();
                    run.start(buildDrill(id, fasterBpm), { eighths });
                  }}
                >
                  Go up to {fasterBpm} BPM
                </Button>
              )}
            </div>
          </div>
          <SoundReport
            analysis={result.analysis}
            tip={result.tip}
            focusChecks={info.graded}
            selected={selected}
            onSelect={hear}
            noteLabel={(n) => drillNoteLabel(result, n)}
            playheadSec={playhead}
            compare={previous ? compareLine(previous.analysis, result.analysis) : null}
            compareOn={compareOn}
            onCompareToggle={() => setCompareOn((v) => !v)}
            showDrillLink={false}
            extra={
              result.fingerGapDb !== null ? (
                <p className="mt-2 text-sm text-ink-muted">
                  {Math.abs(result.fingerGapDb) < 1
                    ? "Both fingers pluck about as hard."
                    : `Your ${result.fingerGapDb > 0 ? "index" : "middle"} finger is ${Math.abs(result.fingerGapDb)} dB louder.`}
                </p>
              ) : null
            }
          />
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-lg border border-rule p-4">
        <h2 className="text-[17px] font-semibold">Progress</h2>
        {sessions.loading ? (
          <p className="text-sm text-ink-muted">Loading…</p>
        ) : sessions.sessions.length ? (
          <ProgressChart sessions={sessions.sessions} />
        ) : (
          <p className="text-sm text-ink-muted">Each take you finish is saved here, so you can see it get cleaner and faster.</p>
        )}
      </section>
    </div>
  );
}

/** While playing: the count-in, where you are, what to do, and each note as it is judged. */
function RunView({
  score,
  beat,
  marks,
}: {
  score: ReturnType<typeof buildDrill>;
  beat: number;
  marks: ReturnType<typeof useDrillRun>["marks"];
}) {
  const counting = beat < 0;
  const bar = Math.floor(Math.max(0, beat) / score.beatsPerBar) + 1;
  const cue = cueAt(score, Math.max(0, beat));
  const count = counting ? Math.min(score.beatsPerBar, Math.floor(beat + score.beatsPerBar) + 1) : null;
  return (
    <section aria-live="polite" className="flex flex-col items-center gap-3 rounded-lg bg-ink/[0.05] p-6 text-center">
      <span className="text-6xl font-bold tabular-nums tracking-[-0.03em]">{counting ? count : `${bar}`}</span>
      <span className="text-sm text-ink-muted">{counting ? "Count in…" : `Bar ${bar} of ${score.bars}`}</span>
      <p className="text-[17px] font-semibold">{cue?.text}</p>
      <div className="flex w-full flex-wrap justify-center gap-[3px]" aria-hidden>
        {score.notes.map((n) => {
          const r = marks.get(n.id);
          return (
            <span
              key={n.id}
              className={cn(
                "h-2 w-2 rounded-full",
                !r
                  ? "bg-track"
                  : r.verdict === "perfect" || r.verdict === "good"
                    ? "bg-mark-mint"
                    : isHit(r.verdict)
                      ? "bg-mark-yellow"
                      : "bg-mark-pink",
              )}
            />
          );
        })}
      </div>
    </section>
  );
}

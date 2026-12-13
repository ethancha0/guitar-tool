/** Shared test data for the coach routes. */
import { vi } from "vitest";
import type { QuickTip } from "@/features/player/data/playAlong/coach";
import type { ChatClient } from "./chat";
import type { AttemptReport, TipDraft } from "@/features/player/data/playAlong/report";

export const report: AttemptReport = {
  schemaVersion: 1,
  context: "song_end",
  song: {
    title: "Song",
    artist: "Band",
    track: { name: "Bass", stringCount: 4, tuning: ["E", "A", "D", "G"] },
    timeSignatures: [{ fromBar: 1, sig: "4/4" }],
    barCount: 16,
  },
  player: null,
  coveredBars: { from: 1, to: 16 },
  speed: { playbackPercent: 80, targetPercent: 100 },
  tempo: { writtenBpm: 120, recordingBpm: 122, effectiveBpm: 98, beatMs: 612 },
  sync: { method: "dtw", lowConfidenceBars: [] },
  detection: {
    checkNotes: false,
    latencySource: "calibrated",
    window: { perfectMs: 90, goodMs: 170, hitMs: 260 },
  },
  countInEnabled: false,
  judged: 40,
  accuracyPct: 60,
  verdicts: { perfect: 20, good: 4, early: 0, late: 0, wrong: 0, miss: 16 },
  timing: { meanOffsetMs: 10, spreadMs: 30 },
  bestStreak: 9,
  weakRange: { from: 5, to: 6 },
  topMistake: null,
  stop: null,
  patterns: [
    {
      id: "p1", kind: "position_shift", label: "Notes after a shift of 4+ frets", n: 8,
      accuracyPct: 40, restAccuracyPct: 70, meanOffsetMs: null, restMeanOffsetMs: 5,
      bars: [5, 6], example: "fret 3 → 8 on A in bar 5",
    },
  ],
  troubleNotes: {
    columns: ["bar", "occurrence", "beat", "string", "fret", "pitch", "durationBeats", "timingOnly", "verdict", "offsetMs", "played"],
    rows: [[5, 1, 3, null, 8, "F2", 0.5, false, "miss", null, null]],
  },
  recentAttempts: {
    columns: ["context", "coveredFrom", "coveredTo", "speedPercent", "accuracyPct", "meanOffsetMs", "judged"],
    rows: [],
  },
};

export const draft: TipDraft = {
  primaryFocus: "tempo",
  headline: "Slow it down to lock it in",
  summary: "60% of 40 notes landed.",
  drills: [{ patternId: "p1", title: "Practise the shift", steps: "Play the shift alone." }],
  encouragement: "Good start.",
};

export const tip: QuickTip = {
  ...draft,
  actions: [
    { type: "set_speed", speedPercent: 70, label: "Slow to 70%" },
    { type: "loop_bars", fromBar: 5, toBar: 6, label: "Loop bars 5–6" },
    { type: "retry", label: "Play again" },
  ],
};

export type FakeEvent = { type: string; delta?: { type: string; text?: string; thinking?: string }; index?: number };

/** A fake stream that yields `events`, then finishes with `stop_reason`, or throws. */
export function fakeChatClient(events: FakeEvent[], stop_reason = "end_turn", throwAt?: number) {
  const stream = vi.fn(() => ({
    async *[Symbol.asyncIterator]() {
      for (let i = 0; i < events.length; i++) {
        if (i === throwAt) throw new Error("connection reset");
        yield events[i];
      }
      if (throwAt === events.length) throw new Error("connection reset");
    },
    finalMessage: async () => ({ stop_reason }),
  }));
  return { client: { beta: { messages: { stream } } } as unknown as ChatClient, stream };
}


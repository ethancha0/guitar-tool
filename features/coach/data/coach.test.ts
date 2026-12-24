import { describe, expect, it } from "vitest";
import { analyzeTake, type RawNote } from "./analyzeTake";
import { expandExercise, type Exercise } from "./exercise";
import { capSentences, cutsIn, hasWake, heardDuring, isEcho, isHandQuestion, isYes, parseIntent, saidOver, speechCounts, stripWake, takeSentences, wakeOnward } from "./intents";
import { addCandidate, addStill, handCrop, pickKeyframes, spreadStills, type KeyframeCandidate, type Still } from "./keyframes";
import { isLiveRequest, isReviewReply, isReviewRequest, type LiveRequest } from "./protocol";
import { lessonSoFar, localVerdict, nextGo, nothingHeard, progressOf, stoppedAt, takeBundle, takeLine } from "./takeSummary";
import { mergeReview, spotLabel, spotsFor } from "./weakSpots";

const ex: Exercise = {
  label: "A to C",
  bpm: 70,
  reps: 2,
  beatsPerBar: 4,
  notes: [
    { string: 4, fret: 2, beat: 0, beats: 1, technique: "pluck" },
    { string: 4, fret: 5, beat: 1, beats: 1, technique: "hammer" },
  ],
};
const expected = expandExercise(ex);

function take(offsets: number[], opts: { drop?: number[]; kind?: RawNote["kind"][] } = {}) {
  const notes: RawNote[] = expected
    .map((e, i) => ({ id: i, ctx: 10 + (e.timeMs + offsets[i]) / 1000, timeMs: e.timeMs + offsets[i], midi: e.midi, cents: 0, kind: opts.kind?.[i] ?? (e.technique === "hammer" ? ("change" as const) : ("pluck" as const)) }))
    .filter((_, i) => !opts.drop?.includes(i));
  return analyzeTake({
    mode: "coach",
    exercise: ex,
    expected,
    section: null,
    notes,
    samples: new Float32Array(0),
    sampleRate: 48000,
    samplesStart: 9.8,
    durationSec: 5,
    reference: {},
    neck: null,
    cameraOn: false,
    hands: [],
    candidates: [],
    complete: true,
  });
}

describe("local verdict (quiet mode and the offline fallback)", () => {
  it("clean: speeds up by 5", () => {
    const v = localVerdict(take([3, -8, 10, 0]).measurements);
    expect(v).toMatchObject({ fix: "clean", word: "Clean", nextBpm: 75 });
    expect(v.say).toBe("Clean. Again at 75.");
  });

  it("a hammer played as a pluck is the fix before timing", () => {
    const v = localVerdict(take([0, 0, 0, 0], { kind: ["pluck", "pluck", "pluck", "pluck"] }).measurements);
    expect(v.fix).toBe("technique");
    expect(v.say).toMatch(/plucked again/i);
  });

  it("rushing and dragging come from the early/late bias", () => {
    expect(localVerdict(take([-45, -50, -40, -45]).measurements).fix).toBe("rushing");
    expect(localVerdict(take([45, 50, 40, 55]).measurements).fix).toBe("dragging");
  });

  it("missed notes come first, and slow it down when many are gone", () => {
    const v = localVerdict(take([0, 0, 0, 0], { drop: [1, 2] }).measurements);
    expect(v.fix).toBe("missed");
    expect(v.nextBpm).toBe(60);
  });
});

describe("stopping partway through a take", () => {
  it("isn't missed notes, and isn't a reason to slow down", () => {
    const m = take([0, 0, 0, 0], { drop: [2, 3] }).measurements;
    expect(stoppedAt(m.match!.notes)).toMatchObject({ played: 2, of: 4 });
    const v = localVerdict(m);
    expect(v.fix).toBe("stopped");
    expect(v.say).toBe("Good as far as you went. You stopped before fret 2 on the G string, 2 of 4 notes in. Again, right to the end.");
    expect(v.nextBpm).toBe(70);
    expect(takeBundle(m)).toMatchObject({ local: { biggestFix: "stopped" }, stopped: { played: 2, of: 4, before: { string: "G", fret: 2 } } });
  });

  it("a mistake before the stop is still named", () => {
    const t = take([0, 0, 0, 0], { drop: [3] });
    expect(stoppedAt(t.measurements.match!.notes)).toBeNull();
    const eight = { ...ex, reps: 4 };
    const exp8 = expandExercise(eight);
    const notes: RawNote[] = exp8.slice(0, 5).map((e, i) => ({ id: i, ctx: 10 + e.timeMs / 1000, timeMs: e.timeMs, midi: i === 2 ? e.midi + 2 : e.midi, cents: 0, kind: e.technique === "hammer" ? ("change" as const) : ("pluck" as const) }));
    const m = analyzeTake({ mode: "coach", exercise: eight, expected: exp8, section: null, notes, samples: new Float32Array(0), sampleRate: 48000, samplesStart: 9.8, durationSec: 5, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true }).measurements;
    const v = localVerdict(m);
    expect(v.fix).toBe("stopped");
    expect(v.say).toMatch(/^You stopped before fret 5 on the G string, 5 of 8 notes in\. Before that, watch the /);
    expect(v.nextBpm).toBe(70);
  });

  it("two quiet notes at the end of a longer take aren't called stopping, or a reason to slow down", () => {
    const long = expandExercise({ ...ex, reps: 4 });
    const m = analyzeTake({ mode: "coach", exercise: { ...ex, reps: 4 }, expected: long, section: null, notes: long.slice(0, 6).map((e, i) => ({ id: i, ctx: 10 + e.timeMs / 1000, timeMs: e.timeMs, midi: e.midi, cents: 0, kind: e.technique === "hammer" ? ("change" as const) : ("pluck" as const) })), samples: new Float32Array(0), sampleRate: 48000, samplesStart: 9.8, durationSec: 8, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true }).measurements;
    expect(stoppedAt(m.match!.notes)).toBeNull();
    expect(localVerdict(m)).toMatchObject({ fix: "missed", say: "The last two notes didn't come through. Same speed, and play right to the end.", nextBpm: 70 });
  });

  it("only praises the part before the stop when it was in time", () => {
    const v = localVerdict(take([110, 110, 0, 0], { drop: [2, 3] }).measurements);
    expect(v.fix).toBe("stopped");
    expect(v.say).toMatch(/^You stopped before/);
  });

  it("notes missed in the middle are still missed notes", () => {
    expect(localVerdict(take([0, 0, 0, 0], { drop: [1, 2] }).measurements).fix).toBe("missed");
    expect(stoppedAt(take([0, 0, 0, 0], { drop: [0, 1, 2] }).measurements.match!.notes)).toBeNull();
  });
});

describe("a count-in with no bass in it", () => {
  it("only points at the cable when the bass hasn't been heard this lesson", () => {
    expect(nothingHeard(false)).toMatch(/Check the cable/);
    // They played a take a minute ago: the cable is fine, they're just not playing.
    expect(nothingHeard(true)).not.toMatch(/cable|volume|didn't hear/);
    expect(nothingHeard(true)).toMatch(/again/);
  });
});

describe("the lesson so far, for one that ends without a goodbye", () => {
  it("says what was worked on and what the last take needed", () => {
    const missed = lessonSoFar(3, take([0, 0, 0, 0], { drop: [1, 2] }).measurements);
    expect(missed.exercise).toBe("A to C @ 70 bpm");
    expect(missed.recap).toBe("3 takes, and the lesson ended without a review. Last worked on A to C at 70 bpm. The last take still needed this: A few notes didn't come through. Try it a little slower.");
    const clean = lessonSoFar(1, take([3, -8, 10, 0]).measurements);
    expect(clean.recap).toBe("1 take, and the lesson ended without a review. Last worked on A to C at 70 bpm. The last take was clean.");
    // Short enough to be read back whole (`loadLastLesson` cuts at 400).
    expect(missed.recap.length).toBeLessThan(400);
  });
});

describe("what follows a verdict the browser gave itself", () => {
  const clean = localVerdict(take([3, -8, 10, 0]).measurements);

  it("says the tempo that will be played, not one past the song's goal", () => {
    // Goal speed is 72: the click plays 72, so "Again at 75." would be untrue.
    expect(nextGo(clean, 70, 72)).toEqual({ say: "Clean. Again at 72.", bpm: 72 });
    // Already at goal speed: it stays there.
    const atGoal = localVerdict({ ...take([3, -8, 10, 0]).measurements, exercise: { ...ex, bpm: 72 } });
    expect(nextGo(atGoal, 72, 72)).toEqual({ say: "Clean. Again at this speed.", bpm: 72 });
  });

  it("no goal, or already past it: the verdict's own tempo", () => {
    expect(nextGo(clean, 70, null)).toEqual({ say: "Clean. Again at 75.", bpm: 75 });
    expect(nextGo(clean, 70, 60)).toEqual({ say: "Clean. Again at 75.", bpm: 75 });
  });

  it("slowing down is never held back", () => {
    const v = localVerdict(take([0, 0, 0, 0], { drop: [1, 2] }).measurements);
    expect(nextGo(v, 70, 72)).toEqual({ say: v.say, bpm: 60 });
  });
});

describe("take bundle", () => {
  it("carries totals, notes and the local pick, and nothing raw", () => {
    const r = take([0, 70, 0, 0]);
    const b = takeBundle(r.measurements);
    expect(b.totals).toMatchObject({ expected: 4, hits: 4, off: 1 });
    expect(b.notes).toHaveLength(4);
    expect(b.notes[1]).toMatchObject({ string: "G", fret: 5, technique: "hammer", band: "off", offsetMs: 70 });
    expect(b.local.biggestFix).toBe("uneven_timing");
    expect(JSON.stringify(b).length).toBeLessThan(4000);
    expect(takeLine(r.measurements)).toMatch(/^A to C @70: 4\/4 right/);
  });
});

describe("voice intents", () => {
  it("handles commands on the device and passes questions on", () => {
    expect(parseIntent("That's it for today")).toEqual({ type: "end" });
    expect(parseIntent("just tell me if it's right")).toEqual({ type: "verdict", on: true });
    expect(parseIntent("full answers")).toEqual({ type: "verdict", on: false });
    expect(parseIntent("hey coach, again")).toEqual({ type: "again" });
    expect(parseIntent("Why does my pinky curl here?")).toEqual({ type: "ask", text: "Why does my pinky curl here?", hand: true });
    expect(parseIntent("teach me hammer-ons")).toMatchObject({ type: "ask", hand: false });
  });

  it("switches live mode only on a short, clear request", () => {
    expect(parseIntent("Go live.")).toEqual({ type: "live", on: true });
    expect(parseIntent("hey coach, go live please")).toEqual({ type: "live", on: true });
    for (const t of ["go quiet", "quiet mode", "stop live mode", "live mode off"]) expect(parseIntent(t)).toEqual({ type: "live", on: false });
    expect(parseIntent("what does it cost if I go live for a while")).toMatchObject({ type: "ask" });
    expect(parseIntent("I want to play live one day")).toMatchObject({ type: "ask" });
  });

  it("during a take only the wake phrase counts; playing around, a command or a few words do", () => {
    expect(speechCounts("is this right", "take")).toBe(false);
    expect(speechCounts("hey coach is this right", "take")).toBe(true);
    expect(speechCounts("is this right", "around")).toBe(true);
    expect(speechCounts("stop", "around")).toBe(true);
    expect(speechCounts("the", "around")).toBe(false);
    expect(speechCounts("hello", "quiet")).toBe(true);
    expect(hasWake("Okay coach")).toBe(true);
    expect(stripWake("Hey coach, is this right?")).toBe("is this right?");
    expect(isHandQuestion("what should my hand look like")).toBe(true);
  });

  it("talking in the count-in counts, counting along doesn't", () => {
    // Nothing is being played yet, so a question there is a question.
    expect(speechCounts("wait which fret is it", "countin")).toBe(true);
    expect(speechCounts("which string", "countin")).toBe(true);
    expect(speechCounts("slower", "countin")).toBe(true);
    expect(speechCounts("stop", "countin")).toBe(true);
    expect(speechCounts("show me", "countin")).toBe(true);
    for (const along of ["one two three four", "1 2 3 4", "one and two and", "okay", "here we go", "um", "ready"]) expect(speechCounts(along, "countin"), along).toBe(false);
    // The click is already counting: "again" would only start it over.
    expect(speechCounts("again", "countin")).toBe(false);
    expect(heardDuring({ click: true, countIn: true, notes: 0, around: false })).toBe("countin");
    // Once they play, it's a take, and only the wake phrase gets through.
    expect(heardDuring({ click: true, countIn: true, notes: 2, around: false })).toBe("take");
    expect(heardDuring({ click: true, countIn: false, notes: 0, around: false })).toBe("take");
    expect(heardDuring({ click: false, countIn: false, notes: 0, around: true })).toBe("around");
    expect(heardDuring({ click: false, countIn: false, notes: 0, around: false })).toBe("quiet");
  });

  it("the coach's own voice from the speakers is not a barge-in", () => {
    expect(isEcho("press closer to the fret", "Clean. Press closer to the fret next time.")).toBe(true);
    expect(isEcho("wait what about my thumb", "Clean. Again at 80.")).toBe(false);
  });

  it("talking over the coach is told apart from the coach's own voice", () => {
    const said = "Way better. That thickest-string note was fret 2, so press just behind the first metal bar.";
    // Its own voice, whole, half heard, and with words misheard.
    for (const echo of ["way better", "way better that thickest string", "that thickest string note was fret 2 so press", "way better the thickest string no", "that thickest string note was threat to so press just behind the first medal bar", "way butter that thickest string"]) expect(saidOver(echo, said)).toBeNull();
    // Theirs, alone or after some of the coach's.
    expect(saidOver("stop", said)).toBe("stop");
    expect(saidOver("wait", said)).toBe("wait");
    expect(saidOver("can we do the chorus instead", said)).toBe("can we do the chorus instead");
    expect(saidOver("Way better that thickest string can we do the chorus instead", said)).toBe("can we do the chorus instead");
    expect(saidOver("hey coach slower", said)).toBe("hey coach slower");
    // About the same note, in their own words.
    expect(saidOver("is that note supposed to buzz like this", said)).toBe("is that note supposed to buzz like this");
  });

  it("a cough doesn't cut the coach off, a word that stops does", () => {
    expect(["stop", "Wait", "show me", "slow down", "hey coach"].map(cutsIn)).toEqual([true, true, true, true, true]);
    expect(["", "uh", "the"].map(cutsIn)).toEqual([false, false, false]);
  });

  it("speaks whole sentences as they stream in", () => {
    expect(takeSentences("Clean. Again at")).toEqual({ sentences: ["Clean."], rest: " Again at" });
    expect(takeSentences("Fret 5. ")).toEqual({ sentences: ["Fret 5."], rest: " " });
    // A sentence that ends exactly at the end of the buffer waits: "2." may be "2.5".
    expect(takeSentences("Play at 72.").sentences).toEqual([]);
  });
});

describe("answering the opening question", () => {
  it("knows a yes", () => {
    for (const t of ["Yes", "yeah sure", "okay, let's go", "Sounds good.", "sure, do that", "yep", "hey coach, yes please"]) expect(isYes(t), t).toBe(true);
    for (const t of ["no", "something else", "yes but slower", "just the intro", "", "okay what about the verse"]) expect(isYes(t), t).toBe(false);
  });
  it("names a weak spot as a button", () => {
    const w = { skill: "sound" as const, issue: "The open A keeps ringing", tabId: null, timesSeen: 1, lastSeenAt: 1, resolved: false };
    expect(spotLabel(w)).toBe("My muting");
    expect(spotLabel({ ...w, issue: "Notes buzz" })).toBe("My sound");
  });
});

describe("keyframes", () => {
  const c = (reason: string, score: number, time: number): KeyframeCandidate => ({ reason, score, time, noteId: null, dataUrl: "data:image/jpeg;base64,AA" });
  it("keeps the clearest frame per reason, habits first", () => {
    let list: KeyframeCandidate[] = [];
    list = addCandidate(list, c("curled pinky", 0.7, 1));
    list = addCandidate(list, c("curled pinky", 0.9, 2));
    list = addCandidate(list, c("thumb over the neck", 0.95, 3));
    list = addCandidate(list, c("flying first finger", 0.8, 0.5));
    expect(list).toHaveLength(3);
    const picked = pickKeyframes(list, (r) => r === "curled pinky", 2);
    expect(picked.map((k) => k.reason)).toEqual(["curled pinky", "thumb over the neck"]);
    expect(picked[0].score).toBe(0.9);
  });
});

describe("protocol guards", () => {
  const base: LiveRequest = {
    kind: "question",
    personality: "friend",
    quiet: false,
    mode: "coach",
    history: [],
    words: "teach me hammer-ons",
    take: null,
    takeLines: [],
    weakSpots: [],
    exercise: null,
    tab: null,
    frames: [],
    handQuestion: false,
  };
  it("accepts a normal request and rejects odd ones", () => {
    expect(isLiveRequest(base)).toBe(true);
    expect(isLiveRequest({ ...base, words: "  " })).toBe(false);
    expect(isLiveRequest({ ...base, kind: "take" })).toBe(false);
    expect(isLiveRequest({ ...base, frames: ["data:image/png;base64,AA"] })).toBe(false);
    expect(isLiveRequest({ ...base, personality: "drill sergeant" })).toBe(false);
    expect(isLiveRequest({ ...base, history: [{ role: "system", text: "x" }] })).toBe(false);
  });
  it("checks the song's plan and part notes", () => {
    expect(isLiveRequest({ ...base, plan: { goal: null }, goalProgress: "1 of 3" })).toBe(true);
    expect(isLiveRequest({ ...base, plan: "x" })).toBe(false);
    expect(isLiveRequest({ ...base, plan: { x: "y".repeat(30_000) } })).toBe(false);
    expect(isLiveRequest({ ...base, goalProgress: 3 })).toBe(false);
    expect(isReviewReply({ recap: "x", weakSpots: [], partNotes: [{ part: "Intro", note: "steady" }] })).toBe(true);
    expect(isReviewReply({ recap: "x", weakSpots: [], partNotes: [{ part: "Intro" }] })).toBe(false);
    const review = { personality: "friend", mode: "tab", song: "x", tabId: "1", minutes: 1, takeLines: [], flags: [], weakSpots: [] };
    expect(isReviewRequest({ ...review, parts: [{ name: "Intro", bars: "1-4", note: null }] })).toBe(true);
    expect(isReviewRequest({ ...review, parts: [{ name: "Intro" }] })).toBe(false);
  });
  it("checks the review reply", () => {
    expect(isReviewReply({ recap: "Good work.", weakSpots: [{ skill: "timing", issue: "rushes", thisTabOnly: false, resolved: false }] })).toBe(true);
    expect(isReviewReply({ recap: "x", weakSpots: [{ skill: "vibes", issue: "x", thisTabOnly: false, resolved: false }] })).toBe(false);
  });
});

describe("weak spots", () => {
  it("counts a spot seen again, resolves fixed ones, and loads this tab's and general ones", () => {
    const old = [
      { skill: "timing" as const, issue: "Rushes the offbeats", tabId: null, timesSeen: 2, lastSeenAt: 1, resolved: false },
      { skill: "posture" as const, issue: "pinky flies", tabId: null, timesSeen: 1, lastSeenAt: 1, resolved: false },
    ];
    const merged = mergeReview(
      old,
      {
        recap: "",
        weakSpots: [
          { skill: "timing", issue: "rushes the offbeats", thisTabOnly: false, resolved: false },
          { skill: "posture", issue: "pinky flies", thisTabOnly: false, resolved: true },
          { skill: "slide", issue: "lets go mid-slide", thisTabOnly: true, resolved: false },
        ],
      },
      "song-1",
      100,
    );
    expect(merged.find((w) => w.skill === "timing")).toMatchObject({ timesSeen: 3, lastSeenAt: 100 });
    expect(merged.find((w) => w.skill === "posture")?.resolved).toBe(true);
    expect(spotsFor(merged, "song-1").map((w) => w.skill)).toEqual(["timing", "slide"]);
    expect(spotsFor(merged, "other").map((w) => w.skill)).toEqual(["timing"]);
  });
});

describe("takes played without the click", () => {
  const free = (notes: Array<{ ms: number; midi: number | null; kind?: RawNote["kind"] }>) =>
    analyzeTake({
      mode: "coach",
      exercise: ex,
      expected,
      section: null,
      notes: notes.map((n, i) => ({ id: i, ctx: 20 + n.ms / 1000, timeMs: null, midi: n.midi, cents: 0, kind: n.kind ?? "pluck" })),
      samples: new Float32Array(0),
      sampleRate: 48000,
      samplesStart: 19.8,
      durationSec: 8,
      reference: {},
      neck: null,
      cameraOn: false,
      hands: [],
      candidates: [],
      complete: true,
      align: { notesPerRep: ex.notes.length },
    });

  it("an attempt at the exercise is matched at the player's own tempo", () => {
    // 25% slower than written, after a stray note, all four notes right.
    const r = free([{ ms: 0, midi: 30 }, ...expected.map((e) => ({ ms: 900 + e.timeMs * 1.25, midi: e.midi, kind: e.technique === "hammer" ? ("change" as const) : ("pluck" as const) }))]);
    expect(r.match?.summary).toMatchObject({ expected: 4, hits: 4, wrong: 0, missed: 0 });
    expect(r.measurements.mode).toBe("coach");
    expect(r.measurements.ownTempoBpm).toBe(56);
    expect(Math.abs(r.match!.summary.biasMs!)).toBeLessThan(5);
    expect(localVerdict(r.measurements).fix).toBe("clean");
    expect(takeLine(r.measurements)).toMatch(/no click, own tempo 56/);
  });

  it("never calls a no-click take rushing or dragging", () => {
    const r = free(expected.map((e, i) => ({ ms: e.timeMs + [0, -50, 0, -50][i], midi: e.midi, kind: e.technique === "hammer" ? ("change" as const) : ("pluck" as const) })));
    expect(localVerdict(r.measurements).fix).not.toMatch(/rushing|dragging/);
  });

  it("playing something else is free play: no match, nothing to judge", () => {
    const r = free([40, 41, 42, 44, 45, 47, 49].map((midi, i) => ({ ms: i * 300, midi })));
    expect(r.match).toBeNull();
    expect(r.measurements.mode).toBe("free");
    expect(r.measurements.exercise).toBeNull();
    expect(takeLine(r.measurements)).toBe("free play: 7 notes");
  });
});

describe("reply length and the wake phrase", () => {
  it("keeps the first two sentences and says when the rest can go", () => {
    expect(capSentences("Clean. Faster now. And another thing.", 2)).toEqual({ text: "Clean. Faster now.", done: true });
    expect(capSentences("Clean. Faster", 2)).toEqual({ text: "Clean. Faster", done: false });
    // A full stop at the very end may be a decimal still streaming.
    expect(capSentences("Bars 9 to 12. At 60.", 2)).toEqual({ text: "Bars 9 to 12. At 60.", done: false });
  });

  it("drops the coach's echo heard before 'hey coach'", () => {
    expect(wakeOnward("slow it down a little hey coach how was that")).toBe("hey coach how was that");
  });
});

describe("asking to be shown", () => {
  it("hears show-me and play-back, and leaves questions to Claude", () => {
    for (const s of ["show me", "Play it for me", "can you play it first", "how does it go?", "how should that sound", "let me hear it"]) expect([s, parseIntent(s)?.type]).toEqual([s, "example"]);
    for (const s of ["play that back", "play it back to me", "let me hear my take", "what did I play?", "replay that", "how did that sound"]) expect([s, parseIntent(s)?.type]).toEqual([s, "replay"]);
    for (const s of ["show me hammer-ons", "play something funky for me to learn", "how does a hammer-on work", "show me my hand position"]) expect([s, parseIntent(s)?.type]).toEqual([s, "ask"]);
    expect(parseIntent("play it again")?.type).toBe("again");
  });
});

describe("progress since the last go", () => {
  const m = (o: number[], d?: number[]) => take(o, { drop: d }).measurements;
  it("better, worse and same", () => {
    expect(progressOf(m([0, 0, 0, 0], [2, 3]), m([3, 0, 2, 0]))).toMatchObject({ overall: "better", rightBefore: "2/4", rightNow: "4/4" });
    expect(progressOf(m([3, 0, 2, 0]), m([0, 0, 0, 0], [2, 3]))?.overall).toBe("worse");
    expect(progressOf(m([3, 0, 2, 0]), m([0, 4, 0, 3]))?.overall).toBe("same");
    expect(progressOf(m([70, 65, 72, 70]), m([5, 4, 0, 3]))).toMatchObject({ overall: "better" });
  });
  it("nothing to compare with", () => expect(progressOf(null, m([0, 0, 0, 0]))).toBeNull());
});

describe("pictures from the take", () => {
  it("crops to the hands with room, and stays inside the picture", () => {
    const c = handCrop([{ points: [{ x: 1200, y: 40 }, { x: 1270, y: 120 }] }], 1280, 720);
    expect(c.x + c.w).toBeLessThanOrEqual(1280);
    expect(c.y).toBe(0);
    expect(c.w).toBeLessThan(700);
    expect(handCrop([], 1280, 720)).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
  });
  it("keeps stills from the whole take, never too many", () => {
    let l: Still[] = [];
    for (let i = 0; i < 60; i++) l = addStill(l, { time: i, dataUrl: String(i) });
    expect(l.length).toBeLessThanOrEqual(8);
    expect(l[0].time).toBe(0);
    expect(l.at(-1)!.time).toBeGreaterThan(50);
    const two = spreadStills(l, 2).map((s) => s.time);
    expect(two[1]).toBeGreaterThan(two[0] + 10);
  });
});

import { describe, expect, it } from "vitest";
import { isHandQuestion, parseIntent } from "./intents";
import { MAX_TURNS, type Turn } from "./protocol";
import { addTurns, cutOff, gateWindowSec, median, OwedCountIn, PlayGate, trackTalk, TurnTimer, withoutTalk, type OpenTurn } from "./turns";

describe("playing over the coach", () => {
  it("a hand landing on the strings isn't playing; three quick notes are", () => {
    const g = new PlayGate();
    expect(g.note(1)).toBeNull();
    expect(g.note(1.1)).toBeNull();
    // The two above are long gone by now.
    expect(g.note(4)).toBeNull();
    expect(g.note(4.5)).toBeNull();
    expect(g.note(5)).toBe(4);
    // It starts over after letting playing through.
    expect(g.note(5.1)).toBeNull();
  });

  it("slow playing is playing too: the window follows the exercise's tempo", () => {
    // Quarter notes at 60 bpm are a second apart. Three of them never fit in 1.5 s.
    const slow = new PlayGate();
    const w = gateWindowSec(60);
    expect(slow.note(10, w)).toBeNull();
    expect(slow.note(11, w)).toBeNull();
    expect(slow.note(12, w)).toBe(10);
    for (const bpm of [50, 60, 70, 80, 100, 120]) {
      const g = new PlayGate();
      const beat = 60 / bpm;
      expect([0, 1, 2].map((i) => g.note(i * beat, gateWindowSec(bpm))).at(-1), `${bpm} bpm`).toBe(0);
    }
    // Never shorter than before, never so long that three knocks in passing count.
    expect(gateWindowSec(160)).toBe(1.5);
    expect(gateWindowSec(null)).toBe(1.5);
    expect(gateWindowSec(30)).toBe(3);
  });
});

describe("a count-in that a question cancelled", () => {
  it("comes back after the answer, once", () => {
    const owed = new OwedCountIn();
    // Nothing was cancelled: an answer is just an answer.
    expect(owed.due({ exercise: true, armed: false })).toBe(false);
    owed.cancelled();
    expect(owed.due({ exercise: true, armed: false })).toBe(true);
    expect(owed.due({ exercise: true, armed: false })).toBe(false);
  });

  it("not when the answer set something itself, or there's nothing to play", () => {
    const owed = new OwedCountIn();
    owed.cancelled();
    expect(owed.due({ exercise: true, armed: true })).toBe(false);
    owed.cancelled();
    expect(owed.due({ exercise: false, armed: false })).toBe(false);
  });

  it("not after they said stop", () => {
    const owed = new OwedCountIn();
    owed.cancelled();
    owed.clear();
    expect(owed.due({ exercise: true, armed: false })).toBe(false);
  });
});

describe("their voice in the bass input", () => {
  it("notes heard while they talked aren't playing, the ones before are", () => {
    const at = (...t: number[]) => t.map((ctx) => ({ ctx }));
    expect(withoutTalk(at(1, 2, 5, 6, 9), [{ from: 4, to: 7 }, { from: 8.5, to: Infinity }])).toEqual({ played: at(1, 2), voice: 3 });
    expect(withoutTalk(at(1, 2), [])).toEqual({ played: at(1, 2), voice: 0 });
  });

  it("a sentence counts as talking until it ends, not just its first second", () => {
    const at = (...t: number[]) => t.map((ctx) => ({ ctx }));
    const voice = at(10, 10.4, 11, 11.6, 12.3, 13, 13.8);
    const during = trackTalk([], true, 11, 1);
    expect(withoutTalk(voice, during)).toEqual({ played: [], voice: 7 });
    const after = trackTalk(during, false, 14.5, 1);
    expect(withoutTalk([...voice, ...at(15)], after)).toEqual({ played: at(15), voice: 7 });
  });
});

describe("history", () => {
  const pair = (i: number): Turn[] => [{ role: "user", text: `u${i}` }, { role: "assistant", text: `a${i}` }];

  it("never passes the server's limit, always opens with the player, and is trimmed rarely", () => {
    let h: Turn[] = [];
    let trims = 0;
    for (let i = 0; i < 60; i++) {
      const next = addTurns(h, ...pair(i));
      if (next.length < h.length) trims++;
      h = next;
      expect(h.length).toBeLessThanOrEqual(MAX_TURNS);
      expect(h[0].role).toBe("user");
      expect(h.at(-1)!.text).toBe(`a${i}`);
    }
    expect(trims).toBeLessThan(12);
  });
});

describe("a turn that was cut off", () => {
  const open: OpenTurn = { kind: "question", words: "how do I play", userLine: "how do I play", heard: "" };

  it("a pause mid-question joins the pieces", () => {
    expect(cutOff(open, "a slap line")).toEqual({ words: "how do I play a slap line", turns: [] });
  });
  it("once the coach has started answering, both sides are remembered", () => {
    const r = cutOff({ ...open, heard: "Thumb first." }, "wait, slower");
    expect(r.words).toBe("wait, slower");
    expect(r.turns.map((t) => t.text)).toEqual(["how do I play", "Thumb first. (interrupted)"]);
  });
  it("a take isn't joined to a question, but it isn't forgotten", () => {
    const r = cutOff({ kind: "take", words: null, userLine: "Take: 6/8 hit", heard: "" }, "how was that");
    expect(r.words).toBe("how was that");
    expect(r.turns.map((t) => t.text)).toEqual(["Take: 6/8 hit", "(interrupted)"]);
  });
});

describe("turn timer", () => {
  it("counts each mark once, from when the player stopped", () => {
    const t = new TurnTimer();
    expect(t.mark("countIn", 5)).toBeNull();
    t.start("take", 1000);
    expect(t.mark("firstText", 1800)).toMatchObject({ kind: "take", firstText: 800, firstSound: null });
    expect(t.mark("firstText", 1900)).toBeNull();
    expect(t.mark("countIn", 4000)).toMatchObject({ firstText: 800, countIn: 3000 });
    expect(t.mark("firstSound", 9000)).toBeNull();
    t.start("question", 0);
    t.stop();
    expect(t.mark("countIn", 100)).toBeNull();
  });
  it("median ignores turns where it didn't happen", () => {
    expect(median([null, 100, 900, 200])).toBe(200);
    expect(median([null])).toBeNull();
  });
});

describe("commands with filler words", () => {
  const type = (s: string) => parseIntent(s)?.type;
  it("are still commands", () => {
    for (const s of ["Okay, again.", "play it again please", "one more time", "Ready when you are", "can you start the click", "go"]) expect([s, type(s)]).toEqual([s, "again"]);
    for (const s of ["wait stop", "hold on a second", "okay stop", "stop the click please"]) expect([s, type(s)]).toEqual([s, "stop"]);
    for (const s of ["that's it", "I'm done", "okay that's it for today", "end the session", "I'm done for now"]) expect([s, type(s)]).toEqual([s, "end"]);
  });
  it("aren't found inside real questions", () => {
    for (const s of ["that's it, I got it", "I'm done with this one, what's next", "can you play it again but slower", "why do I stop the string", "go to bar nine"]) expect([s, type(s)]).toEqual([s, "ask"]);
  });
});

describe("questions that need the camera", () => {
  it("asks about form look at the player", () => {
    for (const s of ["how's my form", "watch my technique", "look at me play", "is my plucking okay", "how should I sit", "am I sitting right", "can you see me", "does this look right", "what should my hand look like"])
      expect([s, isHandQuestion(s)]).toEqual([s, true]);
  });
  it("music theory doesn't", () => {
    for (const s of ["what does the shape of a major scale look like", "what's a good warm up", "how do I count this"]) expect([s, isHandQuestion(s)]).toEqual([s, false]);
  });
});

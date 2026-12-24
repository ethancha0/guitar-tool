import { describe, expect, it } from "vitest";
import { Ears } from "./ears";
import { cutsIn, isShortTalk, saidOver } from "./intents";
import { dice } from "./labStudents";

const LINES = [
  "Clean. Again at 85.",
  "Watch the F, fret 3 on the D string. Play it again.",
  "Same note again. Let's loop just those notes, slower.",
  "Some notes come early, some late. Tap your foot with the click.",
  "Right notes, but you waited too long before fret 3 on the A string: it's a beat after the note before.",
  "The notes are right. Go sooner before the open note on the G string.",
  "The open E keeps ringing under the next notes. Touch it lightly to stop it when you move on.",
  "You stopped before fret 2 on the G string, 2 of 4 notes in. Again, right to the end.",
  "A few notes didn't come through. Try it a little slower.",
  "Bars 9 to 12, slow.",
  "Way better. That thickest-string note was fret 2, so press just behind the first metal bar.",
  "Good. Now the second half of the chorus, a bit faster.",
];
const REQUESTS = ["slower please", "too fast", "which finger", "can you slow down", "say that again please", "what did you say", "show me", "wait which fret", "I don't get it", "can we skip this", "play that back"];

/** Said out loud from `at`. */
const says = (e: Ears, line: string, at: number) => {
  e.coachSays(line, at);
  e.coachHeard(at);
};

describe("short requests over the coach", () => {
  it.each(LINES)("get through: %s", (line) => {
    for (const r of REQUESTS) {
      expect(saidOver(r, line), r).not.toBeNull();
      expect(cutsIn(r), r).toBe(true);
    }
  });
  it("get through after some of the coach's own words", () => {
    expect(saidOver("watch the F fret 3 on slower please", LINES[1])).toBe("slower please");
    expect(saidOver("some notes come early some late which fret", LINES[3])).toBe("which fret");
  });
  it("get through when they quote the coach", () => {
    expect(saidOver("wait is that fret 3 on the D string", LINES[1])).toBe("wait is that fret 3 on the D string");
    expect(saidOver("do you mean fret 3 on the D string", LINES[1])).toBe("do you mean fret 3 on the D string");
  });
  it("one word is enough when the coach isn't saying it", () => {
    expect(saidOver("again", LINES[3])).toBe("again");
    expect(saidOver("slower", LINES[0])).toBe("slower");
    // It is here, so it may be the coach. Going again is what comes next anyway.
    expect(saidOver("again", LINES[0])).toBeNull();
    expect(saidOver("slower", LINES[2])).toBeNull();
  });
  it("aren't seen in the coach's numbers, written as words", () => {
    const line = "Good so far, but you stopped before fret 2 on the G string, 4 of 8 notes in. Again, right to the end.";
    for (const t of ["four of eight notes in", "before fret two on the G string four of eight", "eight notes in"]) expect(saidOver(t, line), t).toBeNull();
  });
  it("aren't found in anything else that short", () => {
    for (const t of ["the", "fret", "what", "how", "the D string", "note", "to go", "better", "and"]) expect(isShortTalk(t), t).toBe(false);
  });
});

/** Sound-alikes the recogniser makes of a coach heard through speakers. */
const ALIKE: Record<string, string> = { notes: "nose", note: "no", fret: "threat", beat: "beep", click: "quick", string: "strings", watch: "what", play: "place", right: "write", again: "against", late: "lay", slower: "lower", two: "to", metal: "medal", loop: "look", spot: "stop", tap: "top", before: "for", open: "hoping", touch: "such", bars: "bar", slow: "low", way: "we", "2": "to", "3": "free", early: "really", good: "could", now: "no" };

describe("the coach's own voice", () => {
  it("almost never counts as the player, whole, unfinished or half misheard", () => {
    const rnd = dice(9);
    let wrong = 0;
    let all = 0;
    for (const line of LINES) {
      const words = line.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").trim().split(/\s+/);
      for (let round = 0; round < 60; round++) {
        const heard = words.flatMap((w) => (rnd() < 0.08 ? [] : rnd() < 0.15 && ALIKE[w] ? [ALIKE[w]] : [w]));
        for (let n = 1; n <= heard.length; n++) {
          all++;
          if (saidOver(heard.slice(0, n).join(" "), line) !== null) wrong++;
        }
      }
    }
    expect(wrong / all).toBeLessThan(0.01);
  });
});

const piece = (text: string, final = true, index = 0) => [{ index, text, final }];
const speakers = { headphones: false };

describe("after the coach stops", () => {
  const after = (ms: number, text: string, line = LINES[1]) => {
    const e = new Ears();
    e.restarted();
    says(e, line, 0);
    e.coachQuiet(3000);
    e.restarted();
    return e.hear(piece(text), 3000 + ms, speakers).phrase;
  };
  it("its last words are still dropped for a moment", () => {
    expect(after(900, "play it again")).toBeNull();
    expect(after(300, "string play it again")).toBeNull();
  });
  it("an answer that uses its words counts: it was dropped for five seconds", () => {
    expect(after(1000, "the D string")).toBe("the D string");
    expect(after(2500, "again")).toBe("again");
    expect(after(2500, "play it again")).toBe("play it again");
  });
  it("words from a talk long over can't hide a request", () => {
    const e = new Ears();
    e.restarted();
    says(e, "A bit slower.", 0);
    e.coachQuiet(1500);
    says(e, "Watch the F.", 20_000);
    expect(e.hear(piece("slower"), 20_500, speakers)).toMatchObject({ cut: true, phrase: "slower" });
  });
});

describe("a mic that never hears the coach", () => {
  const talk = (e: Ears, at: number, heard?: string) => {
    e.restarted();
    says(e, LINES[1], at);
    if (heard) e.hear(piece(heard, false), at + 1000, speakers);
    e.coachQuiet(at + 3000);
  };
  const threeQuiet = () => {
    const e = new Ears();
    for (const at of [0, 20_000, 40_000]) talk(e, at);
    return e;
  };
  it("is noticed after three talks, and then nearly anything counts", () => {
    const e = threeQuiet();
    expect(e.clear).toBe(true);
    says(e, LINES[1], 60_000);
    expect(e.hear(piece("the F"), 61_000, speakers).phrase).toBeNull();
    expect(threeQuiet().hear(piece("sorry what"), 60_000, speakers).phrase).toBe("sorry what");
    const f = threeQuiet();
    says(f, LINES[0], 60_000);
    expect(f.hear(piece("again", false), 60_900, speakers)).toEqual({ cut: false, phrase: null, interim: "" });
    expect(f.hear(piece("again"), 61_000, speakers)).toMatchObject({ cut: true, phrase: "again" });
  });
  it("isn't assumed when the coach was heard, or on a very short talk", () => {
    const e = new Ears();
    talk(e, 0);
    talk(e, 20_000);
    talk(e, 40_000, "watch the F fret 3");
    expect(e.clear).toBe(false);
    const s = new Ears();
    for (const at of [0, 10_000, 20_000]) {
      s.restarted();
      says(s, "Clean.", at);
      s.coachQuiet(at + 600);
    }
    expect(s.clear).toBe(false);
  });
  it("counts from when a line is heard, not from when it's handed to the voice", () => {
    const e = new Ears();
    for (const at of [0, 20_000, 40_000]) {
      e.restarted();
      e.coachSays("Clean.", at);
      e.coachHeard(at + 2500);
      e.coachQuiet(at + 3000);
    }
    expect(e.clear).toBe(false);
  });
  it("can't end the lesson with two words, which the coach may have said itself", () => {
    const e = threeQuiet();
    says(e, "That's it. Now the whole thing.", 60_000);
    expect(e.hear(piece("that's it"), 61_000, speakers)).toMatchObject({ cut: false, phrase: null });
  });
  it("goes back to being careful as soon as the coach turns up in it", () => {
    const e = threeQuiet();
    says(e, LINES[1], 60_000);
    expect(e.hear(piece("watch the F fret 3 on"), 61_500, speakers).phrase).toBeNull();
    expect(e.clear).toBe(false);
  });
  it("only counts talks the browser was listening to", () => {
    const e = new Ears();
    for (const at of [0, 20_000, 40_000]) {
      says(e, LINES[1], at);
      e.coachQuiet(at + 3000);
    }
    expect(e.clear).toBe(false);
  });
});

describe("with the headphones switch on", () => {
  it("nothing is dropped, and a cough doesn't stop the coach", () => {
    const e = new Ears();
    e.restarted();
    says(e, LINES[1], 0);
    expect(e.hear(piece("the D string"), 500, { headphones: true })).toEqual({ cut: true, phrase: "the D string", interim: "" });
    expect(e.hear(piece("uh", false, 1), 600, { headphones: true })).toMatchObject({ cut: false, phrase: null });
  });
});

describe("a question begun just as the coach finishes", () => {
  const open = (index: number, text: string) => [{ index, text, final: false }];
  const talk = (heard: string) => {
    const e = new Ears();
    e.restarted();
    says(e, LINES[1], 0);
    e.hear(open(0, heard), 2500, { headphones: false });
    return e;
  };
  it("keeps the recogniser going, and the whole of it counts", () => {
    const e = talk("why do");
    expect(e.midPhrase).toBe(true);
    e.coachQuiet(2600);
    expect(e.hear([{ index: 0, text: "why do I keep missing this", final: true }], 4200, { headphones: false }).phrase).toBe("why do I keep missing this");
  });
  it("also after the coach's own words", () => {
    const e = talk("play it again but how");
    expect(e.midPhrase).toBe(true);
    e.coachQuiet(2600);
    expect(e.hear([{ index: 0, text: "play it again but how do I reach that far", final: true }], 4200, { headphones: false }).phrase).toContain("how do I reach that far");
  });
  it("isn't seen in the coach's voice, or in silence", () => {
    for (const t of ["watch the F", "fret 3 on the", "play it aga", "D string play"]) expect(talk(t).midPhrase, t).toBe(false);
    const e = talk("why do");
    e.hear([{ index: 0, text: "why do", final: true }], 2600, { headphones: false });
    expect(e.midPhrase).toBe(false);
    e.hear(open(1, "why do"), 2700, { headphones: false });
    e.restarted();
    expect(e.midPhrase).toBe(false);
  });
});

describe("cutting in", () => {
  it("happens on the first words, and the rest of the sentence is theirs", () => {
    const e = new Ears();
    e.restarted();
    says(e, LINES[1], 0);
    expect(e.hear(piece("wait", false), 900, speakers).cut).toBe(true);
    e.coachQuiet(900);
    e.cutOff();
    expect(e.hear(piece("wait is that fret 3 on the A string"), 2500, speakers)).toMatchObject({ cut: false, phrase: "wait is that fret 3 on the A string" });
  });
});

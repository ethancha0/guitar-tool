import { describe, expect, it } from "vitest";
import {
  addDays,
  addSpan,
  COUNTS_SEC,
  dayOf,
  daysFromSpans,
  emptyLog,
  formatPractice,
  levelOf,
  longerOf,
  NOTE_GAP_MS,
  NoteTimer,
  playbackSpan,
  sanitizeLog,
  summarize,
  sumDays,
  totalSec,
  weeksOf,
  type PracticeLog,
} from "./practiceTime";

const MIN = 60_000;
/** Local time, so the tests hold in any time zone. */
const at = (h: number, m = 0, day = 10) => new Date(2026, 5, day, h, m).getTime();
const D = "2026-06-10";

describe("addSpan", () => {
  it("adds time to its day and song", () => {
    let log = addSpan(emptyLog(), { key: "song:a", from: at(18), to: at(18, 10) });
    log = addSpan(log, { key: "coach", from: at(19), to: at(19, 5) });
    log = addSpan(log, { key: "song:a", from: at(20), to: at(20, 1) });
    expect(log.days).toEqual({ [D]: { "song:a": 660, coach: 300 } });
  });

  it("splits practice that runs past midnight", () => {
    const log = addSpan(emptyLog(), { key: "coach", from: at(23, 50), to: at(0, 20, 11) });
    expect(totalSec(log.days[D])).toBe(600);
    expect(totalSec(log.days["2026-06-11"])).toBe(1200);
  });

  it("counts the same minutes once when two tabs report them", () => {
    let log: PracticeLog = emptyLog();
    for (let m = 0; m < 10; m++) {
      log = addSpan(log, { key: "song:a", from: at(18, m), to: at(18, m + 1) });
      // The other tab, half a minute out of step and written late.
      log = addSpan(log, { key: "song:b", from: at(18, m) - 30_000, to: at(18, m) + 30_000 }, at(18, m + 1));
    }
    expect(totalSec(log.days[D])).toBeCloseTo(600, 0);
  });

  it("carries on after the computer's clock is set back", () => {
    let log = addSpan(emptyLog(), { key: "coach", from: at(18), to: at(18, 10) });
    log = addSpan(log, { key: "coach", from: at(12), to: at(12, 10) });
    expect(totalSec(log.days[D])).toBe(1200);
  });
});

describe("NoteTimer", () => {
  it("counts from the first note to the last, not the silence after", () => {
    const t = new NoteTimer();
    for (let s = 0; s <= 300; s += 2) t.note("song:a", at(18) + s * 1000);
    expect(t.take()).toEqual([{ key: "song:a", from: at(18), to: at(18, 5) }]);
    expect(t.take()).toEqual([]);
  });

  it("bridges a rest but not a break", () => {
    const t = new NoteTimer();
    t.note("coach", 0);
    t.note("coach", NOTE_GAP_MS);
    t.note("coach", NOTE_GAP_MS * 2 + 1);
    t.note("coach", NOTE_GAP_MS * 2 + 1001);
    expect(t.take()).toEqual([
      { key: "coach", from: 0, to: NOTE_GAP_MS },
      { key: "coach", from: NOTE_GAP_MS * 2 + 1, to: NOTE_GAP_MS * 2 + 1001 },
    ]);
  });

  it("is nothing for one stray note, and carries on across a take", () => {
    const t = new NoteTimer();
    t.note("coach", 1000);
    expect(t.take()).toEqual([]);
    t.note("coach", 3000);
    expect(t.take()).toEqual([{ key: "coach", from: 1000, to: 3000 }]);
    t.note("coach", 4000);
    expect(t.take()).toEqual([{ key: "coach", from: 3000, to: 4000 }]);
  });
});

describe("playbackSpan", () => {
  it("counts a normal tick and a hidden tab's slow one", () => {
    expect(playbackSpan("song:a", 0, 5000, 0)).toEqual({ key: "song:a", from: 0, to: 5000 });
    expect(playbackSpan("song:a", 0, MIN, 0)).not.toBeNull();
  });
  it("skips sleep, and a loop left on", () => {
    expect(playbackSpan("song:a", 0, 60 * MIN, 60 * MIN)).toBeNull();
    expect(playbackSpan("song:a", 20 * MIN, 20 * MIN + 5000, 0)).toBeNull();
  });
});

describe("days from saved takes", () => {
  it("counts a take saved as a recording and as a session once", () => {
    const days = daysFromSpans([
      { key: "song:a", from: at(18), to: at(18, 4) },
      { key: "song:a", from: at(18, 1), to: at(18, 3) },
      { key: "song:a", from: at(18, 3), to: at(18, 6) },
    ]);
    expect(days[D]["song:a"]).toBe(360);
  });

  it("fills in old days without adding to counted ones", () => {
    const counted = { [D]: { "song:a": 600 } };
    const takes = { [D]: { "song:a": 200, "song:b": 60 }, "2026-06-01": { "song:a": 400 } };
    expect(longerOf(counted, takes)).toEqual({
      [D]: { "song:a": 600, "song:b": 60 },
      "2026-06-01": { "song:a": 400 },
    });
    expect(counted).toEqual({ [D]: { "song:a": 600 } });
  });

  it("adds up devices", () => {
    expect(sumDays({ [D]: { coach: 60 } }, { [D]: { coach: 30, "song:a": 5 } })).toEqual({ [D]: { coach: 90, "song:a": 5 } });
  });
});

describe("reading", () => {
  it("needs five minutes to count, then darkens", () => {
    expect([0, COUNTS_SEC - 1, COUNTS_SEC, 900, 1800, 3600, 99999].map(levelOf)).toEqual([0, 0, 1, 2, 3, 4, 4]);
  });

  it("lays out whole weeks ending this one, with no days to come", () => {
    // 2026-06-10 is a Wednesday.
    const weeks = weeksOf({ [D]: { coach: 400 } }, D, 3);
    expect(weeks).toHaveLength(3);
    expect(weeks[0][0]?.day).toBe("2026-05-24");
    expect(weeks[2][3]).toEqual({ day: D, seconds: 400, level: 1 });
    expect(weeks[2].slice(4)).toEqual([null, null, null]);
  });

  it("steps through days across a clock change and a year", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    let d = "2026-01-01";
    for (let i = 0; i < 365; i++) d = addDays(d, 1);
    expect(d).toBe("2027-01-01");
    expect(dayOf(at(23, 59))).toBe(D);
  });

  it("sums weeks and days that count", () => {
    const days = { [D]: { coach: 400 }, "2026-06-07": { coach: 100 }, "2026-06-06": { coach: 900 } };
    expect(summarize(days, D)).toEqual({ thisWeekSec: 500, lastWeekSec: 900, daysIn30: 2 });
  });

  it("says times plainly", () => {
    expect([0, 45, 60, 3599, 3600, 3900].map(formatPractice)).toEqual(["0 min", "45 sec", "1 min", "59 min", "1 h", "1 h 5 min"]);
  });

  it("drops what isn't a log", () => {
    expect(sanitizeLog(null)).toEqual(emptyLog());
    expect(sanitizeLog({ until: "x", days: { nope: {}, [D]: { a: 5, b: -1, c: "2" } } })).toEqual({ until: 0, days: { [D]: { a: 5 } } });
  });
});

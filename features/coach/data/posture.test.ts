import { describe, expect, it } from "vitest";
import {
  fingerOnNote,
  fretAt,
  fretDistance,
  habitsOf,
  neckFrame,
  noteTarget,
  pickFrettingHand,
  readHand,
  type Hand,
  type NeckFrame,
  type Point,
} from "./posture";

// A horizontal neck: nut at x=100, 12th fret at x=500, so the scale is 800 px.
const frame = neckFrame({ nut: { x: 100, y: 300 }, twelfth: { x: 500, y: 300 }, width: 1280, height: 720 }) as NeckFrame;
const along = (s: number, t = 0): Point => ({ x: 100 + s, y: 300 + t });

/**
 * A real grip, as the camera sees it: palm and knuckles below the neck (bigger y:
 * `t` positive, since `across` points down here), fingertips up on the strings, thumb
 * behind. Each fingertip is placed by (s, t); joints run back to the knuckles.
 */
function hand(tips: Array<{ s: number; t: number; curled?: boolean }>, thumb: Point = along(200, 5), score = 0.95): Hand {
  const pts: Point[] = Array.from({ length: 21 }, () => along(200, 60));
  pts[0] = along(260, 90);
  pts[4] = thumb;
  [5, 9, 13, 17].forEach((mcp, i) => {
    const tip = tips[i];
    const base = along(tip.s, 55);
    pts[mcp] = base;
    if (tip.curled) {
      // Folded back into the palm: each joint turns sharply.
      pts[mcp + 1] = along(tip.s + 12, 40);
      pts[mcp + 2] = along(tip.s + 2, 30);
      pts[mcp + 3] = along(tip.s - 8, 42);
    } else {
      // Straight: joints evenly between the knuckle and the tip.
      pts[mcp + 1] = along(tip.s, 55 + (tip.t - 55) / 3);
      pts[mcp + 2] = along(tip.s, 55 + (2 * (tip.t - 55)) / 3);
      pts[mcp + 3] = along(tip.s, tip.t);
    }
  });
  return { points: pts, score };
}

describe("fret calibration", () => {
  it("places frets by equal temperament from two taps", () => {
    expect(frame.scale).toBe(800);
    expect(fretDistance(frame, 12)).toBeCloseTo(400);
    expect(fretDistance(frame, 5)).toBeCloseTo(800 * (1 - 2 ** (-5 / 12)));
  });

  it("names the fret behind a point, and how far behind the wire it is", () => {
    const wire5 = fretDistance(frame, 5);
    const wire4 = fretDistance(frame, 4);
    expect(fretAt(frame, wire5 - 2)).toMatchObject({ fret: 5 });
    expect(fretAt(frame, wire5 - 2).gap).toBeLessThan(0.1);
    expect(fretAt(frame, wire4 + 3).gap).toBeGreaterThan(0.85);
  });

  it("refuses a calibration with the taps on top of each other", () => {
    expect(neckFrame({ nut: { x: 10, y: 10 }, twelfth: { x: 12, y: 11 }, width: 100, height: 100 })).toBeNull();
  });
});

describe("which way up", () => {
  it("draws the low string on top, whichever way the neck points in the picture", () => {
    const left = neckFrame({ nut: { x: 500, y: 300 }, twelfth: { x: 100, y: 340 }, width: 1280, height: 720 }) as NeckFrame;
    for (const f of [frame, left]) expect(noteTarget(f, 1, 5).y).toBeLessThan(noteTarget(f, 4, 5).y);
  });
});

describe("hand readings", () => {
  const tgt = (string: number, fret: number) => {
    const p = noteTarget(frame, string, fret, 4);
    return { s: p.x - 100, t: p.y - 300 };
  };

  it("finds which finger is on the note's fret", () => {
    const h = hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), tgt(2, 8)]);
    const r = readHand(frame, h);
    expect(r.ok).toBe(true);
    expect(r.flags).toEqual([]);
    expect(fingerOnNote(frame, r, 2, 7)).toMatchObject({ finger: "ring" });
    expect(fingerOnNote(frame, r, 2, 5).finger).toBe("index");
  });

  it("says unknown when the hand isn't clear, never guesses", () => {
    const r = readHand(frame, hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), tgt(2, 8)], along(200, 5), 0.3));
    expect(r.ok).toBe(false);
    expect(fingerOnNote(frame, r, 2, 5)).toEqual({ finger: "unknown", gap: null });
  });

  it("flags a flying pinky, a curled pinky, and the thumb over the neck", () => {
    const flying = readHand(frame, hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), { s: tgt(2, 8).s, t: 110 }]));
    expect(flying.flags).toEqual([{ flag: "flying", finger: "pinky" }]);
    const curled = readHand(frame, hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), { s: tgt(2, 8).s, t: 42, curled: true }]));
    expect(curled.flags).toEqual([{ flag: "curled", finger: "pinky" }]);
    // Over the top edge is the low string's side, away from the palm.
    const thumb = readHand(frame, hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), tgt(2, 8)], along(180, -40)));
    expect(thumb.thumbOver).toBe(true);
    expect(readHand(frame, hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), tgt(2, 8)], along(180, 40))).thumbOver).toBe(false);
    expect(thumb.flags).toContainEqual({ flag: "thumb_over", finger: "thumb" });
  });

  it("picks the hand on the neck, not the plucking hand by the body", () => {
    const fretting = hand([tgt(2, 5), tgt(2, 6), tgt(2, 7), tgt(2, 8)]);
    const plucking: Hand = { points: fretting.points.map((p) => ({ x: p.x + 700, y: p.y })), score: 0.99 };
    expect(pickFrettingHand(frame, [plucking, fretting])).toBe(fretting);
  });

  it("a flag becomes a habit only once it repeats across notes", () => {
    const pinky = [{ flag: "flying" as const, finger: "pinky" as const }];
    expect(habitsOf([{ noteId: 1, flags: pinky }, { noteId: 2, flags: pinky }])).toEqual([]);
    const h = habitsOf([1, 2, 3].map((noteId) => ({ noteId, flags: pinky })));
    expect(h).toEqual([{ flag: "flying", finger: "pinky", notes: 3, noteIds: [1, 2, 3] }]);
  });
});

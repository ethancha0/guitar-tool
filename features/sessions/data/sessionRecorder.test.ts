import { describe, expect, it, vi } from "vitest";
import { MAX_SESSION_SEC, PEAKS_PER_SEC, type Session } from "./session";
import { PIECE_SEC, SessionRecorder } from "./sessionRecorder";
import type { Piece, SessionSink } from "./sessionStore";
import { readSound } from "./sound";

const SR = 1000;

class Memory implements SessionSink {
  session: Session | null = null;
  pieces: Piece[] = [];
  fail: Error | null = null;
  async save(session: Session, piece?: Piece) {
    if (this.fail) throw this.fail;
    this.session = session;
    if (piece) this.pieces.push(piece);
  }
  get sound() {
    return new Blob(this.pieces.filter((p) => p.stream === 0).map((p) => p.blob));
  }
}

function make() {
  const sink = new Memory();
  const clock = { ctx: 50, ms: 0 };
  const onEnd = vi.fn();
  const rec = new SessionRecorder(sink, { id: "a", songId: "s", songTitle: "Song", track: 0, startedAt: 1, sampleRate: SR, latencySec: 0.01 }, () => ({ ...clock }), onEnd);
  /** `sec` seconds of a ramp that says which sample it is. */
  let n = 0;
  const play = (sec: number, at = clock.ctx) => {
    for (let left = Math.round(sec * SR); left > 0; ) {
      const block = Float32Array.from({ length: Math.min(128, left) }, () => (n++ % 1000) / 1000);
      rec.push(block, at);
      at += block.length / SR;
      left -= block.length;
      clock.ctx = at;
      clock.ms = at * 1000;
    }
  };
  return { sink, clock, onEnd, rec, play };
}
const settle = () => new Promise((r) => setTimeout(r));

describe("SessionRecorder", () => {
  it("saves as it goes, so a crash loses only the last piece", async () => {
    const { sink, play } = make();
    play(PIECE_SEC * 3 + 2);
    await settle();
    expect(sink.session?.sampleCount).toBe(PIECE_SEC * 3 * SR);
    expect(sink.session?.endedAt).toBeUndefined();
    expect(sink.sound.size).toBe(PIECE_SEC * 3 * SR * 3);
    expect(sink.pieces[0].peaks).toHaveLength(PIECE_SEC * PEAKS_PER_SEC);
    expect(sink.session?.clocks).toHaveLength(3);
  });

  it("gives back every sample, across pieces", async () => {
    const { sink, rec, play } = make();
    play(12.345);
    rec.stop(0.02);
    const s = await rec.finish(9);
    expect(s).toMatchObject({ sampleCount: 12345, endedAt: 9, latencySec: 0.02, bytes: 12345 * 3 });
    expect(sink.session).toEqual(s);
    const x = await readSound(sink.sound, 4990, 5010);
    expect(x).toHaveLength(20);
    x.forEach((v, i) => expect(v).toBeCloseTo(((4990 + i) % 1000) / 1000, 5));
    expect(await readSound(sink.sound, 12340, 99999)).toHaveLength(5);
  });

  it("fills the time the input was unplugged with silence", async () => {
    const { sink, rec, play, clock } = make();
    play(3);
    play(2, clock.ctx + 600);
    rec.stop(0);
    const s = await rec.finish(9);
    expect(s.sampleCount).toBe(605 * SR);
    expect(sink.sound.size).toBe(605 * SR * 3);
    expect((await readSound(sink.sound, 4 * SR, 600 * SR)).every((v) => v === 0)).toBe(true);
  });

  it("keeps where the song was, and corrects a start once it is measured", () => {
    const { rec } = make();
    rec.position({ ctxTime: 49, mediaTime: 0, rate: 1, running: false });
    rec.position({ ctxTime: 49.5, mediaTime: 3, rate: 1, running: false });
    rec.position({ ctxTime: 60, mediaTime: 3, rate: 1, running: true });
    rec.position({ ctxTime: 60.3, mediaTime: 3.25, rate: 1, running: true }, true);
    expect(rec.session.markers).toHaveLength(2);
    expect(rec.session.markers[1].ctxTime).toBe(60);
    expect(rec.session.markers[1].mediaTime).toBeCloseTo(2.95);
  });

  it("keeps the camera's last piece, which comes after Stop", async () => {
    const { sink, rec, play } = make();
    play(1);
    const film = rec.startFilm("video/mp4");
    rec.film(film, new Blob(["abc"]));
    play(6);
    rec.stop(0);
    rec.film(film, new Blob(["de"]));
    rec.push(new Float32Array(10), 1000);
    const s = await rec.finish(9);
    expect(sink.pieces.filter((p) => p.stream === 1).map((p) => p.n)).toEqual([0, 1]);
    expect(s.bytes).toBe(7 * SR * 3 + 5);
    expect(s.videos[0].endMs).toBeGreaterThan(s.videos[0].startMs);
  });

  it("stops once, and says why, when the disk is full", async () => {
    const { sink, rec, play, onEnd } = make();
    play(PIECE_SEC + 1);
    await settle();
    sink.fail = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    play(PIECE_SEC * 3);
    await settle();
    play(PIECE_SEC);
    expect(onEnd.mock.calls).toEqual([["full"]]);
    // What was saved before still opens.
    expect(sink.session?.sampleCount).toBe(PIECE_SEC * SR);
    // Without the pieces that were lost, the session says what is really there.
    rec.stop(0);
    const s = await rec.finish(9);
    expect(s.sampleCount).toBe(PIECE_SEC * SR);
  });

  it("stops by itself when it was forgotten", async () => {
    const { rec, play, clock, onEnd, sink } = make();
    play(1);
    play(1, clock.ctx + MAX_SESSION_SEC);
    expect(onEnd.mock.calls).toEqual([["long"]]);
    rec.stop(0);
    const s = await rec.finish(9);
    expect(sink.sound.size).toBe(s.sampleCount * 3);
  });
});

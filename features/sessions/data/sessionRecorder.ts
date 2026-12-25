/**
 * Saves a session while it is played. Samples, song positions and pieces of film go
 * in; every few seconds what has come is written and let go. Pure, apart from the
 * store it writes to.
 */

import { addMarker, type TakeMarker } from "@/features/player/data/playAlong/takeRecorder";
import { pcm24 } from "@/features/player/data/playAlong/wav";
import { MAX_SESSION_SEC, PEAKS_PER_SEC, type ClockPair, type Session } from "./session";
import type { Piece, SessionSink } from "./sessionStore";

export const PIECE_SEC = 5;
/** Block times land on the sample grid only to within rounding. */
const JITTER_SAMPLES = 2;

/** Why it stopped by itself. */
export type SessionEnd = "full" | "failed" | "long";

export class SessionRecorder {
  readonly session: Session;
  private readonly piece: Float32Array;
  private filled = 0;
  private samples = 0;
  private started = false;
  private pieces = 0;
  private readonly filmPieces = new Map<number, number>();
  private queue: Promise<void> = Promise.resolve();
  /** No more sound is taken. */
  private over = false;
  /** Saving failed: nothing after it would fit in its place. */
  private broken = false;
  /** As it last reached the disk. */
  private saved: Session | null = null;

  constructor(
    private readonly sink: SessionSink,
    info: Pick<Session, "id" | "songId" | "songTitle" | "track" | "startedAt" | "sampleRate" | "latencySec" | "places">,
    /** Both clocks, read together. */
    private readonly now: () => ClockPair,
    private readonly onEnd: (why: SessionEnd) => void,
  ) {
    this.session = { ...info, sampleCount: 0, startCtx: 0, markers: [], marks: [], clocks: [], videos: [], bytes: 0, clips: [] };
    this.piece = new Float32Array(PIECE_SEC * info.sampleRate);
  }

  /** Seconds heard so far, what isn't saved yet included. */
  get sec(): number {
    return this.samples / this.session.sampleRate;
  }

  /** Input samples whose first one was heard at context time `time`. */
  push(samples: Float32Array, time: number): void {
    if (this.over) return;
    const { session } = this;
    if (!this.started) {
      this.started = true;
      session.startCtx = time;
    }
    const gap = Math.round((time - session.startCtx) * session.sampleRate) - this.samples;
    // Unplugged for a while, or the computer was busy: silence keeps what follows in its place.
    if (gap > JITTER_SAMPLES) for (let left = gap; left > 0 && !this.over; ) left -= this.fill(null, left);
    else if (gap < -JITTER_SAMPLES) return;
    for (let at = 0; at < samples.length && !this.over; ) at += this.fill(samples.subarray(at), samples.length - at);
    if (this.sec >= MAX_SESSION_SEC) this.end("long");
  }

  /** Adds up to `n` samples, or as much silence; returns how many fitted before a piece was full. */
  private fill(samples: Float32Array | null, n: number): number {
    const take = Math.min(n, this.piece.length - this.filled);
    if (samples) this.piece.set(samples.subarray(0, take), this.filled);
    else this.piece.fill(0, this.filled, this.filled + take);
    this.filled += take;
    this.samples += take;
    if (this.filled === this.piece.length) this.writeSound();
    return take;
  }

  private writeSound(): void {
    const { session } = this;
    if (!this.filled) return;
    const x = this.piece.subarray(0, this.filled);
    const per = session.sampleRate / PEAKS_PER_SEC;
    const peaks = new Float32Array(Math.ceil(x.length / per));
    for (let i = 0; i < x.length; i++) {
      const k = Math.floor(i / per);
      const v = Math.abs(x[i]);
      if (v > peaks[k]) peaks[k] = v;
    }
    this.filled = 0;
    session.sampleCount = this.samples;
    session.clocks.push(this.now());
    this.write({ id: session.id, stream: 0, n: this.pieces++, blob: new Blob([pcm24([x])]), peaks });
  }

  /** The song played, paused, jumped or changed speed; see `TakeRecorder.mark`. */
  position(marker: TakeMarker, refined = false): void {
    if (this.over) return;
    const { markers } = this.session;
    const last = markers[markers.length - 1];
    // Moving about while it is paused says nothing.
    if (!marker.running && last && !last.running) return;
    addMarker(markers, marker, refined);
  }

  /** "That was a good one." Returns when. */
  mark(): number {
    this.session.marks.push(this.sec);
    return this.sec;
  }

  /** The camera's next run began; its pieces go to `film` under the number this returns. */
  startFilm(mimeType: string): number {
    const { videos } = this.session;
    const stream = videos.length + 1;
    const { ms } = this.now();
    videos.push({ stream, mimeType, startMs: ms, endMs: ms });
    return stream;
  }

  film(stream: number, blob: Blob): void {
    // Its last piece comes after Stop.
    if (this.broken || !blob.size) return;
    const n = this.filmPieces.get(stream) ?? 0;
    this.filmPieces.set(stream, n + 1);
    const v = this.session.videos.find((x) => x.stream === stream);
    if (v) v.endMs = this.now().ms;
    this.write({ id: this.session.id, stream, n, blob });
  }

  private write(piece?: Piece): void {
    const { session } = this;
    if (piece) session.bytes += piece.blob.size;
    // As it is now: more will have come by the time it is this one's turn.
    const now = structuredClone(session);
    this.queue = this.queue.then(async () => {
      if (this.broken) return;
      try {
        await this.sink.save(now, piece);
        this.saved = now;
      } catch (err) {
        console.warn("[session] could not save", err);
        this.broken = true;
        this.end((err as { name?: string } | null)?.name === "QuotaExceededError" ? "full" : "failed");
      }
    });
  }

  private end(why: SessionEnd): void {
    this.over = true;
    this.onEnd(why);
  }

  /**
   * No more sound. Call `film` with what the camera still has, then `finish`.
   * `latencySec` as it is known by now.
   */
  stop(latencySec: number): void {
    this.session.latencySec = latencySec;
    this.over = true;
    if (!this.broken) this.writeSound();
  }

  /** Resolves when everything is on disk, with what is there. */
  async finish(endedAt: number): Promise<Session> {
    this.session.endedAt = endedAt;
    this.write();
    await this.queue;
    if (!this.broken) return this.session;
    const { latencySec } = this.session;
    const kept = { ...(this.saved ?? { ...this.session, sampleCount: 0 }), latencySec, endedAt };
    // Small enough to fit where the last piece didn't. If not, it is as after a crash.
    if (this.saved) await this.sink.save(kept).catch(() => undefined);
    return kept;
  }
}

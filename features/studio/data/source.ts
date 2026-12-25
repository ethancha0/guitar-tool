"use client";

/**
 * What the editor works on. A take made in the app has its bass in memory and the
 * song laid out under it. Any other file, which can be an hour of video, is read
 * from disk as it is needed and has only its own sound.
 */

import { getBackingAudio } from "@/features/player/data/audioStore";
import { renderCleanBass } from "@/features/player/data/playAlong/cleanBassRender";
import { boostFor } from "@/features/player/data/playAlong/folderVideo";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { recordingSec, type Recording } from "@/features/player/data/playAlong/recordings";
import { loadMedia, loadRecording } from "@/features/progress/data/useRecordingList";
import type { Edit, Span } from "./edit";
import { dbToGain, memoryLane, type Lane } from "./mix";
import { songOnTake } from "./songOnTake";

export interface Picture {
  blob: Blob;
  /** Where its first frame is in the recording, and its last. */
  startSec: number;
  endSec: number;
  /** As shown, turned the right way up. */
  width: number;
  height: number;
}

interface Shared {
  length: number;
  sampleRate: number;
  picture: Picture | null;
  /** What to start from: only the stretch that was filmed, when there is a video. */
  range: Span;
}
export interface TakeSource extends Shared {
  kind: "take";
  take: Recording;
  raw: AudioBuffer;
  /** Brings a quiet take up to where the player plays it. */
  boost: number;
  /** Null until it is made, or when it can't be. */
  clean: AudioBuffer | null;
  song: AudioBuffer | null;
}
export interface FileSource extends Shared {
  kind: "file";
  file: Blob;
  hasSound: boolean;
}
export type Source = TakeSource | FileSource;

function toBuffer(channels: readonly Float32Array[], sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: Math.max(1, channels[0].length), sampleRate });
  channels.forEach((x, c) => buffer.copyToChannel(x as Float32Array<ArrayBuffer>, c));
  return buffer;
}
const channelsOf = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

async function openFile(blob: Blob) {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  return { mb, input };
}

async function readPicture(blob: Blob, startSec: number): Promise<Picture | null> {
  const { input } = await openFile(blob);
  const track = await input.getPrimaryVideoTrack();
  if (!track) return null;
  return {
    blob,
    startSec: startSec + (await track.getFirstTimestamp()),
    endSec: startSec + (await track.computeDuration()),
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
  };
}

/** Null when the take or file is gone. Throws when it can't be read. */
export async function openSource(meta: RecordingMeta): Promise<Source | null> {
  if (meta.loose) {
    const file = await loadMedia(meta);
    return file && openMedia(file);
  }
  const take = await loadRecording(meta);
  if (!take) return null;
  const length = recordingSec(take);
  const picture = take.video
    ? await readPicture(take.video.blob, 0).then(
        // A take's picture is timed from its first frame, whatever the file's own clock says.
        (p) => p && { ...p, startSec: take.video!.startSec, endSec: take.video!.startSec + p.endSec - p.startSec },
        (err) => (console.warn("[editor] the take’s video can’t be read", err), null),
      )
    : null;
  const range = picture ? { from: Math.max(0, picture.startSec), to: Math.min(length, picture.endSec) } : { from: 0, to: length };
  const song = await loadSong(meta.songId, take).catch((err) => {
    console.warn("[editor] no song under this take", err);
    return null;
  });
  return {
    kind: "take",
    take,
    length,
    sampleRate: take.sampleRate,
    picture,
    range: range.to - range.from > 1 ? range : { from: 0, to: length },
    raw: toBuffer([take.samples], take.sampleRate),
    boost: boostFor(take.samples),
    clean: null,
    song,
  };
}

async function openMedia(file: Blob): Promise<FileSource> {
  const { input } = await openFile(file);
  const [picture, audio, length] = await Promise.all([
    readPicture(file, 0),
    input.getPrimaryAudioTrack(),
    input.computeDuration(),
  ]);
  const sampleRate = audio ? await audio.getSampleRate() : 48_000;
  return { kind: "file", file, length, sampleRate, picture, range: { from: 0, to: length }, hasSound: !!audio };
}

/** The song's own recording on the take's clock, or null when it isn't on this device. */
async function loadSong(songId: string, take: Recording): Promise<AudioBuffer | null> {
  const blob = await getBackingAudio(songId);
  if (!blob) return null;
  const decoded = await new OfflineAudioContext(1, 1, take.sampleRate).decodeAudioData(await blob.arrayBuffer());
  const laid = songOnTake(take, channelsOf(decoded), take.samples.length);
  return laid.length ? toBuffer(laid, take.sampleRate) : null;
}

export async function makeClean(source: TakeSource): Promise<AudioBuffer> {
  return toBuffer([await renderCleanBass(source.take)], source.sampleRate);
}

export type Listen = "mix" | "bass" | "song";

/** Gains of each sound as the edit has them, silent when switched off. */
export function gainsOf(source: Source, edit: Edit): { raw: number; clean: number; song: number } {
  const bass = edit.bassOn ? dbToGain(edit.bassDb) : 0;
  if (source.kind === "file") return { raw: bass, clean: 0, song: 0 };
  const clean = edit.clean && source.clean !== null;
  return {
    raw: clean ? 0 : bass * source.boost,
    clean: clean ? bass : 0,
    song: edit.songOn && source.song ? dbToGain(edit.songDb) : 0,
  };
}

/** Moving the bass later is the song coming earlier under it: bass and picture were filmed together. */
export const songShift = (edit: Edit, sampleRate: number) => Math.round((edit.nudgeMs / 1000) * sampleRate);

/** What goes into a saved file. */
export function lanesOf(source: Source, edit: Edit, which: Listen): Lane[] {
  const g = gainsOf(source, edit);
  if (source.kind === "file") return source.hasSound ? [fileLane(source, g.raw)] : [];
  const out: Lane[] = [];
  const bass = g.clean ? source.clean! : source.raw;
  // Saved on its own, a track that is switched off would be a silent file.
  const alone = which !== "mix";
  const bassGain = g.clean || g.raw || (alone ? dbToGain(edit.bassDb) * source.boost : 0);
  const songGain = g.song || (alone ? dbToGain(edit.songDb) : 0);
  if (which !== "song" && bassGain) out.push(memoryLane(channelsOf(bass), bassGain));
  if (which !== "bass" && source.song && songGain) {
    out.push(memoryLane(channelsOf(source.song), songGain, songShift(edit, source.sampleRate)));
  }
  return out;
}

/** Reads a file's sound in order, holding only what was just read. */
function fileLane(source: FileSource, gain: number): Lane {
  const sr = source.sampleRate;
  type Piece = { at: number; channels: Float32Array[] };
  let held: Piece[] = [];
  let feed: AsyncGenerator<{ buffer: AudioBuffer; timestamp: number }> | null = null;
  let next = -1;
  return {
    gain,
    read: async (from, to) => {
      // A cut jumps ahead: start again there instead of reading all that was cut.
      if (!feed || from < next - sr || from > next + sr * 2) {
        await feed?.return(undefined);
        const { mb, input } = await openFile(source.file);
        const track = await input.getPrimaryAudioTrack();
        feed = new mb.AudioBufferSink(track!).buffers(Math.max(0, from / sr - 0.1));
        held = [];
        next = from;
      }
      while (next < to) {
        const got = await feed.next();
        if (got.done) break;
        const { buffer, timestamp } = got.value;
        const at = Math.round(timestamp * sr);
        held.push({ at, channels: channelsOf(buffer).slice(0, 2) });
        next = at + buffer.length;
      }
      const wide = held.some((p) => p.channels.length > 1) ? 2 : 1;
      const out = Array.from({ length: wide }, () => new Float32Array(to - from));
      for (const p of held) {
        out.forEach((y, c) => {
          const x = p.channels[Math.min(c, p.channels.length - 1)];
          const a = Math.max(from, p.at);
          const b = Math.min(to, p.at + x.length);
          if (b > a) y.set(x.subarray(a - p.at, b - p.at), a - from);
        });
      }
      held = held.filter((p) => p.at + p.channels[0].length > to - sr / 10);
      return out;
    },
    close: () => {
      void feed?.return(undefined);
      feed = null;
      held = [];
    },
  };
}

// --- waves -----------------------------------------------------------------

/** Loudest sample in each 5 ms. */
export const PEAKS_PER_SEC = 200;

export function peaksOf(channels: readonly Float32Array[], sampleRate: number): Float32Array {
  const per = sampleRate / PEAKS_PER_SEC;
  const out = new Float32Array(Math.ceil(channels[0].length / per));
  for (const x of channels) {
    for (let k = 0; k < out.length; k++) {
      const to = Math.min(x.length, Math.floor((k + 1) * per));
      for (let i = Math.floor(k * per); i < to; i++) {
        const v = Math.abs(x[i]);
        if (v > out[k]) out[k] = v;
      }
    }
  }
  return out;
}

/** The wave of a long file, drawn as it is read. `out` fills up; `onMore` says it has. */
export async function readFilePeaks(source: FileSource, onMore: (out: Float32Array) => void, signal: AbortSignal): Promise<void> {
  const out = new Float32Array(Math.ceil(source.length * PEAKS_PER_SEC));
  const { mb, input } = await openFile(source.file);
  const track = await input.getPrimaryAudioTrack();
  if (!track) return;
  let told = performance.now();
  for await (const { buffer, timestamp } of new mb.AudioBufferSink(track).buffers()) {
    if (signal.aborted) return;
    const start = timestamp * PEAKS_PER_SEC;
    const step = PEAKS_PER_SEC / buffer.sampleRate;
    const x = buffer.getChannelData(0);
    for (let i = 0; i < x.length; i++) {
      const k = Math.floor(start + i * step);
      const v = Math.abs(x[i]);
      if (k >= 0 && k < out.length && v > out[k]) out[k] = v;
    }
    if (performance.now() - told > 250) {
      told = performance.now();
      onMore(out);
    }
  }
  onMore(out);
}

/** Small frames at these moments of the recording, as they come. */
export async function frames(
  picture: Picture,
  times: readonly number[],
  height: number,
  onFrame: (i: number, canvas: HTMLCanvasElement | OffscreenCanvas) => void,
  signal: AbortSignal,
): Promise<void> {
  const { mb, input } = await openFile(picture.blob);
  const track = await input.getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) return;
  const zero = picture.startSec - (await track.getFirstTimestamp());
  const sink = new mb.CanvasSink(track, { height });
  let i = 0;
  for await (const got of sink.canvasesAtTimestamps(times.map((t) => Math.max(picture.startSec, Math.min(picture.endSec - 0.05, t)) - zero))) {
    if (signal.aborted) return;
    if (got) onFrame(i, got.canvas);
    i += 1;
  }
}

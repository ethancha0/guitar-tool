"use client";

/**
 * Writes the finished files of an edit: a video, or 24-bit WAVs. Everything goes
 * out in pieces, so the length of a part isn't limited by memory.
 */

import { videoBits } from "@/features/player/data/playAlong/cameraQuality";
import { pcm24, wavHeader } from "@/features/player/data/playAlong/wav";
import { fadeAt, keptSpans, spansLength, type Edit, type EditPart } from "./edit";
import { mixPart, samplesOf, type Lane } from "./mix";
import { lanesOf, type Listen, type Picture, type Source } from "./source";

export type SaveAs = "video" | "mix" | "bass" | "tracks";
/** What the browser's file streams take: bytes and where they go. */
export type FileChunk = { type: "write"; data: Uint8Array<ArrayBuffer>; position: number };
export type FileOut = WritableStream<FileChunk>;

export interface SaveOptions {
  onProgress: (done: number) => void;
  signal: AbortSignal;
}
/** One file to write. */
export interface FileJob {
  /** After the part's name, such as " (bass)". */
  suffix: string;
  ext: "mp4" | "webm" | "wav";
  type: string;
  write: (out: FileOut, o: SaveOptions) => Promise<void>;
}

const AUDIO_BITS = 192_000;
const TALL = 9 / 16;
/** Phones and the apps on them expect at least this across. */
const TALL_WIDTH = 1080;

/** The part of the picture to keep, and the size to save it at. All even: video needs that. */
export function framing(p: Pick<Picture, "width" | "height">, edit: Pick<Edit, "tall" | "cropX">) {
  const even = (v: number) => Math.max(2, Math.floor(v / 2 + 1e-6) * 2);
  const cropped = edit.tall && p.width / p.height > TALL + 0.01;
  if (!cropped) return { cropped, x: 0, width: p.width, outWidth: even(p.width), outHeight: even(p.height) };
  const width = p.height * TALL;
  const scale = Math.max(1, TALL_WIDTH / width);
  return { cropped, x: (p.width - width) * edit.cropX, width, outWidth: even(width * scale), outHeight: even(p.height * scale) };
}

export function jobsFor(source: Source, edit: Edit, part: EditPart, as: SaveAs): FileJob[] {
  const wav = (suffix: string, which: Listen, channels: 1 | 2): FileJob => ({
    suffix,
    ext: "wav",
    type: "audio/wav",
    write: (out, o) => writeWav(source, edit, part, lanesOf(source, edit, which), channels, out, o),
  });
  switch (as) {
    case "video":
      return [{ suffix: "", ext: "mp4", type: "video/mp4", write: (out, o) => writeVideo(source, edit, part, out, o) }];
    case "mix":
      return [wav(source.kind === "file" ? "" : " (mix)", "mix", 2)];
    case "bass":
      return [wav(" (bass)", "bass", 1)];
    case "tracks":
      return [wav(" (bass)", "bass", 1), wav(" (song)", "song", 2)];
  }
}

const stopIf = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException("Cancelled.", "AbortError");
};

async function writeWav(
  source: Source,
  edit: Edit,
  part: EditPart,
  lanes: Lane[],
  channels: 1 | 2,
  out: FileOut,
  { onProgress, signal }: SaveOptions,
): Promise<void> {
  const sampleRate = source.sampleRate;
  const { length } = samplesOf(part, sampleRate);
  const file = out.getWriter();
  try {
    let position = 0;
    const put = async (data: Uint8Array<ArrayBuffer>) => {
      await file.write({ type: "write", data, position });
      position += data.length;
    };
    await put(wavHeader(channels, sampleRate, length));
    let done = 0;
    for await (const x of mixPart({ lanes, part, fades: edit, sampleRate, channels })) {
      stopIf(signal);
      await put(pcm24(x));
      done += x[0].length;
      onProgress(done / length);
    }
    if (position % 2) await put(new Uint8Array(1));
    await file.close();
  } catch (err) {
    await file.abort(err).catch(() => undefined);
    throw err;
  }
}

async function writeVideo(source: Source, edit: Edit, part: EditPart, out: FileOut, { onProgress, signal }: SaveOptions): Promise<void> {
  const { picture, sampleRate } = source;
  const cancel = async (err: unknown): Promise<never> => {
    await out.abort(err).catch(() => undefined);
    throw err;
  };
  if (!picture) return cancel(new Error("There is no picture to save."));
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(picture.blob), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const codec = await track?.getCodec();
  if (!track || !codec) return cancel(new Error("The picture can’t be read."));
  /** From the recording's time to the clip's own clock. */
  const zero = picture.startSec - (await track.getFirstTimestamp());

  const spans = keptSpans(part);
  const length = spansLength(spans);
  const frame = framing(picture, edit);
  const format = new mb.Mp4OutputFormat({ fastStart: false });
  const packets = new mb.EncodedPacketSink(track);

  // Copying the camera's picture loses nothing, but can only start at a whole frame.
  const start = spans[0].from - zero;
  const key = await packets.getKeyPacket(Math.max(start, await track.getFirstTimestamp()) + 0.002, { verifyKeyPackets: true });
  const copy =
    spans.length === 1 &&
    !frame.cropped &&
    !edit.fadeIn &&
    !edit.fadeOut &&
    format.getSupportedVideoCodecs().includes(codec) &&
    !!key &&
    key.timestamp >= start - 0.02;

  const lanes = lanesOf(source, edit, "mix");
  const audioCodec = lanes.length
    ? await mb.getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 2, sampleRate, bitrate: AUDIO_BITS })
    : null;
  if (lanes.length && !audioCodec) return cancel(new Error("This browser can’t make a video’s sound."));

  const output = new mb.Output({ format, target: new mb.StreamTarget(out as WritableStream, { chunked: true }) });
  const audio = audioCodec ? new mb.AudioSampleSource({ codec: audioCodec, bitrate: AUDIO_BITS }) : null;
  const sound = audio ? mixPart({ lanes, part, fades: edit, sampleRate, channels: 2 }) : null;
  let soundAt = 0;
  /** Keeps the sound just ahead of the picture, so little waits in memory. */
  const soundUpTo = async (sec: number) => {
    while (sound && audio && soundAt / sampleRate <= sec) {
      stopIf(signal);
      const got = await sound.next();
      if (got.done) {
        soundAt = Infinity;
        return;
      }
      const n = got.value[0].length;
      const data = new Float32Array(n * 2);
      data.set(got.value[0]);
      data.set(got.value[1], n);
      const sample = new mb.AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate, timestamp: soundAt / sampleRate });
      await audio.add(sample);
      sample.close();
      soundAt += n;
    }
  };

  try {
    if (copy) {
      const video = new mb.EncodedVideoPacketSource(codec);
      output.addVideoTrack(video, { rotation: await track.getRotation() });
      if (audio) output.addAudioTrack(audio);
      await output.start();
      const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
      let first = true;
      for await (const p of packets.packets(key)) {
        stopIf(signal);
        if (p.timestamp >= spans[0].to - zero) break;
        const at = Math.max(0, p.timestamp - start);
        await soundUpTo(at + 1);
        await video.add(p.clone({ timestamp: at }), first ? { decoderConfig } : undefined);
        first = false;
        onProgress(at / length);
      }
    } else {
      const { averagePacketRate: fps } = await track.computePacketStats(120);
      const size = { width: frame.outWidth, height: frame.outHeight };
      const bitrate = videoBits({ ...size, frameRate: fps });
      const to = await mb.getFirstEncodableVideoCodec(["avc", "hevc", "vp9"], { ...size, bitrate });
      if (!to) throw new Error("This browser can’t make this video.");
      const canvas = new OffscreenCanvas(size.width, size.height);
      const ctx = canvas.getContext("2d", { alpha: false })!;
      ctx.imageSmoothingQuality = "high";
      const video = new mb.CanvasSource(canvas, { codec: to, bitrate, keyFrameInterval: 2 });
      output.addVideoTrack(video);
      if (audio) output.addAudioTrack(audio);
      await output.start();

      const sink = new mb.VideoSampleSink(track);
      const scale = (await track.getDisplayHeight()) / picture.height;
      let base = 0;
      let last = -1;
      type Sample = NonNullable<Awaited<ReturnType<typeof sink.getSample>>>;
      const draw = async (s: Sample, at: number) => {
        stopIf(signal);
        // Two frames can't share a moment, as a cut could make them.
        if (at <= last + 0.001 && last >= 0) return;
        last = at;
        await soundUpTo(at + 1);
        s.draw(ctx, frame.x * scale, 0, frame.width * scale, picture.height * scale, 0, 0, size.width, size.height);
        const shade = 1 - fadeAt(at, length, edit);
        if (shade > 0) {
          ctx.fillStyle = `rgb(0 0 0 / ${shade})`;
          ctx.fillRect(0, 0, size.width, size.height);
        }
        await video.add(at, s.duration || 1 / fps);
        onProgress(at / length);
      };
      const firstFrame = await track.getFirstTimestamp();
      for (const span of spans) {
        const from = span.from - zero;
        // The frame on screen at the cut began before it.
        const on = await sink.getSample(Math.max(firstFrame, from));
        const onAt = on?.timestamp ?? -Infinity;
        if (on) {
          await draw(on, base);
          on.close();
        }
        for await (const s of sink.samples(Math.max(firstFrame, from), span.to - zero)) {
          try {
            if (s.timestamp > onAt) await draw(s, base + s.timestamp - from);
          } finally {
            s.close();
          }
        }
        base += span.to - span.from;
      }
      // Fading out over a frame that is only held needs it drawn again.
      if (edit.fadeOut) {
        const held = await sink.getSample(Math.max(firstFrame, spans[spans.length - 1].to - zero - 0.01));
        for (let at = last + 1 / fps; held && at < length; at += 1 / fps) await draw(held, at);
        held?.close();
      }
    }
    await soundUpTo(Infinity);
    await output.finalize();
  } catch (err) {
    await sound?.return(undefined);
    await output.cancel().catch(() => undefined);
    throw err;
  }
}

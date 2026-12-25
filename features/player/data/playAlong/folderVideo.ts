/**
 * The camera's clip has no sound of its own, so on disk it would play silent.
 * This writes it again with the bass in it. The picture is copied as it is, not
 * compressed a second time, and the clip's own clock is kept, so the app shows
 * the new file exactly as it showed the old one.
 *
 * `mediabunny` is large, so it is only loaded when a video is written.
 */

import type { RecordingVideo } from "./videoTake";

const AUDIO_BITS = 192_000;
const CHUNK_SEC = 0.5;
/** Bass straight from an interface is quiet: the same lift as playing it in the app. */
const TARGET_PEAK = 0.7;
const MAX_BOOST = 8;

/**
 * The part of a take to play under a clip that starts `startSec` into it: from
 * which sample, and how long after the clip's first frame.
 */
export function soundUnderClip(startSec: number, sampleRate: number): { fromSample: number; atSec: number } {
  if (startSec >= 0) return { fromSample: Math.round(startSec * sampleRate), atSec: 0 };
  return { fromSample: 0, atSec: -startSec };
}

export function boostFor(samples: Float32Array): number {
  let peak = 0;
  for (const v of samples) if (Math.abs(v) > peak) peak = Math.abs(v);
  return peak > 0 ? Math.min(MAX_BOOST, TARGET_PEAK / peak) : 1;
}

/** Streams the finished file into `out` and closes it. Returns its length. Throws if it can't. */
export async function writeClipWithSound(
  clip: RecordingVideo,
  sound: { samples: Float32Array; sampleRate: number },
  out: WritableStream,
): Promise<{ sec: number }> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(clip.blob), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const codec = await track?.getCodec();
  if (!track || !codec) throw new Error("The clip has no picture this can read.");
  const webm = clip.mimeType.startsWith("video/webm");
  // QuickTime plays AAC. Opus is for browsers that can't make it.
  const audioCodec = await mb.getFirstEncodableAudioCodec(webm ? ["opus"] : ["aac", "opus"], {
    numberOfChannels: 1,
    sampleRate: sound.sampleRate,
    bitrate: AUDIO_BITS,
  });
  if (!audioCodec) throw new Error("This browser can’t add sound to a video.");

  const output = new mb.Output({
    format: webm ? new mb.WebMOutputFormat() : new mb.Mp4OutputFormat({ fastStart: false }),
    target: new mb.StreamTarget(out, { chunked: true }),
  });
  const video = new mb.EncodedVideoPacketSource(codec);
  const audio = new mb.AudioSampleSource({ codec: audioCodec, bitrate: AUDIO_BITS });
  output.addVideoTrack(video, { rotation: await track.getRotation() });
  output.addAudioTrack(audio);
  await output.start();

  try {
    const { fromSample, atSec } = soundUnderClip(clip.startSec, sound.sampleRate);
    const gain = boostFor(sound.samples);
    const step = Math.round(CHUNK_SEC * sound.sampleRate);
    let next = fromSample;
    /** Keeps the sound just ahead of the picture, so little waits in memory. */
    const soundUpTo = async (sec: number) => {
      while (next < sound.samples.length && atSec + (next - fromSample) / sound.sampleRate <= sec) {
        const part = sound.samples.slice(next, next + step);
        for (let i = 0; i < part.length; i++) part[i] *= gain;
        const sample = new mb.AudioSample({
          data: part,
          format: "f32",
          numberOfChannels: 1,
          sampleRate: sound.sampleRate,
          timestamp: atSec + (next - fromSample) / sound.sampleRate,
        });
        await audio.add(sample);
        sample.close();
        next += step;
      }
    };
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
    let sec = 0;
    let first = true;
    for await (const packet of new mb.EncodedPacketSink(track).packets()) {
      await soundUpTo(packet.timestamp + 1);
      await video.add(packet, first ? { decoderConfig } : undefined);
      first = false;
      sec = Math.max(sec, packet.timestamp + packet.duration);
    }
    if (first) throw new Error("The clip is empty.");
    // The camera stops a second before the sound does; the last note rings out
    // over its last frame.
    await soundUpTo(Infinity);
    await output.finalize();
    return { sec };
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  }
}

/** Reads a written video back, to know it is all there before the original goes. */
export async function videoIsWhole(file: Blob, sec: number): Promise<boolean> {
  const mb = await import("mediabunny");
  try {
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    return !!track && Math.abs((await track.computeDuration()) - sec) < 0.5;
  } catch {
    return false;
  }
}

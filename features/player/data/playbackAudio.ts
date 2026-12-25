"use client";

/**
 * What the `<audio>` element is given to play a song's recording.
 *
 * An mp3 has no exact index. To jump, the browser guesses where a time is in the
 * file, plays from there, and still reports the time it was asked for: up to 1.1 s
 * out in a variable-bitrate file, by the same amount every time round a loop. The
 * tab then runs that far off the music. Decoded to a WAV, every jump lands within
 * a millisecond. m4a, webm, flac and wav are exact as they are.
 *
 * Only for playing. The stored file, uploads and the aligner keep the original.
 */

import { getAudioContext } from "./audioEngine";
import { wavHeader } from "./playAlong/wav";
import { decodeAudio } from "./waveform";

export interface PlaybackAudio {
  blob: Blob;
  /** The recording's exact length, when working it out was part of the job. */
  durationSec: number | null;
}

/**
 * Past this an mp3 is played as it is. Decoded, it takes about 10 MB a minute, and
 * a file this big is 10 minutes or more: too much to ask of a phone.
 */
const MAX_MP3_BYTES = 25_000_000;
/** Frames written at a time, so the copy is never in memory twice over. */
const CHUNK_FRAMES = 1 << 20;

/** Pure: an mp3 by its first bytes, whatever its name or type says. */
export function isMp3(head: Uint8Array): boolean {
  const id3 = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33;
  // A frame starts with 11 set bits. AAC's does too, but says "layer 0", not 3.
  const frame = head[0] === 0xff && (head[1] & 0xe6) === 0xe2;
  return id3 || frame;
}

/** Decoded audio as a 16-bit WAV, mono or stereo. */
export function wavBlob(pcm: AudioBuffer): Blob {
  const channels = Math.min(2, pcm.numberOfChannels);
  return samplesToWav(
    Array.from({ length: channels }, (_, c) => pcm.getChannelData(c)),
    pcm.sampleRate,
  );
}

export function samplesToWav(data: readonly Float32Array[], sampleRate: number): Blob {
  const channels = data.length;
  const { length } = data[0];
  const parts: BlobPart[] = [wavHeader(channels, sampleRate, length, 2)];
  for (let from = 0; from < length; from += CHUNK_FRAMES) {
    const frames = Math.min(CHUNK_FRAMES, length - from);
    // WAV is little-endian, and so is every machine a browser runs on.
    const chunk = new Int16Array(frames * channels);
    for (let c = 0; c < channels; c++) {
      const samples = data[c];
      for (let i = 0; i < frames; i++) {
        // Loud songs decode to a little over full scale. Full scale is as loud as
        // the original got, so cutting there takes off mp3 error, not music.
        const s = Math.max(-1, Math.min(1, samples[from + i]));
        chunk[i * channels + c] = Math.round(s * 32767);
      }
    }
    parts.push(new Blob([chunk]));
  }
  return new Blob(parts, { type: "audio/wav" });
}

/** The same bytes, in a blob whose URL always carries a type the browser will decode. */
export function withAudioType(recording: Blob): Blob {
  return recording.type.startsWith("audio/")
    ? recording
    : new Blob([recording], { type: "audio/mpeg" });
}

/** `recording` in a form that plays where the browser says it does. Never rejects. */
export async function toPlaybackAudio(recording: Blob): Promise<PlaybackAudio> {
  const typed = withAudioType(recording);
  try {
    const head = new Uint8Array(await typed.slice(0, 3).arrayBuffer());
    if (!isMp3(head) || typed.size > MAX_MP3_BYTES) return { blob: typed, durationSec: null };
    const pcm = await decodeAudio(typed, getAudioContext() ?? undefined);
    return { blob: wavBlob(pcm), durationSec: pcm.duration };
  } catch (err) {
    console.error("[playbackAudio] playing the mp3 as it is; jumps may be off", err);
    return { blob: typed, durationSec: null };
  }
}

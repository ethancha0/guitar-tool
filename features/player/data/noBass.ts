"use client";

/**
 * A song's recording without its bass, made on the user's own computer (scripts/mac-audio) and
 * loaded from there. It stays in this browser: nothing here or anywhere else uploads it.
 *
 * It is checked against the song's recording and kept lined up with it to the sample, and just
 * as long. So whatever plays the recording can play this instead, with the same sync.
 */

import { getAudioContext } from "./audioEngine";
import { deleteBackingAudio, getBackingAudio, putBackingAudio } from "./audioStore";
import { wavBlob } from "./playbackAudio";
import { matchTracks, shiftTrack } from "./trackOffset";
import { decodeAudio } from "./waveform";

export const NO_BASS_EVENT = "learn-bass:no-bass-changed";
const keyOf = (songId: string) => `${songId}:no-bass`;
const changed = () => window.dispatchEvent(new Event(NO_BASS_EVENT));

export const getNoBass = (songId: string): Promise<Blob | undefined> => getBackingAudio(keyOf(songId));

export async function deleteNoBass(songId: string): Promise<void> {
  await deleteBackingAudio(keyOf(songId));
  changed();
}

/** For a song that got a new id. */
export async function moveNoBass(from: string, to: string): Promise<void> {
  const blob = await getNoBass(from);
  if (!blob) return;
  await putBackingAudio(keyOf(to), blob);
  await deleteNoBass(from);
}

/** Something the user can act on, in words for them. */
export class NoBassError extends Error {}

/** Checks, lines up and keeps a no-bass file. Returns how far off it was. */
export async function importNoBass(songId: string, file: Blob): Promise<{ offsetMs: number }> {
  const recording = await getBackingAudio(songId);
  if (!recording) throw new NoBassError("This song’s recording isn’t on this device, so there is nothing to line the file up with.");
  const ctx = getAudioContext() ?? undefined;
  const original = await decodeAudio(recording, ctx);
  const other = await decodeAudio(file, ctx).catch(() => {
    throw new NoBassError("That file couldn’t be read as audio.");
  });
  const channels = (b: AudioBuffer) => Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c));
  const match = matchTracks(channels(original), channels(other), original.sampleRate);
  if (!match.ok) {
    throw new NoBassError(
      match.why === "speed"
        ? "That file runs at a slightly different speed than this song’s recording. Make it from the recording saved here."
        : "That file doesn’t match this song’s recording. Make it from the recording saved here.",
    );
  }
  const lined = new AudioBuffer({
    length: original.length,
    numberOfChannels: Math.min(2, other.numberOfChannels),
    sampleRate: original.sampleRate,
  });
  channels(other).forEach((x, c) =>
    lined.copyToChannel(shiftTrack(x, match.offsetFrames, original.length) as Float32Array<ArrayBuffer>, c),
  );
  try {
    await putBackingAudio(keyOf(songId), wavBlob(lined));
  } catch (err) {
    console.error("[noBass] could not keep the file", err);
    throw new NoBassError("There is no room left in this browser to keep the file.");
  }
  changed();
  return { offsetMs: (match.offsetFrames / original.sampleRate) * 1000 };
}

/** The song's recording as a WAV, for the script. A WAV starts where the app says it does. */
export async function recordingAsWav(songId: string): Promise<Blob> {
  const recording = await getBackingAudio(songId);
  if (!recording) throw new NoBassError("This song’s recording isn’t on this device.");
  return wavBlob(await decodeAudio(recording, getAudioContext() ?? undefined));
}

/** A session's sound, read from disk a stretch at a time. */

import { readPcm24 } from "@/features/player/data/playAlong/wav";

export async function readSound(sound: Blob, from: number, to: number): Promise<Float32Array> {
  const a = Math.max(0, from) * 3;
  const b = Math.min(sound.size, to * 3);
  if (b <= a) return new Float32Array(0);
  const bytes = new Uint8Array(await sound.slice(a, b).arrayBuffer());
  return readPcm24(bytes, Math.floor(bytes.length / 3));
}

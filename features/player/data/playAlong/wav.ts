/**
 * A WAV file. Pure. 16-bit samples make a mono 16-bit file (clicks and drills);
 * float ones, a channel each, make a 24-bit file (anything the player recorded).
 */
export function encodeWav(
  audio: Int16Array | readonly Float32Array[],
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const pcm16 = audio instanceof Int16Array ? audio : null;
  const floats = audio instanceof Int16Array ? [] : audio;
  const channels = pcm16 ? 1 : floats.length;
  const length = pcm16 ? pcm16.length : (floats[0]?.length ?? 0);
  const width = pcm16 ? 2 : 3;
  const frame = channels * width;
  const size = length * frame;
  // An odd-sized chunk is followed by a padding byte that its size leaves out.
  const bytes = new Uint8Array(44 + size + (size % 2));
  const view = new DataView(bytes.buffer);
  const text = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frame, true);
  view.setUint16(32, frame, true);
  view.setUint16(34, width * 8, true);
  text(36, "data");
  view.setUint32(40, size, true);
  if (pcm16) {
    for (let i = 0; i < length; i++) view.setInt16(44 + i * 2, pcm16[i], true);
    return bytes;
  }
  floats.forEach((x, c) => {
    for (let i = 0; i < length; i++) {
      const v = Math.round(Math.max(-1, Math.min(1, x[i])) * 0x7fffff);
      const o = 44 + i * frame + c * 3;
      bytes[o] = v & 0xff;
      bytes[o + 1] = (v >> 8) & 0xff;
      bytes[o + 2] = (v >> 16) & 0xff;
    }
  });
  return bytes;
}

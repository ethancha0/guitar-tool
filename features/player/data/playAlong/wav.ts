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
  const size = length * channels * width;
  // An odd-sized chunk is followed by a padding byte that its size leaves out.
  const bytes = new Uint8Array(44 + size + (size % 2));
  bytes.set(wavHeader(channels, sampleRate, length, width));
  if (pcm16) {
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < length; i++) view.setInt16(44 + i * 2, pcm16[i], true);
    return bytes;
  }
  bytes.set(pcm24(floats), 44);
  return bytes;
}

/** The first 44 bytes, for a file written in pieces. `width`: bytes a sample. */
export function wavHeader(channels: number, sampleRate: number, length: number, width: 2 | 3 = 3): Uint8Array<ArrayBuffer> {
  const frame = channels * width;
  const size = length * frame;
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  const text = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + size + (size % 2), true);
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
  return bytes;
}

/** 24-bit samples, channels side by side. */
export function pcm24(floats: readonly Float32Array[]): Uint8Array<ArrayBuffer> {
  const frame = floats.length * 3;
  const bytes = new Uint8Array((floats[0]?.length ?? 0) * frame);
  floats.forEach((x, c) => {
    for (let i = 0; i < x.length; i++) {
      const v = Math.round(Math.max(-1, Math.min(1, x[i])) * 0x7fffff);
      const o = i * frame + c * 3;
      bytes[o] = v & 0xff;
      bytes[o + 1] = (v >> 8) & 0xff;
      bytes[o + 2] = (v >> 16) & 0xff;
    }
  });
  return bytes;
}

/** `n` samples back as float, the first of every `frame` bytes. */
export function readPcm24(bytes: Uint8Array, n: number, frame = 3): Float32Array {
  const samples = new Float32Array(n);
  for (let i = 0, at = 0; i < n; i++, at += frame) {
    // The top byte carries the sign.
    samples[i] = (((bytes[at] << 8) | (bytes[at + 1] << 16) | (bytes[at + 2] << 24)) >> 8) / 0x7fffff;
  }
  return samples;
}

/**
 * The first channel of a 24-bit WAV, as `encodeWav` writes them, back as float.
 * Null for anything else. Other programs may add chunks, so it looks for "data".
 */
export function decodeWav24(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (id(0) !== "RIFF" || id(8) !== "WAVE") return null;
  let fmt: { channels: number; rate: number; frame: number } | null = null;
  for (let o = 12; o + 8 <= bytes.length; ) {
    const size = view.getUint32(o + 4, true);
    if (id(o) === "fmt ") {
      if (view.getUint16(o + 22, true) !== 24) return null;
      fmt = { channels: view.getUint16(o + 10, true), rate: view.getUint32(o + 12, true), frame: view.getUint16(o + 20, true) };
    } else if (id(o) === "data") {
      if (!fmt || !fmt.channels || !fmt.rate || fmt.frame < 3) return null;
      const n = Math.floor(Math.min(size, bytes.length - o - 8) / fmt.frame);
      return { samples: readPcm24(bytes.subarray(o + 8), n, fmt.frame), sampleRate: fmt.rate };
    }
    o += 8 + size + (size % 2);
  }
  return null;
}

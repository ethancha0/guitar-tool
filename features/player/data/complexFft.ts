/** A plain complex FFT. `playAlong/fft.ts` only gives loudness per frequency. */

/** Cosines and sines for the size used last. */
let table = { size: 0, cos: new Float32Array(0), sin: new Float32Array(0) };

function tableFor(size: number) {
  if (table.size !== size) {
    const cos = new Float32Array(size / 2);
    const sin = new Float32Array(size / 2);
    for (let k = 0; k < size / 2; k++) {
      cos[k] = Math.cos((-2 * Math.PI * k) / size);
      sin[k] = Math.sin((-2 * Math.PI * k) / size);
    }
    table = { size, cos, sin };
  }
  return table;
}

/** In place, size a power of two. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  const { cos, sin } = tableFor(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const r = re[i];
      re[i] = re[j];
      re[j] = r;
      const m = im[i];
      im[i] = im[j];
      im[j] = m;
    }
  }
  for (let half = 1; half < n; half *= 2) {
    const step = n / (2 * half);
    for (let from = 0; from < n; from += 2 * half) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step];
        const s = sin[k * step];
        const a = from + k;
        const b = a + half;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

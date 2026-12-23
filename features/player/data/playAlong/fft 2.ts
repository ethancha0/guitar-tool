/** Magnitude spectrum of a real frame, radix-2. Pure; reused buffers, so one instance per caller. */
export class RealFft {
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;
  private readonly window: Float32Array;
  readonly mags: Float32Array;

  constructor(readonly size: number) {
    if (size & (size - 1)) throw new Error("FFT size must be a power of two");
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.mags = new Float32Array(size / 2);
    this.cos = new Float32Array(size / 2);
    this.sin = new Float32Array(size / 2);
    this.window = new Float32Array(size);
    this.rev = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((2 * Math.PI * i) / size);
    }
  }

  /** Hann-windowed magnitudes (a full-scale sine reads about 1). The result is reused by the next call. */
  magnitudes(x: ArrayLike<number>): Float32Array {
    const { size, re, im, rev, window, cos, sin, mags } = this;
    for (let i = 0; i < size; i++) {
      re[rev[i]] = x[i] * window[i];
      im[i] = 0;
    }
    for (let half = 1; half < size; half <<= 1) {
      const stride = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * stride];
          const s = -sin[k * stride];
          const a = start + k;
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
    const norm = 4 / size;
    for (let i = 0; i < size / 2; i++) mags[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]) * norm;
    return mags;
  }
}

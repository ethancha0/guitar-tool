/**
 * Bar heights for drawing a take's waveform. Pure.
 *
 * Each bar is the loudest sample in its stretch, scaled so the take's loudest
 * bar is full height: a quiet DI take would otherwise draw as a flat line.
 */

/** Smallest height a bar is drawn at, so silence still shows the track. */
export const MIN_BAR = 0.04;

export function waveformPeaks(samples: Int16Array | Float32Array, bars: number): number[] {
  const n = Math.max(1, Math.floor(bars));
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const out = new Array<number>(n).fill(0);
  if (!samples.length) return out.map(() => MIN_BAR);
  const per = samples.length / n;
  let top = 0;
  for (let b = 0; b < n; b++) {
    const from = Math.floor(b * per);
    const to = Math.max(from + 1, Math.floor((b + 1) * per));
    let peak = 0;
    for (let i = from; i < to && i < samples.length; i++) {
      const v = Math.abs(samples[i] * scale);
      if (v > peak) peak = v;
    }
    out[b] = peak;
    if (peak > top) top = peak;
  }
  return out.map((p) => (top > 0 ? Math.max(MIN_BAR, p / top) : MIN_BAR));
}

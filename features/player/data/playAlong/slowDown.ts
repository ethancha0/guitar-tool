/**
 * The same sound, slower and at the same pitch, for listening back at half speed.
 * Short pieces are laid over each other further apart, each picked where its
 * wave lines up with the one before (WSOLA). Pure.
 */

const HOP_SEC = 0.03;
/** Either way. Longer than half a wave of a low B, so one always lines up. */
const SEARCH_SEC = 0.017;
/** Comparing every 12th sample is enough for bass at 48 kHz, and quick. */
const SKIP = 12;
const LAG_STEP = 8;

export function slowDown(samples: Float32Array, sampleRate: number, speed: number): Float32Array {
  if (speed === 1) return samples;
  const hop = Math.round(HOP_SEC * sampleRate);
  const search = Math.round(SEARCH_SEC * sampleRate);
  const out = new Float32Array(Math.round(samples.length / speed));
  const at = (i: number) => (i >= 0 && i < samples.length ? samples[i] : 0);
  /** How well the piece at `a` carries on from the one that would follow at `b`. */
  const match = (a: number, b: number) => {
    let dot = 0;
    let power = 1e-9;
    for (let i = 0; i < hop; i += SKIP) {
      const v = at(a + i);
      dot += v * at(b + i);
      power += v * v;
    }
    return dot / Math.sqrt(power);
  };
  const fade = Float32Array.from({ length: hop }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / hop));

  let from = 0;
  for (let i = 0; i < Math.min(hop, out.length); i++) out[i] = at(i);
  for (let k = 1; k * hop < out.length; k++) {
    /** Where the last piece would have gone on. */
    const next = from + hop;
    const wanted = Math.round(k * hop * speed);
    let best = wanted;
    let score = -Infinity;
    for (let lag = -search; lag <= search; lag += LAG_STEP) {
      const s = match(wanted + lag, next);
      if (s > score) {
        score = s;
        best = wanted + lag;
      }
    }
    const start = k * hop;
    for (let i = 0; i < hop && start + i < out.length; i++) {
      out[start + i] = at(next + i) * (1 - fade[i]) + at(best + i) * fade[i];
    }
    from = best;
  }
  return out;
}

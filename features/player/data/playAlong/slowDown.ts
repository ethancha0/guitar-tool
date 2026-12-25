/**
 * The same sound at another speed and the same pitch: a take at half speed, or the
 * song as slow as a take was played to.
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
  return changeSpeed([samples], sampleRate, speed)[0];
}

/** All channels are cut at the same places, or a stereo song would smear. */
export function changeSpeed(
  channels: readonly Float32Array[],
  sampleRate: number,
  speed: number,
  /** Shorter keeps drums tighter in time; the bass alone wants the full reach. */
  searchSec = SEARCH_SEC,
): Float32Array[] {
  if (speed === 1) return [...channels];
  const samples = channels.length === 1 ? channels[0] : channels[0].map((v, i) => (v + channels[1][i]) / 2);
  const hop = Math.round(HOP_SEC * sampleRate);
  const search = Math.round(searchSec * sampleRate);
  const length = Math.round(samples.length / speed);
  const outs = channels.map(() => new Float32Array(length));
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
  outs.forEach((out, c) => out.set(channels[c].subarray(0, Math.min(hop, length))));
  for (let k = 1; k * hop < length; k++) {
    /** Where the last piece would have gone on. */
    const next = from + hop;
    // A piece is loudest in its middle, so that is what has to be on time.
    const wanted = Math.round((k + 1) * hop * speed) - hop;
    let best = wanted;
    let score = -Infinity;
    // Outwards from where it should be, so silence and near ties stay in time.
    for (let far = 0; far <= search; far += LAG_STEP) {
      for (const lag of far ? [far, -far] : [0]) {
        const s = match(wanted + lag, next);
        if (s > score + 1e-9) {
          score = s;
          best = wanted + lag;
        }
      }
    }
    const start = k * hop;
    outs.forEach((out, c) => {
      const x = channels[c];
      for (let i = 0; i < hop && start + i < length; i++) {
        out[start + i] = (x[next + i] ?? 0) * (1 - fade[i]) + (x[best + i] ?? 0) * fade[i];
      }
    });
    from = best;
  }
  return outs;
}

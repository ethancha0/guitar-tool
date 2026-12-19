/**
 * Clean bass: renders a take once through the whole chain, for playback and for
 * saving. The raw take is never changed. See docs/recorder-plan.md, step 4.
 *
 * Order: gate, then high-pass, compressor and EQ in an `OfflineAudioContext`,
 * then level and limit. The gate comes first so the compressor never brings
 * the hum back up between notes.
 */

import { levelAndLimit, noiseGate, playingLevelDb, dbToGain } from "./cleanBass";
import type { TakeAudio } from "./takeRecorder";

/** Before the compressor, the playing is brought to about here, so its threshold means the same for every take. */
const INTO_COMPRESSOR_DB = -20;
/**
 * `DynamicsCompressorNode` delays its output by a fixed look-ahead (6 ms in
 * Chromium, Firefox and Safari) so it can react to peaks. Taken back out, so
 * the clean take lines up with the raw one and with the song.
 */
const COMPRESSOR_DELAY_SEC = 0.006;

export const CHAIN = {
  highPassHz: 30,
  compressor: { threshold: -24, ratio: 4, knee: 6, attack: 0.01, release: 0.15 },
  eq: [
    { type: "lowshelf", frequency: 90, gain: 2, Q: 0.7 },
    { type: "peaking", frequency: 350, gain: -3, Q: 1 },
    { type: "peaking", frequency: 2500, gain: 2, Q: 0.8 },
  ] as const,
};

export function takeToFloat(take: Pick<TakeAudio, "samples">): Float32Array {
  const out = new Float32Array(take.samples.length);
  for (let i = 0; i < out.length; i++) out[i] = take.samples[i] / 32768;
  return out;
}

/** The take with Clean bass on, as float samples at the take's rate. */
export async function renderCleanBass(take: TakeAudio): Promise<Float32Array> {
  const sr = take.sampleRate;
  const raw = takeToFloat(take);
  const gated = noiseGate(raw, sr);
  const level = playingLevelDb(gated, sr);
  if (level === null || gated.length === 0) return new Float32Array(raw.length);

  const delay = Math.round(COMPRESSOR_DELAY_SEC * sr);
  const ctx = new OfflineAudioContext(1, gated.length + delay, sr);
  const buffer = ctx.createBuffer(1, gated.length, sr);
  buffer.getChannelData(0).set(gated);
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const pre = ctx.createGain();
  pre.gain.value = dbToGain(Math.min(30, INTO_COMPRESSOR_DB - level));
  const highPass = new BiquadFilterNode(ctx, {
    type: "highpass",
    frequency: CHAIN.highPassHz,
    Q: Math.SQRT1_2,
  });
  const c = CHAIN.compressor;
  const comp = new DynamicsCompressorNode(ctx, {
    threshold: c.threshold,
    ratio: c.ratio,
    knee: c.knee,
    attack: c.attack,
    release: c.release,
  });
  const eq = CHAIN.eq.map(
    (b) => new BiquadFilterNode(ctx, { type: b.type, frequency: b.frequency, gain: b.gain, Q: b.Q }),
  );

  let node: AudioNode = source.connect(pre).connect(highPass).connect(comp);
  for (const band of eq) node = node.connect(band);
  node.connect(ctx.destination);
  source.start();
  const rendered = (await ctx.startRendering()).getChannelData(0);
  return levelAndLimit(rendered.subarray(delay, delay + gated.length), sr);
}

/** Float samples back to 16-bit, for a WAV. */
export function floatToPcm(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    out[i] = Math.round(Math.max(-1, Math.min(1, x[i])) * 32767);
  }
  return out;
}

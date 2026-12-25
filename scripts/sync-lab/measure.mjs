// Finds out from the sound alone what was heard when.
import { RATE } from "./soundcard.mjs";
import { along } from "./song.mjs";

const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** The left channel has the song and the app, the right one only the app. */
export function split(heard) {
  const frames = heard.length >> 1;
  const app = new Float32Array(frames);
  const song = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    app[i] = heard[2 * i + 1];
    song[i] = heard[2 * i] - app[i];
  }
  return { app, song: highPass(highPass(song)) };
}

/** Takes the rumble out from under the blips. */
function highPass(x) {
  const w = (2 * Math.PI * 3500) / RATE;
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const [b0, a1, a2] = [(1 + Math.cos(w)) / 2 / a0, (-2 * Math.cos(w)) / a0, (1 - alpha) / a0];
  const y = new Float32Array(x.length);
  for (let i = 2; i < x.length; i++) {
    y[i] = b0 * (x[i] - 2 * x[i - 1] + x[i - 2]) - a1 * y[i - 1] - a2 * y[i - 2];
  }
  return y;
}

/** When something starts to sound between two moments, after `quiet` seconds of nothing. */
export function starts(x, from, to, level, quiet) {
  const found = [];
  let last = -Infinity;
  for (let i = Math.max(0, Math.floor(from * RATE)); i < Math.min(x.length, to * RATE); i++) {
    if (Math.abs(x[i]) < level) continue;
    if (i - last > quiet * RATE) found.push(i / RATE);
    last = i;
  }
  return found;
}

/**
 * Which moment of the recording is heard at `t0`: where the blips fall on the song's own.
 * Looked for 1.6 s either side of `near`. A slowed song has some blips twice, a little
 * before and a little after their moment, so it is the average that counts.
 */
export function place(blips, notes, t0, rate, near) {
  const off = (from) =>
    blips.map((t) => {
      const at = from + (t - t0) * rate;
      let i = notes.findIndex((n) => n >= at);
      if (i < 0) i = notes.length;
      const [a, b] = [notes[i - 1] ?? -Infinity, notes[i] ?? Infinity];
      return at - a < b - at ? at - a : at - b;
    });
  let best = { miss: Infinity, from: near };
  for (let from = near - 1.6; from <= near + 1.6; from += 0.003) {
    // Every blip counts, but one that has no note to go with it no more than another.
    const miss = off(from).reduce((sum, d) => sum + Math.min(Math.abs(d), 0.04), 0);
    if (miss < best.miss) best = { miss, from };
  }
  const close = off(best.from).filter((d) => Math.abs(d) < 0.04);
  return best.from - close.reduce((a, b) => a + b, 0) / close.length;
}

/** How strong one pitch is in the 12 ms after `t`. */
function pitch(x, t, hz) {
  let [re, im] = [0, 0];
  for (let i = 0, k = Math.round(t * RATE); i < 0.012 * RATE; i++) {
    re += x[k + i] * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += x[k + i] * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return re * re + im * im;
}

/**
 * How late the metronome is, in milliseconds. The clicks on beat 1 are higher, and compared
 * with the nearest bar line first: that shows when it is out by more than half a beat.
 */
export function clicksOff(app, song, t0, rate, from, to) {
  const clicks = starts(app, from, to, 0.02, 0.09);
  const accents = clicks.filter((t) => pitch(app, t, 1600) > pitch(app, t, 1000));
  const heard = (t) => t0.at + (t - t0.t) * rate;
  const nearest = (at, places) => places.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a));
  const bars = accents.map((t) => heard(t) - nearest(heard(t), song.bars));
  const rough = bars.length ? median(bars) : 0;
  return clicks.map((t) => {
    const at = heard(t) - rough;
    return ((at - nearest(at, song.beats) + rough) / rate) * 1000;
  });
}

/** How long after the song's blips the synth's notes rise fastest, in milliseconds. */
export function attackOff(app, blips) {
  const step = 0.0005;
  const around = [];
  for (let d = -0.15; d < 0.2; d += step) around.push(d);
  // Its level around every note, and the middle of those: one note can fall into another.
  const level = around.map((d) => {
    const each = blips.map((t) => {
      let sum = 0;
      const from = Math.round((t + d - 0.0005) * RATE);
      for (let i = 0; i < 0.001 * RATE; i++) sum += app[from + i] ** 2;
      return Math.log(Math.sqrt(sum / (0.001 * RATE)) + 1e-4);
    });
    return each.reduce((a, b) => a + b, 0) / each.length;
  });
  const smooth = level.map((_, i) => {
    const near = level.slice(Math.max(0, i - 4), i + 5);
    return near.reduce((a, b) => a + b, 0) / near.length;
  });
  let best = 5;
  for (let i = 5; i < smooth.length - 5; i++) {
    if (smooth[i + 1] - smooth[i] > smooth[best + 1] - smooth[best]) best = i;
  }
  return around[best] * 1000;
}

/**
 * Where alphaTab has the cursor against where the browser says the recording is, in ms.
 * alphaTab counts the time it takes to play, so at half speed its seconds are half as long.
 */
export function cursorOff(samples, song, rate) {
  return samples.map(
    ([playedSec, audioSec]) =>
      ((along(song.points, playedSec * rate, "scoreTime", "audioTime") - audioSec) / rate) * 1000,
  );
}

export { median };

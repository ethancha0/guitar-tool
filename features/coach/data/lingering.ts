/**
 * Muting: which earlier notes are still sounding when they should have stopped?
 * Two places to listen, because they need different fixes:
 *
 *  - under a new note: every string played in the last few seconds is checked,
 *    not only the note before, by looking for its overtones where the new note
 *    has none of its own;
 *  - in a written rest: the sound should fall away once the note's time is up.
 *
 * Pure. Anything that can't be told apart (two low notes a fret apart, a note an
 * octave above) is left out rather than guessed. Tuned and scored on real notes
 * left ringing at known levels: `scripts/bass-model/ring_make.py`, results in
 * docs/ai-coach.md.
 */

export const LINGER = {
  /** How far back a string can still be ringing from, seconds. */
  memorySec: 4,
  /** Listen this long after the pluck, once its click is over. */
  settleSec: 0.09,
  windowSec: 0.25,
  minWindowSec: 0.1,
  overtones: 6,
  /** An overtone counts this far under the new note's loudest one... */
  levelDb: -30,
  /** ...this far above the sound just beside it... */
  peakDb: 9,
  /** ...and no more than this much louder than before the pluck. */
  riseDb: 3,
  /** Rests shorter than this aren't judged. */
  minRestSec: 0.3,
  /** Time to stop a note after its written end. */
  stopSec: 0.12,
  /** Still this close to its own level in the rest: it wasn't stopped. */
  restDb: -16,
  /** A habit: this many times in a take, and this share of its notes. */
  habitNotes: 2,
  habitShare: 0.1,
} as const;

export interface LingerNote {
  id: number;
  startSec: number;
  midi: number | null;
  string: number | null;
  /** Written length, seconds; null when nothing is written (free play). */
  lengthSec: number | null;
}

export interface Lingering {
  /** The note that should have stopped. */
  id: number;
  midi: number;
  string: number | null;
  /** The note it rings under, or null for a rest. */
  under: number | null;
  /** In a rest: the last note before it. */
  after?: number;
  /** Against the new note, or in a rest against its own level before it, dB. */
  db: number;
}

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** Bass overtones we need sit under ~1.5 kHz, so a slower copy is plenty. */
function slower(x: Float32Array, sr: number): { x: Float32Array; sr: number } {
  const k = Math.max(1, Math.floor(sr / 6000));
  if (k === 1) return { x, sr };
  const out = new Float32Array(Math.floor(x.length / k) - 1);
  // A triangle over two steps: enough to keep the top out.
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let j = 0; j < 2 * k; j++) s += x[i * k + j] * (j < k ? j + 0.5 : 2 * k - j - 0.5);
    out[i] = s / (k * k);
  }
  return { x: out, sr: sr / k };
}

/** Power of one frequency over a Hann-windowed stretch. */
function power(x: Float32Array, sr: number, from: number, len: number, f: number): number {
  const a = Math.round(from * sr);
  const n = Math.round(len * sr);
  if (a < 0 || a + n > x.length) return 0;
  const cr = Math.cos((2 * Math.PI * f) / sr);
  const ci = Math.sin((2 * Math.PI * f) / sr);
  const wr = Math.cos((2 * Math.PI) / n);
  const wi = Math.sin((2 * Math.PI) / n);
  let [pr, pi, hr, hi, re, im] = [1, 0, 1, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const v = x[a + i] * (0.5 - 0.5 * hr);
    re += v * pr;
    im += v * pi;
    [pr, pi] = [pr * cr - pi * ci, pr * ci + pi * cr];
    [hr, hi] = [hr * wr - hi * wi, hr * wi + hi * wr];
  }
  return ((re * re + im * im) * 8) / (n * n);
}

const db = (p: number) => 10 * Math.log10(p + 1e-14);

/** Real strings sit a little off the exact pitch. */
const TUNE = [0.994, 0.997, 1, 1.003, 1.006];

export function findLingering(samples: Float32Array, rate: number, notes: readonly LingerNote[]): Lingering[] {
  const { x, sr } = slower(samples, rate);
  const total = x.length / sr;
  const order = [...notes].sort((a, b) => a.startSec - b.startSec);
  const out: Lingering[] = [];
  const near = (from: number, len: number, f: number) => Math.max(...TUNE.map((t) => power(x, sr, from, len, f * t)));

  order.forEach((n, i) => {
    const next = order[i + 1]?.startSec ?? total;

    // The rest after it.
    if (n.lengthSec !== null && n.midi !== null && i + 1 < order.length) {
      const end = n.startSec + n.lengthSec;
      if (next - end >= LINGER.minRestSec) {
        const level = (a: number, b: number) => {
          let e = 0;
          const [p, q] = [Math.max(0, Math.round(a * sr)), Math.min(x.length, Math.round(b * sr))];
          for (let k = p; k < q; k++) e += x[k] * x[k];
          return e / Math.max(1, q - p);
        };
        const was = level(Math.max(n.startSec, end - 0.12), end - 0.02);
        const left = db(level(end + LINGER.stopSec, Math.min(next - 0.02, end + 0.4))) - db(was);
        if (was > 1e-7 && left > LINGER.restDb) {
          // Whichever recent string is loudest now: it may not be the last one played.
          const from = end + LINGER.stopSec;
          const len = Math.min(LINGER.windowSec, next - 0.02 - from);
          let who = { o: n, p: -1 };
          const strings = new Set<number | null>();
          for (let j = i; j >= 0 && n.startSec - order[j].startSec < LINGER.memorySec; j--) {
            const o = order[j];
            if (o.midi === null || (o.string !== null && strings.has(o.string))) continue;
            strings.add(o.string);
            const p = [1, 2, 3].reduce((sum, h) => sum + near(from, len, hz(o.midi!) * h), 0);
            // Shared overtones go to the newer note unless the older one is clearly louder.
            if (p > who.p * (who.p < 0 ? 1 : 1.6)) who = { o, p };
          }
          out.push({ id: who.o.id, midi: who.o.midi!, string: who.o.string, under: null, after: n.id, db: Math.round(left) });
        }
      }
    }

    // Under it.
    if (n.midi === null) return;
    const from = n.startSec + LINGER.settleSec;
    const len = Math.min(LINGER.windowSec, next - from, total - from);
    const before = n.startSec - 0.02 - len;
    if (len < LINGER.minWindowSec || before < 0) return;
    const f0 = hz(n.midi);
    const apart = 2.6 / len;
    const loud = db(Math.max(...[1, 2, 3, 4].map((h) => near(from, len, f0 * h))));
    const seen = new Set<string>([`s${n.string}`]);
    const found: Array<Lingering & { f: number }> = [];
    for (let j = i - 1; j >= 0 && n.startSec - order[j].startSec < LINGER.memorySec; j--) {
      const o = order[j];
      if (o.midi === null || o.midi === n.midi) continue;
      // A string can't ring past its own next note.
      const key = o.string === null ? `m${o.midi}` : `s${o.string}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Written to last into this one (a chord, notes let ring): that's right, not lingering.
      if (o.lengthSec !== null && o.startSec + o.lengthSec > n.startSec + 0.06) continue;
      const f = hz(o.midi);
      const heard: Array<{ f: number; db: number }> = [];
      let usable = 0;
      for (let h = 1; h <= LINGER.overtones; h++) {
        const fh = f * h;
        const own = Math.max(1, Math.round(fh / f0)) * f0;
        if (Math.abs(fh - own) < apart) continue;
        usable++;
        const now = db(near(from, len, fh));
        const beside = db(Math.max(...[-1, 1].map((s) => {
          const g = fh + s * apart;
          // Beside it can be the new note itself; that says nothing about a peak here.
          return Math.abs(g - Math.max(1, Math.round(g / f0)) * f0) < apart * 0.8 ? 0 : power(x, sr, from, len, g);
        })));
        if (now - loud < LINGER.levelDb || now - beside < LINGER.peakDb) continue;
        if (now > db(near(before, len, fh)) + LINGER.riseDb) continue;
        heard.push({ f: fh, db: now - loud });
      }
      // One lucky overtone isn't a ringing string, unless it's all there is to go on.
      if (heard.length < Math.min(2, usable)) continue;
      if (!heard.length) continue;
      heard.sort((a, b) => b.db - a.db);
      found.push({ id: o.id, midi: o.midi, string: o.string, under: n.id, db: Math.round(heard[0].db), f });
    }
    // Two old notes can share overtones: keep the louder, drop one that is only its echo.
    found.sort((a, b) => b.db - a.db);
    const kept: typeof found = [];
    for (const c of found) {
      const echo = kept.some((k) => {
        const r = Math.max(c.f, k.f) / Math.min(c.f, k.f);
        return Math.abs(r - Math.round(r)) < 0.02;
      });
      if (!echo) kept.push(c);
    }
    out.push(...kept.map((k) => ({ id: k.id, midi: k.midi, string: k.string, under: k.under, db: k.db })));
  });
  return out;
}

/** What the coach needs to say something useful about it. */
export interface Muting {
  /** Notes with an older one still sounding under them. */
  underNotes: number;
  /** Rests that weren't silent. */
  intoRests: number;
  /** The string that does it most. */
  worst: { string: number; times: number; open: boolean } | null;
}

/** Null unless it happens often enough to be a habit rather than one slip. */
export function mutingOf(list: readonly Lingering[], notes: number, openMidi: (string: number) => number): Muting | null {
  const at = new Set(list.map((l) => (l.under !== null ? `n${l.under}` : `r${l.after}`)));
  if (at.size < LINGER.habitNotes || at.size < notes * LINGER.habitShare) return null;
  const by = new Map<number, { times: number; open: number }>();
  for (const l of list) {
    if (l.string === null) continue;
    const b = by.get(l.string) ?? { times: 0, open: 0 };
    b.times++;
    if (l.midi === openMidi(l.string)) b.open++;
    by.set(l.string, b);
  }
  const top = [...by].sort((a, b) => b[1].times - a[1].times)[0];
  return {
    underNotes: new Set(list.flatMap((l) => (l.under !== null ? [l.under] : []))).size,
    intoRests: list.filter((l) => l.under === null).length,
    worst: top ? { string: top[0], times: top[1].times, open: top[1].open * 2 >= top[1].times } : null,
  };
}

import { describe, expect, it } from "vitest";
import { PluckDetector, freqToMidi, midiToFreq, yinPitch, type PluckEvent } from "./pluckDetector";

const SR = 48000;

/** Deterministic noise so tests are repeatable. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

interface Pluck {
  at: number;
  midi: number;
  len?: number;
  harmonics?: number[];
  amp?: number;
  /** A second pitch to move to mid-note, without a new attack (legato). */
  legatoTo?: { at: number; midi: number };
}

function render(plucks: Pluck[], seconds: number, noise = 0.0015): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  const r = rng(7);
  for (let i = 0; i < out.length; i++) out[i] = r() * noise;
  for (const p of plucks) {
    const harm = p.harmonics ?? [1, 0.7, 0.5, 0.3, 0.2, 0.1];
    const amp = p.amp ?? 0.4;
    const start = Math.round(p.at * SR);
    const len = Math.round((p.len ?? 0.5) * SR);
    let phase = harm.map(() => 0);
    for (let n = 0; n < len && start + n < out.length; n++) {
      const t = n / SR;
      const midi = p.legatoTo && t >= p.legatoTo.at - p.at ? p.legatoTo.midi : p.midi;
      const f = midiToFreq(midi);
      const attack = Math.min(1, t / 0.003);
      // A damped string takes a few ms to stop; chopping it mid-wave would add a click.
      const release = Math.min(1, (len - n) / (0.01 * SR));
      const env = attack * release * Math.exp(-t * (p.legatoTo ? 1.5 : 4));
      let v = 0;
      phase = phase.map((ph, k) => ph + (2 * Math.PI * f * (k + 1)) / SR);
      for (let k = 0; k < harm.length; k++) v += harm[k] * Math.sin(phase[k]);
      out[start + n] += amp * env * v * (p.legatoTo && t >= p.legatoTo.at - p.at ? 1 : 1);
    }
  }
  return out;
}

function run(samples: Float32Array, minFreq = 30): PluckEvent[] {
  const det = new PluckDetector({ sampleRate: SR, minFreq });
  const events: PluckEvent[] = [];
  for (let i = 0; i < samples.length; i += 128) {
    events.push(...det.process(samples.subarray(i, i + 128), i / SR));
  }
  return events;
}

describe("freq helpers", () => {
  it("maps frequency to the nearest note and cents", () => {
    expect(freqToMidi(440)).toEqual({ midi: 69, cents: 0 });
    const sharp = freqToMidi(440 * Math.pow(2, 20 / 1200));
    expect(sharp.midi).toBe(69);
    expect(sharp.cents).toBe(20);
    expect(midiToFreq(28)).toBeCloseTo(41.2, 1);
  });
});

describe("yinPitch", () => {
  it("finds a sine's period", () => {
    const sr = 12000;
    const x = new Float32Array(1500);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * 82.41 * i) / sr);
    const p = yinPitch(x, sr, 30, 500);
    expect(p).not.toBeNull();
    expect(p!.freq).toBeCloseTo(82.41, 0);
  });

  it("returns null for noise", () => {
    const r = rng(3);
    const x = new Float32Array(1500);
    for (let i = 0; i < x.length; i++) x[i] = r();
    expect(yinPitch(x, 12000, 30, 500)).toBeNull();
  });
});

describe("PluckDetector", () => {
  it.each([
    ["low B", 23],
    ["low E", 28],
    ["A", 33],
    ["D", 38],
    ["G", 43],
    ["high C", 48],
    ["high G", 55],
  ])("names a %s pluck and times its onset", (_n, midi) => {
    const events = run(render([{ at: 0.2, midi }], 1.0));
    expect(events).toHaveLength(1);
    expect(events[0].midi).toBe(midi);
    expect(Math.abs(events[0].time - 0.2)).toBeLessThan(0.01);
    expect(Math.abs(events[0].cents)).toBeLessThanOrEqual(12);
    expect(events[0].kind).toBe("pluck");
  });

  it("reports cents off pitch", () => {
    const detuned = 28 + 0.3;
    const samples = render([{ at: 0.2, midi: detuned }], 1.0);
    const events = run(samples);
    expect(events[0].midi).toBe(28);
    expect(events[0].cents).toBeGreaterThanOrEqual(20);
    expect(events[0].cents).toBeLessThanOrEqual(40);
  });

  it("finds each of a run of eighth notes", () => {
    const seq = [28, 28, 33, 38, 33, 31];
    const plucks = seq.map((midi, i) => ({ at: 0.2 + i * 0.25, midi, len: 0.3 }));
    const events = run(render(plucks, 2.2));
    expect(events.map((e) => e.midi)).toEqual(seq);
    events.forEach((e, i) => expect(Math.abs(e.time - plucks[i].at)).toBeLessThan(0.02));
  });

  it("separates fast repeats of the same note", () => {
    const plucks = [0.2, 0.34, 0.48, 0.62].map((at) => ({ at, midi: 31, len: 0.25 }));
    const events = run(render(plucks, 1.4));
    expect(events).toHaveLength(4);
  });

  it.each([0.5, 0.25])("keeps hearing notes that ring into each other, %s s apart", (gap) => {
    // 30 ms of damping between notes: no real silence for a whole phrase.
    const plucks = Array.from({ length: 30 }, (_, i) => ({
      at: 0.5 + i * gap,
      midi: 28,
      len: gap - 0.03,
    }));
    const events = run(render(plucks, 1 + 30 * gap));
    expect(events).toHaveLength(plucks.length);
    events.forEach((e, i) => expect(Math.abs(e.time - plucks[i].at)).toBeLessThan(0.02));
  });

  it("is not fooled by a strong second harmonic", () => {
    const events = run(render([{ at: 0.2, midi: 28, harmonics: [0.35, 1, 0.6, 0.3] }], 1));
    expect(events).toHaveLength(1);
    expect(events[0].midi).toBe(28);
  });

  it("hears a hammer-on as a pitch change", () => {
    const events = run(
      render([{ at: 0.2, midi: 28, len: 0.8, legatoTo: { at: 0.6, midi: 30 } }], 1.3),
    );
    expect(events.map((e) => [e.midi, e.kind])).toEqual([
      [28, "pluck"],
      [30, "change"],
    ]);
    expect(Math.abs(events[1].time - 0.6)).toBeLessThan(0.08);
  });

  it("stays silent on silence and on noise", () => {
    expect(run(render([], 1.5))).toHaveLength(0);
    expect(run(render([], 1.5, 0.01))).toHaveLength(0);
  });

  it("ignores very quiet signals below the gate", () => {
    expect(run(render([{ at: 0.2, midi: 28, amp: 0.002 }], 1))).toHaveLength(0);
  });

  it("exposes a live reading while a note rings", () => {
    const det = new PluckDetector({ sampleRate: SR });
    const s = render([{ at: 0.1, midi: 33, len: 0.8 }], 0.55);
    for (let i = 0; i < s.length; i += 128) det.process(s.subarray(i, i + 128), i / SR);
    expect(det.reading?.midi).toBe(33);
  });
});

describe("PluckDetector callbacks", () => {
  function listen(samples: Float32Array, minFreq = 30) {
    const onsets: number[] = [];
    const unclear: number[] = [];
    const det = new PluckDetector({
      sampleRate: SR,
      minFreq,
      onOnset: (t) => onsets.push(t),
      onUnclear: (t) => unclear.push(t),
    });
    const events: PluckEvent[] = [];
    for (let i = 0; i < samples.length; i += 128) {
      events.push(...det.process(samples.subarray(i, i + 128), i / SR));
    }
    return { onsets, unclear, events };
  }

  it("reports each attack at once, with the same time as its named pluck", () => {
    const seq = [28, 33, 38];
    const { onsets, unclear, events } = listen(
      render(seq.map((midi, i) => ({ at: 0.2 + i * 0.3, midi, len: 0.3 })), 1.4),
    );
    expect(onsets).toHaveLength(3);
    expect(unclear).toHaveLength(0);
    expect(events.map((e) => e.time)).toEqual(onsets);
  });

  it("reports closely spaced, overlapping picked attacks", () => {
    // 50 ms spacing is faster than the former 60 ms refractory period. The
    // notes deliberately ring into one another, as they do in a real run. Add
    // a brief pick transient: a real re-picked string has this broadband
    // attack, unlike an ideal sum of sustained sine waves.
    const at = [0.2, 0.25, 0.3, 0.35];
    const samples = render(at.map((time) => ({ at: time, midi: 31, len: 0.35 })), 1);
    for (const time of at) {
      const start = Math.round(time * SR);
      for (let i = 0; i < SR * 0.004; i++) {
        samples[start + i] += (i % 2 ? 0.18 : -0.18) * Math.exp(-i / 30);
      }
    }
    const { onsets } = listen(samples);
    expect(onsets).toHaveLength(at.length);
    onsets.forEach((time, i) => expect(Math.abs(time - at[i])).toBeLessThan(0.02));
  });

  it("hands a pluck it cannot name to onUnclear instead of dropping it", () => {
    // A low E with the search floor above it: heard, but never named.
    const { onsets, unclear, events } = listen(render([{ at: 0.2, midi: 28 }], 1), 60);
    expect(events).toHaveLength(0);
    expect(onsets).toHaveLength(1);
    expect(unclear).toEqual(onsets);
  });

  it("stays quiet on silence", () => {
    const { onsets, unclear } = listen(render([], 1.5));
    expect(onsets).toHaveLength(0);
    expect(unclear).toHaveLength(0);
  });
});


// Runs recordings of a real bass through the coach's own code (the note detector, then
// `analyzeTake`) and says what it heard, what it flagged and what the coach would say.
// Usage and the labels file: README.md.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [repo, dir] = process.argv.slice(2);
const im = (p) => import(pathToFileURL(`${repo}/${p}`).href);
const { PluckDetector } = await im("features/player/data/playAlong/pluckDetector.ts");
const S = await im("features/coach/data/soundDescriptors.ts");
const { findBuzz } = await im("features/coach/data/fretBuzz.ts");
const { analyzeTake } = await im("features/coach/data/analyzeTake.ts");
const { localVerdict } = await im("features/coach/data/takeSummary.ts");
const { openMidi } = await im("features/coach/data/exercise.ts");

const SR = 48000;
/** A real pluck, not a finger landing or a string let go: within this of the clip's loudest. */
const REAL_DB = 10;
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const name = (m) => (m === null ? "?" : NAMES[m % 12] + (Math.floor(m / 12) - 1));
const FAULTS = ["buzz", "dead", "ringing", "weak", "clank"];

/** "E0-12 A0,3,5" -> the notes in order. */
function parsePlay(play) {
  return play.trim().split(/\s+/).flatMap((part) => {
    const string = "EADG".indexOf(part[0].toUpperCase()) + 1;
    if (!string) throw new Error(`"${part}": start with E, A, D or G`);
    return part.slice(1).split(",").flatMap((x) => {
      const [a, b = a] = x.split("-").map(Number);
      const step = b < a ? -1 : 1;
      return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => ({ string, fret: a + i * step, midi: openMidi(string) + a + i * step }));
    });
  });
}

function read(file) {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { maxBuffer: 2 ** 30 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}

function detect(x) {
  const ev = [];
  const det = new PluckDetector({ sampleRate: SR, minFreq: 30, onUnclear: (t) => ev.push({ time: t, midi: null, cents: 0, kind: "pluck" }) });
  for (let k = 0; k < x.length; k += 128) ev.push(...det.process(x.subarray(k, k + 128), k / SR));
  return ev.sort((a, b) => a.time - b.time);
}

/** Lines the heard notes up with the ones played, by pitch and order: nobody has to write down times. */
function align(want, ev, peak) {
  const extra = (e) => 0.5 + Math.max(0, (e.attackDb - peak + 20) / 20) * (e.kind === "change" ? 0.3 : 1);
  const swap = (w, e) => (e.midi === w.midi ? 0 : e.settles === w.midi ? 0.1 : e.midi === null ? 1 : (e.midi - w.midi) % 12 === 0 ? 0.8 : 2.2) + (e.kind === "change" ? 0.7 : 0);
  const n = want.length, m = ev.length;
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) cost[i][0] = i * 2;
  for (let j = 1; j <= m; j++) cost[0][j] = cost[0][j - 1] + extra(ev[j - 1]);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) cost[i][j] = Math.min(cost[i - 1][j - 1] + swap(want[i - 1], ev[j - 1]), cost[i - 1][j] + 2, cost[i][j - 1] + extra(ev[j - 1]));
  const got = Array(n).fill(null);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    if (cost[i][j] === cost[i - 1][j - 1] + swap(want[i - 1], ev[j - 1])) got[--i] = ev[--j];
    else if (cost[i][j] === cost[i - 1][j] + 2) i--;
    else j--;
  }
  return got;
}

const labels = existsSync(join(dir, "clips.json")) ? JSON.parse(readFileSync(join(dir, "clips.json"), "utf8")) : {};
const files = readdirSync(dir).filter((f) => /\.(wav|mp4|mov|m4a|mp3|webm|aif+|flac)$/i.test(f)).sort();
if (!files.length) throw new Error(`No recordings in ${dir}`);

const clips = files.map((file) => {
  const l = labels[file] ?? {};
  const whole = read(join(dir, file));
  const from = l.from ?? 0;
  const x = whole.subarray(Math.round(from * SR), l.to ? Math.round(l.to * SR) : undefined);
  const heard = detect(x);
  const stats = S.measureNotes(x, SR, heard.map((e, id) => ({ id, startSec: e.time, nextSec: heard[id + 1]?.time ?? null, midi: e.midi, string: null })));
  const ev = heard.map((e, id) => ({ ...e, id, attackDb: stats[id].attackDb, stats: stats[id] }));
  // Buzzing notes start a fret too high; what they settle on was played.
  const settles = new Map(findBuzz(x, SR, ev.map((e) => ({ ...e, timeMs: e.time * 1000 })), new Map(ev.map((e) => [e.id, e.time])), []).map((b) => [b.id, b.midi]));
  for (const e of ev) e.settles = settles.get(e.id) ?? null;
  const peak = Math.max(-140, ...ev.map((e) => e.attackDb));
  const want = l.play ? parsePlay(l.play) : null;
  const expect = l.expect ?? FAULTS.filter((f) => new RegExp(f, "i").test(file));
  return { file, from, x, ev, peak, want, expect, reference: l.reference ?? false, got: want && align(want, ev, peak) };
});

// The clean notes, once the way the app takes them (open strings only) and once from every fret.
const ref = { open: {}, every: {} };
for (const c of clips.filter((q) => q.reference && q.want)) {
  for (const string of [1, 2, 3, 4]) {
    const on = c.want.flatMap((w, i) => (w.string === string && c.got[i] ? [{ w, s: c.got[i].stats }] : []));
    const make = (list) => S.buildReference(list.map((q) => q.s));
    ref.open[string] = make(on.filter((q) => q.w.fret === 0)) ?? ref.open[string];
    ref.every[string] = make(on.filter((q) => q.w.fret > 0)) ?? ref.every[string];
  }
}
for (const r of Object.values(ref)) for (const k of Object.keys(r)) if (!r[k]) delete r[k];

for (const c of clips) {
  const { ev, want, got } = c;
  console.log(`\n== ${c.file}${c.expect.length ? `   (should show: ${c.expect.join(", ")})` : ""}`);
  const real = ev.filter((e) => e.kind === "pluck" && e.midi !== null && e.attackDb >= c.peak - REAL_DB);
  let matched = null;
  if (want) {
    const n = (f) => got.filter((g, i) => g && f(g, want[i])).length;
    const right = n((g, w) => g.midi === w.midi);
    const octave = n((g, w) => g.midi !== null && g.midi !== w.midi && (g.midi - w.midi) % 12 === 0);
    const unnamed = n((g) => g.midi === null);
    const missed = got.filter((g) => !g).length;
    console.log(`played ${want.length}: ${right} named right, ${octave} an octave off, ${want.length - right - octave - unnamed - missed} wrong, ${unnamed} heard but not named, ${missed} not heard`);
    got.forEach((g, i) => {
      const w = want[i];
      if (!g || g.midi !== w.midi) console.log(`   ${"EADG"[w.string - 1]}${w.fret} (${name(w.midi)}): ${g ? `heard ${name(g.midi)} at ${(g.time + c.from).toFixed(1)} s` : "not heard"}`);
    });
    const used = new Set(got.filter(Boolean).map((g) => g.id));
    const extra = ev.filter((e) => !used.has(e.id));
    const loud = extra.filter((e) => e.attackDb >= c.peak - REAL_DB).length;
    console.log(`heard besides those: ${extra.length} (${extra.filter((e) => e.kind === "change").length} "changes", ${extra.filter((e) => e.midi === null).length} with no pitch); ${loud} as loud as a real pluck`);
    matched = got;
  } else console.log(`${ev.length} notes heard, ${real.length} as loud as a real pluck, ${ev.filter((e) => e.midi === null).length} with no pitch`);

  // The app's own path. Times come from what was heard, so timing isn't judged here.
  const seen = matched ? want.flatMap((w, i) => (matched[i] ? [{ w, g: matched[i] }] : [])) : [];
  const expected = seen.map(({ w, g }, i) => ({
    id: i, timeMs: g.time * 1000, lengthMs: ((seen[i + 1]?.g.time ?? g.time + 1) - g.time) * 1000, ...w, technique: "pluck", rep: 0, index: i, bar: 1 + Math.floor(i / 4), beatInBar: 1 + (i % 4),
  }));
  const exercise = expected.length ? { label: c.file, bpm: 60, reps: 1, beatsPerBar: 4, notes: expected.map((e) => ({ string: e.string, fret: e.fret, beat: e.timeMs / 1000, beats: e.lengthMs / 1000, technique: "pluck" })) } : null;
  const run = (reference) => analyzeTake({
    mode: exercise ? "coach" : "free", exercise, expected: exercise ? expected : null, section: null,
    notes: ev.map((e) => ({ id: e.id, ctx: e.time, timeMs: e.time * 1000, midi: e.midi, cents: 0, kind: e.kind })),
    samples: c.x, sampleRate: SR, samplesStart: 0, durationSec: c.x.length / SR, reference, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
  });
  const judged = new Set((matched ? matched.filter(Boolean) : real).map((e) => e.id));
  // Before the "is it a pattern" filter, so single notes can be counted.
  const count = (reference, flag) => {
    const typical = S.typicalOf(ev.filter((e) => judged.has(e.id)).map((e) => e.stats));
    return ev.filter((e, i) => judged.has(e.id) && S.soundFlags(e.stats, S.referenceFor(reference, matched ? want[matched.indexOf(e)].string : stringFor(e.midi)), { typical }).includes(flag)).length;
  };
  const hasRef = Object.keys(ref.open).length > 0;
  console.log(`buzz  ${c.expect.includes("buzz") ? "caught" : "flagged"} on ${ev.filter((e) => judged.has(e.id) && e.settles !== null).length} of ${judged.size}, from the pitch`);
  for (const f of ["buzz", "dead", "weak"]) {
    const sure = c.expect.includes(f) ? "caught" : "flagged";
    console.log(`${f.padEnd(5)}${f === "buzz" ? " by tone" : ""} ${sure} on ${count(ref.open, f)} of ${judged.size}${f === "buzz" ? (hasRef ? `; ${count(ref.every, f)} if clean fretted notes were the comparison` : " (no clean clip to compare with, so buzz can't be heard)") : ""}`);
  }
  const r = run(ref.open);
  if (r.match) {
    const m = r.match.summary;
    console.log(`the coach judges the notes: ${m.hits} right, ${m.unnamed} unclear, ${m.wrong} wrong, ${m.missed} missed, of ${m.expected}`);
    const by4 = new Map();
    for (const n of r.match.notes) by4.set(n.expected.bar, 0);
    for (const e of r.match.extras) {
      const at = r.match.notes.filter((n) => n.expected.timeMs <= e.timeMs).pop()?.expected.bar;
      if (at !== undefined) by4.set(at, by4.get(at) + 1);
    }
    console.log(`the coach counts ${r.match.extras.length} extra notes; ${[...by4.values()].filter((k) => k > 1).length} of ${by4.size} groups of four spoiled by them`);
  }
  const v = localVerdict(r.measurements);
  console.log(`habits it would report: ${Object.entries(r.measurements.sound.counts).map(([k, q]) => `${k} ${q}`).join(", ") || "none"}`);
  console.log(`the coach would say: "${v.say}"`);
}

function stringFor(midi) {
  for (const s of [1, 2, 3, 4]) if (midi >= openMidi(s) && midi - openMidi(s) <= 12) return s;
  return 4;
}

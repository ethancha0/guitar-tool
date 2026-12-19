// usage: node score.mjs <repo> <index.json> <shard> <shards>
import { readFileSync } from "node:fs"; import { pathToFileURL } from "node:url";
const [repo, index, shard, shards] = process.argv.slice(2);
const im = (p) => import(pathToFileURL(repo + "/" + p).href);
const { PluckDetector } = await (process.env.DET ? import(pathToFileURL(process.env.DET).href) : im("features/player/data/playAlong/pluckDetector.ts"));
const S = await im("features/coach/data/soundDescriptors.ts");
const SR = 48000;
const all = JSON.parse(readFileSync(index));
const load = (f) => { const b = readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const stringOf = (m) => (m < 33 ? 1 : m < 38 ? 2 : m < 43 ? 3 : 4);
const refs = new Map();
function refFor(e) {
  const key = e.prog + e.var;
  if (!refs.has(key)) {
    const r = all.find((x) => x.prog === e.prog && x.var === e.var && x.kind === "reference");
    const x = load(r.file), by = {};
    for (const n of r.notes) {
      const s = S.measureNote(x.slice(Math.round((n.t - .02) * SR), Math.round((n.t + 1.4) * SR)), SR, { id: 0, startSec: .02, nextSec: null, midi: n.midi, string: stringOf(n.midi) });
      (by[stringOf(n.midi)] ??= []).push(s);
    }
    refs.set(key, Object.fromEntries(Object.entries(by).map(([k, v]) => [k, S.buildReference(v)])));
  }
  return refs.get(key);
}
const rows = [];
all.forEach((e, i) => {
  if (i % shards != shard) return; if (process.env.ONLY && !new RegExp(process.env.ONLY).test(`${e.prog}/${e.kind}/${e.var}`)) return;
  const x = load(e.file), ev = [];
  const det = new PluckDetector({ sampleRate: SR, minFreq: 30, onUnclear: (t) => ev.push({ time: t, midi: null, kind: "unclear" }) });
  for (let k = 0; k < x.length; k += 128) ev.push(...det.process(x.subarray(k, k + 128), k / SR));
  ev.sort((a, b) => a.time - b.time);
  const used = new Set(); const dts = [];
  let hit = 0, exact = 0, octave = 0, wrong = 0, unclear = 0, miss = 0;
  for (const n of e.notes) {
    let best = -1, bd = .08;
    ev.forEach((v, j) => { const d = Math.abs(v.time - n.t - .005); if (!used.has(j) && v.kind !== "change" && d < bd) { bd = d; best = j; } });
    if (best < 0) { miss++; continue; }
    used.add(best); hit++; dts.push(ev[best].time - n.t);
    const m = ev[best].midi;
    if (m === null) unclear++; else if (m === n.midi) exact++; else if ((m - n.midi) % 12 === 0) octave++; else wrong++;
  }
  const found = e.notes.filter((n) => ev.some((v) => v.time > n.t - .06 && v.time < n.t + .13 && (v.midi === null || (v.midi - n.midi) % 12 === 0))).length;
  const extraPluck = ev.filter((v, j) => !used.has(j) && v.kind === "pluck").length;
  const extraUnclear = ev.filter((v, j) => !used.has(j) && v.kind === "unclear").length;
  const extraChange = ev.filter((v, j) => !used.has(j) && v.kind === "change").length;
  const med = [...dts].sort((a, b) => a - b)[dts.length >> 1] ?? 0;
  const spread = Math.sqrt(dts.reduce((a, d) => a + (d - med) ** 2, 0) / Math.max(1, dts.length));
  // Sound flags with perfect notes: every one here is a clean note, so flags are false alarms.
  const fl = {};
  if (e.kind !== "reference") {
    const ref = refFor(e);
    const inp = e.notes.map((n, k) => ({ id: k, startSec: n.t, nextSec: e.notes[k + 1]?.t ?? null, midi: n.midi, string: stringOf(n.midi) }));
    const st = S.measureNotes(x, SR, inp), typical = S.typicalOf(st);
    st.forEach((s, k) => { const bad = e.bad ? (e.bad[k] ? "BAD:" : "ok:") : ""; for (const f of S.soundFlags(s, S.referenceFor(ref, inp[k].string), { typical, slap: /slap/.test(e.prog) })) fl[bad + f] = (fl[bad + f] ?? 0) + 1; });
  }
  rows.push({ prog: e.prog, kind: e.kind, var: e.var, n: e.notes.length, found, hit, exact, octave, wrong, unclear, miss, extraPluck, extraUnclear, extraChange, med, spread, fl });
});
console.log(JSON.stringify(rows));

// How well lingering.ts finds notes left ringing on purpose (ring_make.py).
//   node ... ring_score.mjs <repo> <ring.json> [lines.json]      (see README.md)
import { readFileSync } from "node:fs"; import { pathToFileURL } from "node:url";
const [repo, ring, lines] = process.argv.slice(2);
const { findLingering } = await import(pathToFileURL(repo + "/features/coach/data/lingering.ts").href);
const load = (f) => { const b = readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const g = {}; const add = (k, h) => { (g[k] ??= [0, 0])[0]++; if (h) g[k][1]++; };
let ms = 0, count = 0, named = 0, right = 0;
for (const p of JSON.parse(readFileSync(ring))) {
  const x = load(p.file); const t = performance.now();
  const L = findLingering(x, p.sr, p.notes.map((n, i) => ({ id: i, startSec: n.on, midi: n.midi, string: n.string, lengthSec: n.len })));
  ms += performance.now() - t; count += p.notes.length;
  const B = `bass ${p.bass} `;
  p.notes.forEach((n, i) => {
    const mine = L.filter((l) => l.under === i); const u = n.under.filter((u) => u.db > -20 && p.notes[u.k].string !== n.string && p.notes[u.k].midi !== n.midi);
    if (!n.under.length) add(B + "under a note: nothing there (false alarms)", mine.length);
    for (const v of u) add(B + `under a note: ${v.k === i - 1 ? "last" : "older"} note, ${v.db > -10 ? "loud" : "quiet"}`, mine.some((l) => l.id === v.k));
    for (const l of mine) { named++; if (n.under.some((u) => u.k === l.id)) right++; }
    if (n.rest !== null) {
      const r = L.find((l) => l.under === null && l.after === i);
      const old = n.restOld.filter((o) => o.db > -20);
      if (n.rest > -20 || old.length) { add(B + "rest: something rings on", r); if (r) { named++; if ((r.id === i && n.rest > -20) || old.some((o) => o.k === r.id)) right++; } }
      else if (Math.max(n.rest, ...n.restOld.map((o) => o.db)) < -30) add(B + "rest: silent (false alarms)", r);
    }
  });
}
for (const [k, [n, h]] of Object.entries(g).sort()) console.log(k.padEnd(58), String(h).padStart(4), "/", String(n).padEnd(4), ((100 * h) / n).toFixed(1) + "%");
console.log("named the right note:", right, "/", named, " ms per note:", (ms / count).toFixed(1));
if (lines) { let n = 0, h = 0, d = {}; for (const p of JSON.parse(readFileSync(lines))) { const L = findLingering(load(p.file), p.sr, p.notes.map((e, i) => ({ id: i, startSec: e.on, midi: e.midi, string: e.string ?? null, lengthSec: null }))); const s = new Set(L.map((l) => l.under)); n += p.notes.length; h += s.size; d[p.file.split('/').pop()] = s.size + '/' + p.notes.length; } console.log(d); console.log("real lines by a pro, flagged:", h, "/", n); }

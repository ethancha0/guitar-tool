// How well cutShort.ts tells notes stopped early from notes held (phrases from ring_make.py, clean ones only).
//   node ... cut_score.mjs <repo> <ring.json> [lines.json]      (run like ring_score.mjs, see README.md)
import { readFileSync } from "node:fs"; import { pathToFileURL } from "node:url";
const [repo, ring, lines] = process.argv.slice(2);
const { findCut, cutShortOf, CUT } = await import(pathToFileURL(repo + "/features/coach/data/cutShort.ts").href);
const load = (f) => { const b = readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const g = {}; const add = (k, h) => { (g[k] ??= [0, 0])[0]++; if (h) g[k][1]++; };
for (const p of JSON.parse(readFileSync(ring))) {
  if (p.notes.some((n) => n.ring != null || n.under.length)) continue;
  const x = load(p.file);
  const q = p.notes.slice(0, -1).map((n, i) => ({ id: i, startSec: n.on, nextSec: p.notes[i + 1].on, gap: p.notes[i + 1].on - n.on, len: n.len }));
  // Held to the next note: right. Followed by silence, but written to last until the next note: cut short.
  const cut = findCut(x, p.sr, q.map((n) => ({ ...n, lengthSec: n.gap })));
  for (const n of q) { if (n.gap < CUT.minLengthSec) continue; const share = n.len / n.gap; if (share > 0.9) add("held: called cut (false alarms)", cut.has(n.id)); else if (share < CUT.before - 0.05) add(`stopped at ${Math.round(share * 10) * 10}%: found`, cut.has(n.id)); }
  const right = findCut(x, p.sr, q.map((n) => ({ ...n, lengthSec: n.len }))); for (const n of q) if (n.len >= CUT.minLengthSec) add("written short and played short: called cut", right.has(n.id));
}
for (const [k, [n, h]] of Object.entries(g).sort()) console.log(k.padEnd(48), h, "/", n, ((100 * h) / n).toFixed(1) + "%");
if (lines) { let pat = 0, n = 0, h = 0, f = 0; for (const p of JSON.parse(readFileSync(lines))) { const q = p.notes.slice(0, -1).map((e, i) => ({ id: i, startSec: e.on, nextSec: p.notes[i + 1].on, lengthSec: e.off ? e.off - e.on : p.notes[i + 1].on - e.on })); const c = findCut(load(p.file), p.sr, q); n += q.filter((e) => e.lengthSec >= CUT.minLengthSec).length; h += c.size; f++; if (cutShortOf(c, q.length)) pat++; } console.log("real lines by a pro: notes", h, "/", n, " lines with a habit", pat, "/", f); }

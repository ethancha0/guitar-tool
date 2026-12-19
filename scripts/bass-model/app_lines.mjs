// Scores the slap check the way the app does it: its own detector finds the notes in
// real labelled bass lines, then the rule and the trained model each say slap or not.
//   node ... app_lines.mjs <repo> <lines.json> <model.json>      (see README.md)
import { readFileSync } from "node:fs"; import { pathToFileURL } from "node:url";
const [repo, index, modelFile] = process.argv.slice(2);
const im = (p) => import(pathToFileURL(repo + "/" + p).href);
const { PluckDetector } = await im("features/player/data/playAlong/pluckDetector.ts");
const S = await im("features/coach/data/soundDescriptors.ts");
const { TECH } = await im("features/coach/data/techniques.ts");
const M = await im("features/coach/data/noteModel.ts");
const model = M.parseNoteModel(JSON.parse(readFileSync(modelFile)));
const n = { slap: 0, other: 0, slapFound: 0, otherFound: 0, rule: 0, ruleFalse: 0, model: 0, modelFalse: 0 };
let ms = 0;
for (const l of JSON.parse(readFileSync(index))) {
  const b = readFileSync(l.file); const x = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
  const ev = [];
  const det = new PluckDetector({ sampleRate: l.sr, minFreq: 30, onUnclear: (t) => ev.push({ time: t, midi: null, kind: "pluck" }) });
  for (let k = 0; k < x.length; k += 128) ev.push(...det.process(x.subarray(k, k + 128), k / l.sr));
  const used = new Set();
  for (const e of l.notes) {
    const slap = e.ps === "ST" || e.ps === "SP";
    n[slap ? "slap" : "other"]++;
    let best = null, bd = 0.08;
    for (const v of ev) { const d = Math.abs(v.time - e.on); if (v.kind === "pluck" && !used.has(v) && d < bd) { bd = d; best = v; } }
    if (!best) continue;
    used.add(best); n[slap ? "slapFound" : "otherFound"]++;
    const st = S.measureNote(x, l.sr, { id: 0, startSec: best.time, nextSec: null, midi: null, string: null });
    const t = performance.now(); const p = M.noteStyle(model, x, l.sr, best.time); ms += performance.now() - t;
    if (st.brightness >= TECH.slapBrightness) n[slap ? "rule" : "ruleFalse"]++;
    if (p.slap + p.pop >= TECH.slapSure) n[slap ? "model" : "modelFalse"]++;
  }
}
const pc = (a, b) => `${((100 * a) / b).toFixed(1)}%`;
console.log(`slaps: ${n.slap}, heard at all by the detector ${pc(n.slapFound, n.slap)}; of those called slap: rule ${pc(n.rule, n.slapFound)}, model ${pc(n.model, n.slapFound)}`);
console.log(`other notes: ${n.other}, heard ${pc(n.otherFound, n.other)}; wrongly called slap: rule ${pc(n.ruleFalse, n.otherFound)}, model ${pc(n.modelFalse, n.otherFound)}`);
console.log(`model time per note: ${(ms / (n.slapFound + n.otherFound)).toFixed(1)} ms`);

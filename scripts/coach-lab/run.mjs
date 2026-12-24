// Is the coach's verdict fair, and how much of a lesson is waiting? Made-up students, each with one
// known mistake, played through the coach's own matcher and verdict. No API key, no cost, no browser.
//   BENCH_REPO=$PWD node --no-warnings --experimental-transform-types \
//     --import ./scripts/bass-bench/register.mjs scripts/coach-lab/run.mjs [--final]
// --final uses other exercises, tempos and dice. Tune on the plain run, then check with --final once.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const root = process.env.BENCH_REPO ?? process.cwd();
const load = (f) => import(pathToFileURL(`${root}/features/coach/data/${f}.ts`).href);
const { analyzeTake } = await load("analyzeTake");
const { expandExercise } = await load("exercise");
const { localVerdict, nextGo } = await load("takeSummary");
const FINAL = process.argv.includes("--final");

// --- dice, the same every run ---
let seed = FINAL ? 77003 : 1201;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const bell = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());

// --- what's on the stand ---
const tune = (label, beats, spots) => ({ label, beatsPerBar: 4, reps: 1, notes: spots.map(([string, fret], i) => ({ string, fret, beat: i * beats, beats, technique: "pluck" })) });
const TUNES = FINAL
  ? [tune("one string, quarters", 1, [[3, 2], [3, 3], [3, 5], [3, 3], [3, 2], [3, 0], [3, 2], [3, 5]]), tune("octaves, eighths", 0.5, [[1, 3], [3, 5], [1, 3], [3, 5], [2, 3], [4, 5], [2, 3], [4, 5], [1, 1], [3, 3], [1, 1], [3, 3]])]
  : [tune("walk, quarters", 1, [[1, 0], [1, 3], [2, 0], [2, 2], [2, 3], [3, 0], [3, 2], [2, 2]]), tune("riff, eighths", 0.5, [[1, 0], [1, 3], [2, 0], [2, 2], [2, 3], [3, 0], [3, 2], [1, 5]]), tune("same note, eighths", 0.5, [[2, 3], [2, 3], [2, 3], [2, 3], [1, 3], [1, 3], [1, 3], [1, 3]])];
const BPMS = FINAL ? [55, 75, 95] : [60, 80, 100];

// --- the students. `play` gets the written notes and one beat in ms, and returns what was played ---
const later = (from, ms) => (n, i) => ({ ...n, timeMs: n.timeMs + (i > from ? ms : 0) });
const mid = (ns) => 2 + Math.floor(rnd() * (ns.length - 4));
const RIGHT = ["clean", "uneven_timing", "rhythm", "dragging", "rushing"];
/** `want`: verdicts that tell this student the truth. `right`: every note was the right one. */
const STUDENTS = [
  { name: "steady (15 ms)", want: ["clean"], right: true, jitter: 15, play: (n) => n },
  { name: "ordinary beginner (30 ms)", want: ["clean"], right: true, jitter: 30, play: (n) => n },
  { name: "shaky beginner (45 ms)", want: ["clean", "uneven_timing"], right: true, jitter: 45, play: (n) => n },
  { name: "always late (80 ms)", want: ["dragging", "rhythm"], right: true, jitter: 15, play: (n) => n.map(later(-1, 80)) },
  { name: "always early (60 ms)", want: ["rushing", "rhythm"], right: true, jitter: 15, play: (n) => n.map(later(-1, -60)) },
  { name: "holds a note half a beat long", want: ["rhythm"], right: true, jitter: 20, play: (n, b) => n.map(later(mid(n), b / 2)) },
  { name: "holds a note a beat long", want: ["rhythm"], right: true, jitter: 20, play: (n, b) => n.map(later(mid(n), b)) },
  { name: "comes in a beat late", want: ["rhythm"], right: true, jitter: 20, play: (n, b) => n.map(later(-1, b)) },
  { name: "slows down (12%)", want: ["rhythm", "dragging"], right: true, jitter: 20, play: (n) => n.map((x) => ({ ...x, timeMs: x.timeMs * 1.12 })) },
  { name: "one wrong note", want: ["wrong_notes"], jitter: 20, play: (n) => { const k = mid(n); return n.map((x, i) => (i === k ? { ...x, midi: x.midi + 1 } : x)); } },
  { name: "leaves one note out", want: ["missed"], jitter: 20, play: (n) => { const k = mid(n); return n.filter((_, i) => i !== k); } },
  { name: "last two too quiet", want: ["missed"], jitter: 20, play: (n) => n.slice(0, -2) },
  { name: "stops halfway", want: ["stopped"], jitter: 20, play: (n) => n.slice(0, n.length / 2) },
  { name: "adds notes that aren't written", want: ["extra_notes"], jitter: 20, play: (n, b) => [...n, ...[1, 3, 4].map((k) => ({ timeMs: n[k].timeMs + b * 0.25, midi: n[k].midi + 5 }))] },
  { name: "hits a string twice, then a note behind", want: ["rhythm", "extra_notes"], jitter: 20, play: (n) => { const k = mid(n); const gap = n[1].timeMs - n[0].timeMs; return [...n.map(later(k, gap)), { timeMs: n[k].timeMs + gap, midi: n[k].midi }]; } },
];

// Real hands and a real detector: about two noises in 52 careful notes sound like notes (measured,
// `ai-coach.md`). One note in 50 can't be named (a guess).
const NOISE = 2 / 52;
const UNNAMED = 1 / 50;

function take(student, tune, bpm, jitter = student.jitter) {
  const exercise = { ...tune, bpm };
  const expected = expandExercise(exercise);
  const beat = 60000 / bpm;
  const last = expected[expected.length - 1];
  const played = student.play(expected.map((e) => ({ timeMs: e.timeMs, midi: e.midi })), beat).map((n) => ({ timeMs: n.timeMs + bell() * jitter, midi: rnd() < UNNAMED ? null : n.midi }));
  for (const n of [...played]) if (rnd() < NOISE) played.push({ timeMs: n.timeMs + rnd() * beat, midi: 28 + Math.floor(rnd() * 20) });
  // The app stops listening shortly after the last written note.
  const until = last.timeMs + Math.min(last.lengthMs, 1500) + TAIL * 1000;
  const notes = played.filter((n) => n.timeMs < until).sort((a, b) => a.timeMs - b.timeMs).map((n, id) => ({ id, ctx: 10 + n.timeMs / 1000, timeMs: n.timeMs, midi: n.midi, cents: 0, kind: "pluck" }));
  return analyzeTake({ mode: "coach", exercise, expected, section: null, notes, samples: new Float32Array(0), sampleRate: 48000, samplesStart: 9.8, durationSec: until / 1000, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true }).measurements;
}

// The waits the app really uses, read from its source so this can't drift from it.
const hook = readFileSync(`${root}/features/coach/data/useCoachSession.ts`, "utf8");
const constant = (name) => {
  const m = new RegExp(`const ${name} = ([\\d_.]+);`).exec(hook);
  if (!m) throw new Error(`${name} isn't in useCoachSession.ts any more: update the lab`);
  return Number(m[1].replaceAll("_", ""));
};
const TAIL = constant("CLICK_TAIL_SEC");
const READY = constant("READY_PAUSE_MS") / 1000;
const BARS = constant("COUNT_IN_BARS");
const WORDS_PER_SEC = 2.7;

const pct = (n, of) => `${Math.round((100 * n) / of)}%`.padStart(5);
const N = 150;
console.log(`== verdicts (${FINAL ? "final" : "tuning"} set, ${N * TUNES.length * BPMS.length} takes each)`);
console.log(`${"student".padEnd(40)} fair  blamed slowed  what it said`);
const sum = { fair: 0, blamed: 0, slowed: 0, praised: 0, all: 0, right: 0 };
for (const s of STUDENTS) {
  const got = {};
  let fair = 0, blamed = 0, slowed = 0, all = 0;
  for (const t of TUNES) for (const bpm of BPMS) for (let k = 0; k < N; k++) {
    const v = localVerdict(take(s, t, bpm));
    all++;
    got[v.fix] = (got[v.fix] ?? 0) + 1;
    if (s.want.includes(v.fix)) fair++;
    // Told their notes were wrong or missing when every one was right.
    if (s.right && !RIGHT.includes(v.fix)) blamed++;
    if (s.right && v.nextBpm !== null && v.nextBpm < bpm) slowed++;
    if (!s.want.includes("clean") && v.fix === "clean") sum.praised++;
  }
  sum.fair += fair; sum.blamed += blamed; sum.slowed += slowed; sum.all += all;
  if (s.right) sum.right += all;
  const said = Object.entries(got).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => `${f}${pct(n, all).replace(/ +/, " ")}`).join(", ");
  console.log(`${s.name.padEnd(40)}${pct(fair, all)}  ${s.right ? pct(blamed, all) : "    -"}  ${s.right ? pct(slowed, all) : "    -"}  ${said}`);
}
console.log(`ALL: fair ${pct(sum.fair, sum.all).trim()}. Right notes but told otherwise ${pct(sum.blamed, sum.right).trim()}, slowed down for it ${pct(sum.slowed, sum.right).trim()}. Mistake called clean ${pct(sum.praised, sum.all).trim()}.`);

// --- whole lessons: ten takes of one exercise, the browser's verdict and tempo each time ---
console.log(`\n== lessons (10 takes, verdicts by the browser, no thinking time counted)`);
const LESSONS = 300;
for (const name of ["ordinary beginner (30 ms)", "shaky beginner (45 ms)", "one wrong note", "holds a note a beat long"]) {
  const s = STUDENTS.find((x) => x.name === name);
  let repeats = 0, run = 0, wait = 0, playing = 0, end = 0, start = 0;
  for (let l = 0; l < LESSONS; l++) {
    const t = TUNES[l % TUNES.length];
    let bpm = BPMS[1], before = null, clean = 0, best = 0;
    start += bpm;
    for (let k = 0; k < 10; k++) {
      const v = localVerdict(take(s, t, bpm));
      const go = nextGo(v, bpm, null);
      if (go.say === before) repeats++;
      before = v.fix === "clean" ? null : go.say;
      clean = v.fix === "clean" ? clean + 1 : 0;
      best = Math.max(best, clean);
      const beatsLong = Math.max(...t.notes.map((n) => n.beat + n.beats));
      playing += (beatsLong * 60) / bpm;
      bpm = go.bpm ?? bpm;
      wait += go.say.split(/\s+/).length / WORDS_PER_SEC + READY + (BARS * t.beatsPerBar * 60) / bpm;
    }
    if (best >= 3) run++;
    end += bpm;
  }
  console.log(`${name.padEnd(40)}same words again ${(repeats / LESSONS).toFixed(1)} of 9, 3 clean in a row ${pct(run, LESSONS).trim()}, ${Math.round(start / LESSONS)} -> ${Math.round(end / LESSONS)} bpm, waits ${(wait / LESSONS / 10).toFixed(1)} s for ${(playing / LESSONS / 10).toFixed(1)} s of playing`);
}

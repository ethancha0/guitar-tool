// Is the coach's verdict fair, and how much of a lesson is waiting? Made-up students, each with one
// known mistake, played through the coach's own matcher and verdict. No API key, no cost, no browser.
//   BENCH_REPO=$PWD node --no-warnings --experimental-transform-types \
//     --import ./scripts/bass-bench/register.mjs scripts/coach-lab/run.mjs [--final]
// --final uses other exercises, tempos and dice. Tune on the plain run, then check with --final once.
// The same students can be played with by hand at /coach/lab.
import { pathToFileURL } from "node:url";
const root = process.env.BENCH_REPO ?? process.cwd();
const load = (f) => import(pathToFileURL(`${root}/features/coach/data/${f}.ts`).href);
const { analyzeTake } = await load("analyzeTake");
const { expandExercise } = await load("exercise");
const { localVerdict } = await load("takeSummary");
const { exerciseKey } = await load("demo");
const { isObvious, Practice } = await load("practice");
const { CLICK_TAIL_SEC, countInBars, READY_PAUSE_MS } = await load("pacing");
const { dice, FINAL_TUNES, isBlamed, isFair, labTake, playAs, STUDENTS, TUNES } = await load("labStudents");

const FINAL = process.argv.includes("--final");
const tunes = FINAL ? FINAL_TUNES : TUNES;
const BPMS = FINAL ? [55, 75, 95] : [60, 80, 100];
const rnd = dice(FINAL ? 77003 : 1201);
const WORDS_PER_SEC = 2.7;
const pct = (n, of) => `${Math.round((100 * n) / of)}%`.padStart(5);

function measured(student, exercise) {
  const expected = expandExercise(exercise);
  return analyzeTake(labTake(exercise, expected, playAs(student, expected, exercise.bpm, rnd), CLICK_TAIL_SEC)).measurements;
}
const verdict = (student, tune, bpm) => localVerdict(measured(student, { ...tune, bpm }));

const N = 150;
console.log(`== verdicts (${FINAL ? "final" : "tuning"} set, ${N * tunes.length * BPMS.length} takes each)`);
console.log(`${"student".padEnd(46)} fair  blamed slowed  what it said`);
const sum = { fair: 0, blamed: 0, slowed: 0, praised: 0, all: 0, right: 0 };
for (const s of STUDENTS) {
  const got = {};
  let fair = 0, blamed = 0, slowed = 0, all = 0;
  for (const t of tunes) for (const bpm of BPMS) for (let k = 0; k < N; k++) {
    const v = verdict(s, t, bpm);
    all++;
    got[v.fix] = (got[v.fix] ?? 0) + 1;
    if (isFair(s, v.fix)) fair++;
    if (isBlamed(s, v.fix)) blamed++;
    if (s.right && v.nextBpm !== null && v.nextBpm < bpm) slowed++;
    if (!s.want.includes("clean") && v.fix === "clean") sum.praised++;
  }
  sum.fair += fair; sum.blamed += blamed; sum.slowed += slowed; sum.all += all;
  if (s.right) sum.right += all;
  const said = Object.entries(got).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => `${f}${pct(n, all).replace(/ +/, " ")}`).join(", ");
  console.log(`${s.name.padEnd(46)}${pct(fair, all)}  ${s.right ? pct(blamed, all) : "    -"}  ${s.right ? pct(slowed, all) : "    -"}  ${said}`);
}
console.log(`ALL: fair ${pct(sum.fair, sum.all).trim()}. Right notes but told otherwise ${pct(sum.blamed, sum.right).trim()}, slowed down for it ${pct(sum.slowed, sum.right).trim()}. Mistake called clean ${pct(sum.praised, sum.all).trim()}.`);

// --- whole lessons: ten takes of one exercise, the browser's verdict and tempo each time ---
console.log(`\n== lessons (10 takes, verdicts by the browser, no thinking time counted)`);
const LESSONS = 300;
/** The same place wrong every time, in the whole line and in a loop of it. Not in the verdict table: there it's "Plays one wrong note". */
const STUCK = { name: "Same note wrong every time", jitter: 20, play: (n, b) => n.map((x, i) => (n.length === 8 ? i === 4 : i % 3 === 1) ? { ...x, midi: x.midi + 1 } : x) };
const LEARNERS = [...STUDENTS.filter((x) => /^(Ordinary|Shaky|Plays one wrong|Holds a note a beat)/.test(x.name)), STUCK];
for (const s of LEARNERS) {
  let repeats = 0, run = 0, wait = 0, playing = 0, end = 0, start = 0, drills = 0, asked = 0, atOnce = 0;
  for (let l = 0; l < LESSONS; l++) {
    const t = tunes[l % tunes.length];
    const p = new Practice();
    let ex = { ...t, bpm: BPMS[1] }, before = null, clean = 0, best = 0;
    const started = new Set();
    start += ex.bpm;
    for (let k = 0; k < 10; k++) {
      const looping = p.drilling(ex);
      started.add(exerciseKey(ex));
      const go = p.after(measured(s, ex), null);
      if (go.say === before) repeats++;
      before = go.say;
      if (go.change === "drill") drills++;
      if (go.stuck) asked++;
      if (isObvious(go) && !(clean % 3 === 2 && go.verdict.fix === "clean" && !looping)) atOnce++;
      clean = go.verdict.fix === "clean" && !looping ? clean + 1 : 0;
      best = Math.max(best, clean);
      playing += (Math.max(...ex.notes.map((n) => n.beat + n.beats)) * ex.reps * 60) / ex.bpm;
      ex = go.exercise ?? { ...ex, bpm: go.bpm ?? ex.bpm };
      wait += go.say.split(/\s+/).length / WORDS_PER_SEC + READY_PAUSE_MS / 1000 + (countInBars(ex.beatsPerBar, started.has(exerciseKey(ex))) * ex.beatsPerBar * 60) / ex.bpm;
    }
    if (best >= 3) run++;
    end += ex.bpm;
  }
  console.log(`${s.name.padEnd(46)}same words again ${(repeats / LESSONS).toFixed(1)} of 9, hard notes looped ${(drills / LESSONS).toFixed(1)}, stuck, so Claude ${(asked / LESSONS).toFixed(1)}, answered at once ${pct(atOnce, LESSONS * 10).trim()}, 3 clean in a row ${pct(run, LESSONS).trim()}, ${Math.round(start / LESSONS)} -> ${Math.round(end / LESSONS)} bpm, waits ${(wait / LESSONS / 10).toFixed(1)} s for ${(playing / LESSONS / 10).toFixed(1)} s of playing`);
}

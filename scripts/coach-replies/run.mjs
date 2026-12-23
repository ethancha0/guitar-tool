// What does the coach really say? Real Claude replies to made-up takes, checked against the rules.
//   BENCH_REPO=$PWD node --env-file=.env.local --no-warnings --experimental-transform-types \
//     --import ./scripts/bass-bench/register.mjs scripts/coach-replies/run.mjs [talk model] [scenario names]
// Costs about a cent a reply. Needs ANTHROPIC_API_KEY. Prints the coach's words, never the key.
import Anthropic from "@anthropic-ai/sdk";
const at = (p) => new URL(`../../${p}`, import.meta.url).href;
const { analyzeTake } = await import(at("features/coach/data/analyzeTake.ts"));
const { expandExercise } = await import(at("features/coach/data/exercise.ts"));
const { takeBundle, takeLine, progressOf } = await import(at("features/coach/data/takeSummary.ts"));
const { capSentences } = await import(at("features/coach/data/intents.ts"));
const { streamLive, LIVE_FAST_MODEL } = await import(at("lib/coach/live.ts"));

const model = process.argv[2] ?? LIVE_FAST_MODEL;
const only = process.argv.slice(3);
const spots = [[1, 0], [1, 3], [2, 0], [2, 2]];
const ex = { label: "E and A walk", bpm: 60, reps: 2, beatsPerBar: 4, notes: spots.map(([string, fret], i) => ({ string, fret, beat: i, beats: 1, technique: "pluck" })) };

function take({ off = () => 0, wrong = [], missed = [], strummed = false, muting = null, cutShort = null } = {}) {
  const expected = expandExercise(ex);
  const notes = expected
    .filter((e) => !missed.includes(e.id))
    .map((e) => ({ id: e.id, ctx: 10 + (e.timeMs + off(e.id)) / 1000, timeMs: e.timeMs + off(e.id), midi: strummed ? null : e.midi + (wrong.includes(e.id) ? 1 : 0), cents: 0, kind: "pluck" }));
  const m = analyzeTake({
    mode: "coach", exercise: ex, expected, section: null, notes, samples: new Float32Array(0), sampleRate: 48000, samplesStart: 9.8,
    durationSec: 9, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
  }).measurements;
  if (muting) {
    m.sound.muting = muting;
    m.sound.reliable = true;
    m.sound.counts.ringing = muting.underNotes;
  }
  if (cutShort) {
    m.sound.cutShort = cutShort;
    m.sound.reliable = true;
  }
  return m;
}

const steady = (id) => [4, -9, 7, -5, 10, -3, 6, -8][id % 8];
const late = (id) => 75 + steady(id);
const base = {
  kind: "take", personality: "friend", quiet: false, mode: "coach", history: [], words: null, take: null, takeLines: [], weakSpots: [],
  exercise: ex, tab: null, frames: [], handQuestion: false, level: "new",
};
const ofTake = (m, before = null) => ({
  ...base,
  take: { ...takeBundle(m), progress: progressOf(before, m) },
  takeLines: [...(before ? [takeLine(before)] : []), takeLine(m)],
});
const START = "[app] The lesson is starting. Set the first exercise yourself: something they can get right within a try or two, or their top weak spot if there is one. One short sentence.";
const NEXT = ["exercise", "replay", "example"];
const openE = { underNotes: 4, intoRests: 0, worst: { string: 1, times: 4, open: true } };

const song = {
  ...base, kind: "question", mode: "tab", exercise: null, history: [{ role: "user", text: "(opened the song)" }, { role: "assistant", text: "Let's learn this one. Interlude next, or something else?" }],
  tab: { title: "Test song", barCount: 12, section: null, bars: Array.from({ length: 12 }, (_, i) => ({ bar: i + 1, notes: 8, frets: "1:3 2:2 2:5" })) },
  plan: { today: "2026-12-23", goal: "Interlude, full speed, by January 20", pace: "On track", parts: [{ name: "Verse", bars: "1-8", learned: "0/8", notInGoal: true }, { name: "Interlude", bars: "9-12", learned: "0/4" }], next: { bars: "9-12", name: "Interlude", speedPercent: 60 } },
};

const scenarios = {
  song: { req: { ...song, words: "can you hear me?" }, want: ["section"], never: ["exercise"] },
  songpart: { req: { ...song, words: "I just want to go into the interlude" }, want: ["section"], never: ["exercise"] },
  start: { req: { ...base, kind: "question", exercise: null, words: START }, want: ["exercise"], easy: true },
  clean: { req: ofTake(take({ off: steady })), want: ["exercise"], not: /wrong|late|behind|ring/i },
  wrong: { req: ofTake(take({ off: steady, wrong: [1, 5] })), want: NEXT, say: /\bG\b|fret|third|\bE\b/i },
  late: { req: ofTake(take({ off: late })), want: NEXT, say: /late|behind|drag|click|beat|ahead|sooner|earl/i },
  rhythm: { req: ofTake(take({ off: (id) => (id >= 3 ? 450 : 5) })), want: NEXT, say: /wait|late|soon|beat|count|hold|long|behind|rush/i, not: /miss|firm|harder|didn't (come|hear)/i },
  strummed: { req: ofTake(take({ off: steady, strummed: true })), want: NEXT, say: /one string|single|one at a time|one note|quiet|mute|strum/i, not: /clean|nice|good|great/i },
  muting: { req: ofTake(take({ off: steady, muting: openE })), want: NEXT, say: /ring|touch|rest|mute|quiet|stop/i },
  better: { req: ofTake(take({ off: steady, missed: [6] }), take({ off: late, missed: [2, 5, 6] })), want: NEXT, say: /better|closer|steadi|nice|good|clean|more|improv|tight|on time/i },
  stuck: { req: ofTake(take({ off: late, wrong: [1, 5] }), take({ off: late, wrong: [1, 5] })), want: NEXT },
  short: { req: ofTake(take({ off: steady, cutShort: { notes: 6, heldPct: 40 } })), want: NEXT, say: /hold|let go|short|long|chopp|until/i },
  back: { req: { ...base, kind: "question", exercise: null, words: START, last: { daysAgo: 2, recap: "Your timing got steadier. Next time, stop the open E from ringing.", exercise: "E and A walk @ 65 bpm" } }, want: ["exercise"], say: /last|ring|mut|quiet|E\b|thick/i },
  question: { req: { ...base, kind: "question", words: "how do I stop my strings from ringing?" }, say: /touch|rest|finger|thumb|palm/i },
};

const client = new Anthropic();
const asked = { beta: { messages: { stream: (body, o) => client.beta.messages.stream({ ...body, model }, o) } } };
let cost = 0;

async function run([name, s]) {
  const t0 = performance.now();
  let spoke = null;
  let text = "";
  const tools = [];
  const bad = [];
  for await (const e of streamLive(asked, s.req)) {
    if (e.type === "text") text += e.delta;
    else if (e.type === "text_end") spoke ??= performance.now() - t0;
    else if (e.type === "done") cost += e.costUsd;
    else if (e.type === "error") bad.push(e.message);
    else tools.push(e);
  }
  const heard = capSentences(text.trim(), 2).text;
  const words = heard.split(/\s+/).length;
  if (heard.length < text.trim().length) bad.push("ran past two sentences");
  if (!heard) bad.push("said nothing");
  if (words > 25) bad.push(`${words} words`);
  if (/\b(app|data|flag|measur|JSON|camera|millisecond|percent)/i.test(heard)) bad.push("talks about the app or numbers");
  if (/\?|want to|shall we|ready/i.test(heard)) bad.push("asks permission");
  if (s.want && !tools.some((t) => s.want.includes(t.type))) bad.push(`no ${s.want.join("/")}`);
  if (s.never && tools.some((t) => s.never.includes(t.type))) bad.push(`set an ${s.never.join("/")}`);
  if (s.say && !s.say.test(heard)) bad.push("doesn't name the problem or the fix");
  if (s.not?.test(heard)) bad.push("names a problem that isn't there");
  const set = tools.find((t) => t.type === "exercise")?.exercise;
  if (s.easy && set && (set.bpm > 70 || set.notes.some((n) => n.fret > 5))) bad.push("too hard for a first try");
  const did = tools.map((t) => {
    if (t.exercise) return `${t.exercise.bpm} bpm x${t.exercise.reps}: ${t.exercise.notes.map((n) => "EADG"[n.string - 1] + n.fret).join(" ")}`;
    return t.noteId === undefined ? t.type : `${t.type} note ${t.noteId}`;
  });
  return { name, wait: spoke === null ? null : spoke / 1000, all: (performance.now() - t0) / 1000, heard, did, bad };
}

const rows = await Promise.all(Object.entries(scenarios).filter(([k]) => !only.length || only.includes(k)).map(run));
console.log(`== ${model}`);
for (const r of rows) {
  console.log(`${r.bad.length ? "FAIL" : "ok  "} ${r.name}: "${r.heard}" [${r.did.join(", ")}] words ${r.wait?.toFixed(1)} s, all ${r.all.toFixed(1)} s${r.bad.length ? ` <- ${r.bad.join("; ")}` : ""}`);
}
const waits = rows.map((r) => r.wait).filter((x) => x !== null).sort((a, b) => a - b);
console.log(`${rows.filter((r) => !r.bad.length).length}/${rows.length} fine, middle wait ${waits[waits.length >> 1]?.toFixed(1)} s, $${cost.toFixed(3)}`);

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Minus, Play, Plus, RotateCcw, Shuffle, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { Slider } from "@/components/ui/Slider";
import { getAudioContext, unlockAudio } from "@/features/player/data/audioEngine";
import { cn } from "@/lib/cn";
import { analyzeTake } from "../data/analyzeTake";
import { renderNotes } from "../data/demo";
import { expandExercise, MAX_FRET, openMidi, type ExpectedNote } from "../data/exercise";
import { dice, FINAL_TUNES, isFair, labTake, listensUntil, playAs, STUDENTS, TUNES, type LabNote, type Student } from "../data/labStudents";
import { CLICK_TAIL_SEC } from "../data/pacing";
import { localVerdict, type FixKind } from "../data/takeSummary";
import { LabTimeline, type BoardNote } from "./LabTimeline";

const ALL_TUNES = [...TUNES, ...FINAL_TUNES];

/** What the coach decided, in words anyone can read. */
const DECIDED: Record<FixKind, string> = {
  nothing: "Nothing was played",
  unclear: "Notes weren't clear",
  extra_notes: "Extra notes",
  clean: "Clean",
  stopped: "Stopped partway",
  ringing: "Strings kept ringing",
  buzz: "Buzzing",
  dead: "Dead notes",
  weak: "Weak notes",
  clank: "Clanking",
  rhythm: "Right notes, wrong rhythm",
  wrong_notes: "Wrong notes",
  missed: "Missed notes",
  short: "Notes cut short",
  technique: "Technique",
  rushing: "Ahead of the click",
  dragging: "Behind the click",
  uneven_timing: "Uneven timing",
  posture: "Hand position",
};
const list = (fixes: readonly FixKind[]) => fixes.map((f) => `"${DECIDED[f]}"`).join(" or ");

/** The lowest string that can reach it: only for drawing a stray sound. */
function stringFor(midi: number | null): number {
  for (let s = 1; s <= 4; s++) if (midi !== null && midi >= openMidi(s) && midi - openMidi(s) <= 12) return s;
  return midi !== null && midi > openMidi(4) ? 4 : 1;
}
const onBoard = (notes: readonly LabNote[]): BoardNote[] => notes.map((n, id) => ({ id, timeMs: Math.round(n.timeMs), midi: n.midi, string: n.string ?? stringFor(n.midi) }));
const exactly = (written: readonly ExpectedNote[]): BoardNote[] => onBoard(written);

/** Every student over many takes, in this browser. */
interface Score {
  fair: number;
  top: Array<{ fix: FixKind; pct: number }>;
}
const TAKES = 20;
function scoreOf(s: Student): Score {
  const rnd = dice(1201 + STUDENTS.indexOf(s));
  const got = new Map<FixKind, number>();
  let all = 0;
  for (const t of TUNES)
    for (const bpm of [60, 80, 100])
      for (let k = 0; k < TAKES; k++) {
        const ex = { ...t, bpm };
        const expected = expandExercise(ex);
        const { fix } = localVerdict(analyzeTake(labTake(ex, expected, playAs(s, expected, bpm, rnd), CLICK_TAIL_SEC)).measurements);
        got.set(fix, (got.get(fix) ?? 0) + 1);
        all++;
      }
  const fair = [...got].reduce((n, [f, c]) => n + (isFair(s, f) ? c : 0), 0);
  return { fair: Math.round((100 * fair) / all), top: [...got].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([fix, c]) => ({ fix, pct: Math.round((100 * c) / all) })) };
}

export function CoachLab() {
  const [tuneNo, setTuneNo] = useState(0);
  const [bpm, setBpm] = useState(80);
  const [who, setWho] = useState(-1);
  const exercise = useMemo(() => ({ ...ALL_TUNES[tuneNo], bpm }), [tuneNo, bpm]);
  const expected = useMemo(() => expandExercise(exercise), [exercise]);
  const [played, setPlayed] = useState<BoardNote[]>(() => exactly(expandExercise({ ...ALL_TUNES[0], bpm: 80 })));
  const [edited, setEdited] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const seed = useRef(7);
  const top = useRef<HTMLElement>(null);

  /** A new take: this student at this exercise and speed, or the notes exactly as written. */
  const deal = (next: { tune?: number; bpm?: number; who?: number }, again = false) => {
    const t = next.tune ?? tuneNo;
    const speed = next.bpm ?? bpm;
    const w = next.who ?? who;
    if (again) seed.current += 101;
    const written = expandExercise({ ...ALL_TUNES[t], bpm: speed });
    stop();
    setTuneNo(t);
    setBpm(speed);
    setWho(w);
    setPlayed(w < 0 ? exactly(written) : onBoard(playAs(STUDENTS[w], written, speed, dice(seed.current))));
    setEdited(false);
    setSelected(null);
  };

  const result = useMemo(() => analyzeTake(labTake(exercise, expected, played, CLICK_TAIL_SEC)), [exercise, expected, played]);
  const verdict = useMemo(() => localVerdict(result.measurements), [result]);
  const gone = useMemo(() => new Set(played.filter((n) => n.timeMs >= listensUntil(expected, CLICK_TAIL_SEC)).map((n) => n.id)), [played, expected]);

  const change = (f: (notes: BoardNote[]) => BoardNote[]) => {
    stop();
    setPlayed(f);
    setEdited(true);
  };
  const patch = (id: number, p: (n: BoardNote) => Partial<BoardNote>) => change((ns) => ns.map((n) => (n.id === id ? { ...n, ...p(n) } : n)));
  const move = (id: number, timeMs: number) => patch(id, () => ({ timeMs }));
  const fret = (id: number, by: number) =>
    patch(id, (n) => {
      const open = openMidi(n.string);
      return { midi: Math.max(open, Math.min(open + MAX_FRET, (n.midi ?? open) + by)) };
    });
  const remove = (id: number) => {
    change((ns) => ns.filter((n) => n.id !== id));
    setSelected(null);
  };
  const add = (timeMs: number, string: number) => {
    const id = Math.max(-1, ...played.map((n) => n.id)) + 1;
    const near = expected.filter((n) => n.string === string).sort((a, b) => Math.abs(a.timeMs - timeMs) - Math.abs(b.timeMs - timeMs))[0];
    change((ns) => [...ns, { id, timeMs, string, midi: near?.midi ?? openMidi(string) }]);
    setSelected(id);
  };

  // --- hearing it ---
  const source = useRef<AudioBufferSourceNode | null>(null);
  const frame = useRef(0);
  const [playheadMs, setPlayheadMs] = useState<number | null>(null);
  function stop() {
    cancelAnimationFrame(frame.current);
    source.current?.stop();
    source.current = null;
    setPlayheadMs(null);
  }
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      source.current?.stop();
    },
    [],
  );
  const hear = () => {
    const ctx = unlockAudio() ?? getAudioContext();
    if (!ctx) return;
    const ns = [...played].sort((a, b) => a.timeMs - b.timeMs);
    const longest = expected[0].lengthMs;
    const demo = renderNotes(
      ns.map((n, i) => ({ ...expected[0], id: n.id, timeMs: Math.max(-100, n.timeMs), midi: n.midi ?? openMidi(n.string), lengthMs: n.midi === null ? 60 : Math.min(longest, Math.max(60, (ns[i + 1]?.timeMs ?? Infinity) - n.timeMs)) })),
      { bpm, beatsPerBar: exercise.beatsPerBar, click: true, sampleRate: ctx.sampleRate },
    );
    const buffer = ctx.createBuffer(1, demo.samples.length, demo.sampleRate);
    buffer.getChannelData(0).set(demo.samples);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    const startAt = ctx.currentTime + 0.05;
    node.start(startAt);
    source.current = node;
    const tick = () => {
      if (source.current !== node) return;
      const sec = ctx.currentTime - startAt;
      if (sec > buffer.duration) return stop();
      setPlayheadMs((sec - demo.firstBeatSec) * 1000);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  // After the first paint: it's a few thousand takes.
  const [scores, setScores] = useState<Score[]>([]);
  useEffect(() => {
    let i = 0;
    let timer = window.setTimeout(function next() {
      const s = scoreOf(STUDENTS[i++]);
      setScores((old) => [...old, s]);
      if (i < STUDENTS.length) timer = window.setTimeout(next, 0);
    }, 200);
    return () => {
      clearTimeout(timer);
      setScores([]);
    };
  }, []);

  const student = who < 0 ? null : STUDENTS[who];
  const fair = student && !edited ? isFair(student, verdict.fix) : null;
  const pick = played.find((n) => n.id === selected) ?? null;
  const change5 = verdict.nextBpm === null || verdict.nextBpm === bpm ? "Same speed next time" : `Next time ${verdict.nextBpm} bpm, ${verdict.nextBpm > bpm ? "faster" : "slower"}`;

  const copy = async () => {
    const notes = [...played].sort((a, b) => a.timeMs - b.timeMs).map((n) => `${n.midi === null ? "?" : `${"EADG"[n.string - 1]}${n.midi - openMidi(n.string)}`}@${n.timeMs}`);
    await navigator.clipboard.writeText(
      `Coach lab take\nExercise: ${exercise.label} at ${bpm} bpm\nStudent: ${student?.name ?? "none"}${edited ? " (then edited by hand)" : ""}\nWritten (string+fret@ms): ${expected.map((n) => `${"EADG"[n.string - 1]}${n.fret}@${Math.round(n.timeMs)}`).join(" ")}\nPlayed: ${notes.join(" ")}\nCoach decided: ${verdict.fix}\nCoach said: ${verdict.say}\nI think it should say: `,
    );
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col gap-8">
      <section ref={top} className="flex scroll-mt-28 flex-col gap-4" aria-label="The take">
        <div className="flex flex-wrap items-center gap-3">
          <Select aria-label="Student" value={who} onChange={(w) => deal({ who: w })} options={[{ value: -1, label: "Perfect take" }, ...STUDENTS.map((s, i) => ({ value: i, label: s.name }))]} />
          <Select aria-label="Exercise" value={tuneNo} onChange={(t) => deal({ tune: t })} options={ALL_TUNES.map((t, i) => ({ value: i, label: t.label }))} />
          <label className="flex h-11 min-w-[210px] flex-1 items-center gap-3 text-[15px] sm:max-w-[280px]">
            <span className="w-[66px] shrink-0 tabular-nums">{bpm} bpm</span>
            <Slider aria-label="Speed" min={40} max={140} step={5} value={bpm} onChange={(e) => deal({ bpm: Number(e.target.value) })} />
          </label>
        </div>

        <LabTimeline expected={expected} marks={result.match?.notes ?? []} played={played} gone={gone} bpm={bpm} beatsPerBar={exercise.beatsPerBar} selected={selected} playheadMs={playheadMs} onSelect={setSelected} onMove={move} onFret={fret} onRemove={remove} onAdd={add} />

        <p className="text-[13px] text-ink-muted">
          Lines join each played note to the written one the coach took it for. <span className="font-semibold text-mark-mint">Green</span> is on time, <span className="font-semibold text-mark-yellow">yellow</span> is right but early or late, <span className="font-semibold text-mark-pink">pink</span> is wrong. A pink outline is a missed or extra note.
        </p>

        <div className="flex min-h-11 flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => (playheadMs === null ? hear() : stop())}>
            {playheadMs === null ? <Play className="h-4 w-4" /> : <Square className="h-4 w-4" />}
            {playheadMs === null ? "Hear it" : "Stop"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => deal({}, who >= 0)}>
            {who < 0 ? <RotateCcw className="h-4 w-4" /> : <Shuffle className="h-4 w-4" />}
            {who < 0 ? "Reset" : "Another take"}
          </Button>
          {pick ? (
            <span className="flex flex-wrap items-center gap-2" aria-label="The selected note">
              <Button size="iconSm" variant="secondary" aria-label="One fret lower" onClick={() => fret(pick.id, -1)}><Minus className="h-4 w-4" /></Button>
              <span className="text-[15px] font-semibold tabular-nums">{pick.midi === null ? "No pitch" : `Fret ${pick.midi - openMidi(pick.string)}`}</span>
              <Button size="iconSm" variant="secondary" aria-label="One fret higher" onClick={() => fret(pick.id, 1)}><Plus className="h-4 w-4" /></Button>
              <Button size="sm" variant="secondary" onClick={() => remove(pick.id)}><Trash2 className="h-4 w-4" />Remove</Button>
            </span>
          ) : (
            <span className="text-[13px] text-ink-muted">Drag a played note to move it. Double-click a string to add one.</span>
          )}
        </div>
      </section>

      <section aria-label="The coach's verdict" aria-live="polite" className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-5 md:p-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
          <span className="font-semibold">{DECIDED[verdict.fix]}</span>
          <span className="text-ink-muted">{change5}</span>
        </div>
        <p className="text-2xl font-semibold tracking-[-0.02em] [text-wrap:balance]">&ldquo;{verdict.say}&rdquo;</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={cn("text-[15px]", fair === false ? "font-semibold text-mark-pink" : fair ? "font-semibold text-mark-mint" : "text-ink-muted")}>
            {fair === null ? (edited ? "You changed the notes, so you be the judge: is that what a good teacher would say?" : "Every note exactly on time.") : fair ? "Fair: that is this student's mistake, or lack of one." : `Not fair. The truth is ${list(student!.want)}.`}
          </p>
          <Button size="sm" variant="secondary" onClick={() => void copy()}><Copy className="h-4 w-4" />{copied ? "Copied" : "Copy this take"}</Button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-bold tracking-[-0.02em]">How often it&apos;s fair</h2>
        <p className="max-w-[62ch] text-[15px] text-ink-muted">Each student plays {TAKES * TUNES.length * 3} takes. Pick one to see a take. They&apos;re made up, so this checks the coach&apos;s rules, not how well it hears your bass.</p>
        <ul className="overflow-hidden rounded-lg border border-rule bg-paper">
          {STUDENTS.map((s, i) => {
            const r = scores[i];
            return (
              <li key={s.name} className="border-b border-rule last:border-b-0">
                <button type="button" aria-pressed={who === i} onClick={() => (deal({ who: i }), top.current?.scrollIntoView({ block: "start" }))} className={cn("grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-ink/[0.03] focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-accent sm:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto]", who === i && "bg-ink/[0.05]")}>
                  <span className="text-[15px] font-semibold">{s.name}</span>
                  <span className="order-3 col-span-2 text-[13px] text-ink-muted sm:order-none sm:col-span-1">{r ? r.top.map((t) => `${DECIDED[t.fix]} ${t.pct}%`).join(", ") : "Playing…"}</span>
                  <span className={cn("w-12 text-right text-[17px] font-bold tabular-nums", r && (r.fair >= 90 ? "text-mark-mint" : r.fair >= 60 ? "text-mark-yellow" : "text-mark-pink"))}>{r ? `${r.fair}%` : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

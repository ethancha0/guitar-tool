"use client";

/** Before the first lesson on a song: what its parts are called, and the goal. */

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  addDays, cleanParts, draftSteps, GOAL_SPEEDS, guessParts, MAX_PART_NAME, partRanges, progress, sayDay, setGoal, SPEED_NAME, songView, tooMany,
  type GoalSpeed, type Part, type SongBars, type SongView,
} from "../data/songPlan";
import { Chip } from "./Chip";

interface Row {
  key: number;
  name: string;
  from: number | "";
  touched: boolean;
}

/** The coach's guess at a tab's parts (or the ones already set), to put right. */
export function PartsEditor({ title, song, parts, onSave, onCancel }: { title: string; song: SongBars; parts: Part[] | null; onSave: (parts: Part[]) => void; onCancel?: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => (parts ?? guessParts(song)).map((p, key) => ({ ...p, key, touched: parts !== null })));
  const put = (key: number, patch: Partial<Row>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...patch, touched: true } : r)));
  const wrong = rows.some((r, i) => r.from === "" || !Number.isInteger(r.from) || r.from < 1 || r.from > song.count || (i > 0 && !(r.from > Number(rows[i - 1].from))));
  const lastFrom = Number(rows[rows.length - 1]?.from || 0);
  const ranges = useMemo(() => (wrong ? [] : partRanges(rows.map((r) => ({ name: r.name.trim() || "it", from: Number(r.from) })), song)), [rows, song, wrong]);
  const hint = (r: Row, i: number) => {
    const same = ranges[i]?.sameAs;
    if (same != null) return `Same as ${ranges[same].name}`;
    // Only repeats can be told from the notes; the rest is a guess at what lies between.
    return !r.touched && /^(Interlude|Part)\b/.test(r.name) ? "Not sure" : "";
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-7">
      <PageHeader title={title} subtitle={parts ? "The parts of this song." : "This tab has no part names, so here's the coach's guess. Fix anything that's off. You only do this once."} />
      <section className="flex flex-col gap-3">
        <ul className="border-b border-rule">
          {rows.map((r, i) => (
            <li key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-rule py-2.5">
              <Input
                aria-label="Part name"
                value={r.name}
                maxLength={MAX_PART_NAME}
                onChange={(e) => put(r.key, { name: e.target.value })}
                className="w-auto min-w-0 flex-[1_1_150px] font-semibold"
              />
              <label className="flex items-center gap-2 text-[15px] text-ink-muted">
                Starts at bar
                <Input
                  type="number"
                  min={1}
                  max={song.count}
                  value={r.from}
                  onChange={(e) => put(r.key, { from: e.target.value === "" ? "" : Number(e.target.value) })}
                  className="w-20"
                />
              </label>
              <span className="flex-[0_0_128px] text-sm text-ink-muted">{hint(r, i)}</span>
              <Button variant="ghost" size="sm" className="ml-auto text-ink-muted" aria-label={`Remove ${r.name}`} onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <Button
          variant="plain"
          size="sm"
          className="self-start"
          disabled={lastFrom >= song.count}
          onClick={() => setRows((l) => [...l, { key: Math.max(0, ...l.map((x) => x.key)) + 1, name: "New part", from: lastFrom + 1, touched: true }])}
        >
          Add a part
        </Button>
        <p role="status" className="text-[15px] text-accent">
          {wrong && `Each part has to start after the one above it, and by bar ${song.count}.`}
        </p>
      </section>
      <div className="flex flex-wrap gap-2.5">
        <Button disabled={wrong || !rows.length} onClick={() => onSave(cleanParts(rows.map((r) => ({ name: r.name, from: Number(r.from) })), song.count))}>
          {parts ? "Save parts" : "Looks right"}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

/** Which parts, how fast, by when; the plan below follows as they choose. */
export function GoalForm({
  title, view, today, onSave, onSkip, onParts, onCancel,
}: {
  title: string;
  view: SongView;
  today: string;
  onSave: (g: { parts: number[]; speed: GoalSpeed; by: string }) => void;
  onSkip: () => void;
  onParts: () => void;
  onCancel?: () => void;
}) {
  const { parts, plan, song } = view;
  const every = parts.map((p) => p.from);
  const [picked, setPicked] = useState<number[]>(() => plan.goal?.parts.filter((f) => every.includes(f)) ?? every);
  const [speed, setSpeed] = useState<GoalSpeed>(plan.goal?.speed ?? 100);
  const [by, setBy] = useState(plan.goal && plan.goal.by > today ? plan.goal.by : addDays(today, 28));
  const all = picked.length === every.length;
  const chosen = every.filter((f) => picked.includes(f));
  const draft = songView(song, setGoal(song, plan, { parts: chosen, speed, by }, today));
  const bars = progress(draft).total;
  const p = progress(draft, true);
  const fresh = p.total - p.learned;
  const problem = !chosen.length ? "Pick at least one part." : !by || by <= today ? "Pick a date after today." : null;
  const much = problem ? null : tooMany(draft, by, today);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-7">
      <PageHeader title={title} subtitle="What do you want to be able to play?" />
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-[17px] font-semibold">Which parts</h2>
          <p className="text-[15px] text-ink-muted">Pick as many as you like.</p>
        </div>
        <div role="group" aria-label="Which parts" className="flex flex-wrap gap-2">
          <Chip on={all} onClick={() => setPicked(all ? [] : every)}>
            Whole song
          </Chip>
          {parts.map((x) => (
            <Chip key={x.from} on={!all && picked.includes(x.from)} onClick={() => setPicked(all ? [x.from] : picked.includes(x.from) ? picked.filter((f) => f !== x.from) : [...picked, x.from])}>
              {x.name}
            </Chip>
          ))}
        </div>
        <p className="text-[15px] text-ink-muted">
          {!chosen.length ? "Nothing picked yet." : p.total < bars ? `${bars} bars, ${fresh} to learn because some parts repeat${p.learned ? " or are learned already" : ""}.` : `${bars} bars, ${fresh} to learn.`}{" "}
          <button type="button" onClick={onParts} className="font-semibold text-accent">
            Fix the parts
          </button>
        </p>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-[17px] font-semibold">How fast</h2>
        <div role="group" aria-label="How fast" className="flex flex-wrap gap-2">
          {GOAL_SPEEDS.map((s) => (
            <Chip key={s} on={speed === s} onClick={() => setSpeed(s)}>
              {SPEED_NAME[s]}
            </Chip>
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <label htmlFor="goal-by" className="text-[17px] font-semibold">
          By when
        </label>
        <Input id="goal-by" type="date" min={addDays(today, 1)} value={by} onChange={(e) => setBy(e.target.value)} className="w-auto self-start" />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-[17px] font-semibold">The coach's plan</h2>
        {problem ? (
          <p role="status" className="text-[15px]">
            {problem}
          </p>
        ) : (
          <ol className="border-b border-rule">
            {draftSteps(draft, by, today).map((s) => (
              <li key={s.what} className="flex gap-4 border-t border-rule py-3 text-[15px]">
                <span className="w-24 shrink-0 font-semibold">By {sayDay(s.by, "short")}</span>
                <span>{s.what}</span>
              </li>
            ))}
          </ol>
        )}
        {much && <p className="text-[15px]">That's about {much} new bars a day, which is a lot. A later date would be easier.</p>}
        <p className="text-[15px] text-ink-muted">If you fall behind, the coach changes the plan and tells you if the date looks too soon.</p>
      </section>
      <div className="flex flex-wrap gap-2.5">
        <Button disabled={problem !== null} onClick={() => onSave({ parts: chosen, speed, by })}>
          Save goal
        </Button>
        <Button variant="secondary" onClick={onSkip}>
          {plan.goal ? "Remove goal" : "Just practice"}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

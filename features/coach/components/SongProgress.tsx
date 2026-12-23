"use client";

/** A song's goal and how well each bar is known, before and after a lesson. */

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { cn } from "@/lib/cn";
import { barStatus, goalLine, MAX_NOTE, pace, progress, sayDay, SPEED_NAME, todays, type BarStatus, type GoalSpeed, type SongView } from "../data/songPlan";
import type { LessonEnd } from "../data/useCoachSession";

const LOOK: Record<BarStatus, string> = {
  rest: "text-ink-muted",
  new: "bg-ink/[0.07] text-ink-muted",
  learning: "bg-paper text-ink ring-2 ring-inset ring-ink-muted",
  solid: "bg-ink-muted text-paper",
  mastered: "bg-ink text-paper",
};
const KEY: Array<[BarStatus, string]> = [
  ["new", "New"],
  ["learning", "Learning"],
  ["solid", "Solid"],
  ["mastered", "Mastered"],
];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function BarMap({ view, day, today }: { view: SongView; day: string; today: ReadonlySet<number> }) {
  const p = progress(view);
  const pc = pace(view, day);
  const rest = view.parts.filter((x) => !view.goalParts.includes(x));
  return (
    <section className="flex flex-col gap-3.5">
      <div>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <h2 className="text-[17px] font-semibold">
            {p.learned} of {p.total} bars learned
          </h2>
          {pc && <p className="text-[15px] font-semibold">{pc.word}</p>}
        </div>
        {pc?.likely && <p className="text-[15px]">{sayDay(view.plan.goal!.by)} looks too soon. At this pace it's more like {sayDay(pc.likely)}.</p>}
      </div>
      <ul className="flex flex-col gap-3">
        {view.goalParts.map((x) => {
          const bars = range(x.from, x.to);
          const st = bars.map((b) => barStatus(view, b));
          const count = KEY.map(([s, name]) => [st.filter((y) => y === s).length, name.toLowerCase()] as const).filter(([n]) => n);
          return (
            <li key={x.from} className="flex flex-wrap items-start gap-x-4 gap-y-1.5">
              <span className="w-24 shrink-0 break-words text-[15px] font-semibold sm:pt-2">{x.name}</span>
              <span className="sr-only">
                Bars {x.from} to {x.to}: {count.map(([n, name]) => `${n} ${name}`).join(", ")}.
              </span>
              <div aria-hidden className="grid flex-[1_1_260px] grid-cols-8 gap-1">
                {bars.map((b, i) => (
                  <div key={b} className="flex flex-col gap-1">
                    <div className={cn("flex h-10 items-center justify-center rounded-[8px] text-sm font-semibold tabular-nums", LOOK[st[i]])}>{b}</div>
                    <div className={cn("h-[3px] rounded-full", today.has(b) && "bg-accent")} />
                  </div>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      {rest.length > 0 && <p className="text-[15px] text-ink-muted">Not in this goal yet: {rest.map((x) => x.name).join(", ")}.</p>}
      <div aria-hidden className="flex flex-wrap gap-x-4 gap-y-2 text-[13px] text-ink-muted">
        {KEY.map(([s, name]) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className={cn("h-3.5 w-3.5 rounded-[4px]", LOOK[s])} />
            {name}
          </span>
        ))}
        {today.size > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[3px] w-3.5 rounded-full bg-accent" />
            Today
          </span>
        )}
      </div>
    </section>
  );
}

/** A note about a part: read it, reword it, or clear it. */
function NoteRow({ name, text, onSave }: { name: string; text: string; onSave?: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-rule py-2 text-[15px]">
      <span className="w-24 shrink-0 break-words font-semibold">{name}</span>
      {draft === null || !onSave ? (
        <>
          <span className="min-w-0 flex-1 py-1.5">{text}</span>
          {onSave && (
            <Button variant="ghost" size="sm" className="text-ink-muted" aria-label={`Edit the note for ${name}`} onClick={() => setDraft(text)}>
              Edit
            </Button>
          )}
        </>
      ) : (
        <form
          className="flex min-w-0 flex-[1_1_260px] flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(draft);
            setDraft(null);
          }}
        >
          <Input autoFocus aria-label={`Note for ${name}`} maxLength={MAX_NOTE} value={draft} onChange={(e) => setDraft(e.target.value)} className="w-auto min-w-0 flex-[1_1_200px]" />
          <Button size="sm" type="submit">
            Save
          </Button>
          <Button size="sm" variant="ghost" className="text-ink-muted" onClick={() => onSave("")} type="button">
            Delete
          </Button>
        </form>
      )}
    </li>
  );
}

function Notes({ heading, view, notes, everywhere = [], onNote }: { heading: string; view: SongView; notes: Array<{ from: number; text: string }>; everywhere?: string[]; onNote: (from: number, text: string) => void }) {
  if (!notes.length && !everywhere.length) return null;
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="text-[17px] font-semibold">{heading}</h2>
      <ul className="border-b border-rule">
        {notes.map((n) => (
          <NoteRow key={n.from} name={view.parts.find((p) => p.from === n.from)?.name ?? `Bar ${n.from}`} text={n.text} onSave={(t) => onNote(n.from, t)} />
        ))}
        {everywhere.map((t) => (
          <NoteRow key={t} name="Your playing" text={t} />
        ))}
      </ul>
    </section>
  );
}

export function SongOverview({
  title, view, today, weakSpots, onChange, onNote, onBack, children,
}: {
  title: string;
  view: SongView;
  today: string;
  weakSpots: string[];
  onChange: () => void;
  onNote: (from: number, text: string) => void;
  onBack: () => void;
  /** The start button, and anything needed before it. */
  children: React.ReactNode;
}) {
  const t = todays(view, today);
  const f = t.focus;
  const line = goalLine(view);
  return (
    <>
      <div>
        <PageHeader title={title} />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5">
          <p className="text-[17px] text-ink-muted">{line ?? "No goal set."}</p>
          <Button variant="plain" size="sm" onClick={onChange}>
            {line ? "Change" : "Set a goal"}
          </Button>
          <Button variant="ghost" size="sm" className="ml-auto text-ink-muted" onClick={onBack}>
            Other song
          </Button>
        </div>
      </div>
      <BarMap view={view} day={today} today={new Set(range(f.from, f.to))} />
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-[17px] font-semibold">Today: {f.name}</h2>
          <p className="text-[15px] text-ink-muted">
            {f.why === "check" ? "A quick check that it has stuck." : f.why === "run" ? "You've learned it all. Keep it fresh." : t.check ? `And a quick check that ${t.check} has stuck, if there's time.` : "A few bars at a time."}
          </p>
        </div>
        {children}
      </section>
      <Notes heading="What the coach remembers" view={view} notes={view.plan.notes} everywhere={weakSpots} onNote={onNote} />
    </>
  );
}

export function AfterLesson({ end, view, today, recap, onNote, onDone, onAgain }: { end: LessonEnd; view: SongView; today: string; recap: string; onNote: (from: number, text: string) => void; onDone: () => void; onAgain: () => void }) {
  const { result } = end;
  const next = todays(view, today).focus;
  const notes = view.plan.notes.filter((n) => end.notes.some((x) => x.from === n.from));
  const speed = SPEED_NAME[view.speed as GoalSpeed].toLowerCase();
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-7">
      <PageHeader title={result.headline} subtitle={result.waits ? `Three clean takes in a row at ${speed}.` : result.gain ? "Still clean on another day." : recap} />
      <BarMap view={view} day={today} today={new Set(result.played)} />
      <section>
        <h2 className="text-[17px] font-semibold">Next time</h2>
        <p className="mt-1 text-[15px]">
          {upper(next.name)}.{result.waits && " And today's bars again: clean on another day makes them mastered."}
        </p>
      </section>
      <Notes heading={notes.length > 1 ? "New notes" : "New note"} view={view} notes={notes} onNote={onNote} />
      <div className="flex flex-wrap gap-2.5">
        <Button onClick={onDone}>Done</Button>
        <Button variant="secondary" onClick={onAgain}>
          Keep playing
        </Button>
      </div>
    </div>
  );
}

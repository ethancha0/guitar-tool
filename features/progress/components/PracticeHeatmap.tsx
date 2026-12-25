"use client";

/**
 * A year of practice, one square a day, darker for longer. Pick a day to see what
 * was played and the takes made then. See docs/practice-history.md.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Video } from "lucide-react";
import { DRILL_IDS, DRILLS, type DrillId } from "@/features/drills/data/drills";
import { useAllSongs } from "@/features/library/data/songStore";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { formatSec, recordingName } from "@/features/player/data/playAlong/recordings";
import { cn } from "@/lib/cn";
import { usePracticeDays } from "../data/practiceLog";
import type { PracticeSession } from "../data/practiceSessions";
import {
  addDays,
  COUNTS_SEC,
  dayDate,
  dayOf,
  daysFromSpans,
  formatPractice,
  longerOf,
  summarize,
  totalSec,
  weeksOf,
  type Cell,
  type DaySeconds,
  type Span,
} from "../data/practiceTime";

const WEEKS = 53;
/** By level: nothing, then the ramp in globals.css. */
const SHADE = [
  "bg-ink/[0.07] dark:bg-ink/[0.09]",
  "bg-[rgb(var(--heat-1))]",
  "bg-[rgb(var(--heat-2))]",
  "bg-[rgb(var(--heat-3))]",
  "bg-[rgb(var(--heat-4))]",
];
/** Some practice, but short of counting. */
const STARTED = "shadow-[inset_0_0_0_2px_rgb(var(--heat-1))]";
/** Bigger on a phone, to be tapped. */
const SQUARE = "h-5 w-5 rounded-[5px] md:h-3.5 md:w-3.5 md:rounded-[4px]";
const GAP = "gap-1 md:gap-[3px]";

const longDay = (day: string) =>
  dayDate(day).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const shortMonth = (day: string) => dayDate(day).toLocaleDateString(undefined, { month: "short" });

const shade = (c: Cell) => cn(SHADE[c.level], c.level === 0 && c.seconds > 0 && STARTED);

/** Practice that saved takes show, for days before time was counted. */
function spansOf(sessions: readonly PracticeSession[], recordings: readonly RecordingMeta[]): Span[] {
  return [
    ...sessions.map((s) => {
      const last = s.notes[s.notes.length - 1]?.expectedMs ?? 0;
      return {
        key: s.drill ? `drill:${s.drill}` : `song:${s.songId}`,
        from: s.createdAt - Math.max(last, 15_000),
        to: s.createdAt,
      };
    }),
    ...recordings.map((r) => ({ key: `song:${r.songId}`, from: r.recordedAt - r.sec * 1000, to: r.recordedAt })),
  ];
}

export function PracticeHeatmap({
  sessions,
  recordings,
}: {
  sessions: readonly PracticeSession[];
  recordings: readonly RecordingMeta[];
}) {
  const { days: counted } = usePracticeDays();
  const days = useMemo(
    () => longerOf(counted, daysFromSpans(spansOf(sessions, recordings))),
    [counted, sessions, recordings],
  );
  // Set after mounting: the server's date can differ from the player's.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const set = () => setToday(dayOf(Date.now()));
    set();
    const id = window.setInterval(set, 60_000);
    return () => window.clearInterval(id);
  }, []);
  if (!today) return <div className="h-[330px] rounded-[28px] bg-paper" />;
  return <Heatmap days={days} today={today} recordings={recordings} />;
}

function Heatmap({
  days,
  today,
  recordings,
}: {
  days: Record<string, DaySeconds>;
  today: string;
  recordings: readonly RecordingMeta[];
}) {
  const weeks = useMemo(() => weeksOf(days, today, WEEKS), [days, today]);
  const sum = useMemo(() => summarize(days, today), [days, today]);
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;
  const [tip, setTip] = useState<{ cell: Cell; x: number; y: number } | null>(null);
  const card = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // The newest weeks are at the right.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  const first = weeks[0][0]!.day;
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = addDays(day, step);
    if (next < first || next > today) return;
    setPicked(next);
    scroller.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus();
  };
  const show = (cell: Cell, el: HTMLElement) => {
    const c = card.current!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setTip({ cell, x: Math.min(c.width - 200, Math.max(8, r.left - c.left - 80)), y: r.top - c.top });
  };

  const practised = Object.entries(days)
    .filter(([d]) => d >= first && d <= today)
    .sort(([a], [b]) => (a < b ? 1 : -1));

  return (
    <section ref={card} aria-label="Practice by day" className="relative rounded-[28px] bg-paper p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div>
          <p className="text-[13px] text-ink-muted">This week</p>
          <p className="text-[28px] font-bold leading-8 tracking-[-0.02em]">{formatPractice(sum.thisWeekSec)}</p>
        </div>
        <p className="text-sm text-ink-muted">
          {formatPractice(sum.lastWeekSec)} last week · {sum.daysIn30} {sum.daysIn30 === 1 ? "day" : "days"} of the last
          30
        </p>
      </div>

      <div
        ref={scroller}
        onScroll={() => setTip(null)}
        className="-mx-5 mt-4 overflow-x-auto px-5 pb-1 [scrollbar-width:none]"
      >
        <div role="group" aria-label="Days" onKeyDown={onKeyDown} className={cn("flex w-max", GAP)}>
          <div aria-hidden className={cn("mr-1 hidden flex-col pt-5 text-[11px] leading-[14px] text-ink-muted md:flex", GAP)}>
            {["", "Mon", "", "Wed", "", "Fri", ""].map((d, i) => (
              <span key={i} className="h-3.5">
                {d}
              </span>
            ))}
          </div>
          {weeks.map((week, w) => {
            const start = week[0]!.day;
            const newMonth = w > 0 && shortMonth(start) !== shortMonth(weeks[w - 1][0]!.day);
            return (
              <div key={start} className={cn("flex flex-col", GAP)}>
                <span aria-hidden className="h-4 w-0 whitespace-nowrap text-[11px] leading-4 text-ink-muted md:h-[17px]">
                  {newMonth && w < WEEKS - 1 ? shortMonth(start) : ""}
                </span>
                {week.map((c, i) =>
                  c ? (
                    <button
                      key={c.day}
                      type="button"
                      data-day={c.day}
                      tabIndex={c.day === day ? 0 : -1}
                      aria-pressed={c.day === day}
                      aria-label={`${longDay(c.day)}: ${c.seconds ? formatPractice(c.seconds) : "no practice"}`}
                      onClick={() => setPicked(c.day)}
                      onPointerEnter={(e) => e.pointerType === "mouse" && show(c, e.currentTarget)}
                      onPointerLeave={() => setTip(null)}
                      onFocus={(e) => e.currentTarget.matches(":focus-visible") && show(c, e.currentTarget)}
                      onBlur={() => setTip(null)}
                      className={cn(
                        // The gap around a square belongs to it, so there are no dead spots.
                        "relative after:absolute after:-inset-[2px] hover:opacity-80 focus-visible:outline-none",
                        SQUARE,
                        shade(c),
                        c.day === day && "outline outline-2 outline-offset-1 outline-ink focus-visible:outline",
                      )}
                    />
                  ) : (
                    <span key={i} className={SQUARE} />
                  ),
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div aria-hidden className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink-muted">
        {[
          { label: "Under 5 min", cell: { day: "", seconds: 1, level: 0 } },
          { label: "5 min", cell: { day: "", seconds: COUNTS_SEC, level: 1 } },
          { label: "15 min", cell: { day: "", seconds: 900, level: 2 } },
          { label: "30 min", cell: { day: "", seconds: 1800, level: 3 } },
          { label: "1 h or more", cell: { day: "", seconds: 3600, level: 4 } },
        ].map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <span className={cn("h-3 w-3 rounded-[3px]", shade(l.cell))} />
            {l.label}
          </span>
        ))}
      </div>

      <DayDetail day={day} today={today} by={days[day]} recordings={recordings} />

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-ink-muted">Show as a table</summary>
        {practised.length ? (
          <table className="mt-2 w-full text-left text-[13px]">
            <thead className="text-ink-muted">
              <tr>
                <th className="py-1 font-normal">Day</th>
                <th className="py-1 font-normal">Practised</th>
              </tr>
            </thead>
            <tbody>
              {practised.map(([d, by]) => (
                <tr key={d} className="border-t border-rule">
                  <td className="py-1">{longDay(d)}</td>
                  <td className="py-1">{formatPractice(totalSec(by))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-[13px] text-ink-muted">No practice yet.</p>
        )}
      </details>

      {tip && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 w-48 -translate-y-full rounded-md bg-paper-raised px-3 py-2 text-[13px] leading-[18px] shadow-lg ring-1 ring-rule"
          style={{ left: tip.x, top: tip.y - 6 }}
        >
          <div className="font-semibold">{tip.cell.seconds ? formatPractice(tip.cell.seconds) : "No practice"}</div>
          <div className="text-ink-muted">{longDay(tip.cell.day)}</div>
        </div>
      )}
    </section>
  );
}

function DayDetail({
  day,
  today,
  by,
  recordings,
}: {
  day: string;
  today: string;
  by: DaySeconds | undefined;
  recordings: readonly RecordingMeta[];
}) {
  const songs = useAllSongs();
  const total = totalSec(by);
  const takes = recordings.filter((r) => dayOf(r.recordedAt) === day);
  const what = (key: string): { label: string; href: string | null } => {
    const [kind, id] = [key.split(":")[0], key.slice(key.indexOf(":") + 1)];
    if (kind === "drill" && DRILL_IDS.includes(id as DrillId)) {
      return { label: `${DRILLS[id as DrillId].title} drill`, href: `/drills/${id}` };
    }
    if (kind === "coach") return { label: "Coach", href: "/coach" };
    const song = songs.find((s) => s.id === id);
    return song ? { label: song.title, href: `/player/${id}` } : { label: "A song no longer here", href: null };
  };
  const list = Object.entries(by ?? {}).sort((a, b) => b[1] - a[1]);

  return (
    <div className="mt-4 border-t border-rule pt-4">
      <h2 className="flex flex-wrap items-baseline justify-between gap-x-4 text-[17px] font-semibold">
        <span>{day === today ? "Today" : longDay(day)}</span>
        {total > 0 && <span className="text-[15px]">{formatPractice(total)}</span>}
      </h2>
      {total === 0 && !takes.length && (
        <p className="mt-1 text-[15px] leading-[22px] text-ink-muted">
          {day === today
            ? "Nothing yet. Play a song, a drill or with the coach, and your time is counted by itself."
            : "No practice this day."}
        </p>
      )}
      {list.length > 0 && (
        <ul className="mt-1.5 text-[15px]">
          {list.map(([key, sec]) => {
            const { label, href } = what(key);
            return (
              <li key={key} className="flex items-baseline justify-between gap-4 py-1">
                {href ? (
                  <Link href={href} className="min-w-0 truncate hover:underline">
                    {label}
                  </Link>
                ) : (
                  <span className="min-w-0 truncate text-ink-muted">{label}</span>
                )}
                <span className="shrink-0 text-sm text-ink-muted">{formatPractice(sec)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {takes.length > 0 && (
        <ul aria-label="Takes from this day" className="mt-2 flex flex-wrap gap-2">
          {takes.map((t) => (
            <li key={t.key} className="min-w-0">
              <Link
                href={`/progress/recordings?take=${encodeURIComponent(t.key)}`}
                className="press flex h-9 max-w-full items-center gap-1.5 rounded-full bg-ink/[0.07] px-3 text-[13px] font-semibold hover:bg-ink/10 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent dark:bg-ink/[0.11]"
              >
                {t.video && <Video aria-label="Video" className="h-4 w-4 shrink-0" strokeWidth={2} />}
                <span className="truncate">{recordingName(t)}</span>
                <span className="shrink-0 font-normal text-ink-muted">{formatSec(t.sec)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PracticeSession } from "@/features/progress/data/practiceSessions";

const H = 132;
const PAD = { top: 12, right: 12, bottom: 22, left: 36 };

export function sessionDate(ms: number, withTime = false): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

/** The tempo a session was played at: BPM, scaled by speed for songs. */
export function sessionBpm(s: PracticeSession): number {
  return s.bpm;
}

interface Metric {
  title: string;
  value: (s: PracticeSession) => number;
  domain: (vals: number[]) => [number, number];
  format: (v: number) => string;
}

const METRICS: Metric[] = [
  {
    title: "Notes good",
    value: (s) => s.scores.greenPct,
    domain: () => [0, 100],
    format: (v) => `${Math.round(v)}%`,
  },
  {
    title: "Speed",
    value: sessionBpm,
    domain: (vals) => {
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const pad = Math.max(5, (hi - lo) * 0.15);
      return [Math.max(0, Math.floor((lo - pad) / 5) * 5), Math.ceil((hi + pad) / 5) * 5];
    },
    format: (v) => `${Math.round(v)} BPM`,
  },
];

/**
 * Progress across sessions as two small charts on one session axis: the share
 * of good notes, and the speed. Two charts, not one with two scales, so
 * neither line can be read against the other's axis.
 */
export function ProgressChart({ sessions }: { sessions: PracticeSession[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = sessions.length;
  const plotW = width - PAD.left - PAD.right;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const nearest = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = clientX - rect.left;
    if (n <= 1) return 0;
    return Math.max(0, Math.min(n - 1, Math.round(((px - PAD.left) / plotW) * (n - 1))));
  };
  const onMove = (e: PointerEvent) => setHover(nearest(e.clientX));

  if (!n) return null;
  const h = hover !== null ? sessions[hover] : null;

  return (
    <div className="flex flex-col gap-3">
      <div ref={ref} className="relative flex flex-col gap-2" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {METRICS.map((m) => {
          const vals = sessions.map(m.value);
          const [lo, hi] = m.domain(vals);
          const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - lo) / (hi - lo || 1));
          const d = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
          const last = vals[n - 1];
          return (
            <figure key={m.title} className="m-0">
              <figcaption className="flex items-baseline justify-between text-[13px] text-ink-muted">
                <span className="font-semibold text-ink">{m.title}</span>
                <span>Latest: {m.format(last)}</span>
              </figcaption>
              <svg width={width} height={H} role="img" aria-label={`${m.title} over ${n} sessions, latest ${m.format(last)}`}>
                {[lo, (lo + hi) / 2, hi].map((t) => (
                  <g key={t}>
                    <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="rgb(var(--rule))" strokeWidth={1} />
                    <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="rgb(var(--ink-muted))">
                      {m.format(t).replace(" BPM", "")}
                    </text>
                  </g>
                ))}
                <text x={PAD.left} y={H - 6} fontSize={11} fill="rgb(var(--ink-muted))">
                  {sessionDate(sessions[0].createdAt)}
                </text>
                {n > 1 && (
                  <text x={width - PAD.right} y={H - 6} fontSize={11} textAnchor="end" fill="rgb(var(--ink-muted))">
                    {sessionDate(sessions[n - 1].createdAt)}
                  </text>
                )}
                {hover !== null && (
                  <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgb(var(--ink-muted))" strokeWidth={1} />
                )}
                <path d={d} fill="none" stroke="rgb(var(--accent))" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {vals.map((v, i) =>
                  n <= 30 || i === hover || i === n - 1 ? (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={y(v)}
                      r={i === hover ? 5 : 4}
                      fill="rgb(var(--accent))"
                      stroke="rgb(var(--paper))"
                      strokeWidth={2}
                    />
                  ) : null,
                )}
              </svg>
            </figure>
          );
        })}
        {h && hover !== null && (
          <div
            role="status"
            className="pointer-events-none absolute top-0 z-10 rounded-lg bg-paper-raised px-3 py-2 text-[13px] shadow-lg ring-1 ring-rule"
            style={{
              left: Math.min(width - 190, Math.max(0, x(hover) + 12)),
            }}
          >
            <div className="font-semibold">{sessionDate(h.createdAt, true)}</div>
            <div>{h.scores.greenPct}% of notes good</div>
            <div>
              {h.bpm} BPM{h.scores.speedPercent !== null ? ` (${h.scores.speedPercent}% speed)` : ""}
            </div>
          </div>
        )}
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-ink-muted">Show as a table</summary>
        <table className="mt-2 w-full text-left text-[13px]">
          <thead className="text-ink-muted">
            <tr>
              <th className="py-1 font-normal">When</th>
              <th className="py-1 font-normal">Notes good</th>
              <th className="py-1 font-normal">On time</th>
              <th className="py-1 font-normal">BPM</th>
            </tr>
          </thead>
          <tbody>
            {[...sessions].reverse().map((s) => (
              <tr key={s.id} className="border-t border-rule">
                <td className="py-1">{sessionDate(s.createdAt, true)}</td>
                <td className="py-1">{s.scores.greenPct}%</td>
                <td className="py-1">{s.scores.timingPct}%</td>
                <td className="py-1">{s.bpm}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

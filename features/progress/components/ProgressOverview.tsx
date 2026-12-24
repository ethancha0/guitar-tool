"use client";

import Link from "next/link";
import { useAllSongs } from "@/features/library/data/songStore";
import { DRILLS } from "@/features/drills/data/drills";
import { usePracticeSessions, type PracticeSession } from "../data/practiceSessions";
import { useRecordingList } from "../data/useRecordingList";
import { PracticeHeatmap } from "./PracticeHeatmap";
import { ProgressChart, sessionDate } from "./ProgressChart";

interface Group {
  key: string;
  title: string;
  href: string;
  sessions: PracticeSession[];
}

/** The practice heatmap, then every song and drill with its own charts. */
export function ProgressOverview() {
  const { sessions, loading } = usePracticeSessions({});
  const { recordings } = useRecordingList();
  return (
    <div className="flex flex-col gap-8">
      <PracticeHeatmap sessions={sessions} recordings={recordings} />
      <section aria-labelledby="graded-takes" className="flex flex-col gap-3">
        <h2 id="graded-takes" className="text-xl font-bold tracking-[-0.02em]">
          Graded takes
        </h2>
        <GradedTakes sessions={sessions} loading={loading} />
      </section>
    </div>
  );
}

/** Every song and drill graded, newest first, each with its own charts. */
function GradedTakes({ sessions, loading }: { sessions: PracticeSession[]; loading: boolean }) {
  const songs = useAllSongs();
  const titles = new Map(songs.map((s) => [s.id, s.title]));

  const groups = new Map<string, Group>();
  for (const s of sessions) {
    const key = s.drill ? `drill:${s.drill}` : `song:${s.songId}`;
    const g =
      groups.get(key) ??
      (s.drill
        ? { key, title: `${DRILLS[s.drill].title} drill`, href: `/drills/${s.drill}`, sessions: [] }
        : {
            key,
            title: titles.get(s.songId!) ?? s.scores.title ?? "A song",
            href: `/player/${s.songId}`,
            sessions: [],
          });
    g.sessions.push(s);
    groups.set(key, g);
  }
  const list = [...groups.values()].sort(
    (a, b) => b.sessions[b.sessions.length - 1].createdAt - a.sessions[a.sessions.length - 1].createdAt,
  );

  if (loading) return <p className="text-ink-muted">Loading…</p>;
  if (!list.length) {
    return (
      <p className="text-[15px] text-ink-muted">
        Nothing yet. Finish a <Link className="font-semibold text-accent" href="/drills">drill</Link>, or play along
        with a song from your <Link className="font-semibold text-accent" href="/library">library</Link>, and each
        graded take shows up here.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {list.map((g) => (
        <section key={g.key} className="flex flex-col gap-3 rounded-lg border border-rule p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Link href={g.href} className="text-[17px] font-semibold hover:underline">
              {g.title}
            </Link>
            <span className="text-sm text-ink-muted">
              {g.sessions.length} {g.sessions.length === 1 ? "take" : "takes"}, last{" "}
              {sessionDate(g.sessions[g.sessions.length - 1].createdAt)}
            </span>
          </div>
          <ProgressChart sessions={g.sessions} />
        </section>
      ))}
    </div>
  );
}

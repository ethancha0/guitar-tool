"use client";

import type { TakeResult } from "../data/analyzeTake";
import { stringName } from "../data/exercise";
import { localVerdict } from "../data/takeSummary";

/**
 * The numbers behind the last take: every note's timing error, what was heard,
 * and its sound and hand readings. For checking the measurements match what
 * you heard, which matters more than anything else in the coach.
 */
export function DebugPanel({ take }: { take: TakeResult | null }) {
  if (!take) return <p className="text-sm text-ink-muted">Play a take to see its numbers here.</p>;
  const m = take.measurements;
  const s = m.match?.summary;
  const v = localVerdict(m);
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <p>
        <b>{m.mode}</b> · {m.played.length} notes heard · {m.durationSec.toFixed(1)} s · local verdict <b>{v.fix}</b>
        {s && (
          <>
            {" "}· {s.hits}/{s.expected} hit, {s.wrong} wrong, {s.missed} missed, {s.extras} extra · mean |err| {s.meanAbsMs ?? "–"} ms · bias {s.biasMs ?? "–"} ms · spread {s.spreadMs ?? "–"} ms
          </>
        )}
      </p>
      <p className="text-ink-muted">
        Sound {m.sound.reliable ? "measured" : "not reliable"}
        {m.sound.hasReference ? "" : " (no clean notes recorded)"} · {Object.entries(m.sound.counts).map(([k, n]) => `${k} ${n}`).join(", ") || "no flags"} · attack spread {m.sound.attackSpreadDb ?? "–"} dB
        {" "}· Camera {m.posture.cameraOn ? `hand seen on ${m.posture.handVisiblePct ?? 0}% of notes` : "off or not calibrated"}
        {m.posture.habits.length ? ` · habits: ${m.posture.habits.map((h) => `${h.flag} ${h.finger} ×${h.notes}`).join(", ")}` : ""}
      </p>
      {m.match ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead className="text-ink-muted">
              <tr>
                <th className="pr-3">Bar.beat</th>
                <th className="pr-3">Note</th>
                <th className="pr-3">Result</th>
                <th className="pr-3">ms</th>
                <th className="pr-3">Technique</th>
                <th className="pr-3">Sound</th>
                <th className="pr-3">Finger</th>
              </tr>
            </thead>
            <tbody>
              {m.match.notes.map((n) => {
                const ex = m.extras.get(n.expected.id);
                const tech = m.techniques?.checks.find((c) => c.expectedId === n.expected.id);
                return (
                  <tr key={n.expected.id} className="border-t border-rule">
                    <td className="pr-3">
                      {n.expected.bar}.{n.expected.beatInBar}
                    </td>
                    <td className="pr-3">
                      {stringName(n.expected.string)} {n.expected.fret}
                    </td>
                    <td className="pr-3">{n.verdict === "hit" ? n.band : n.verdict}</td>
                    <td className="pr-3">{n.offsetMs === null ? "–" : n.offsetMs > 0 ? `+${n.offsetMs}` : n.offsetMs}</td>
                    <td className="pr-3">{tech ? (tech.ok ? `${tech.expected} ok` : tech.problem) : ""}</td>
                    <td className="pr-3">{ex?.sound.join(", ")}</td>
                    <td className="pr-3">
                      {ex?.finger && ex.finger !== "unknown" ? `${ex.finger}${ex.fretGap !== null ? ` (gap ${ex.fretGap})` : ""}` : ex?.finger ?? ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-ink-muted">
          Free play: {m.played.map((p) => (p.midi === null ? "?" : p.midi)).join(" ")}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-ink-muted">Sound numbers per note</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <thead className="text-ink-muted">
            <tr>
              <th>#</th>
              <th>attack dB</th>
              <th>HF</th>
              <th>bright</th>
              <th>sustain s</th>
              <th>clarity</th>
            </tr>
          </thead>
          <tbody>
            {[...take.sound.values()].map((st) => (
              <tr key={st.id} className="border-t border-rule">
                <td>{st.id}</td>
                <td>{st.attackDb}</td>
                <td>{st.hfRatio}</td>
                <td>{st.brightness}</td>
                <td>
                  {st.sustainSec}
                  {st.cutByNext ? "+" : ""}
                </td>
                <td>{st.clarity ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

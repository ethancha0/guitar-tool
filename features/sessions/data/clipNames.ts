import type { SavedClip, Session } from "./session";

/** "Clip 3", counted per session. */
export const nextClipName = (clips: readonly SavedClip[]) => {
  const used = clips.map((c) => Number(/^Clip (\d+)$/.exec(c.name)?.[1] ?? 0));
  return `Clip ${Math.max(0, ...used) + 1}`;
};

/** When it was played, a millisecond on when that moment is already another clip's: it tells them apart. */
export function clipTime(session: Pick<Session, "startedAt" | "clips">, from: number): number {
  let at = session.startedAt + Math.round(from * 1000);
  while (session.clips.some((c) => c.recordedAt === at)) at += 1;
  return at;
}

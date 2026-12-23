/**
 * Weak-spot notes: what the player keeps getting wrong, carried between
 * sessions. The Opus session review rewrites them; this file merges its answer
 * with what was stored. Pure.
 */

import type { ReviewReply, Skill, WeakSpot } from "./protocol";

export const MAX_WEAK_SPOTS = 30;

const key = (w: Pick<WeakSpot, "skill" | "issue" | "tabId">) =>
  `${w.skill}|${w.tabId ?? ""}|${w.issue.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;

/** The spots to load for a session: this tab's and the general ones, unresolved, most seen first. */
export function spotsFor(all: readonly WeakSpot[], tabId: string | null, max = 12): WeakSpot[] {
  return all
    .filter((w) => !w.resolved && (w.tabId === null || w.tabId === tabId))
    .sort((a, b) => b.timesSeen - a.timesSeen || b.lastSeenAt - a.lastSeenAt)
    .slice(0, max);
}

/** Old notes updated with the review's: seen again counts up, fixed ones are marked resolved. */
export function mergeReview(old: readonly WeakSpot[], reply: ReviewReply, tabId: string | null, now: number): WeakSpot[] {
  const byKey = new Map(old.map((w) => [key(w), { ...w }]));
  for (const r of reply.weakSpots) {
    const w: WeakSpot = {
      skill: r.skill,
      issue: r.issue.trim(),
      tabId: r.thisTabOnly ? tabId : null,
      timesSeen: 1,
      lastSeenAt: now,
      resolved: r.resolved,
    };
    const k = key(w);
    const prev = byKey.get(k);
    if (prev) {
      prev.resolved = r.resolved;
      if (!r.resolved) {
        prev.timesSeen++;
        prev.lastSeenAt = now;
      }
    } else if (!r.resolved) {
      byKey.set(k, w);
    }
  }
  return [...byKey.values()]
    .sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.lastSeenAt - a.lastSeenAt)
    .slice(0, MAX_WEAK_SPOTS);
}

const LABEL: Record<Skill, string> = {
  timing: "My timing",
  notes: "My notes",
  fingering: "My fingering",
  posture: "My hand position",
  "hammer-on": "Hammer-ons",
  "pull-off": "Pull-offs",
  slide: "Slides",
  slap: "My slap",
  sound: "My sound",
  reading: "Reading",
};

/** A weak spot as a button: "My muting". */
export function spotLabel(w: WeakSpot): string {
  return w.skill === "sound" && /ring|mut/i.test(w.issue) ? "My muting" : LABEL[w.skill];
}

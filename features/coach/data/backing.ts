"use client";

/**
 * The song's own recording under a take. The click's track stays the clock everything is graded
 * against; the recording is steered to it, because a band speeds up and slows down and the click
 * doesn't. The sync map made for the player says where each beat is in the recording.
 *
 *  - It's heard before beat 1 too: the bars of the song that lead to theirs are the best count-in
 *    there is. It stays silent only until it's in step, a fraction of a second.
 *  - Small errors are closed by playing a touch faster or slower, big ones by jumping.
 *  - Only a recording that has been lined up with the tab is used. With just a guess at where the
 *    song starts, they'd be playing to one beat and graded on another.
 */

import { fetchSyncMapFromAccount } from "@/features/library/data/supabaseSongStore";
import { getAudioSync, type StoredSyncMap } from "@/features/library/data/songStore";
import { heardAheadSec } from "@/features/player/data/audioClock";
import { playLikeASong } from "@/features/player/data/audioEngine";
import { getBackingAudio } from "@/features/player/data/audioStore";
import { setPreservesPitch } from "@/features/player/data/backingSync";
import { buildPlaybackSyncMap } from "@/features/player/data/buildSyncMap";
import { toPlaybackAudio } from "@/features/player/data/playbackAudio";
import type { SyncMap } from "@/features/player/data/syncMap";

/** Under this it's steered by speed, over it by jumping. A jump is heard, so later it takes more. */
const JUMP_SILENT_SEC = 0.08;
const JUMP_HEARD_SEC = 0.25;
/** How hard the speed leans on an error, and the most it may: more is heard as a wobble. */
const LEAN = 0.8;
const MAX_LEAN = 0.06;
const STEER_EVERY_SEC = 0.2;
/** Heard from here on even if it isn't quite in step: they need it for beat 1. */
const COME_IN_SEC = 0.05;
/** Bars of the song before theirs, every time. */
export const LEAD_BARS = 2;
/** From the top: no longer than this, or a song whose bass comes in late is all waiting. */
const LONGEST_RUNWAY_SEC = 90;
/** The click under the music: there to hold on to, not to cover it. */
export const CLICK_UNDER_MUSIC = 0.35;

export const NO_RECORDING = "This song has no recording here, so there's no music to play.";
export const NOT_LINED_UP = "The recording isn't lined up with the tab yet. Open the song in the player once, then try again.";

/** Whole bars of the song before `startSec`, for a start from the top. `barSec`: one bar as written. */
export function runwayBars(startSec: number, barSec: number, ratio: number): number {
  const all = Math.floor(startSec / barSec + 0.05);
  return Math.max(0, Math.min(all, Math.floor((LONGEST_RUNWAY_SEC * ratio) / barSec)));
}

/** Where the recording should be, `t` seconds after beat 1, and how fast it moves there. Zero where it has none of the song. */
export function musicAt(map: Pick<SyncMap, "scoreTimeToAudioTime" | "slopeAtScoreTime" | "holds">, startSec: number, ratio: number, t: number): { at: number; rate: number } {
  const score = startSec + t * ratio;
  return { at: map.scoreTimeToAudioTime(score), rate: map.holds(score) ? map.slopeAtScoreTime(score) * ratio : 0 };
}

/** The map without its swung sixteenths. The recording is sped up and slowed down along it, and would warble with each of them. */
export function beatsOnly(stored: StoredSyncMap | null): StoredSyncMap | null {
  return stored && { ...stored, points: stored.points.filter((p) => !p.swing) };
}

/** What to do about being `error` seconds ahead (positive) of where it should be. */
export function steer(error: number, rate: number, heard: boolean): { jump: boolean; rate: number } {
  if (Math.abs(error) > (heard ? JUMP_HEARD_SEC : JUMP_SILENT_SEC)) return { jump: true, rate };
  return { jump: false, rate: rate * (1 - Math.max(-MAX_LEAN, Math.min(MAX_LEAN, error * LEAN))) };
}

/** One take's music. */
export interface MusicRun {
  /** Call every frame with the seconds since beat 1 (negative in the count-in). True while it's heard. */
  tick(t: number): boolean;
  stop(): void;
}

export class SongBacking {
  private constructor(
    private readonly el: HTMLAudioElement,
    private readonly url: string,
    private readonly map: SyncMap,
  ) {}

  /** The song's recording, or a plain sentence about why there isn't one. */
  static async load(songId: string): Promise<SongBacking | string> {
    const blob = await getBackingAudio(songId);
    if (!blob) return NO_RECORDING;
    // The map lives with the account; this device may not have opened the player yet.
    const sync = getAudioSync(songId);
    const stored = sync?.syncMap ?? (await fetchSyncMapFromAccount(songId, sync?.tab).catch(() => null));
    const { syncMap, syncSource } = buildPlaybackSyncMap({ stored: beatsOnly(stored ?? null), offsetMs: 0, scoreEndSec: stored?.scoreEndSec ?? 0, audioDurationSec: stored?.audioDurationSec ?? 0 });
    if (!syncMap || syncSource !== "dtw") return NOT_LINED_UP;
    const url = URL.createObjectURL((await toPlaybackAudio(blob)).blob);
    const el = new Audio(url);
    el.preload = "auto";
    setPreservesPitch(el);
    return new SongBacking(el, url, syncMap);
  }

  /** `startSec`: the section's first bar on the score. `ratio`: the click's tempo over the written one. */
  begin(startSec: number, ratio: number): MusicRun {
    const { el, map } = this;
    let heard = false;
    let steeredAt = -Infinity;
    let playing = false;
    let over = false;
    el.pause();
    el.muted = true;
    // As the click does, or the two are apart.
    playLikeASong(el);
    return {
      tick: (t) => {
        if (over) return false;
        const want = musicAt(map, startSec, ratio, t);
        // The song's first bar: the recording hasn't begun yet while the count-in runs. Or
        // it doesn't have this part of the tab.
        if (want.at <= 0 || !(want.rate > 0)) {
          if (playing) el.pause();
          playing = heard = false;
          el.muted = true;
          return false;
        }
        if (!playing) {
          playing = true;
          el.currentTime = want.at;
          el.playbackRate = want.rate;
          void el.play().catch(() => (over = true));
          steeredAt = t;
          return false;
        }
        if (!heard && t >= -COME_IN_SEC) {
          heard = true;
          el.muted = false;
        }
        if (t - steeredAt >= STEER_EVERY_SEC && !el.seeking) {
          steeredAt = t;
          const s = steer(el.currentTime + heardAheadSec(el, want.rate) - want.at, want.rate, heard);
          if (s.jump) el.currentTime = want.at;
          else if (!heard) {
            heard = true;
            el.muted = false;
          }
          el.playbackRate = s.rate;
        }
        return heard;
      },
      stop: () => {
        over = true;
        el.pause();
        el.muted = true;
      },
    };
  }

  dispose(): void {
    this.el.pause();
    this.el.removeAttribute("src");
    URL.revokeObjectURL(this.url);
  }
}

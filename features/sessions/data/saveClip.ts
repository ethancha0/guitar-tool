"use client";

/**
 * Keeps a stretch of a session as a recording of its own: raw bass, picture, and
 * where the song was, so the editor can still change everything about it. It goes
 * where takes go, and stays when the session is deleted.
 */

import { recordingKey, recordingKeys } from "@/features/player/data/playAlong/recordingStore";
import { cleanRecordingName, type Recording } from "@/features/player/data/playAlong/recordings";
import { takeStore } from "@/features/player/data/playAlong/takeStore";
import type { Guide } from "@/features/studio/data/guide";
import { clipTime, nextClipName } from "./clipNames";
import { cutFilm } from "./film";
import { takeOf, type SavedClip, type Span } from "./session";
import { addSavedClip, type SessionMedia } from "./sessionStore";
import { readSound } from "./sound";

/** Past every number this part's takes have, read from the takes themselves: a used one would replace its take. */
async function nextNumber(songId: string, track: number): Promise<number> {
  const mine = recordingKey(songId, track, 0).slice(0, -1);
  const used = (await recordingKeys()).filter((k) => k.startsWith(mine)).map((k) => Number(k.slice(mine.length)) || 0);
  return Math.max(0, takeStore()?.lastNumber(songId, track) ?? 0, ...used) + 1;
}

export async function saveClip(media: SessionMedia, span: Span, name: string, guide: Guide | null): Promise<SavedClip> {
  const { session, sound, films } = media;
  const store = takeStore();
  if (!store) throw new Error("This browser can’t keep recordings.");
  const sr = session.sampleRate;
  const from = Math.round(span.from * sr);
  const samples = await readSound(sound, from, Math.round(span.to * sr));
  if (!samples.length) throw new Error("There is no sound here.");
  const take = takeOf(session, samples, from / sr);
  const video = await cutFilm(session, films, span).catch((err) => {
    console.warn("[session] this clip’s picture can’t be read", err);
    return null;
  });
  const bars = (guide?.bars ?? []).filter((b) => b.sec >= span.from - 0.05 && b.sec < span.to - 0.05).map((b) => b.bar);
  const barRange = bars.length ? { from: bars.reduce((a, b) => Math.min(a, b)), to: bars.reduce((a, b) => Math.max(a, b)) } : null;
  const clip: SavedClip = {
    ...span,
    recordedAt: clipTime(session, span.from),
    number: await nextNumber(session.songId, session.track),
    name: cleanRecordingName(name) ?? nextClipName(session.clips),
  };
  const rec: Recording = {
    ...take,
    id: 0,
    number: clip.number,
    pass: 1,
    notes: [],
    accuracyPct: 0,
    bars: barRange ?? { from: 1, to: 1 },
    scored: false,
    barRange,
    name: clip.name,
    // Picked out by hand, so never dropped to make room.
    pinned: true,
    recordedAt: clip.recordedAt,
    ...(video ? { video } : {}),
  };
  await store.save(session.songId, session.track, rec);
  await addSavedClip(session.id, clip);
  return clip;
}

/**
 * What a take looks like as files in the player's own folder, and back again.
 * Pure. See docs/recording-studio-plan.md, step 8.
 *
 *   Focus Riff/
 *     2026-12-24 Take 5.mp4    the camera's picture, with the bass as its sound
 *     2026-12-24 Take 5.wav    the original bass, 24-bit
 *     2026-12-24 Take 5.json   everything else: which take it is, bars, pin
 *
 * The `.json` says which take it is, never a file's name, so files can be renamed
 * and moved about in Finder.
 */

import type { RecordingMeta } from "./recordingIndex";
import { recordingName, type Recording } from "./recordings";
import { takeRate } from "./takeRecorder";

export const SIDECAR_VERSION = 1;

/** A media file, with its size so it is still found under another name. */
export interface FileRef {
  name: string;
  size: number;
}

/** What the `.json` beside a take holds. */
export interface Sidecar {
  app: "fretly";
  version: number;
  songId: string;
  songTitle: string;
  track: number;
  sampleCount: number;
  /** The recording without its samples and picture. */
  take: Omit<Recording, "id" | "samples" | "video">;
  sound: FileRef;
  video?: FileRef & { mimeType: string; startSec: number };
}

/** The same take, whichever address or browser it was made in. */
export const folderKey = (songId: string, track: number, recordedAt: number) =>
  `folder\u0000${songId}\u0000${track}\u0000${recordedAt}`;
/** A file of the player's own that has no `.json`. */
export const looseKey = (path: string) => `file\u0000${path}`;
export const isLooseKey = (key: string) => key.startsWith("file\u0000");

const MAX_NAME = 80;

/** A name Finder, Windows and synced drives all accept. */
export function safeFileName(name: string, fallback: string): string {
  const clean = name
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[. ]+/, "");
  const short = [...clean].slice(0, MAX_NAME).join("").replace(/[. ]+$/, "").trim();
  return short || fallback;
}

/** "2026-12-24 Take 5", by the clock where it was made. */
export function takeFileName(rec: Pick<Recording, "number" | "pass" | "name" | "recordedAt">): string {
  const d = new Date(rec.recordedAt ?? 0);
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return `${day} ${safeFileName(recordingName(rec), `Take ${rec.number}`)}`;
}

/** macOS and Windows treat "Take 1" and "take 1" as the same file. */
const fold = (s: string) => s.normalize("NFC").toLowerCase();
const stem = (name: string) => name.replace(/\.[^.]+$/, "");

/** `base`, or "base 2" and so on when a file there already has that name. */
export function freeName(base: string, existing: Iterable<string>): string {
  const taken = new Set([...existing].flatMap((n) => [fold(n), fold(stem(n))]));
  if (!taken.has(fold(base))) return base;
  for (let i = 2; ; i++) if (!taken.has(fold(`${base} ${i}`))) return `${base} ${i}`;
}

export function makeSidecar(
  songId: string,
  songTitle: string,
  track: number,
  rec: Omit<Recording, "id">,
  sound: FileRef,
  video?: FileRef,
): Sidecar {
  const { samples, video: clip, ...rest } = rec as Recording;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, ...take } = rest;
  return {
    app: "fretly",
    version: SIDECAR_VERSION,
    songId,
    songTitle,
    track,
    sampleCount: samples.length,
    take,
    sound,
    ...(clip && video ? { video: { ...video, mimeType: clip.mimeType, startSec: clip.startSec } } : {}),
  };
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isRef = (x: unknown): x is Record<string, unknown> & FileRef =>
  isObject(x) && typeof x.name === "string" && isNumber(x.size);

/** Null for any other JSON, a damaged one, or one from a newer version. */
export function parseSidecar(text: string): Sidecar | null {
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(x) || x.app !== "fretly" || !isNumber(x.version) || x.version > SIDECAR_VERSION) return null;
  const t = x.take;
  const ok =
    typeof x.songId === "string" &&
    isNumber(x.track) &&
    isNumber(x.sampleCount) &&
    isRef(x.sound) &&
    isObject(t) &&
    isNumber(t.number) &&
    isNumber(t.pass) &&
    isNumber(t.recordedAt) &&
    isNumber(t.sampleRate) &&
    t.sampleRate > 0 &&
    isNumber(t.startCtx) &&
    isNumber(t.endCtx) &&
    isNumber(t.latencySec) &&
    Array.isArray(t.markers) &&
    Array.isArray(t.notes) &&
    (t.barRange === null || isObject(t.barRange)) &&
    (x.video === undefined || (isRef(x.video) && typeof x.video.mimeType === "string" && isNumber(x.video.startSec)));
  return ok ? (x as unknown as Sidecar) : null;
}

const VIDEO = /\.(mp4|m4v|mov|webm)$/i;
const SOUND = /\.(wav|m4a|mp3|aac|flac)$/i;
/** What the browser can play. AIFF, GarageBand's other format, it can't. */
export const mediaKind = (name: string): "video" | "sound" | null =>
  name.startsWith(".") ? null : VIDEO.test(name) ? "video" : SOUND.test(name) ? "sound" : null;

/** A file as found in the folder. `dir` is the song's folder, "" for the top. */
export interface FoundFile {
  dir: string;
  name: string;
  size: number;
  modified: number;
}
export const pathOf = (f: Pick<FoundFile, "dir" | "name">) => (f.dir ? `${f.dir}/${f.name}` : f.name);

export interface FoundTake {
  key: string;
  sidecar: Sidecar;
  json: FoundFile;
  sound: FoundFile;
  /** Missing when the clip was deleted in Finder: the sound still plays. */
  video?: FoundFile;
}

/**
 * Puts takes back together. A file named in a `.json` but no longer there is
 * looked for by its exact size and type, beside it first and then anywhere, so
 * renaming or moving one in Finder doesn't lose it. Media nobody claims is `loose`.
 */
export function pairFiles(
  media: readonly FoundFile[],
  sidecars: ReadonlyArray<{ file: FoundFile; sidecar: Sidecar }>,
): { takes: FoundTake[]; loose: FoundFile[]; broken: FoundFile[] } {
  const free = new Set(media.filter((f) => mediaKind(f.name)));
  const named = (dir: string, ref: FileRef) =>
    [...free].find((f) => f.dir === dir && fold(f.name) === fold(ref.name));
  const bySize = (dir: string, ref: FileRef) => {
    const ext = fold(ref.name.slice(ref.name.lastIndexOf(".")));
    const same = [...free].filter((f) => f.size === ref.size && fold(f.name).endsWith(ext));
    return same.find((f) => f.dir === dir) ?? same[0];
  };

  // Names first, for every take, so a guess never takes a file another one names.
  const rows = sidecars.map(({ file, sidecar }) => {
    const claim = (ref?: FileRef) => {
      const f = ref && named(file.dir, ref);
      if (f) free.delete(f);
      return f;
    };
    return { file, sidecar, sound: claim(sidecar.sound), video: claim(sidecar.video) };
  });
  const takes = new Map<string, FoundTake>();
  const broken: FoundFile[] = [];
  for (const r of rows) {
    const guess = (ref?: FileRef) => {
      const f = ref && bySize(r.file.dir, ref);
      if (f) free.delete(f);
      return f;
    };
    const sound = r.sound ?? guess(r.sidecar.sound);
    const video = r.video ?? guess(r.sidecar.video);
    const key = folderKey(r.sidecar.songId, r.sidecar.track, r.sidecar.take.recordedAt!);
    // No sound left, or a copy of a take already found: its other files stay visible.
    if (!sound || takes.has(key)) {
      if (sound) free.add(sound);
      if (video) free.add(video);
      if (!sound) broken.push(r.file);
      continue;
    }
    takes.set(key, { key, sidecar: r.sidecar, json: r.file, sound, ...(video ? { video } : {}) });
  }
  return { takes: [...takes.values()], loose: [...free], broken };
}

export function metaOfFound(t: FoundTake): RecordingMeta {
  const { take, songId, track, sampleCount } = t.sidecar;
  return {
    key: t.key,
    songId,
    track,
    number: take.number,
    pass: take.pass,
    ...(take.name ? { name: take.name } : {}),
    pinned: !!take.pinned,
    recordedAt: take.recordedAt!,
    sec: sampleCount / take.sampleRate,
    barRange: take.barRange,
    rate: takeRate(take),
    video: !!t.video,
    bytes: t.sound.size + (t.video?.size ?? 0) + t.json.size,
    folder: { dir: t.sound.dir, file: (t.video ?? t.sound).name },
  };
}

/** Its length isn't known until a player opens it. `songId` is "" when no song matches its folder. */
export function metaOfLoose(f: FoundFile, songId: string): RecordingMeta {
  const key = looseKey(pathOf(f));
  return {
    key,
    songId: songId || `folder:${f.dir}`,
    track: 0,
    number: 0,
    pass: 1,
    name: stem(f.name),
    pinned: false,
    recordedAt: f.modified,
    sec: 0,
    barRange: null,
    rate: 1,
    video: mediaKind(f.name) === "video",
    bytes: f.size,
    folder: { dir: f.dir, file: f.name },
    loose: true,
  };
}

/** The whole recording from its `.json`, sound and clip. */
export function recordingOf(s: Sidecar, samples: Float32Array, clip: Blob | undefined): Omit<Recording, "id"> {
  return {
    ...s.take,
    samples,
    ...(clip && s.video ? { video: { blob: clip, mimeType: s.video.mimeType, startSec: s.video.startSec } } : {}),
  };
}

/** The newest that fit, for the player's panel; the library shows them all. */
export function newestThatFit<T extends { sec: number }>(newestFirst: readonly T[], max: number, maxSec: number): T[] {
  const out: T[] = [];
  let total = 0;
  for (const r of newestFirst) {
    total += r.sec;
    if (out.length && (out.length >= max || total > maxSec)) break;
    out.push(r);
  }
  return out;
}


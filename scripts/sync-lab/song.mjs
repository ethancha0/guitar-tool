// The lab's song: a bass tab with an uneven rhythm, and a "recording" with a short blip
// wherever the tab has a note. The rhythm never repeats, so a few blips are enough to say
// which moment of the song is being heard.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as alphaTab from "@coderline/alphatab";
import ffmpeg from "ffmpeg-static";

const BPM = 114;
const BARS = 48;
export const BEATS_PER_BAR = 4;
const BEAT_SEC = 60 / BPM;
const RATE = 44100;

/** The ways a beat is played: where its notes start, in sixteenths, and how long they last. */
const RHYTHMS = [
  [[0, 4]],
  [[0, 2], [2, 2]],
  [[0, 2], [2, 1], [3, 1]],
  [[0, 1], [1, 1], [2, 2]],
];

/** The same numbers on every run. */
function dice(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/** The recording's tempo wanders by 2.5% around the tab's, and it starts 1.7 s in. */
const heardAt = (tabSec) => 1.7 + tabSec + 0.15 * Math.sin((2 * Math.PI * tabSec) / 37);

/** Between two points a map runs straight, in the app too. */
export function along(points, value, from, to) {
  let i = points.findIndex((p) => p[from] >= value);
  if (i < 0) i = points.length - 1;
  const [a, b] = [points[Math.max(0, i - 1)], points[Math.max(1, i)]];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}

export function makeSong() {
  const roll = dice(7);
  const beats = BARS * BEATS_PER_BAR;
  const points = Array.from({ length: beats + 1 }, (_, i) => ({
    scoreTime: i * BEAT_SEC,
    audioTime: heardAt(i * BEAT_SEC),
  }));

  let tex = `\\title "Sync lab" \\tempo ${BPM} \\track "Bass" \\staff {tabs} \\tuning G2 D2 A1 E1 \\instrument 33 `;
  const notes = [];
  for (let beat = 0; beat < beats; beat++) {
    for (const [start, length] of RHYTHMS[Math.floor(roll() * RHYTHMS.length)]) {
      const string = 3 + Math.floor(roll() * 2);
      tex += `${Math.floor(roll() * 8)}.${string}.${16 / length} `;
      notes.push(along(points, (beat + start / 4) * BEAT_SEC, "scoreTime", "audioTime"));
    }
    if (beat % BEATS_PER_BAR === BEATS_PER_BAR - 1) tex += "| ";
  }

  const importer = new alphaTab.importer.AlphaTexImporter();
  const settings = new alphaTab.Settings();
  importer.initFromString(tex, settings);
  const tab = new alphaTab.exporter.Gp7Exporter().export(importer.readScore(), settings);

  const durationSec = points.at(-1).audioTime + 2;
  return {
    tab: Buffer.from(tab),
    mp3: record(notes, durationSec, roll),
    points,
    /** When each note, beat and bar is heard, in seconds of the recording. */
    notes,
    beats: points.slice(0, -1).map((p) => p.audioTime),
    bars: points.slice(0, -1).filter((_, i) => i % BEATS_PER_BAR === 0).map((p) => p.audioTime),
    durationSec,
    scoreEndSec: beats * BEAT_SEC,
  };
}

/**
 * On the left channel only, so that the right one has nothing but what the app adds.
 * Under the blips is a rumble whose loudness jumps about. It makes the mp3 spend far more
 * on some moments than on others, and that is what browsers get lost in when they jump.
 */
function record(notes, durationSec, roll) {
  const frames = Math.round(durationSec * RATE);
  const left = new Float32Array(frames);
  let level = 0;
  let until = 0;
  let [low, lower] = [0, 0];
  for (let i = 0; i < frames; i++) {
    if (i >= until) {
      level = roll() < 0.4 ? 0 : 2 * roll();
      until = i + (0.2 + roll() * 1.3) * RATE;
    }
    // Two filters, which leave little of it at the pitch of the blips.
    low += 0.08 * (level * (2 * roll() - 1) - low);
    lower += 0.08 * (low - lower);
    left[i] = lower;
  }
  for (const at of notes) {
    const from = Math.round(at * RATE);
    for (let i = 0; i < 220; i++) left[from + i] += 0.6 * Math.sin((2 * Math.PI * 5000 * i) / RATE);
  }

  const pcm = new Int16Array(frames * 2);
  left.forEach((s, i) => (pcm[2 * i] = Math.round(32767 * Math.max(-1, Math.min(1, s)))));
  const dir = mkdtempSync(path.join(tmpdir(), "sync-lab-"));
  try {
    // By way of a file: the encoder goes back to its start to write the index.
    writeFileSync(path.join(dir, "song.pcm"), pcm);
    const input = ["-f", "s16le", "-ar", String(RATE), "-ac", "2", "-i", path.join(dir, "song.pcm")];
    const output = ["-c:a", "libmp3lame", "-q:a", "2", "-joint_stereo", "0", path.join(dir, "song.mp3")];
    execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", ...input, ...output]);
    return readFileSync(path.join(dir, "song.mp3"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

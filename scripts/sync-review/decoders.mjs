// Do the player and the aligner hear a file start at the same moment? The aligner gets a recording
// through ffmpeg, the player an mp3 through decodeAudioData, and the rest as it is.
// Makes one song of blips, writes it as files of many kinds, and finds the blips in what each gives.
//   node scripts/sync-review/decoders.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import ffmpeg from "ffmpeg-static";

const { chromium } = createRequire(`${execFileSync("npm", ["root", "-g"]).toString().trim()}/`)("playwright");
const dir = mkdtempSync(path.join(tmpdir(), "decoders-"));
const run = (...a) => execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const RATE = 48000;
const at = Array.from({ length: 30 }, (_, i) => 0.5 + i * 0.61);
const pcm = new Int16Array(20 * RATE);
for (const t of at) for (let i = 0; i < 240; i++) pcm[Math.round(t * RATE) + i] = 20000 * Math.sin((2 * Math.PI * 3000 * i) / RATE);
writeFileSync(`${dir}/song.pcm`, pcm);
const from = ["-f", "s16le", "-ar", String(RATE), "-ac", "1", "-i", `${dir}/song.pcm`];
const kinds = {
  "mp3 192k 44.1": ["-ar", "44100", "-b:a", "192k", "x.mp3"],
  "mp3 192k 48": ["-b:a", "192k", "x.mp3"],
  "mp3 VBR": ["-ar", "44100", "-q:a", "2", "x.mp3"],
  "mp3 without its info frame": ["-ar", "44100", "-b:a", "192k", "-write_xing", "0", "x.mp3"],
  "mp3 22 kHz": ["-ar", "22050", "-b:a", "64k", "x.mp3"],
  "m4a (AAC)": ["-c:a", "aac", "-b:a", "160k", "x.m4a"],
  "webm (Opus)": ["-c:a", "libopus", "-b:a", "128k", "x.webm"],
  "ogg (Vorbis)": ["-c:a", "libvorbis", "x.ogg"],
  flac: ["-c:a", "flac", "x.flac"],
};
const middle = (v) => v.sort((a, b) => a - b)[v.length >> 1];
function late(x, rate) {
  return 1000 * middle(at.map((t) => {
    let e = 0, m = 0;
    for (let i = Math.round((t - 0.1) * rate); i < (t + 0.1) * rate; i++) { const p = (x[i] ?? 0) ** 2; e += p; m += p * i; }
    return m / e / rate - t - 0.0025;
  }));
}
const browser = await chromium.launch({ channel: "chromium", args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
console.log(`${"ms after the truth".padEnd(30)}aligner  player  apart`);
for (const [name, args] of Object.entries(kinds)) {
  const file = path.join(dir, args.at(-1));
  run(...from, ...args.slice(0, -1), file);
  const wav = path.join(dir, "a.wav");
  run("-i", file, "-vn", "-ac", "1", "-ar", "22050", "-sample_fmt", "s16", "-c:a", "pcm_s16le", "-f", "s16le", wav);
  const b = readFileSync(wav);
  const a = late(new Int16Array(b.buffer, b.byteOffset, b.length >> 1), 22050);
  const got = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    try {
      const d = await new AudioContext({ sampleRate: 48000 }).decodeAudioData(bytes.buffer);
      return Array.from(d.getChannelData(0));
    } catch (e) { return String(e); }
  }, readFileSync(file).toString("base64"));
  if (typeof got === "string") console.log(name.padEnd(30) + a.toFixed(1).padStart(7) + "  " + got);
  else { const p = late(got, 48000); console.log(name.padEnd(30) + [a, p, p - a].map((v) => v.toFixed(1).padStart(7)).join(" ")); }
}
await browser.close();

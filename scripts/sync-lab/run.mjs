// Is everything the app plays heard together with the song? The real player, in a real
// browser, at a sound card that exists only in software. See README.md.
//   node scripts/sync-lab/run.mjs [metronome] [synth] [count-in] [takes] [--slow] [--url …] [--keep …]
import { execSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { clicksOff, cursorOff, median, place, plucks, split, starts } from "./measure.mjs";
import { makeSong } from "./song.mjs";
import { openSoundCard, RATE } from "./soundcard.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ID = "sync-lab";
const TRACK = 0;
/** How loud a blip is at least. The song's and a take's are 0.6. */
const BLIP = 0.2;
/** Further out than this is flagged. The faults that the lab was made for were 36 ms and more. */
const TOO_FAR_MS = 25;

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
let url = option("--url");
const keep = option("--keep");
const slow = args.includes("--slow");
const only = args.filter((a) => !a.startsWith("--"));

/** From the browser to the speaker. What it had sent before a jump is still heard for this long. */
const CARD_DELAY_SEC = slow ? 0.15 : 0.03;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the player is made to do. A step is what, with which value, and how many seconds to listen. */
const CHECKS = {
  metronome: {
    settings: { metronome: true },
    steps: [["play", 0, 5], ["jump", 21, 5], ["jump", 7, 5], ["jump", 38, 5], ["speed", 0.75, 7], ["speed", 0.5, 8]],
    judge: judgeClicks,
  },
  synth: { settings: { synth: true }, steps: [["play", 0, 6], ["jump", 21, 7]], judge: judgeSynth },
  "count-in": {
    settings: { countIn: true },
    steps: [["place", 7, 1], ["play", 0, 6], ["pause", 0, 1], ["speed", 0.75, 1], ["place", 21, 1], ["play", 0, 7]],
    judge: judgeCountIn,
  },
  takes: {
    settings: { takes: [1, 0.75, 0.5].map((rate, i) => ({ rate, from: 30 + 12 * i })) },
    steps: [],
    judge: judgeTakes,
  },
};

const song = makeSong();
const version = Number(/ALIGNER_VERSION = (\d+)/.exec(readFileSync(`${ROOT}/features/player/data/alignerVersion.ts`, "utf8"))[1]);
const results = [];
let server;
const card = await openSoundCard({ slow });
try {
  url ??= await startServer();
  const browser = await playwright().chromium.launch({
    channel: "chromium",
    ignoreDefaultArgs: ["--mute-audio"],
    args: ["--autoplay-policy=no-user-gesture-required"],
    env: { ...process.env, ...card.env },
  });
  console.log(`Chromium ${browser.version()}, ${slow ? "a sound card 150 ms behind" : "an ordinary sound card"}\n`);
  for (const [name, check] of Object.entries(CHECKS)) {
    if (!only.length || only.includes(name)) await run(browser, name, check);
  }
  await browser.close();
} finally {
  card.close();
  if (server) process.kill(-server.pid);
}

const ms = (value) => (Number.isFinite(value) ? String(Math.round(value) || 0) : "none");
process.exitCode = results.length ? 0 : 1;
console.log(`${"Milliseconds after the song (minus: before it)".padEnd(56)}middle   from, to`);
for (const { what, values, known } of results) {
  const middle = values.length ? median(values) : NaN;
  const range = values.length > 1 ? `${ms(Math.min(...values))}, ${ms(Math.max(...values))}` : "";
  const fine = Math.abs(middle) <= TOO_FAR_MS;
  if (!fine && !known) process.exitCode = 1;
  console.log(`${what.padEnd(56)}${ms(middle).padStart(6)}   ${range.padEnd(10)}${known ?? (fine ? "" : "TOO FAR")}`);
}

/** Playwright isn't one of the app's packages. */
function playwright() {
  for (const from of [`${ROOT}/`, `${execSync("npm root -g").toString().trim()}/`]) {
    try {
      return createRequire(from)("playwright");
    } catch {
      // Try the next place.
    }
  }
  throw new Error("Playwright is needed: npm install --no-save playwright && npx playwright install chromium");
}

async function startServer() {
  const port = 3199;
  const base = `http://localhost:${port}`;
  server = spawn("npx", ["next", "dev", "-p", String(port)], { cwd: ROOT, detached: true, stdio: "ignore" });
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${base}/progress`).then((r) => r.ok, () => false)) return base;
    await wait(500);
  }
  throw new Error("The app didn't start. Is `next dev` running already? Then pass --url with its address.");
}

async function run(browser, name, { settings, steps, judge }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // Nothing here may reach Songsterr, YouTube or an account.
  await context.route((to) => to.origin !== url || /\/api\/(songsterr|youtube)/.test(to.pathname), (r) => r.abort());
  await context.route("**/sync-lab-setup", (r) => r.fulfill({ contentType: "text/html", body: "" }));
  const page = await context.newPage();
  page.on("pageerror", (err) => console.error(`error in the page: ${err.message}`));

  await page.goto(`${url}/sync-lab-setup`);
  const { points, notes, durationSec, scoreEndSec } = song;
  await page.evaluate(putSong, {
    id: ID,
    track: TRACK,
    version,
    song: { points, notes, durationSec, scoreEndSec, tab: song.tab.toString("base64"), mp3: song.mp3.toString("base64") },
    settings,
  });
  await page.goto(`${url}/player/${ID}`);
  await page.waitForFunction(
    () => window.__alphaTabApi?.isReadyForPlayback && document.querySelector("audio")?.readyState >= 3,
    null,
    { timeout: 90_000 },
  );
  await wait(2000);
  await page.mouse.click(5, 5); // the page may only sound after a click

  const heard = card.record();
  await wait(400);
  const log = [];
  if (settings.takes) await page.getByRole("button", { name: /^recordings/i }).first().click();
  for (const [i, take] of (settings.takes ?? []).entries()) log.push(await playTake(page, heard, take, i));
  for (const [step, arg, seconds] of steps) {
    log.push({ step, arg, t: heard.seconds(), ...(await page.evaluate(doStep, { step, arg, seconds })) });
  }
  const sound = await heard.stop();
  if (keep) {
    writeFileSync(path.join(keep, `${name}.f32`), sound);
    writeFileSync(path.join(keep, `${name}.json`), JSON.stringify(log));
  }
  await context.close();

  const { app, song: played } = split(sound);
  const end = app.length / RATE;
  const parts = log.map((l, i) => ({ ...l, before: log[i - 1], to: (log[i + 1]?.t ?? end) - 0.1 }));
  judge(parts.filter((l) => l.playing), app, played);
}

/** Puts the song in the browser's storage, the way importing it does. Runs in the page. */
async function putSong({ id, track, version, song, settings }) {
  const open = (name, make) =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => make(request.result);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const put = (db, store, row, key) =>
    new Promise((resolve, reject) => {
      const change = db.transaction(store, "readwrite");
      change.objectStore(store).put(row, key);
      change.oncomplete = resolve;
      change.onerror = () => reject(change.error);
    });
  const save = (key, value) => localStorage.setItem(`learn-bass.${key}`, JSON.stringify(value));

  const bytes = Uint8Array.from(atob(song.mp3), (c) => c.charCodeAt(0)).buffer;
  const audio = await open("learn-bass", (db) => db.createObjectStore("backing-audio"));
  await put(audio, "backing-audio", { bytes, type: "audio/mpeg" }, id);
  audio.close();

  save("imported-songs", [
    {
      id, title: "Sync lab", artist: "Nobody", durationSec: song.durationSec, bpm: 114, difficulty: "intermediate",
      hasAudio: true, hasTab: true, tabData: song.tab, createdAt: 1, tabFileName: "lab.gp", audioFileNames: ["lab.mp3"],
    },
  ]);
  save("audio-sync", {
    [id]: {
      offsetMs: 0, dtwStatus: "ready", realignedFor: version, backingVol: 1, backingMuted: false,
      synthMuted: !settings.synth, synthVol: 0.9,
      syncMap: {
        points: song.points, method: "dtw:lab", status: "ok", scoreEndSec: song.scoreEndSec,
        audioDurationSec: song.durationSec, createdAt: Date.now(), alignerVersion: version,
      },
    },
  });
  save("metronome", { on: !!settings.metronome, volume: 0.8, eighths: false });
  localStorage.setItem("learn-bass.count-in", settings.countIn ? "1" : "0");

  const takes = await open("learn-bass-recordings", (db) =>
    db.createObjectStore("recordings", { keyPath: "key" }).createIndex("songId", "songId"),
  );
  for (const [i, { rate, from }] of (settings.takes ?? []).entries()) {
    // A blip wherever someone playing exactly along would have played a note.
    const sampleRate = 48000;
    const samples = new Float32Array(9 * sampleRate);
    for (const note of song.notes) {
      const at = Math.round((0.5 + (note - from) / rate) * sampleRate);
      if (at < 0 || at + 240 >= samples.length) continue;
      for (let k = 0; k < 240; k++) samples[at + k] = 0.6 * Math.sin((2 * Math.PI * 3000 * k) / sampleRate);
    }
    const number = 900 + i;
    await put(takes, "recordings", {
      key: `${id}\u0000${track}\u0000${number}`, songId: id, track, savedAt: Date.now(),
      take: {
        sampleRate, samples, startCtx: 100, endCtx: 109, latencySec: 0, exactSong: true,
        markers: [{ ctxTime: 100.5, mediaTime: from, rate, running: true }],
        number, pass: 1, notes: [], accuracyPct: 0, bars: { from: 1, to: 1 }, scored: false, barRange: null,
        recordedAt: Date.now() + i,
      },
    });
  }
  takes.close();
}

/** Runs in the page. Says where the browser then has the recording, and the cursor meanwhile. */
async function doStep({ step, arg, seconds }) {
  const api = window.__alphaTabApi;
  const audio = document.querySelector("audio");
  const bar = (n) => api.tickCache.masterBars[n - 1].start;
  if (step === "play") [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Play").click();
  if (step === "pause") api.pause();
  if (step === "jump" || step === "place") api.tickPosition = bar(arg);
  if (step === "speed") api.playbackSpeed = arg;
  const cursor = [];
  const until = performance.now() + seconds * 1000;
  while (performance.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (!audio.paused && until - performance.now() < (seconds - 1) * 1000) {
      cursor.push([api.timePosition / 1000, audio.currentTime]);
    }
  }
  return { at: audio.currentTime, rate: audio.playbackRate, playing: !audio.paused, cursor };
}

async function playTake(page, heard, { rate, from }, i) {
  await page.getByRole("button", { name: new RegExp(`Take ${900 + i}`) }).first().click();
  await wait(400);
  await page.getByRole("group", { name: "What to hear" }).getByRole("button", { name: /song/i }).first().click();
  const t = heard.seconds();
  await page.getByRole("button", { name: "Play take" }).last().click();
  await wait(7000);
  const pause = page.getByRole("button", { name: "Pause take" }).last();
  if (await pause.count()) await pause.click();
  await wait(500);
  return { rate, from, t, playing: true };
}

function judgeClicks(parts, app, played) {
  const first = [];
  for (const part of parts) {
    const place = whereItSettled(part, played);
    results.push({ what: `metronome, ${after(part)}`, values: clicksOff(app, song, place, part.rate, place.t, part.to) });
    const jumped = part.t + CARD_DELAY_SEC;
    if (part.step !== "speed") first.push(...clicksOff(app, song, place, part.rate, jumped, jumped + 0.3));
  }
  results.push({ what: "metronome, a click as it starts or jumps", values: first, known: "known fault" });
  const cursor = parts.flatMap((part) => cursorOff(part.cursor, song, part.rate));
  results.push({ what: "alphaTab, against where the browser says the song is", values: cursor });
}

function judgeSynth(parts, app, played) {
  for (const part of parts) {
    const { t: from, at } = whereItSettled(part, played);
    const own = plucks(app, from, part.to);
    results.push({ what: `synth, ${after(part)}`, values: [behindSong(own, from, at, part.rate)] });
  }
}

function judgeCountIn(parts, app, played) {
  for (const { t, to, rate, before } of parts) {
    const clicks = starts(app, t, to, 0.02, 0.09);
    const last = clicks.at(-1);
    const beat1 = last + (last - clicks[0]) / (clicks.length - 1);
    const heard = place(starts(played, last + 0.05, to, BLIP, 0.02), song.notes, beat1, rate, before.at);
    results.push({ what: `the song, after its count-in${at(rate)}`, values: [((before.at - heard) / rate) * 1000] });
  }
}

function judgeTakes(parts, app, played) {
  for (const { t, rate, from } of parts) {
    const [take, blips] = [app, played].map((x) => starts(x, t + 1, t + 6.8, BLIP, 0.02));
    const t0 = blips[0];
    const songs = place(blips, song.notes, t0, rate, from + (t0 - t - 0.5) * rate);
    results.push({ what: `a take with the song${at(rate)}`, values: [behindSong(take, t0, songs, rate)] });
  }
}

/** How late the app's own notes are when `at` is heard of the song at `t0`. They have its rhythm. */
function behindSong(own, t0, at, rate) {
  return ((at - place(own, song.notes, t0, rate, at)) / rate) * 1000;
}

/** Where in the song it is a second after a step. Until then the clock is still measuring. */
function whereItSettled({ t, to, at, rate }, played) {
  const from = t + 1;
  const blips = starts(played, from, to, BLIP, 0.02);
  return { t: from, at: place(blips, song.notes, from, rate, at - (to + 0.1 - from) * rate) };
}

function after({ step, rate }) {
  return { play: "after play", jump: "after a jump", speed: "after a change of speed" }[step] + at(rate);
}

function at(rate) {
  return rate === 1 ? "" : `, at ${rate * 100}%`;
}

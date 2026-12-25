// On an iPhone the song goes through the audio context, but the calibration's clicks don't. What
// does `currentTime` mean on each path? One WAV of clicks is played both ways at a sound card
// with a delay, and what the element says is compared with what is heard.
//   node scripts/sync-review/iphone-path.mjs
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { openSoundCard, RATE } from "../sync-lab/soundcard.mjs";
const { chromium } = createRequire(`${execSync("npm root -g").toString().trim()}/`)("playwright");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const slow of [false, true]) {
  const card = await openSoundCard({ slow });
  const browser = await chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--mute-audio"], args: ["--autoplay-policy=no-user-gesture-required"], env: { ...process.env, ...card.env } });
  const page = await browser.newPage();
  for (const through of [false, true]) {
    const heard = card.record();
    await wait(500);
    const said = await page.evaluate(async (through) => {
      const rate = 48000, pcm = new Int16Array(rate * 6);
      for (let t = 0.5; t < 6; t += 0.5) for (let i = 0; i < 240; i++) pcm[t * rate + i] = 20000 * Math.sin((2 * Math.PI * 3000 * i) / rate);
      const h = new DataView(new ArrayBuffer(44)); const w = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
      w(0, "RIFF"); h.setUint32(4, 36 + pcm.byteLength, true); w(8, "WAVEfmt "); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
      h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, "data"); h.setUint32(40, pcm.byteLength, true);
      const a = new Audio(URL.createObjectURL(new Blob([h.buffer, pcm], { type: "audio/wav" })));
      const ctx = new AudioContext();
      if (through) ctx.createMediaElementSource(a).connect(ctx.destination);
      await ctx.resume();
      // A mark on the context's own clock, to tie the recording to it: 1 kHz, before the song.
      await new Promise((r) => setTimeout(r, 600));
      const mark = ctx.currentTime + 0.1, o = ctx.createOscillator(); o.frequency.value = 1000; o.connect(ctx.destination); o.start(mark); o.stop(mark + 0.005);
      await new Promise((r) => setTimeout(r, 700));
      await a.play();
      await new Promise((r) => setTimeout(r, 1200));
      const off = [];
      for (let i = 0; i < 150; i++) { off.push(a.currentTime - ctx.currentTime); await new Promise((r) => setTimeout(r, 12)); }
      off.sort((x, y) => x - y);
      const out = ctx.outputLatency;
      a.pause();
      return { mark, offset: off[75], out };
    }, through);
    const x = await heard.stop();
    const starts = [];
    let last = -1e9;
    for (let i = 0; i < x.length; i += 2) if (Math.abs(x[i]) > 0.1) { if (i - last > RATE * 0.2) starts.push(i / 2 / RATE); last = i; }
    // The mark was heard at starts[0], `out` after it was made. Clicks of the song: every half second of it.
    const late = starts.slice(3).map((t) => { const says = said.mark + (t - starts[0]) + said.offset; return (Math.round(says * 2) / 2 - says) * 1000; }).sort((a, b) => a - b);
    // `late` compares on the context's time as made; heard sounds of the context are `out` later.
    console.log(`${slow ? "slow card" : "ordinary "}  song ${through ? "through the context" : "straight           "}  outputLatency ${(said.out * 1000).toFixed(0).padStart(4)} ms  at the speaker the song is ${(-late[late.length >> 1] + said.out * 1000).toFixed(0)} ms behind what currentTime says`);
  }
  await browser.close();
  card.close();
}

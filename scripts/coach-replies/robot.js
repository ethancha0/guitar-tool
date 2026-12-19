// A pretend beginner: hears the click, reads the tab on screen, and plays it with a chosen mistake.
window.D = { n: 0, log: [], mistakes: ["wrong", "late", "clean", "clean"] };
const ctx = (D.ctx = new AudioContext({ latencyHint: "playback" }));
D.out = ctx.createMediaStreamDestination();
const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 720;
const g = cv.getContext("2d");
setInterval(() => { g.fillStyle = "#3b4a52"; g.fillRect(0, 0, 1280, 720); g.fillStyle = "#6b4a2f"; g.fillRect(200, 300, 900, 90); g.fillStyle = "#fff"; g.font = "36px sans-serif"; g.fillText("test picture (no real camera)", 380, 200); }, 100);
navigator.mediaDevices.getUserMedia = async (c) => { if (c.video) return cv.captureStream(15); await ctx.resume(); return D.out.stream.clone(); };
navigator.mediaDevices.enumerateDevices = async () => [{ kind: "audioinput", deviceId: "demo", label: "Pretend bass", groupId: "d", toJSON() { return this; } }];
const OPEN = { E: 28, A: 33, D: 38, G: 43 };
function pluck(at, midi, len) {
  const n = Math.round(ctx.sampleRate * len), b = ctx.createBuffer(1, n, ctx.sampleRate), x = b.getChannelData(0), f = 440 * 2 ** ((midi - 69) / 12);
  for (let i = 0; i < n; i++) { const t = i / ctx.sampleRate, e = Math.min(1, t / 0.004) * Math.exp(-1.4 * t) * Math.min(1, (len - t) / 0.02); for (let h = 1; h < 9; h++) x[i] += (0.3 * e * Math.exp(-0.5 * h * t) / h) * Math.sin(2 * Math.PI * f * h * t + h); }
  const s = ctx.createBufferSource(); s.buffer = b; s.connect(D.out); s.start(at); return s;
}
const play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  const a = this, p = play.call(a);
  if (a.src.startsWith("blob:")) a.addEventListener("playing", () => setTimeout(() => {
    if (!/Get ready/.test(document.body.innerText)) return;
    const bpm = +/(\d+) bpm\./.exec(document.body.innerText)[1], beat = 60 / bpm;
    const notes = [...document.querySelectorAll("svg g[aria-label]")].map((e) => { const m = /^([EADG]) string fret (\d+)/.exec(e.getAttribute("aria-label")); return { midi: OPEN[m[1]] + +m[2], beat: (+e.querySelector("rect").getAttribute("x") + 9 - 30) / 44 }; });
    const how = D.mistakes[Math.min(D.n++, D.mistakes.length - 1)], first = 0.6 + 8 * beat, zero = ctx.currentTime + first - a.currentTime;
    D.log.push([how, bpm, notes.length]);
    const made = notes.map((q, i) => pluck(zero + q.beat * beat + (how === "late" ? 0.09 : 0) + (i % 2 ? 0.006 : -0.006), q.midi + (how === "wrong" && i % 4 === 1 ? 1 : 0), Math.min(0.9 * beat * ((notes[i + 1]?.beat ?? q.beat + 1) - q.beat), 1.5)));
    a.addEventListener("pause", () => made.forEach((s) => { try { s.stop(); } catch {} }), { once: true });
  }, 200), { once: true });
  return p;
};

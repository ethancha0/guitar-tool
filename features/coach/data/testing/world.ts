/** The pretend browser around `lesson.ts`: audio that lasts as long as it should, a voice, ears. Only for tests. */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LiveEvent, LiveRequest } from "../protocol";

interface PretendEars {
  hear(text: string, final: boolean): void;
}
export const world = {
  /** Everything the coach said out loud, sentence by sentence. */
  said: [] as string[],
  /** What Claude was asked. */
  asked: [] as LiveRequest[],
  /** How many times an example was played. */
  shown: 0,
  claude: (async () => {}) as (req: LiveRequest, on: (e: LiveEvent) => void) => Promise<void>,
  ears: null as PretendEars | null,
};

const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
const node = (): any => ({ connect: (to: any) => to ?? node(), disconnect() {}, gain: param(), frequency: param(), start() {}, stop() {} });
export const audioContext: any = {
  sampleRate: 44100,
  state: "running",
  destination: {},
  get currentTime() {
    return performance.now() / 1000;
  },
  createGain: node,
  createOscillator: node,
  addEventListener() {},
  resume: async () => {},
  createBuffer: (_: number, length: number, rate: number) => ({ duration: length / rate, copyToChannel() {} }),
  createBufferSource: () => {
    const s = node();
    let timer: ReturnType<typeof setTimeout>;
    s.start = (at: number) => {
      world.shown++;
      timer = setTimeout(() => s.onended?.(), (at - audioContext.currentTime + s.buffer.duration) * 1000);
    };
    s.stop = () => clearTimeout(timer);
    return s;
  },
};

/** Call after the fake timers are on. */
export function openWorld(): void {
  Object.assign(world, { said: [], asked: [], shown: 0, ears: null });
  const g = globalThis as any;
  g.window = g;
  g.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  g.addEventListener ??= () => {};
  g.removeEventListener ??= () => {};
  const kept = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) };
  g.requestAnimationFrame = (f: (t: number) => void) => setTimeout(() => f(performance.now()), 16);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);

  // The click is a WAV in a blob: 16 bits, mono, 44.1 kHz.
  const lengths = new Map<string, number>();
  g.Blob = class {
    size: number;
    constructor(parts: Uint8Array[]) {
      this.size = parts[0].length;
    }
  };
  g.URL.createObjectURL = (b: { size: number }) => {
    const url = `blob:${lengths.size}`;
    lengths.set(url, (b.size - 44) / 2 / 44100);
    return url;
  };
  g.URL.revokeObjectURL = () => {};
  g.Audio = class extends EventTarget {
    paused = true;
    playbackRate = 1;
    preload = "";
    duration: number;
    private at = 0;
    private from = 0;
    constructor(url: string) {
      super();
      this.duration = lengths.get(url)!;
    }
    get currentTime() {
      return this.paused ? this.at : Math.min(this.duration, this.at + (performance.now() - this.from) / 1000);
    }
    get ended() {
      return this.currentTime >= this.duration - 1e-6;
    }
    async play() {
      this.from = performance.now();
      this.paused = false;
      this.dispatchEvent(new Event("play"));
      this.dispatchEvent(new Event("playing"));
    }
    pause() {
      if (this.paused) return;
      this.at = this.currentTime;
      this.paused = true;
      this.dispatchEvent(new Event("pause"));
    }
  };

  // The coach's voice, at a normal talking speed.
  const queue: any[] = [];
  let now: any = null;
  const next = () => {
    if (now || !queue.length) return;
    const u = (now = queue.shift());
    world.said.push(u.text);
    u.onstart?.();
    u.timer = setTimeout(() => {
      now = null;
      u.onend?.();
      next();
    }, 300 + 370 * u.text.split(/\s+/).length);
  };
  g.speechSynthesis = {
    getVoices: () => [],
    addEventListener() {},
    removeEventListener() {},
    speak: (u: any) => {
      queue.push(u);
      next();
    },
    cancel: () => {
      const cut = now;
      queue.length = 0;
      now = null;
      if (cut) clearTimeout(cut.timer);
      cut?.onerror?.();
    },
  };
  g.SpeechSynthesisUtterance = class {
    rate = 1;
    voice = null;
    constructor(readonly text: string) {}
  };
  g.SpeechRecognition = class {
    onresult: any;
    onend: any;
    private results: any[] = [];
    start() {
      world.ears = this;
    }
    stop() {
      this.abort();
    }
    abort() {
      if (world.ears === this) world.ears = null;
      setTimeout(() => this.onend?.(), 0);
    }
    hear(text: string, final: boolean) {
      const last = this.results.length - 1;
      const i = last >= 0 && !this.results[last].isFinal ? last : last + 1;
      this.results[i] = Object.assign([{ transcript: text }], { isFinal: final });
      this.onresult?.({ resultIndex: i, results: this.results });
    }
  };
}

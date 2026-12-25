"use client";

/**
 * Puts the pitch back when a cut plays slower or faster.
 *
 * An `<audio>` element does this by itself, but a cut isn't played by one, and Web Audio has
 * nothing built in. `signalsmith-stretch` (MIT, no dependencies, 110 kB, runs in an
 * AudioWorklet) is loaded the first time a speed other than 100% is used. Why this one:
 * docs/song-cuts.md.
 */

import type { StretchNode } from "signalsmith-stretch";

export interface Stretched {
  /** Connect the sound to this. */
  input: AudioNode;
  /** It comes out this much later. */
  latencySec: number;
  release: () => void;
}

export interface Stretcher {
  readonly ready: boolean;
  readonly latencySec: number;
  load: () => Promise<void>;
  /** For sound playing at `rate`, which needs its pitch moved the other way. */
  connect: (out: AudioNode, rate: number) => Stretched | null;
  dispose: () => void;
}

/**
 * The package's own file, for the worklet to load. It would make one from its source code at
 * run time, but the bundler rewrites that code and the result never starts.
 * `stretcher.test.ts` fails when an update leaves this copy behind.
 */
export const WORKLET_URL = "/worklets/signalsmith-stretch.mjs";

/** One playing, one fading out after a speed change, and one to spare for quick changes. */
const NODES = 3;

export function createStretcher(ctx: BaseAudioContext): Stretcher {
  let nodes: StretchNode[] = [];
  /** Oldest first. */
  let busy: Array<{ node: StretchNode; release: () => void }> = [];
  let latencySec = 0;
  let loading: Promise<void> | null = null;

  const load = async () => {
    const { default: create } = await import("signalsmith-stretch");
    create.moduleUrl = WORKLET_URL;
    const made = await Promise.all(
      Array.from({ length: NODES }, () =>
        create(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }),
      ),
    );
    latencySec = await made[0].latency();
    nodes = made;
  };

  return {
    get ready() {
      return nodes.length > 0;
    },
    get latencySec() {
      return latencySec;
    },
    load() {
      loading ??= load().catch((err) => {
        loading = null;
        throw err;
      });
      return loading;
    },
    connect(out, rate) {
      if (!nodes.length) return null;
      if (busy.length === nodes.length) busy[0].release();
      const node = nodes.find((n) => !busy.some((b) => b.node === n))!;
      void node.schedule({ active: true, semitones: -12 * Math.log2(rate) });
      node.connect(out);
      const input = ctx.createGain();
      input.connect(node);
      let held = true;
      const release = () => {
        if (!held) return;
        held = false;
        busy = busy.filter((b) => b.release !== release);
        input.disconnect();
        node.disconnect();
        void node.schedule({ active: false });
      };
      busy.push({ node, release });
      return { input, latencySec, release };
    },
    dispose() {
      for (const b of [...busy]) b.release();
      nodes = [];
      loading = null;
    },
  };
}

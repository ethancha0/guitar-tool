"use client";

import { useEffect, useRef, useState } from "react";
import { getAudioContext } from "@/features/player/data/audioEngine";
import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import { Button } from "@/components/ui/Button";
import { openMidi, stringName } from "../data/exercise";
import { buildReference, measureNote, type NoteSoundStats, type SoundReference } from "../data/soundDescriptors";
import { SampleRing } from "../data/takeBuffer";

const PER_STRING = 3;
const HOLD_SEC = 1.4;

/**
 * Setup: the player's own clean notes, three open notes per string. Every note
 * in a take is compared with these, so "buzz" and "dead" mean "compared with
 * how your bass sounds when it's played cleanly".
 */
export function ReferenceNotes({
  input,
  live,
  reference,
  onDone,
}: {
  input: BassInput;
  live: boolean;
  reference: SoundReference;
  onDone: (ref: SoundReference) => void;
}) {
  const [string, setString] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const got = useRef<Record<number, NoteSoundStats[]>>({});
  const stringRef = useRef<number | null>(null);
  stringRef.current = string;

  useEffect(() => {
    if (!live || string === null) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    const ring = new SampleRing(ctx.sampleRate, 6);
    let busyUntil = 0;
    const offs = [
      input.onSamples((s, t) => ring.push(s, t)),
      input.onPluck((e) => {
        const s = stringRef.current;
        if (s === null || e.kind !== "pluck" || e.time < busyUntil) return;
        // The open string, or an octave off (low strings are often heard that way).
        if (((e.midi - openMidi(s)) % 12 + 12) % 12 !== 0) return;
        busyUntil = e.time + HOLD_SEC;
        window.setTimeout(() => {
          const { samples, startTime } = ring.slice(e.time - 0.02, e.time + HOLD_SEC);
          const stats = measureNote(samples, ring.sampleRate, {
            id: 0,
            startSec: e.time - startTime,
            nextSec: null,
            midi: openMidi(s),
            string: s,
          });
          const list = (got.current[s] ??= []);
          list.push(stats);
          setCount(list.length);
          if (list.length >= PER_STRING) {
            if (s < 4) {
              setString(s + 1);
              setCount(0);
            } else {
              const ref: SoundReference = {};
              for (const [k, v] of Object.entries(got.current)) {
                const r = buildReference(v);
                if (r) ref[Number(k)] = r;
              }
              setString(null);
              onDone(ref);
            }
          }
        }, (HOLD_SEC + 0.1) * 1000);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [input, live, string, onDone]);

  const have = Object.keys(reference).length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 text-sm leading-5 text-ink-muted">
        {string !== null
          ? `Pluck the open ${stringName(string)} string cleanly and let it ring: ${count} of ${PER_STRING}.`
          : have
            ? `Your clean notes are saved for ${have} strings. Buzz and dead notes are judged against them.`
            : "Play a few clean notes so the coach knows how your bass sounds."}
      </p>
      <Button
        size="sm"
        variant="secondary"
        disabled={!live}
        onClick={() => {
          got.current = {};
          setCount(0);
          setString(string === null ? 1 : null);
        }}
      >
        {string !== null ? "Cancel" : have ? "Record again" : "Record clean notes"}
      </Button>
    </div>
  );
}

/**
 * How loud the inputs are, and what follows from it: which one the bass is on,
 * and whether it is too loud. Pure. See docs/recording-studio-plan.md, step 2.
 */

const gain = (db: number) => 10 ** (db / 20);

/** At or above this the interface has run out of room, and the note is distorted. -0.1 dBFS. */
export const TOO_LOUD = gain(-0.1);

/** Whether a take has any distorted moment: more than a single stray sample. */
export function isTooLoud(samples: Float32Array): boolean {
  for (let i = 1; i < samples.length; i++) {
    if (Math.abs(samples[i]) >= TOO_LOUD && Math.abs(samples[i - 1]) >= TOO_LOUD) return true;
  }
  return false;
}

/** An input's index, or how to join them. The worklet takes the same values. */
export const AVERAGE = -1;
/** Nothing loud heard yet: whichever input is louder at that moment. */
export const LOUDEST = -2;

/** Quieter than this is hum or a brush of the strings, not playing. */
const PLAYING = gain(-40);
/** An input this much quieter than the other has no bass on it. */
const NEARLY_SILENT = gain(-12);
/** Old peaks fade this fast, so moving the cable to the other input is noticed. */
const FADE_DB_PER_SEC = 1;

/**
 * "Auto" input: follows the input with the bass on it. Averaging both, the old
 * way, halves a bass that is only on one.
 *
 * Until something loud is heard it asks for the louder input block by block. That
 * is the same level the choice will give, so making the choice never sounds like
 * a pluck.
 */
export class ChannelPicker {
  private peaks: number[] = [];
  choice = LOUDEST;

  /** `peaks` of one block, per input. `hold` keeps a choice that is already made. */
  push(peaks: readonly number[], blockSec: number, hold: boolean): number {
    const fade = gain(-FADE_DB_PER_SEC * blockSec);
    this.peaks = peaks.map((p, i) => Math.max(p, (this.peaks[i] ?? 0) * fade));
    if (hold && this.choice !== LOUDEST) return this.choice;
    const top = Math.max(...this.peaks);
    if (top < PLAYING) return this.choice;
    const heard = this.peaks.flatMap((p, i) => (p > top * NEARLY_SILENT ? [i] : []));
    this.choice = heard.length === 1 ? heard[0] : AVERAGE;
    return this.choice;
  }
}

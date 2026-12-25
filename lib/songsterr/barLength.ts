import type { model } from "@coderline/alphatab";

/** Rounding a bar of tuplets can lose a few ticks. A 64th note is 60. */
const SLACK_TICKS = 59;

/**
 * How far a bar's notes run past its time signature, in ticks. Below 0 they fall short,
 * and 0 is a bar that adds up. Needs a finished score.
 */
export function ticksOver(bar: model.Bar): number {
  const full = bar.masterBar.calculateDuration(false);
  let worst = 0;
  for (const voice of bar.voices) {
    if (voice.isEmpty) continue;
    const over = voice.beats.reduce((sum, beat) => sum + beat.displayDuration, 0) - full;
    if (Math.abs(over) > Math.max(SLACK_TICKS, Math.abs(worst))) worst = over;
  }
  return worst;
}

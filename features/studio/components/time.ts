/** "1:04.5": tenths, because edits are finer than a second. */
export function clock(sec: number): string {
  const tenths = Math.max(0, Math.round(sec * 10));
  const s = Math.floor(tenths / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${h ? `${h}:${two(m)}` : m}:${two(s % 60)}.${tenths % 10}`;
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
/** Evenly spaced round times for a ruler, at least `gap` seconds apart. */
export function ticks(from: number, to: number, gap: number): number[] {
  const step = STEPS.find((s) => s >= gap) ?? 900;
  const out: number[] = [];
  for (let k = Math.ceil(from / step); k * step <= to; k++) out.push(k * step);
  return out;
}

/** "0:30" on the ruler, with tenths only when they differ. */
export function tickText(sec: number): string {
  const text = clock(sec);
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

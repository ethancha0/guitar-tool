/**
 * What the coach's calls cost, for the session meter. Published prices as of
 * December 2026; the providers' own bills are the truth. Pure.
 */

/** Dollars per million tokens. */
const CLAUDE = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-opus-5-6": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
} as const;

export interface ClaudeUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function claudeCostUsd(model: string, u: ClaudeUsage | null | undefined): number {
  if (!u) return 0;
  // An unknown (fallback) model is counted at the dearer price.
  const p = CLAUDE[model as keyof typeof CLAUDE] ?? CLAUDE["claude-opus-5-5"];
  return (
    ((u.input_tokens ?? 0) * p.input +
      (u.output_tokens ?? 0) * p.output +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead) /
    1e6
  );
}

/** GPT-Live, audio only. Billed per second; standby is cheaper. */
export const LIVE_USD_PER_MIN = 0.05;

export function liveCostUsd(seconds: number): number {
  return (Math.max(0, seconds) / 60) * LIVE_USD_PER_MIN;
}

/** The read-aloud voice, dollars per million tokens. */
export function voiceCostUsd(u: { textIn: number; audioOut: number; textOut: number }): number {
  return (u.textIn * 0.6 + u.audioOut * 20 + u.textOut * 2.4) / 1e6;
}

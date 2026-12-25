import { SONGSTERR_ORIGIN, SongsterrError } from "./types";

/** Without a deadline, a server that never answers leaves the import waiting for good. */
const LOOKUP_TIMEOUT_MS = 10_000;

/**
 * `AbortSignal.timeout` rejects with a TimeoutError; older runtimes report an
 * aborted fetch as AbortError.
 */
export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name;
  return name === "TimeoutError" || name === "AbortError";
}

/**
 * GET a path on songsterr.com as JSON, or throw a SongsterrError. Runs in the browser
 * as well as on our server, so it sends no header beyond `Accept`: a browser asks the
 * other site's permission before it sends any other.
 */
export async function getSongsterrJson<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${SONGSTERR_ORIGIN}${path}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
  } catch (err) {
    throw new SongsterrError(
      "UPSTREAM_FAILED",
      isTimeoutError(err) ? "Songsterr took too long to answer." : "Could not reach Songsterr.",
      err instanceof Error ? err.message : undefined,
    );
  }

  if (response.status === 404) {
    throw new SongsterrError("NOT_FOUND", "That song is not on Songsterr.");
  }
  // Since November 2026 Songsterr sends servers a "Quick check" page with a 429.
  if (response.status === 429 || response.status === 403) {
    throw new SongsterrError(
      "UPSTREAM_FAILED",
      `Songsterr turned this app away (${response.status}).`,
    );
  }
  if (!response.ok) {
    throw new SongsterrError(
      "UPSTREAM_FAILED",
      `Songsterr answered with an error (${response.status}).`,
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new SongsterrError("UPSTREAM_FAILED", "Songsterr sent something that is not a song.");
  }
}

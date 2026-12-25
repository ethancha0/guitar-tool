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
 * Songsterr asks apps to say which app they are. Only our server does: a browser has a
 * name of its own, and needs the other site's permission to send another.
 */
function requestHeaders(): Record<string, string> {
  const headers = { Accept: "application/json" };
  return typeof window === "undefined"
    ? { ...headers, "User-Agent": "bass-practice-app/1.0" }
    : headers;
}

/**
 * GET a path on songsterr.com as JSON, or throw a SongsterrError. Runs in the browser
 * as well as on our server.
 */
export async function getSongsterrJson<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${SONGSTERR_ORIGIN}${path}`, {
      headers: requestHeaders(),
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
  // Since November 2026 Songsterr sends servers a "Quick check" page with a 429, or a 403
  // that says automated tools may not ask, and to not look for another way in.
  if (response.status === 429 || response.status === 403) {
    throw new SongsterrError("REFUSED", `Songsterr turned this app away (${response.status}).`);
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

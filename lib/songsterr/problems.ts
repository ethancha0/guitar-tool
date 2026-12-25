import type { ConversionWarning } from "./revision";
import type { SongsterrTrack } from "./types";

export interface TabProblems {
  /** Parts that did not download. Trying again may still get them. */
  missing: string | null;
  /** Bars of the picked part whose notes don't fill their time signature. */
  bars: string | null;
}

/** "3", "3 and 7", "3, 7, 9 and 12 more" */
function list(items: (string | number)[]): string {
  const shown =
    items.length > 4 ? [...items.slice(0, 3), `${items.length - 3} more`] : items.map(String);
  return shown.length > 1
    ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`
    : String(shown[0]);
}

/** What to say about a downloaded tab before it is imported. `picked` is a track's index. */
export function tabProblems(
  warnings: ConversionWarning[],
  tracks: SongsterrTrack[],
  picked: number | null,
): TabProblems {
  const missing = tracks.filter(({ index }) =>
    warnings.some(({ code, partId }) => code === "part_missing" && partId === index),
  );
  const bars =
    warnings.find(({ code, partId }) => code === "bar_length" && partId === picked)?.bars ?? [];

  let notDownloaded: string | null = null;
  if (missing.some(({ index }) => index === picked)) {
    notDownloaded = "This part did not download. Try again, or pick another one.";
  } else if (missing.length > 0) {
    notDownloaded = `These parts did not download: ${list(missing.map(({ name }) => name))}.`;
  }

  return {
    missing: notDownloaded,
    bars:
      bars.length > 0
        ? `The notes in ${bars.length > 1 ? "bars" : "bar"} ${list(bars)} don't add up to the time signature, so the tab may be wrong there.`
        : null,
  };
}

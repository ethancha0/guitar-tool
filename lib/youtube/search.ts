import { safeFileName, validateYouTubeVideoIdOrUrl, youtubeWatchUrl } from "./metadata";
import { resolveYouTubeProvider } from "./provider";
import { workerSearch } from "./workerClient";
import { runYtDlp, ytDlpError } from "./ytDlp";
import {
  type YouTubeSearchResult,
  YouTubeToolError,
  YOUTUBE_MAX_DURATION_SEC,
} from "./types";

interface YtDlpThumbnail {
  url?: string;
  preference?: number;
  width?: number;
}

interface YtDlpSearchEntry {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  thumbnail?: string;
  thumbnails?: YtDlpThumbnail[];
}

interface YtDlpSearchResponse {
  entries?: (YtDlpSearchEntry | null)[];
}

function bestThumbnail(entry: YtDlpSearchEntry): string | undefined {
  if (entry.thumbnail) return entry.thumbnail;
  return entry.thumbnails
    ?.filter((thumbnail) => thumbnail.url)
    .sort(
      (a, b) =>
        (b.preference ?? 0) - (a.preference ?? 0) ||
        (b.width ?? 0) - (a.width ?? 0),
    )[0]?.url;
}

function toResult(entry: YtDlpSearchEntry): YouTubeSearchResult | null {
  if (!entry.id || !entry.title) return null;
  let videoId: string;
  try {
    videoId = validateYouTubeVideoIdOrUrl(entry.id);
  } catch {
    return null;
  }

  const durationSec = Math.round(Number(entry.duration) || 0);

  return {
    videoId,
    title: entry.title,
    channelTitle: entry.uploader ?? entry.channel ?? "YouTube",
    thumbnailUrl: bestThumbnail(entry),
    durationSec,
    url: youtubeWatchUrl(videoId),
  };
}

export async function searchYouTube(
  query: string,
  options: { maxResults?: number; maxDurationSec?: number } = {},
): Promise<YouTubeSearchResult[]> {
  const q = query.trim();
  if (!q) {
    throw new YouTubeToolError("VALIDATION", "Search query is required.");
  }
  if (q.length > 200) {
    throw new YouTubeToolError(
      "VALIDATION",
      "Search query must be 200 characters or fewer.",
    );
  }

  const maxResults = Math.min(Math.max(options.maxResults ?? 8, 1), 20);
  const maxDurationSec = options.maxDurationSec ?? YOUTUBE_MAX_DURATION_SEC;
  const provider = resolveYouTubeProvider();

  if (provider.kind === "worker") {
    const results = await workerSearch(provider.config, q, {
      maxResults,
      maxDurationSec,
    });
    return results
      .filter((entry) => entry.durationSec <= maxDurationSec)
      .slice(0, maxResults)
      .map((entry) => ({
        ...entry,
        title: entry.title || safeFileName(entry.videoId),
      }));
  }

  return searchYouTubeLocal(q, maxResults, maxDurationSec);
}

/** Dev-only path: spawns yt-dlp on this machine. */
async function searchYouTubeLocal(
  q: string,
  maxResults: number,
  maxDurationSec: number,
): Promise<YouTubeSearchResult[]> {
  // `--flat-playlist` takes the results as listed. Without it yt-dlp opens every video,
  // and one that it can't open fails the search.
  const result = await runYtDlp(
    ["--dump-single-json", "--flat-playlist", `ytsearch${maxResults}:${q}`],
    90_000,
  );
  const entries = searchEntries(result.stdout);
  if (!entries || (result.code !== 0 && !entries.length)) {
    throw await ytDlpError("YouTube could not be searched", result.stderr);
  }

  return entries
    .map(toResult)
    .filter((entry): entry is YouTubeSearchResult => Boolean(entry))
    .filter((entry) => entry.durationSec > 0 && entry.durationSec <= maxDurationSec)
    .slice(0, maxResults)
    .map((entry) => ({
      ...entry,
      title: entry.title || safeFileName(entry.videoId),
    }));
}

/**
 * What a search found. yt-dlp prints this also when it ends with an error, and then has
 * null in place of what it couldn't get.
 */
function searchEntries(stdout: string): YtDlpSearchEntry[] | null {
  try {
    const { entries } = JSON.parse(stdout) as YtDlpSearchResponse;
    return (entries ?? []).filter((entry) => entry !== null);
  } catch {
    return null;
  }
}

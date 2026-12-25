/**
 * Says what went wrong when yt-dlp fails. The app's own yt-dlp uses this too
 * (`lib/youtube/ytDlp.ts`). It may import nothing from outside this directory, because
 * the worker's image holds nothing else.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** YouTube keeps changing, and yt-dlp brings out a version to match every few weeks. */
const OLD_AFTER_DAYS = 30;

/** YouTube says outright that it takes this machine for a robot. */
const BLOCKED = /not a bot|HTTP Error 429|rate-limited|captcha/i;

/** Either that, or this yt-dlp no longer knows how YouTube works. */
const REFUSED = /HTTP Error 40[03]|Requested format is not available|No video formats found/i;

/** Days since the release a version like "2026.12.12" is named after, or null. */
export function ageInDays(version, now = Date.now()) {
  const match = /^(\d{4})\.(\d{1,2})\.(\d{1,2})/.exec(version ?? "");
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  return Math.floor((now - Date.UTC(year, month - 1, day)) / DAY_MS);
}

/** yt-dlp's last error, without its advice on options and bug reports. */
function lastError(stderr) {
  const line = stderr.split("\n").findLast((text) => /\berror: /i.test(text)) ?? "";
  return line
    .replace(/^.*?\berror: /i, "")
    .replace(/^(?:\[[\w:]+\] (?:[\w-]{11}: )?|query ".*" page \d+: )/, "")
    .replace(/(?:; please report this issue| \(caused by |\.? Use --).*$/, "")
    .trim();
}

/** `failed` is what didn't work, as the start of a sentence. */
export function explainFailure(failed, stderr, { version, howToUpdate, now }) {
  const error = lastError(stderr);
  const age = ageInDays(version, now);

  const tooOld = /no such option/i.test(error);
  if (tooOld || (REFUSED.test(error) && age !== null && age > OLD_AFTER_DAYS)) {
    const old = age === null ? "out of date" : `${age} days old`;
    return {
      code: "OUTDATED",
      message: `${failed}, most likely because yt-dlp is ${old}. ${howToUpdate}`,
    };
  }
  if (BLOCKED.test(error) || /HTTP Error 403/i.test(error)) {
    return {
      code: "BOT_CHECK",
      message: `${failed}: YouTube takes this address for a robot. Choose a recording file instead.`,
    };
  }
  return { code: "DOWNLOAD_FAILED", message: error ? `${failed}: ${error}` : `${failed}.` };
}

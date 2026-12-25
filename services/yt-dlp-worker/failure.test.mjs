import { describe, expect, it } from "vitest";
import { ageInDays, explainFailure } from "./failure.mjs";

const now = Date.UTC(2026, 11, 25);

function explain(stderr, version = "2026.12.12") {
  return explainFailure("That video could not be opened", stderr, {
    version,
    howToUpdate: "Update it.",
    now,
  });
}

describe("ageInDays", () => {
  it.each([
    ["2026.12.12", 13],
    ["2026.08.19", 128],
    ["2026.12.24.232845", 1],
    ["unknown", null],
    [null, null],
  ])("%s", (version, days) => {
    expect(ageInDays(version, now)).toBe(days);
  });
});

describe("explainFailure", () => {
  it.each([
    "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.",
    "ERROR: [youtube:search] song: Unable to download API page: HTTP Error 429: Too Many Requests (caused by <HTTPError 429>)",
    "ERROR: [youtube] dQw4w9WgXcQ: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
  ])("calls it a block, however old yt-dlp is: %s", (stderr) => {
    expect(explain(stderr).code).toBe("BOT_CHECK");
    expect(explain(stderr, "2026.08.19").code).toBe("BOT_CHECK");
  });

  it("blames an old yt-dlp for a refusal, and the address when yt-dlp is new", () => {
    const stderr = "ERROR: unable to download video data: HTTP Error 403: Forbidden";

    expect(explain(stderr, "2026.08.19")).toEqual({
      code: "OUTDATED",
      message:
        "That video could not be opened, most likely because yt-dlp is 128 days old. Update it.",
    });
    expect(explain(stderr).code).toBe("BOT_CHECK");
  });

  it("knows a yt-dlp from before it took a JavaScript runtime", () => {
    const stderr = "Usage: yt-dlp [OPTIONS] URL [URL...]\n\nyt-dlp: error: no such option: --js-runtimes\n";

    expect(explain(stderr, null)).toMatchObject({
      code: "OUTDATED",
      message: expect.stringContaining("yt-dlp is out of date"),
    });
  });

  it("passes on what else is wrong, without yt-dlp's advice", () => {
    expect(
      explain(
        "WARNING: [youtube] HTTP Error 403: Forbidden. Retrying (1/3)...\n" +
          "ERROR: [youtube] dQw4w9WgXcQ: Private video. Sign in if you've been granted access to this video. Use --cookies-from-browser or --cookies for the authentication.\n",
        "2026.08.19",
      ),
    ).toEqual({
      code: "DOWNLOAD_FAILED",
      message:
        "That video could not be opened: Private video. Sign in if you've been granted access to this video",
    });
  });

  it("leaves out the search it was doing", () => {
    expect(
      explain(
        'ERROR: query "come as you are" page 1: Unable to download API page: timed out (caused by TransportError)',
      ).message,
    ).toBe("That video could not be opened: Unable to download API page: timed out");
  });

  it("does not take an age check for a block", () => {
    expect(
      explain(
        "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser",
      ).code,
    ).toBe("DOWNLOAD_FAILED");
  });

  it("copes with yt-dlp saying nothing", () => {
    expect(explain("")).toEqual({
      code: "DOWNLOAD_FAILED",
      message: "That video could not be opened.",
    });
  });
});

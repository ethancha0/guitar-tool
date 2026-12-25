import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTool } from "./metadata";
import { searchYouTube } from "./search";
import { fakeYtDlp } from "./testing/fakeYtDlp";

const FOUND = JSON.stringify({
  entries: [
    { id: "aaaaaaaaaaa", title: "Song", channel: "Band", duration: 200.4 },
    { id: "bbbbbbbbbbb", title: "Live now", duration: null },
    { id: "ccccccccccc", title: "Ten hours of Song", duration: 36_000 },
  ],
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("searching with this machine's yt-dlp", () => {
  it("takes the results as listed, with Node as the JavaScript runtime", async () => {
    const ytDlp = fakeYtDlp({ version: "2026.12.12", answer: { stdout: FOUND } });
    vi.stubEnv("YT_DLP_PATH", ytDlp.file);

    expect(await searchYouTube("song")).toMatchObject([
      { videoId: "aaaaaaaaaaa", title: "Song", channelTitle: "Band", durationSec: 200 },
    ]);
    const { args } = ytDlp.calls()[0];
    expect(args).toContain("--flat-playlist");
    expect(args.join(" ")).toContain(`--js-runtimes node:${process.execPath}`);
  });

  it("keeps the results when yt-dlp ends with an error after finding them", async () => {
    const ytDlp = fakeYtDlp({
      version: "2026.12.12",
      answer: { stdout: FOUND, stderr: "ERROR: Video unavailable", code: 1 },
    });
    vi.stubEnv("YT_DLP_PATH", ytDlp.file);
    expect(await searchYouTube("song")).toHaveLength(1);
  });

  it("does not take a refused search for one without results", async () => {
    const ytDlp = fakeYtDlp({
      version: "2026.12.12",
      answer: {
        stdout: '{"_type": "playlist", "entries": [null]}',
        stderr: 'ERROR: query "song" page 1: Unable to download API page: HTTP Error 429',
        code: 1,
      },
    });
    vi.stubEnv("YT_DLP_PATH", ytDlp.file);
    await expect(searchYouTube("song")).rejects.toMatchObject({ code: "BOT_CHECK" });
  });

  it("says why it failed, and how to update an old yt-dlp", async () => {
    const ytDlp = fakeYtDlp({
      version: "2024.01.01",
      answer: { stderr: "yt-dlp: error: no such option: --js-runtimes", code: 2 },
    });
    vi.stubEnv("YT_DLP_PATH", ytDlp.file);
    await expect(searchYouTube("song")).rejects.toMatchObject({
      code: "OUTDATED",
      message: expect.stringMatching(/brew upgrade yt-dlp$/),
    });
  });

  it("uses an installed yt-dlp before the one that came with npm install", async () => {
    const ytDlp = fakeYtDlp({ version: "2026.12.12" });
    vi.stubEnv("YT_DLP_PATH", "");
    vi.stubEnv("YOUTUBE_DL_PATH", "");
    vi.stubEnv("PATH", `${path.dirname(ytDlp.file)}${path.delimiter}${process.env.PATH}`);
    expect((await runTool("yt-dlp", ["--version"])).stdout.trim()).toBe("2026.12.12");
  });
});

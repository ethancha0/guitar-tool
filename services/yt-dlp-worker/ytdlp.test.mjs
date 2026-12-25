import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeYtDlp } from "../../lib/youtube/testing/fakeYtDlp";

const FOUND = JSON.stringify({
  entries: [
    { id: "aaaaaaaaaaa", title: "Song", uploader: "Band", duration: 200 },
    { id: "bbbbbbbbbbb", title: "Live now", duration: null },
  ],
});

/** The worker with `ytDlp` installed. `latest` is how the image is built by default. */
async function workerWith(ytDlp, version = "latest") {
  vi.resetModules();
  vi.stubEnv("YT_DLP_PATH", ytDlp.file);
  vi.stubEnv("YT_DLP_VERSION", version);
  return import("./ytdlp.mjs");
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("search", () => {
  it("gives yt-dlp a JavaScript runtime, and passes its warnings to the log", async () => {
    const ytDlp = fakeYtDlp({
      version: "2026.12.12",
      answer: { stdout: FOUND, stderr: "WARNING: something is missing\nsomething else" },
    });
    const worker = await workerWith(ytDlp, "2026.12.12");

    expect(await worker.search("song")).toMatchObject([{ videoId: "aaaaaaaaaaa" }]);

    const { args } = ytDlp.calls()[0];
    expect(args.join(" ")).toContain(`--js-runtimes node:${process.execPath}`);
    expect(args).not.toContain("--no-warnings");
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("WARNING: something is missing");
  });

  it("keeps what it found when yt-dlp ends with an error", async () => {
    const worker = await workerWith(
      fakeYtDlp({ version: "2026.12.12", answer: { stdout: FOUND, code: 1 } }),
      "2026.12.12",
    );
    expect(await worker.search("song")).toHaveLength(1);
  });

  it("does not take a refused search for one without results", async () => {
    const worker = await workerWith(
      fakeYtDlp({
        version: "2026.12.12",
        answer: {
          stdout: '{"_type": "playlist", "entries": [null]}',
          stderr: 'ERROR: query "song" page 1: Unable to download API page: HTTP Error 429',
          code: 1,
        },
      }),
      "2026.12.12",
    );
    await expect(worker.search("song")).rejects.toMatchObject({ code: "BOT_CHECK" });
  });

  it("explains a failure, and says which yt-dlp it was", async () => {
    const worker = await workerWith(
      fakeYtDlp({
        version: "2024.01.01",
        answer: { stderr: "ERROR: HTTP Error 403: Forbidden", code: 1 },
      }),
      "2024.01.01",
    );
    await expect(worker.search("song")).rejects.toMatchObject({
      code: "OUTDATED",
      message: expect.stringMatching(/^YouTube could not be searched, most likely because yt-dlp/),
      details: "yt-dlp 2024.01.01\nERROR: HTTP Error 403: Forbidden",
    });
  });
});

describe("keeping yt-dlp up to date", () => {
  const updates = (ytDlp) => ytDlp.calls().filter(({ args }) => args[0] === "--update");

  it("switches to an updated copy, once a day", async () => {
    const ytDlp = fakeYtDlp({
      version: "2026.08.19",
      updatesTo: "2026.12.12",
      answer: { stdout: FOUND },
    });
    const worker = await workerWith(ytDlp);
    vi.useFakeTimers({ toFake: ["Date"] });

    await worker.search("song");
    await vi.waitFor(() => expect(worker.workerConfig().ytDlp).not.toBe(ytDlp.file), 10_000);
    expect(await worker.ytDlpVersion()).toBe("2026.12.12");

    await worker.search("song");
    expect(ytDlp.calls().at(-1)).toMatchObject({
      file: worker.workerConfig().ytDlp,
      version: "2026.12.12",
    });
    expect(updates(ytDlp)).toHaveLength(1);

    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
    await worker.search("song");
    await vi.waitFor(() => expect(updates(ytDlp)).toHaveLength(2), 10_000);
  });

  it("goes on with the one it has when the update fails, and tries again in an hour", async () => {
    const ytDlp = fakeYtDlp({ version: "2026.08.19", answer: { stdout: FOUND } });
    const worker = await workerWith(ytDlp);
    vi.useFakeTimers({ toFake: ["Date"] });

    await worker.search("song");
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled(), 10_000);
    expect(worker.workerConfig().ytDlp).toBe(ytDlp.file);
    expect(await worker.search("song")).toHaveLength(1);
    expect(updates(ytDlp)).toHaveLength(1);

    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    await worker.search("song");
    await vi.waitFor(() => expect(updates(ytDlp)).toHaveLength(2), 10_000);
  });

  it("leaves a pinned version alone", async () => {
    const ytDlp = fakeYtDlp({
      version: "2026.08.19",
      updatesTo: "2026.12.12",
      answer: { stdout: FOUND },
    });
    const worker = await workerWith(ytDlp, "2026.08.19");
    await worker.search("song");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(updates(ytDlp)).toHaveLength(0);
  });
});

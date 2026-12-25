import { describe, expect, it } from "vitest";
import {
  folderKey,
  freeName,
  makeSidecar,
  mediaKind,
  metaOfFound,
  newestThatFit,
  pairFiles,
  parseSidecar,
  recordingOf,
  safeFileName,
  takeFileName,
  type FoundFile,
  type Sidecar,
} from "./folderFiles";
import { makeRecording, type Recording } from "./recordings";
import { decodeWav24, encodeWav } from "./wav";

const rec = (over: Partial<Recording> = {}): Recording => ({
  ...makeRecording(
    -1,
    5,
    1,
    {
      sampleRate: 100,
      samples: Float32Array.from({ length: 300 }, (_, i) => Math.sin(i)),
      startCtx: 10,
      endCtx: 12,
      markers: [{ ctxTime: 10.5, mediaTime: 4, rate: 1, running: true }],
      latencySec: 0.1,
      exactSong: true,
    },
    [],
    null,
  ),
  recordedAt: new Date(2026, 11, 24, 23, 30).getTime(),
  ...over,
});
const file = (dir: string, name: string, size: number): FoundFile => ({ dir, name, size, modified: 1 });

describe("names", () => {
  it("uses the day where the player is, not UTC", () => {
    expect(takeFileName(rec())).toBe("2026-12-24 Take 5");
    expect(takeFileName(rec({ name: "Slap: verse 1/2" }))).toBe("2026-12-24 Slap verse 1 2");
  });
  it("keeps accents, whichever way they were typed, and refuses paths and hidden files", () => {
    expect(safeFileName("Cafe\u0301", "x")).toBe("Café");
    expect(safeFileName("../../etc", "x")).not.toMatch(/[\\/]|^\./);
    expect(safeFileName("...", "Song")).toBe("Song");
    expect(safeFileName("AC/DC.", "x")).toBe("AC DC");
    expect([...safeFileName("🎸".repeat(200), "x")]).toHaveLength(80);
  });
  it("takes the next number when a file has the name, in any case and with any ending", () => {
    expect(freeName("Take 1", [])).toBe("Take 1");
    expect(freeName("Take 1", ["take 1.MP4"])).toBe("Take 1 2");
    expect(freeName("Take 1", ["Take 1.wav", "Take 1 2.json"])).toBe("Take 1 3");
  });
  it("knows what the browser plays", () => {
    expect(["a.MOV", "a.wav", "a.aif", "a.json", "._a.mp4"].map(mediaKind)).toEqual(["video", "sound", null, null, null]);
  });
});

describe("the .json", () => {
  const video = { blob: new Blob(["clip"]), mimeType: "video/mp4", startSec: 0.25 };
  const r = rec({ pinned: true, name: "Good one", video });
  const side = makeSidecar("song", "Focus Riff", 2, r, { name: "a.wav", size: 9 }, { name: "a.mp4", size: 4 });
  const back = parseSidecar(JSON.stringify(side))!;

  it("gives the same take back, with its sound and picture", () => {
    const wav = decodeWav24(encodeWav([r.samples], r.sampleRate))!;
    const again = recordingOf(back, wav.samples, video.blob);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, samples, ...rest } = r;
    const { samples: got, ...restAgain } = again;
    expect(restAgain).toEqual(rest);
    for (let i = 0; i < samples.length; i++) expect(Math.abs(got[i] - samples[i])).toBeLessThan(2 ** -23);
  });
  it("holds no samples, picture or passing id", () => {
    expect(back.take).not.toHaveProperty("samples");
    expect(back.take).not.toHaveProperty("video");
    expect(back.take).not.toHaveProperty("id");
  });
  it("ignores other files, damage and newer versions", () => {
    expect(parseSidecar("{")).toBeNull();
    expect(parseSidecar('{"name":"package"}')).toBeNull();
    expect(parseSidecar(JSON.stringify({ ...side, version: 2 }))).toBeNull();
    expect(parseSidecar(JSON.stringify({ ...side, take: { ...side.take, markers: null } }))).toBeNull();
    expect(parseSidecar(JSON.stringify({ ...side, take: { ...side.take, sampleRate: 0 } }))).toBeNull();
  });
});

describe("decodeWav24", () => {
  it("reads full scale both ways, and skips chunks other programs add", () => {
    const wav = encodeWav([Float32Array.from([1, -1, 0, 0.5])], 48000);
    expect([...decodeWav24(wav)!.samples].map((v) => +v.toFixed(5))).toEqual([1, -1, 0, 0.5]);
    const extra = new Uint8Array(wav.length + 12);
    extra.set(wav.slice(0, 36));
    extra.set([76, 73, 83, 84, 3, 0, 0, 0, 1, 2, 3, 0], 36);
    extra.set(wav.slice(36), 48);
    expect(decodeWav24(extra)!.samples).toHaveLength(4);
    expect(decodeWav24(encodeWav(new Int16Array(4), 48000))).toBeNull();
  });
});

describe("pairFiles", () => {
  const side = (over: Partial<Recording> = {}, sound = "a.wav", clip: string | null = "a.mp4", size = 100): Sidecar =>
    makeSidecar(
      "song",
      "Focus Riff",
      0,
      rec({ ...over, ...(clip ? { video: { blob: new Blob(), mimeType: "video/mp4", startSec: 0 } } : {}) }),
      { name: sound, size },
      clip ? { name: clip, size: size + 1 } : undefined,
    );
  const json = (name = "a.json", dir = "S") => file(dir, name, 5);

  it("puts a take together and leaves the player's own files loose", () => {
    const own = file("S", "holiday.mov", 7);
    const got = pairFiles([file("S", "a.wav", 100), file("S", "a.mp4", 101), own], [{ file: json(), sidecar: side() }]);
    expect(got.takes).toHaveLength(1);
    expect(got.takes[0].video?.name).toBe("a.mp4");
    expect(got.loose).toEqual([own]);
    expect(metaOfFound(got.takes[0])).toMatchObject({ songId: "song", number: 5, sec: 3, video: true, bytes: 206 });
  });
  it("finds files renamed or moved in Finder by their size", () => {
    const got = pairFiles(
      [file("S", "best.wav", 100), file("Other", "clip.mp4", 101)],
      [{ file: json(), sidecar: side() }],
    );
    expect(got.takes[0].sound.name).toBe("best.wav");
    expect(got.takes[0].video?.dir).toBe("Other");
    expect(got.loose).toEqual([]);
  });
  it("never guesses a file that another take names", () => {
    const one = side({ recordedAt: 1 }, "gone.wav", null);
    const two = side({ recordedAt: 2 }, "b.wav", null);
    const got = pairFiles([file("S", "b.wav", 100)], [
      { file: json("a.json"), sidecar: one },
      { file: json("b.json"), sidecar: two },
    ]);
    expect(got.takes.map((t) => t.key)).toEqual([folderKey("song", 0, 2)]);
    expect(got.broken.map((f) => f.name)).toEqual(["a.json"]);
  });
  it("keeps the take when only its video was deleted, and the video when its sound was", () => {
    expect(pairFiles([file("S", "a.wav", 100)], [{ file: json(), sidecar: side() }]).takes[0].video).toBeUndefined();
    expect(pairFiles([file("S", "a.mp4", 101)], [{ file: json(), sidecar: side() }]).loose).toHaveLength(1);
  });
  it("shows a take copied in Finder once, and the copy's files as files", () => {
    const got = pairFiles(
      [file("S", "a.wav", 100), file("T", "a.wav", 100)],
      [
        { file: json("a.json", "S"), sidecar: side({}, "a.wav", null) },
        { file: json("a.json", "T"), sidecar: side({}, "a.wav", null) },
      ],
    );
    expect(got.takes).toHaveLength(1);
    expect(got.loose).toEqual([file("T", "a.wav", 100)]);
  });
});

describe("newestThatFit", () => {
  it("stops at the count or the minutes, but always gives the newest", () => {
    const t = (sec: number) => ({ sec });
    expect(newestThatFit([t(10), t(10), t(10)], 2, 100)).toHaveLength(2);
    expect(newestThatFit([t(10), t(95), t(1)], 9, 100)).toHaveLength(1);
    expect(newestThatFit([t(999)], 9, 100)).toHaveLength(1);
  });
});

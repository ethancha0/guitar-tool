import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlignmentRequest } from "./alignmentQueue";
import { ALIGNER_VERSION } from "./alignerVersion";
import type { StoredSyncMap } from "@/features/library/data/songStore";

/**
 * The queue reaches Supabase to save maps and to watch for one CI is solving.
 * Neither belongs in these tests, so the module is stubbed for the whole file
 * and the dispatch test drives `fetchSyncMapFromAccount` directly.
 */
const fetchSyncMapFromAccount = vi.fn<() => Promise<StoredSyncMap | null>>();
/** A failure the CI run recorded on the row, read alongside the map. */
let lastRun: {
  state: "failed";
  message: string;
  reason?: "mismatch" | "interrupted";
  at: number;
} | null = null;
const getBackingAudio = vi.fn<() => Promise<Blob | undefined>>();
vi.mock("./audioStore", () => ({ getBackingAudio: () => getBackingAudio() }));
vi.mock("@/features/library/data/supabaseSongStore", () => ({
  fetchSyncMapFromAccount: () => fetchSyncMapFromAccount(),
  fetchAlignmentFromAccount: async () => ({
    known: true,
    map: await fetchSyncMapFromAccount(),
    lastRun,
  }),
  saveSyncMapToAccount: async () => undefined,
  useSupabaseSongs: () => [],
}));

/**
 * The queue and the sync store are both module-level singletons, so every test
 * gets a fresh copy of both plus a throwaway `window`.
 */
async function load() {
  vi.resetModules();
  const store = new Map<string, string>();
  const win = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    dispatchEvent: () => true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.defineProperty(globalThis, "window", {
    value: win,
    configurable: true,
    writable: true,
  });
  return {
    queue: await import("./alignmentQueue"),
    songStore: await import("@/features/library/data/songStore"),
  };
}

function request(songId: string): AlignmentRequest {
  return {
    songId,
    gpBytes: new Uint8Array([1, 2, 3]),
    audioBlob: new Blob([new Uint8Array([4, 5, 6])], { type: "audio/mpeg" }),
  };
}

/**
 * Stands in for the align endpoint. `GET /api/align` is the capability probe
 * and answers at once; the alignment run itself is gated so a test can hold it
 * open and assert on the in-flight state.
 */
function mockAlignEndpoint(
  body: Record<string, unknown>,
  capability: { mode: string; message?: string } = { mode: "local" },
) {
  const calls: Array<{ release: () => void; url: string }> = [];
  const fetchMock = vi.fn(async (input: unknown, init?: { method?: string }) => {
    if (!init?.method || init.method === "GET") {
      return { ok: true, json: async () => capability } as unknown as Response;
    }
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    calls.push({ release, url: String(input) });
    await gate;
    return {
      ok: true,
      status: 202,
      json: async () => body,
    } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

/** Only the align run, ignoring the capability probe that precedes it. */
function alignCalls(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.filter(
    (c) => (c[1] as { method?: string } | undefined)?.method,
  );
}

const OK_RESPONSE = {
  status: "ok",
  method: "dtw:mrmsdtw",
  points: [
    { scoreTime: 0, audioTime: 0.5 },
    { scoreTime: 100, audioTime: 100.4 },
  ],
  scoreDurationSec: 100,
  recordingDurationSec: 101,
};

describe("queueAlignment", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fetchSyncMapFromAccount.mockReset();
  });

  it("stores the returned mapping and clears the manual offset", async () => {
    const { queue, songStore } = await load();
    songStore.patchAudioSync("song", { offsetMs: 320 });
    const { calls } = mockAlignEndpoint(OK_RESPONSE);

    const done = queue.queueAlignment(request("song"));
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("pending");
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();

    expect(await done).toMatchObject({ state: "done" });
    const settings = songStore.getAudioSync("song");
    expect(settings?.offsetMs).toBe(0);
    expect(settings?.syncMap?.points).toHaveLength(2);
    expect(settings?.syncMap?.method).toBe("dtw:mrmsdtw");
    expect(settings?.dtwStatus).toBe("ready");
    // Durations come back from the aligner, which is the only party that knows
    // them for a song imported without ever opening the player.
    expect(settings?.syncMap?.scoreEndSec).toBe(100);
    expect(settings?.syncMap?.audioDurationSec).toBe(101);
  });

  it("skips a song that already has a usable map", async () => {
    const { queue, songStore } = await load();
    songStore.patchAudioSync("song", {
      offsetMs: 0,
      syncMap: {
        points: OK_RESPONSE.points,
        method: "dtw:mrmsdtw",
        status: "ok",
        createdAt: Date.now(),
      },
    });
    const { fetchMock } = mockAlignEndpoint(OK_RESPONSE);

    expect(await queue.queueAlignment(request("song"))).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not mark forced realignment as import-pending", async () => {
    const { queue, songStore } = await load();
    songStore.patchAudioSync("song", {
      offsetMs: 0,
      dtwStatus: "ready",
      syncMap: {
        points: OK_RESPONSE.points,
        method: "dtw:mrmsdtw",
        status: "ok",
        createdAt: Date.now(),
      },
    });
    const { calls } = mockAlignEndpoint(OK_RESPONSE);

    const done = queue.queueAlignment({ ...request("song"), force: true });
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();

    expect(await done).toMatchObject({ state: "done" });
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
  });

  it("ignores a second request for a song already in flight", async () => {
    const { queue } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);

    const first = queue.queueAlignment(request("song"));
    expect(await queue.queueAlignment(request("song"))).toBeNull();

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await first;
  });

  it("runs again for a new tab when a run for the old one is under way", async () => {
    const { queue } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);
    void queue.queueAlignment(request("song"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    const again = queue.queueAlignment({ ...request("song"), restart: true });
    calls[0].release();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1].release();
    expect(await again).toMatchObject({ state: "done" });
  });

  it("runs one song at a time", async () => {
    const { queue } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);

    const first = queue.queueAlignment(request("a"));
    const second = queue.queueAlignment(request("b"));

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await first;

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1].release();
    await second;
  });

  it("reports failure without touching the stored settings", async () => {
    const { queue, songStore } = await load();
    songStore.patchAudioSync("song", { offsetMs: 120 });
    const { calls } = mockAlignEndpoint({
      status: "failed",
      message: "score and recording look like different songs",
    });

    const done = queue.queueAlignment(request("song"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();

    expect(await done).toMatchObject({
      state: "failed",
      message: "score and recording look like different songs",
    });
    expect(songStore.getAudioSync("song")?.offsetMs).toBe(120);
    expect(songStore.getAudioSync("song")?.syncMap).toBeUndefined();
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("failed");
  });

  /**
   * This used to assert the opposite: in production the queue returned `null`
   * without asking anyone. That is precisely what made a misconfigured
   * deployment indistinguishable from a working one — no request, no error, no
   * map. The server is asked now, and its reason is reported.
   */
  it("reports the server's reason when alignment is unavailable", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { queue, songStore } = await load();
    mockAlignEndpoint(OK_RESPONSE, {
      mode: "unavailable",
      message: "Set ALIGN_GITHUB_REPO to align by GitHub Action.",
    });

    expect(await queue.queueAlignment(request("song"))).toMatchObject({
      state: "failed",
      message: "Set ALIGN_GITHUB_REPO to align by GitHub Action.",
    });
    // Not left `pending`, which would hold the player behind its overlay, and
    // not `failed` either: nothing about the song failed, so it should align
    // once the deployment is fixed. The reason is kept for the player to show.
    expect(songStore.getAudioSync("song")?.dtwStatus).toBeUndefined();
    expect(songStore.getAudioSync("song")?.dtwMessage).toBe(
      "Set ALIGN_GITHUB_REPO to align by GitHub Action.",
    );
  });

  /**
   * The player blocks while `dtwStatus` is pending or queued, so what sets it
   * decides whether a song is playable. The rule is "is there anything usable
   * to fall back on", which is not the same question as `force`.
   */
  it("holds the player for a song with no mapping to fall back on", async () => {
    const { queue, songStore } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);

    const done = queue.queueAlignment(request("song"));
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("pending");

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await done;
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
  });

  it("keeps an already-aligned song playable while it is re-aligned on CI", async () => {
    vi.useFakeTimers();
    try {
      const { queue, songStore } = await load();
      songStore.patchAudioSync("song", {
        offsetMs: 0,
        dtwStatus: "ready",
        syncMap: {
          points: OK_RESPONSE.points,
          method: "dtw:mrmsdtw",
          status: "ok",
          createdAt: Date.now(),
        },
      });
      const { calls } = mockAlignEndpoint(
        { status: "queued", dispatchedAt: Date.now() },
        { mode: "dispatch" },
      );
      fetchSyncMapFromAccount.mockResolvedValue(null);

      const done = queue.queueAlignment({ ...request("song"), force: true });
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      calls[0].release();

      // Never `queued`: blocking a song that already plays correctly, for a
      // run that only refines it, would be a regression not an improvement.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");

      await vi.advanceTimersByTimeAsync(21 * 60_000);
      await done;
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-attaches to a dispatched run without starting another", async () => {
    vi.useFakeTimers();
    try {
      const { queue, songStore } = await load();
      // What a reload looks like: the row says CI has it, the in-memory job
      // is gone, and nothing is watching for the map.
      songStore.patchAudioSync("song", {
        offsetMs: 0,
        dtwStatus: "queued",
        dtwQueuedAt: Date.now() - 1,
      });
      const { fetchMock } = mockAlignEndpoint(
        { status: "queued" },
        { mode: "dispatch" },
      );
      const remote: StoredSyncMap = {
        points: OK_RESPONSE.points,
        method: "dtw:mrmsdtw",
        status: "ok",
        createdAt: Date.now(),
      };
      fetchSyncMapFromAccount.mockResolvedValue(remote);

      const done = queue.resumeDispatchedAlignment("song");
      await vi.advanceTimersByTimeAsync(15_000);

      expect(await done).toMatchObject({ state: "done" });
      expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
      // Crucially: no second dispatch, which would supersede the live run.
      expect(alignCalls(fetchMock)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands off to CI and installs the map the run writes", async () => {
    vi.useFakeTimers();
    try {
      const { queue, songStore } = await load();
      const dispatchedAt = Date.now();
      const { calls, fetchMock } = mockAlignEndpoint(
        { status: "queued", dispatchedAt },
        { mode: "dispatch" },
      );
      const remote: StoredSyncMap = {
        points: OK_RESPONSE.points,
        method: "dtw:mrmsdtw",
        status: "ok",
        createdAt: dispatchedAt + 60_000,
      };
      // Nothing there on the first look; the run lands before the second.
      fetchSyncMapFromAccount
        .mockResolvedValueOnce(null)
        .mockResolvedValue(remote);

      const done = queue.queueAlignment(request("song"));

      // The dispatch POST carries the id only — never the recording, which
      // would not fit through a serverless request body.
      await vi.waitFor(() => expect(alignCalls(fetchMock)).toHaveLength(1));
      const [url, init] = alignCalls(fetchMock)[0] as [string, { body: string }];
      expect(url).toBe("/api/align/dispatch");
      expect(JSON.parse(init.body)).toEqual({ songId: "song" });
      calls[0].release();

      // Queued, not pending: a multi-minute CI run must not block playback.
      await vi.waitFor(() =>
        expect(songStore.getAudioSync("song")?.dtwStatus).toBe("queued"),
      );

      await vi.advanceTimersByTimeAsync(25_000);
      expect(await done).toMatchObject({ state: "done" });
      expect(songStore.getAudioSync("song")?.syncMap?.points).toHaveLength(2);
      expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a run the server refused to start", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchSyncMapFromAccount.mockReset();
  });

  const dispatchAnswering = (status: number) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: { method?: string }) =>
        init?.method === "POST"
          ? Response.json({ message: "no" }, { status })
          : Response.json({ mode: "dispatch" }),
      ),
    );

  // `failed` is never retried on open, so recording one here would leave the
  // song unaligned even after the user signs in.
  it.each([401, 404])("does not mark the song failed on %i", async (status) => {
    const { queue, songStore } = await load();
    dispatchAnswering(status);
    expect(await queue.queueAlignment(request("song"))).toMatchObject({
      state: "failed",
      message: "no",
    });
    expect(songStore.getAudioSync("song")?.dtwStatus).toBeUndefined();
  });

  // An expired GitHub token answers 502 from our route. That is the
  // deployment's problem, and the song should align once it is fixed.
  it("does not mark the song failed when GitHub refuses either", async () => {
    const { queue, songStore } = await load();
    dispatchAnswering(502);
    await queue.queueAlignment(request("song"));
    expect(songStore.getAudioSync("song")?.dtwStatus).toBeUndefined();
    expect(songStore.getAudioSync("song")?.dtwMessage).toBe("no");
  });
});

describe("waiting on a CI run", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fetchSyncMapFromAccount.mockReset();
    lastRun = null;
  });

  const OLD: StoredSyncMap = {
    points: OK_RESPONSE.points,
    method: "dtw:mrmsdtw",
    status: "ok",
    createdAt: 1,
  };

  // Re-aligning a song that has a map used to end the wait on the first poll,
  // with the old map taken for the new one.
  it("does not take the map already on the row for the new one", async () => {
    const { queue, songStore } = await load();
    songStore.applyRemoteSyncMap("song", OLD);
    const dispatchedAt = Date.now();
    const { calls } = mockAlignEndpoint(
      { status: "queued", dispatchedAt },
      { mode: "dispatch" },
    );
    fetchSyncMapFromAccount.mockResolvedValue(OLD);

    const done = queue.queueAlignment({ ...request("song"), force: true });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(queue.getAlignmentJob("song")?.state).toBe("running");

    const fresh = { ...OLD, createdAt: dispatchedAt + 30_000, method: "dtw:new" };
    fetchSyncMapFromAccount.mockResolvedValue(fresh);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await done).toMatchObject({ state: "done" });
    expect(songStore.getAudioSync("song")?.syncMap?.method).toBe("dtw:new");
  });

  // It used to wait out the full time and then guess.
  it("stops waiting as soon as the run reports a failure", async () => {
    const { queue, songStore } = await load();
    const dispatchedAt = Date.now();
    const { calls } = mockAlignEndpoint(
      { status: "queued", dispatchedAt },
      { mode: "dispatch" },
    );
    fetchSyncMapFromAccount.mockResolvedValue(null);
    // An older failure on the row is not this run's.
    lastRun = { state: "failed", message: "old", at: dispatchedAt - 1 };

    const done = queue.queueAlignment(request("song"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(queue.getAlignmentJob("song")?.state).toBe("running");

    lastRun = {
      state: "failed",
      message: "different songs",
      reason: "mismatch",
      at: dispatchedAt + 1,
    };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await done).toMatchObject({ state: "failed", message: "different songs" });
    expect(songStore.getAudioSync("song")).toMatchObject({
      dtwStatus: "failed",
      dtwMessage: "different songs",
      dtwReason: "mismatch",
    });
  });

  // A run may take 20 minutes: installing alone has taken nine. When nothing came by
  // then, nothing was learned about the song either.
  // The player is held for the first ten of them.
  it("waits as long as the run may take, and then doesn't blame the song", async () => {
    const { queue, songStore } = await load();
    const { calls } = mockAlignEndpoint(
      { status: "queued", dispatchedAt: Date.now() },
      { mode: "dispatch" },
    );
    fetchSyncMapFromAccount.mockResolvedValue(null);

    const done = queue.queueAlignment(request("song"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await vi.advanceTimersByTimeAsync(9.5 * 60_000);
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("queued");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(queue.getAlignmentJob("song")?.state).toBe("running");
    expect(songStore.getAudioSync("song")?.dtwStatus).toBeUndefined();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(await done).toMatchObject({ state: "failed" });
    const settings = songStore.getAudioSync("song");
    expect(settings?.dtwReason).toBe("interrupted");
    expect(settings?.realignedFor).toBeUndefined();
  });

  it("does not take places lined up by hand meanwhile for the map", async () => {
    const { queue } = await load();
    const dispatchedAt = Date.now();
    const { calls } = mockAlignEndpoint(
      { status: "queued", dispatchedAt },
      { mode: "dispatch" },
    );
    fetchSyncMapFromAccount.mockResolvedValue({
      points: [],
      anchors: [{ scoreTime: 0, audioTime: 8 }],
      method: "anchor-only",
      status: "ok",
      createdAt: dispatchedAt + 1,
    });

    const done = queue.queueAlignment(request("song"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(queue.getAlignmentJob("song")?.state).toBe("running");

    fetchSyncMapFromAccount.mockResolvedValue({ ...OLD, createdAt: dispatchedAt + 2 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await done).toMatchObject({ state: "done" });
  });
});

describe("recoverAlignment", () => {
  const REMOTE: StoredSyncMap = {
    points: OK_RESPONSE.points,
    method: "dtw:mrmsdtw",
    status: "ok",
    createdAt: 1,
    alignerVersion: ALIGNER_VERSION,
  };
  const gp = () => new Uint8Array([1, 2, 3]);

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    getBackingAudio.mockResolvedValue(new Blob(["audio"]));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchSyncMapFromAccount.mockReset();
    getBackingAudio.mockReset();
  });

  // The player used to abandon this lookup if anything about it changed
  // meanwhile, which the recording's duration always did.
  it("installs the account's map however long the lookup takes", async () => {
    const { queue, songStore } = await load();
    const { fetchMock } = mockAlignEndpoint(OK_RESPONSE);
    let answer!: (map: StoredSyncMap) => void;
    fetchSyncMapFromAccount.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );

    const done = queue.recoverAlignment("song", gp);
    songStore.patchAudioSync("song", { backingVol: 0.4 });
    answer(REMOTE);
    await done;

    expect(songStore.getAudioSync("song")).toMatchObject({
      syncMap: REMOTE,
      dtwStatus: "ready",
      backingVol: 0.4,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aligns a song whose run was interrupted", async () => {
    const { queue, songStore } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);
    fetchSyncMapFromAccount.mockResolvedValue(null);
    songStore.patchAudioSync("song", { dtwStatus: "pending" });

    const done = queue.recoverAlignment("song", gp);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await done;

    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
  });

  it("takes the account's map for a song that failed here", async () => {
    const { queue, songStore } = await load();
    mockAlignEndpoint(OK_RESPONSE);
    fetchSyncMapFromAccount.mockResolvedValue(REMOTE);
    songStore.patchAudioSync("song", { dtwStatus: "failed" });
    await queue.recoverAlignment("song", gp);
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
  });

  it("does not retry a real failure by itself", async () => {
    const { queue, songStore } = await load();
    const { fetchMock } = mockAlignEndpoint(OK_RESPONSE);
    fetchSyncMapFromAccount.mockResolvedValue(null);
    songStore.patchAudioSync("song", {
      dtwStatus: "failed",
      dtwMessage: "different songs",
      realignedFor: ALIGNER_VERSION,
    });
    await queue.recoverAlignment("song", gp);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Version 3 refused most recordings with an intro or a missing start. Nothing would
  // ever have asked the one that can line them up.
  it.each([
    ["", undefined],
    [" and was lined up by hand since", [4, 90].map((t) => ({ scoreTime: t, audioTime: t + 8 }))],
  ])("asks a newer aligner once about a song that was refused%s", async (_what, anchors) => {
    const { queue, songStore } = await load();
    fetchSyncMapFromAccount.mockResolvedValue(null);
    songStore.patchAudioSync("song", {
      dtwStatus: "failed",
      dtwMessage: "different songs",
      dtwReason: "mismatch",
      realignedFor: ALIGNER_VERSION - 1,
    });
    if (anchors) songStore.setSyncAnchors("song", anchors);
    const refusal = { status: "failed", reason: "mismatch", message: "Still different." };
    const { calls } = mockAlignEndpoint(refusal);

    const done = queue.recoverAlignment("song", gp);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await done;
    expect(songStore.getAudioSync("song")).toMatchObject({
      dtwStatus: anchors ? "ready" : "failed",
      dtwMessage: "Still different.",
    });
    expect(songStore.getAudioSync("song")?.syncMap?.anchors).toEqual(
      anchors?.map((a) => expect.objectContaining(a)),
    );

    await queue.recoverAlignment("song", gp);
    expect(calls).toHaveLength(1);
  });

  // Before reasons were kept, an expired token marked songs failed too, and
  // nothing would ever have aligned them again.
  it("gives a failure with no reason recorded one more try", async () => {
    const { queue, songStore } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);
    fetchSyncMapFromAccount.mockResolvedValue(null);
    songStore.patchAudioSync("song", { dtwStatus: "failed" });
    const done = queue.recoverAlignment("song", gp);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await done;
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
  });

  const current = (createdAt: number): StoredSyncMap => ({
    ...REMOTE,
    createdAt,
    alignerVersion: ALIGNER_VERSION,
  });

  it("leaves a current map alone", async () => {
    const { queue, songStore } = await load();
    const { fetchMock } = mockAlignEndpoint(OK_RESPONSE);
    songStore.applyRemoteSyncMap("song", current(5));
    fetchSyncMapFromAccount.mockResolvedValue(current(5));
    await queue.recoverAlignment("song", gp);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("picks up a newer map another device made", async () => {
    const { queue, songStore } = await load();
    mockAlignEndpoint(OK_RESPONSE);
    songStore.applyRemoteSyncMap("song", current(5));
    fetchSyncMapFromAccount.mockResolvedValue({ ...current(5), updatedAt: 9 });
    await queue.recoverAlignment("song", gp);
    expect(songStore.getAudioSync("song")?.syncMap?.updatedAt).toBe(9);
  });

  it("keeps this device's map when it is the newer one", async () => {
    const { queue, songStore } = await load();
    mockAlignEndpoint(OK_RESPONSE);
    songStore.applyRemoteSyncMap("song", { ...current(5), updatedAt: 9 });
    fetchSyncMapFromAccount.mockResolvedValue(current(7));
    await queue.recoverAlignment("song", gp);
    expect(songStore.getAudioSync("song")?.syncMap?.updatedAt).toBe(9);
  });

  it("re-aligns a map from an older aligner once, keeping its anchors", async () => {
    const { queue, songStore } = await load();
    const anchors = [{ scoreTime: 50, audioTime: 50.3 }];
    const old = { ...REMOTE, alignerVersion: undefined };
    songStore.applyRemoteSyncMap("song", { ...old, anchors });
    fetchSyncMapFromAccount.mockResolvedValue(null);
    const { calls } = mockAlignEndpoint({
      ...OK_RESPONSE,
      alignerVersion: ALIGNER_VERSION,
    });

    const done = queue.recoverAlignment("song", gp);
    // Still playable on the old map meanwhile.
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("ready");
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await done;

    const map = songStore.getAudioSync("song")?.syncMap;
    expect(map?.alignerVersion).toBe(ALIGNER_VERSION);
    expect(map?.anchors).toEqual(anchors);

    // Asked once per device, even when the re-run does not bring it current.
    songStore.applyRemoteSyncMap("song", old);
    await queue.recoverAlignment("song", gp);
    expect(calls).toHaveLength(1);
  });
});

/**
 * A dropped connection says nothing about the song. It used to be stored like a
 * refusal, which is never tried again.
 */
describe("a run that was cut off", () => {
  const gp = () => new Uint8Array([1, 2, 3]);
  const OLD: StoredSyncMap = {
    points: OK_RESPONSE.points,
    method: "dtw:mrmsdtw",
    status: "ok",
    createdAt: 1,
  };

  beforeEach(() => {
    getBackingAudio.mockResolvedValue(new Blob(["audio"]));
    fetchSyncMapFromAccount.mockResolvedValue(null);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fetchSyncMapFromAccount.mockReset();
    getBackingAudio.mockReset();
    lastRun = null;
  });

  /** An aligner on this machine whose runs end as told, one after the other. */
  function aligner(...answers: Array<() => Promise<Response>>) {
    const run = vi.fn(() => answers.shift()!());
    vi.stubGlobal("fetch", (_url: unknown, init?: { method?: string }) =>
      init?.method === "POST"
        ? run()
        : Promise.resolve(Response.json({ mode: "local" })),
    );
    return run;
  }
  const answers = async () => Response.json(OK_RESPONSE);

  it.each([
    ["the connection drops", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the answer stops halfway", async () => new Response('{"status":"ok","poi')],
    [
      "the aligner is away",
      async () => Response.json({ message: "Align worker unreachable" }, { status: 502 }),
    ],
  ])("tries again on the next open when %s, and doesn't hold the player", async (_what, cutOff) => {
    const { queue, songStore } = await load();
    let meanwhile: string | undefined;
    const run = aligner(cutOff, () => {
      meanwhile = songStore.getAudioSync("song")?.dtwStatus;
      return answers();
    });

    expect(await queue.queueAlignment(request("song"))).toMatchObject({ state: "failed" });
    const settings = songStore.getAudioSync("song");
    expect(settings?.dtwReason).toBe("interrupted");
    expect(settings?.dtwMessage).toBeTruthy();

    await queue.recoverAlignment("song", gp);
    expect(run).toHaveBeenCalledTimes(2);
    expect(meanwhile).toBe("failed");
    expect(songStore.getAudioSync("song")).toMatchObject({ dtwStatus: "ready" });
    expect(songStore.getAudioSync("song")?.dtwReason).toBeUndefined();
  });

  // The check for whether songs can be aligned here is kept for the whole visit. One
  // that failed was kept too, so "Try again" did nothing until a reload.
  it("asks again whether it can align after a check that got no answer", async () => {
    const { queue, songStore } = await load();
    let online = false;
    vi.stubGlobal("fetch", async (_url: unknown, init?: { method?: string }) => {
      if (!online) throw new TypeError("Failed to fetch");
      return init?.method === "POST" ? answers() : Response.json({ mode: "local" });
    });
    await queue.queueAlignment(request("song"));
    expect(songStore.getAudioSync("song")?.dtwStatus).toBeUndefined();

    online = true;
    expect(await queue.queueAlignment(request("song"))).toMatchObject({ state: "done" });
  });

  it("does not try again after the aligner refused the song", async () => {
    const { queue, songStore } = await load();
    const run = aligner(async () =>
      Response.json({ status: "failed", reason: "mismatch", message: "They don't match." }),
    );
    await queue.queueAlignment(request("song"));
    expect(songStore.getAudioSync("song")).toMatchObject({
      dtwStatus: "failed",
      dtwReason: "mismatch",
      dtwMessage: "They don't match.",
    });
    await queue.recoverAlignment("song", gp);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Each song is lined up again once when the aligner improves. A blip used it up.
  it("does not use up a song's one go at a newer aligner", async () => {
    const { queue, songStore } = await load();
    songStore.applyRemoteSyncMap("song", OLD);
    const run = aligner(() => Promise.reject(new TypeError("Failed to fetch")), answers);

    await queue.recoverAlignment("song", gp);
    expect(songStore.getAudioSync("song")).toMatchObject({ dtwStatus: "ready", syncMap: OLD });
    await queue.recoverAlignment("song", gp);
    expect(run).toHaveBeenCalledTimes(2);

    // This stand-in never says which version it is, so the map stays an old one.
    await queue.recoverAlignment("song", gp);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("counts a run on CI from when it's queued, unless it broke on the way", async () => {
    vi.useFakeTimers();
    const { queue, songStore } = await load();
    songStore.applyRemoteSyncMap("song", OLD);
    const dispatchedAt = Date.now();
    const { calls } = mockAlignEndpoint(
      { status: "queued", dispatchedAt },
      { mode: "dispatch" },
    );

    const done = queue.recoverAlignment("song", gp);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(songStore.getAudioSync("song")?.realignedFor).toBeUndefined();
    calls[0].release();
    // From here the map reaches the account even if this browser is closed.
    await vi.waitFor(() =>
      expect(songStore.getAudioSync("song")?.realignedFor).toBe(ALIGNER_VERSION),
    );

    lastRun = {
      state: "failed",
      message: "It broke while installing.",
      reason: "interrupted",
      at: dispatchedAt + 1,
    };
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(songStore.getAudioSync("song")?.realignedFor).toBeUndefined();
  });

  it("asks again on the next open when CI broke, and doesn't hold the player", async () => {
    vi.useFakeTimers();
    const { queue, songStore } = await load();
    const dispatchedAt = Date.now();
    const { calls } = mockAlignEndpoint(
      { status: "queued", dispatchedAt },
      { mode: "dispatch" },
    );
    lastRun = {
      state: "failed",
      message: "It broke while installing.",
      reason: "interrupted",
      at: dispatchedAt + 1,
    };
    const done = queue.queueAlignment(request("song"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].release();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(songStore.getAudioSync("song")).toMatchObject({
      dtwStatus: "failed",
      dtwReason: "interrupted",
    });
    void queue.recoverAlignment("song", gp);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(songStore.getAudioSync("song")?.dtwStatus).toBe("failed");
  });
});

describe("a song lined up by hand", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchSyncMapFromAccount.mockReset();
    getBackingAudio.mockReset();
  });

  const start = { scoreTime: 0, audioTime: 8 };
  const end = { scoreTime: 90, audioTime: 98.4 };

  it("keeps playing while the aligner runs, and keeps places added meanwhile", async () => {
    const { queue, songStore } = await load();
    const { calls } = mockAlignEndpoint(OK_RESPONSE);
    songStore.upsertSyncAnchor("song", start);
    songStore.upsertSyncAnchor("song", end);

    const done = queue.queueAlignment({
      ...request("song"),
      anchors: [start, end],
      force: true,
    });
    expect(songStore.getAudioSync("song")?.dtwStatus).toBeUndefined();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    songStore.upsertSyncAnchor("song", { scoreTime: 40, audioTime: 48.1 });
    songStore.removeSyncAnchor("song", 90);
    calls[0].release();
    await done;

    const map = songStore.getAudioSync("song")?.syncMap;
    expect(map?.points).toHaveLength(2);
    expect(map?.anchors?.map((a) => a.scoreTime)).toEqual([0, 40]);
  });

  it("is left alone when it's opened, unless only one place is set", async () => {
    const { queue, songStore } = await load();
    const { fetchMock, calls } = mockAlignEndpoint(OK_RESPONSE);
    getBackingAudio.mockResolvedValue(new Blob(["audio"]));
    fetchSyncMapFromAccount.mockResolvedValue(null);
    songStore.upsertSyncAnchor("song", start);
    songStore.upsertSyncAnchor("song", end);
    await queue.recoverAlignment("song", () => new Uint8Array([1]));
    expect(fetchMock).not.toHaveBeenCalled();

    songStore.upsertSyncAnchor("other", start);
    const done = queue.recoverAlignment("other", () => new Uint8Array([1]));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(songStore.getAudioSync("other")?.dtwStatus).toBe("pending");
    calls[0].release();
    await done;
  });
});

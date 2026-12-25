/** Runs the bookmark itself against a stand-in for Songsterr's page, then reads its link. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bookmarkHref } from "./bookmark";
import { readHandoff } from "./handoff";

const LIBRARY = "https://app.example/library";
const PAGE = "https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-tab-s14";

const current = {
  songId: 14,
  revisionId: 8611143,
  image: "v0-3-2-ejgDofL2FV7BTTKo",
  title: "Come As You Are",
  artist: "Nirvana",
  popularTrackBass: 1,
  defaultTrack: 0,
  views: 2788337,
  author: "left out",
  tracks: [
    { partId: 0, instrumentId: 27, instrument: "Electric Guitar (clean)", name: "Rhythm", hash: "left out" },
    { partId: 1, instrumentId: 34, instrument: "Electric Bass (pick)", name: "Bass", tuning: [43, 38, 33, 28], difficulty: 2 },
    { partId: 2, instrumentId: 1024, instrument: "Drums", name: "Drums" },
  ],
};

function pageWith(song: unknown) {
  const textContent = song === undefined ? "" : JSON.stringify({ meta: { current: song } });
  return { getElementById: (id: string) => (id === "state" ? { textContent } : null) };
}

/** Clicks the bookmark on a page. `reloaded` is what the page says when asked for again. */
async function click({
  href = PAGE,
  song = current as unknown,
  reloaded = undefined as unknown,
  popupBlocked = false,
} = {}) {
  const { hostname, pathname, origin } = new URL(href);
  const location = { hostname, pathname, origin, href };
  const alert = vi.fn();
  const open = vi.fn((_url: string, _name: string) => (popupBlocked ? null : {}));
  const fetch = vi.fn(async () => ({ text: async () => "html" }));
  vi.stubGlobal("window", { alert, open });
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", pageWith(song));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal(
    "DOMParser",
    class {
      parseFromString() {
        return pageWith(reloaded);
      }
    },
  );

  new Function(decodeURIComponent(bookmarkHref(LIBRARY).slice("javascript:".length)))();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { alert, open, fetch, location };
}

function handedOver(url: string) {
  expect(url.startsWith(`${LIBRARY}#songsterr=`)).toBe(true);
  return readHandoff(url.slice(LIBRARY.length));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Songsterr bookmark", () => {
  it("opens the library with the song on the page", async () => {
    const { open, alert } = await click();

    expect(alert).not.toHaveBeenCalled();
    const result = handedOver(open.mock.calls[0][0]);
    expect(result?.song).toMatchObject({
      songId: 14,
      revisionId: 8611143,
      image: "v0-3-2-ejgDofL2FV7BTTKo",
      title: "Come As You Are",
      artist: "Nirvana",
      popularTrackBass: 1,
    });
    expect(result?.song.tracks.map((t) => [t.index, t.name, t.family])).toEqual([
      [0, "Rhythm", "guitar"],
      [1, "Bass", "bass"],
      [2, "Drums", "drums"],
    ]);
    expect(result?.song.tracks[1]).toMatchObject({ tuning: [43, 38, 33, 28], difficulty: 2 });
    expect(result?.ref.trackIndex).toBeUndefined();
  });

  it("passes on the part that was open", async () => {
    const { open } = await click({ href: `${PAGE}t2?utm=x` });

    expect(handedOver(open.mock.calls[0][0])?.ref.trackIndex).toBe(2);
  });

  it("keeps titles in any script", async () => {
    const { open } = await click({ song: { ...current, title: "あの夢をなぞって", artist: "Кино" } });

    expect(handedOver(open.mock.calls[0][0])?.song).toMatchObject({
      title: "あの夢をなぞって",
      artist: "Кино",
    });
  });

  it("asks for the page again when it still describes an earlier song", async () => {
    const { open, fetch } = await click({
      href: "https://www.songsterr.com/a/wsa/another-song-tab-s999",
      reloaded: { ...current, songId: 999 },
    });

    expect(fetch).toHaveBeenCalledOnce();
    expect(handedOver(open.mock.calls[0][0])?.song.songId).toBe(999);
  });

  it("says so when the page can't be read", async () => {
    const { open, alert } = await click({ song: null });

    expect(open).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining("Reload the page"));
  });

  it.each(["https://example.com/a/wsa/x-tab-s1", "https://www.songsterr.com/"])(
    "asks for a song when clicked on %s",
    async (href) => {
      const { open, alert } = await click({ href });

      expect(open).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledWith(expect.stringContaining("Open a song"));
    },
  );

  it("uses the same tab when the browser blocks a new one", async () => {
    const { location } = await click({ popupBlocked: true });

    expect(handedOver(location.href)?.song.songId).toBe(14);
  });
});

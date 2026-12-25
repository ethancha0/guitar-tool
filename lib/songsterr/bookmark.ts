/**
 * The bookmark that brings a song over from Songsterr's own site, for when it refuses
 * to be asked from here. Clicked on a song's page, it reads the details Songsterr put
 * in that page and opens the library with them in the link (`handoff.ts` reads them).
 * The tab itself is then downloaded as for any other song.
 *
 * The idea and most of the code are songsterr-downloader's (MIT, see
 * LICENSE-songsterr-downloader.txt).
 */

/**
 * Runs on songsterr.com. Its source text becomes the bookmark, so it can't use
 * anything from outside its own body: no imports, constants or types from this file.
 */
function bookmarkMain(appUrl: string): void {
  type Fields = Record<string, unknown>;

  function fail(message: string) {
    window.alert(message);
  }

  /** What the page says about the song it was loaded for. */
  function readSong(page: Document): Fields | null {
    try {
      const state = JSON.parse(page.getElementById("state")?.textContent ?? "");
      return state?.meta?.current ?? null;
    } catch {
      return null;
    }
  }

  function send(song: Fields) {
    const pick = (from: Fields, keys: string[]) => {
      const picked: Fields = {};
      for (const key of keys) picked[key] = from[key];
      return picked;
    };
    const payload = pick(song, [
      "songId",
      "revisionId",
      "image",
      "title",
      "artist",
      "popularTrackBass",
      "defaultTrack",
    ]);
    payload.link = location.origin + location.pathname;
    payload.tracks = ((song.tracks as Fields[]) ?? []).map((track) =>
      pick(track, ["partId", "instrumentId", "instrument", "name", "tuning", "difficulty"]),
    );

    // Base64 only takes bytes, and titles can be in any script.
    let binary = "";
    new TextEncoder().encode(JSON.stringify(payload)).forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    const target =
      appUrl +
      "#songsterr=" +
      btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (!window.open(target, "fretly")) location.href = target;
  }

  // `/a/wsa/nirvana-come-as-you-are-tab-s14t5`: the number after the last `-s`.
  const id = location.pathname.match(/.*-s(\d+)/)?.[1];
  if (!/(^|\.)songsterr\.com$/.test(location.hostname) || !id) {
    fail("Open a song on songsterr.com first, then click this bookmark.");
    return;
  }

  // Songsterr swaps songs without loading a new page, and the details can still be
  // those of the first one. Then the page is asked for again.
  const songId = Number(id);
  const song = readSong(document);
  if (song?.songId === songId) {
    send(song);
    return;
  }
  fetch(location.href)
    .then((response) => response.text())
    .then((html) => {
      const fresh = readSong(new DOMParser().parseFromString(html, "text/html"));
      if (fresh?.songId === songId) send(fresh);
      else fail("Could not read this tab. Reload the page and click the bookmark again.");
    })
    .catch(() => fail("Could not read this tab. Reload the page and click the bookmark again."));
}

/** The bookmark's address. `libraryUrl` is where it opens the song. */
export function bookmarkHref(libraryUrl: string): string {
  const source = `(${bookmarkMain.toString()})(${JSON.stringify(libraryUrl)});void 0`;
  return `javascript:${encodeURIComponent(source)}`;
}

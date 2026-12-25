import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { convertRevisionToGp7 } from "./gp7";
import { tabDamage } from "./origin";
import { parseSongsterrUrl } from "./url";

/** A bass tab from the converter as it was, unless `head` says otherwise. */
function damage(bars: string, head = '\\tab "Songsterr"') {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
    `${head} . \\track "Bass" \\staff {tabs} \\tuning (G2 D2 A1 E1) ${bars}`,
    new alphaTab.Settings(),
  );
  return tabDamage(score);
}

const BAR = "3.4.4 3.4.4 3.4.4 3.4.4";
/** A grace note that was given a 32nd note of the bar's time. */
const LATE_BAR = "3.4.4 3.4.4 5.4.32 3.4.4 3.4.4";

describe("tabDamage", () => {
  it("sees a repeat that starts and never ends", () => {
    expect(damage(`${BAR} | \\ro ${BAR} | ${BAR}`)).toBe("repeats");
    expect(damage(`\\ro ${BAR} | \\ro ${BAR} | \\rc 2 ${BAR}`)).toBe("repeats");
  });

  it("sees a bar with more in it than its time signature", () => {
    expect(damage(`${BAR} | ${LATE_BAR} | ${BAR}`)).toBe("timing");
  });

  it("can't rule out a lost repeat that leaves no trace", () => {
    expect(damage(`${BAR} | ${BAR}`)).toBe("unknown");
    expect(damage(`\\ro ${BAR} | \\rc 2 ${BAR}`)).toBe("unknown");
    expect(damage(`${BAR}`, '\\tab "Songsterr Downloader"')).toBe("unknown");
  });

  it("leaves tabs from elsewhere alone", () => {
    expect(damage(`\\ro ${BAR} | ${LATE_BAR}`, '\\tab "Someone"')).toBeNull();
  });

  it("trusts what the converter makes now, and knows where it came from", () => {
    const track = { partId: 0, instrumentId: 33, name: "Bass", tuning: [43, 38, 33, 28] };
    const { data } = convertRevisionToGp7({
      meta: {
        songId: 14,
        revisionId: 6,
        image: "image",
        title: "Song",
        artist: "Artist",
        tracks: [track],
      },
      // Songsterr's own tab doesn't add up, so fetching it again would not help.
      parts: [
        {
          trackMeta: track,
          payload: {
            measures: [
              {
                signature: [4, 4],
                repeatStart: true,
                voices: [{ beats: Array(5).fill({ rest: true, duration: [1, 4], type: 4 }) }],
              },
            ],
          },
        },
      ],
    });
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, new alphaTab.Settings());
    expect(tabDamage(score)).toBeNull();
    expect(parseSongsterrUrl(score.notices)).toMatchObject({ songId: 14, revisionId: 6 });
  });
});

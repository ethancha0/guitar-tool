import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { partKey, type SongVersions } from "@/features/versions/data/bars";
import { partOfLevel } from "@/features/versions/data/parts";
import { readBass } from "@/features/versions/data/readBass";
import { buildChart, pickBassTrackIndex, practiceParts } from "./buildChart";

const GUITAR = String.raw`\track "Guitar" \staff {tabs} \instrument 27 \tuning e4 b3 g3 d3 a2 e2 0.1.4 0.1.4 0.1.4 0.1.4`;
const BASS = String.raw`\track "Bass" \staff {tabs} \instrument 33 \tuning g2 d2 a1 e1 3.4.8 3.4.8 3.4.8 3.4.8 5.4.8 5.4.8 5.4.8 5.4.8`;

/** A Guitar Pro file, and an Easy version of its second track. */
function song(...tracks: string[]): { bytes: Uint8Array; versions: SongVersions } {
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(String.raw`\tempo 120 ${tracks.join(" ")}`, settings);
  const versions: SongVersions = {
    v: 1,
    madeAt: 1,
    track: 1,
    part: partKey(readBass(score, 1)!),
    levels: { easy: [[[0, 1, 3, 16]]] },
    replaced: {},
    usd: null,
  };
  return { bytes: new alphaTab.exporter.Gp7Exporter().export(score, settings), versions };
}

describe("what rhythm practice can play", () => {
  it("is the bass, and the versions made of it", async () => {
    const { bytes, versions } = song(GUITAR, BASS);
    expect(await practiceParts({ bytes, versions })).toEqual({ bass: 1, levels: ["easy"] });
    expect(await practiceParts(bytes)).toEqual({ bass: 1, levels: [] });
    expect(await pickBassTrackIndex(bytes)).toBe(1);
  });

  it("leaves out versions of a bass that is no longer there", async () => {
    const { bytes, versions } = song(GUITAR, BASS);
    expect(await practiceParts({ bytes, versions: { ...versions, part: "another tab" } })).toEqual({ bass: 1, levels: [] });
  });

  it("builds a version's chart from its own notes", async () => {
    const tab = song(GUITAR, BASS);
    expect((await buildChart(tab, 1)).notes).toHaveLength(8);
    expect((await buildChart(tab, partOfLevel("easy"))).notes).toMatchObject([{ lane: 0, fret: 3 }]);
  });
});

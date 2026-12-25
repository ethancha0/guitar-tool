/** Small songs for the tests, written in alphaTex (string 1 is the highest there). */

import * as alphaTab from "@coderline/alphatab";

export const lib = alphaTab;

export interface TestSong {
  tempo?: number;
  /** Highest string first, as alphaTex takes it. */
  tuning?: string;
  name?: string;
  program?: number;
}

/** A song with a guitar and a bass playing `bars`. */
export function song(bars: string, { tempo = 120, tuning = "g2 d2 a1 e1", name = "Bass", program = 33 }: TestSong = {}) {
  const count = bars.split("|").length;
  const guitar = Array.from({ length: count }, () => ":1 0.1").join(" | ");
  const tex = `
    \\title "Test" \\tempo (${tempo})
    \\track "Guitar" \\staff {tabs} \\instrument 25 \\tuning e4 b3 g3 d3 a2 e2
    ${guitar}
    \\track "${name}" \\staff {tabs} \\instrument ${program} \\tuning ${tuning}
    ${bars}
  `;
  return alphaTab.importer.ScoreLoader.loadAlphaTex(tex, new alphaTab.Settings());
}

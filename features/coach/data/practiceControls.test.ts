import { describe, expect, it } from "vitest";
import { beatsOnly, musicAt, runwayBars, SongBacking, steer } from "./backing";
import { SyncMap } from "@/features/player/data/syncMap";
import { parseIntent } from "./intents";
import { goalNow, takeResult } from "./passing";

const type = (s: string) => {
  const i = parseIntent(s);
  return i && "on" in i ? `${i.type} ${i.on ? "on" : "off"}` : i?.type;
};

describe("asking for another go, the start and the music", () => {
  it.each([
    ["again", ["Okay, let me redo it", "Sorry, I wasn't ready, can we do that again?", "I wasn't ready", "wait, start over", "from the top", "let me try again"]],
    ["cue on", ["start on my cue", "can I start on my own", "I'll go when I'm ready", "wait for me", "don't count me in", "no metronome"]],
    ["cue off", ["count me in every time", "turn on the metronome", "with the click"]],
    ["music on", ["can you play the music", "bring in the music", "can we do it with the backing track", "let me play along with the song", "turn on the music"]],
    ["music on", ["No I want to hear the music", "Um play some music play the music so I can hear it better so"]],
    // The first two are the owner's own words, as the microphone wrote them down.
    ["top", [
      "Um play some music play the music so I can hear it better so um also start with the intro I think having a",
      "No I want to hear the music like the actual background music with the lyrics and all that with the intro and",
      "start from the top of the song", "play the song from the beginning", "start from the top with the music and I'll jump in", "give me a runway",
    ]],
    ["music off", ["turn off the music", "stop the music", "no music", "turn the music off", "just the click"]],
    ["ask", ["teach me to read music", "turn the music down", "let me start with the chorus", "I want to learn the song", "what does the click do", "can you play it slower", "why did it stop", "how do I get ready", "how does the intro of the song go", "teach me the top of the song"]],
    ["stop", ["wait", "stop"]],
  ])("%s", (want, said) => {
    expect(said.map((s) => [s, type(s)])).toEqual(said.map((s) => [s, want]));
  });
});

describe("what passing takes", () => {
  const at = (o: object) => goalNow({ what: "Verse 1", looping: false, bpm: 140, goalBpm: 140, cleanRun: 1, ...o });
  it("is speed first, then three clean in a row", () => {
    expect(at({ bpm: 105 })).toMatchObject({ how: "Every clean take gets faster. Speed 105, goal 140.", dots: null });
    expect(at({})).toMatchObject({ how: "Play it clean 3 times in a row to pass.", dots: { done: 1, of: 3 } });
    expect(at({ goalBpm: null, cleanRun: 5 }).dots).toEqual({ done: 3, of: 3 });
    expect(at({ looping: true }).how).toMatch(/once/);
    expect(takeResult({ clean: false, hits: 14, expected: 19 })).toBe("14 of 19 notes right and on time.");
  });
});

describe("the recording follows the click", () => {
  it("has all the bars before theirs for a runway, within reason", () => {
    expect(runwayBars(16, 2, 0.75)).toBe(8);
    expect(runwayBars(0, 2, 1)).toBe(0);
    // A bar line a hair early is still a bar line.
    expect(runwayBars(15.95, 2, 1)).toBe(8);
    expect(runwayBars(400, 2, 1)).toBe(45);
  });
  /** A band that starts 10 s in and plays a tenth slower than written. */
  const map = { scoreTimeToAudioTime: (s: number) => 10 + s * 1.1, slopeAtScoreTime: () => 1.1, holds: () => true };
  it("is at the same beat whatever the speed", () => {
    expect(musicAt(map, 20, 0.5, 0)).toEqual({ at: 32, rate: 0.55 });
    expect(musicAt(map, 20, 0.5, 4).at).toBeCloseTo(34.2);
  });
  it("closes in from a late start without a jump once it's heard", () => {
    let pos = musicAt(map, 0, 0.75, 0).at - 0.1;
    for (let t = 0; t < 8; t += 0.2) {
      const want = musicAt(map, 0, 0.75, t);
      const s = steer(pos - want.at, want.rate, true);
      expect(s.jump).toBe(false);
      pos += s.rate * 0.2;
    }
    expect(Math.abs(pos - musicAt(map, 0, 0.75, 8).at)).toBeLessThan(0.02);
    expect(steer(0.1, 1, false).jump).toBe(true);
    expect(steer(-0.4, 1, true).jump).toBe(true);
  });
  // What is left of the tab is folded into the recording's last few milliseconds, a rate no browser plays.
  it("stands still once a recording that stops before the tab does is over", () => {
    const short = SyncMap.fromConstantOffset(1, 30).withTerminalAnchor(60, 40);
    expect(musicAt(short, 30, 1, 5).rate).toBeCloseTo(1);
    expect(musicAt(short, 30, 1, 12).rate).toBe(0);
  });
  // Like a TV-size opening: 8 s to 40 s of the tab isn't in this one.
  it("is silent for the bars a recording leaves out, and back in time after them", () => {
    const map = SyncMap.fromPoints([
      { scoreTime: 0, audioTime: 1 },
      { scoreTime: 7.995, audioTime: 8.995 },
      { scoreTime: 40, audioTime: 9 },
      { scoreTime: 60, audioTime: 29 },
    ]);
    const el = { currentTime: 0, playbackRate: 1, muted: false, paused: true, seeking: false, play: async () => void (el.paused = false), pause: () => void (el.paused = true) };
    const Backing = SongBacking as unknown as new (audio: typeof el, url: string, map: SyncMap) => SongBacking;
    const run = new Backing(el, "", map).begin(4, 1);
    /** Where the recording sounds, by seconds after the first beat, which is 4 s into the tab. */
    const heard = new Map<number, number | null>();
    for (let i = 0; i <= 400; i++) {
      run.tick(i / 10);
      heard.set(i / 10, el.paused || el.muted ? null : el.currentTime);
      if (!el.paused) el.currentTime += 0.1 * el.playbackRate;
    }
    expect(heard.get(3)).toBeCloseTo(8, 1);
    for (const t of [4.2, 20, 35.8]) expect(heard.get(t)).toBeNull();
    expect(heard.get(37)).toBeCloseTo(10, 1);
  });
  it("keeps an even pace through a song that swings", () => {
    const points = [0, 0.25, 0.5, 0.75].flatMap((at) =>
      Array.from({ length: 40 }, (_, beat) => ({ scoreTime: beat + at, audioTime: beat + at + (at % 0.5 ? 0.05 : 0), ...(at && { swing: true }) })),
    );
    const { points: kept } = beatsOnly({ points, method: "dtw:mrmsdtw+refine", status: "ok", createdAt: 1 })!;
    const map = SyncMap.fromPoints(kept);
    for (let t = 0; t < 20; t += 0.1) expect(musicAt(map, 4, 0.8, t).rate).toBeCloseTo(0.8, 6);
  });
});

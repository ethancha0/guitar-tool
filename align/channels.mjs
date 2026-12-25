/** MIDI has 16 channels, and one of them always plays drums. */
const CHANNELS = 16;
export const DRUMS = 9;

const program = (track) => track.playbackInfo.program;
/** The General MIDI basses. */
export const isBass = (program) => program >= 32 && program < 40;

/**
 * Give every track a channel of its own, if two different instruments would share one.
 *
 * alphaTab counts two channels per track. A MIDI file only holds 16, so from about the
 * ninth track on the numbers wrap round and tracks play each other's instruments: on a
 * 15-track tab a reverse cymbal played the bass. The second channel is for bends, which
 * the rendering leaves out.
 *
 * A tab without a clash keeps its numbers: changing them made one good map a little
 * worse. Returns whether anything was changed.
 */
export function separateInstruments(tracks) {
  if (!instrumentsClash(tracks)) return false;

  const melodic = [];
  for (const track of tracks) {
    if (track.isPercussion) setChannel(track, DRUMS);
    else melodic.push(track);
  }
  // Basses first, so that they are never the ones without a channel.
  melodic.sort((a, b) => Number(isBass(program(b))) - Number(isBass(program(a))));

  // More tracks than channels: the same instrument can share, then similar ones.
  const free = CHANNELS - 1;
  const sharing = [
    (track) => track,
    program,
    (track) => (isBass(program(track)) ? program(track) : `family ${program(track) >> 3}`),
  ];
  const key = sharing.find((by) => new Set(melodic.map(by)).size <= free) ?? sharing[2];
  const keys = [...new Set(melodic.map(key))];
  for (const track of melodic) {
    const n = Math.min(keys.indexOf(key(track)), free - 1);
    setChannel(track, n < DRUMS ? n : n + 1);
  }
  return true;
}

function setChannel(track, channel) {
  track.playbackInfo.primaryChannel = channel;
  track.playbackInfo.secondaryChannel = channel;
}

function instrumentsClash(tracks) {
  const plays = new Map([[DRUMS, "drums"]]);
  return tracks.some((track) => {
    const sound = track.isPercussion ? "drums" : program(track);
    const { primaryChannel, secondaryChannel } = track.playbackInfo;
    return [primaryChannel, secondaryChannel].some((number) => {
      const channel = number % CHANNELS;
      if (!plays.has(channel)) plays.set(channel, sound);
      return plays.get(channel) !== sound;
    });
  });
}

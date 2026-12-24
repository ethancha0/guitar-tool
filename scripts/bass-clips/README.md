# Score recordings of a real bass

`scripts/bass-bench` uses sampled basses. This runs *your* recordings through the coach's
own code and prints what it heard, what it flagged and what it would say.

```bash
scripts/bass-clips/run.sh ~/bass-clips     # any folder outside the repository; needs ffmpeg
```

**Never put recordings in the repository** (it is public). The script refuses a folder inside it.

**Record it right:** Clean bass off, saved as WAV, and the input turned down until the
hardest pluck stays under the red. Clipping sounds like buzz. Clean bass gates, compresses and
limits, and a video adds a limiter and lossy sound. That lifts quiet noises until the
detector hears them as notes, and hides dead notes.

## Labels

A clip named "buzz", "dead", "ringing", "weak" or "clank" is expected to show that. For
more, put a `clips.json` in the folder:

```json
{
  "all frets.wav": { "from": 3, "to": 46, "play": "E0-12 A0-12 D0-12 G0-12", "reference": true },
  "buzz.wav": { "expect": ["buzz"] }
}
```

- `play`: the notes in order, string then frets (`A0,3,5`, `G12-0`). No times needed: what
  was heard is lined up with it by pitch, so naming can be scored but timing can't.
- `reference`: clean notes, to compare buzz against. Needs `play`, open strings included.
- `from`, `to`: seconds, to skip noodling.
- A buzzing clip: write the frets that were held. Its notes start a fret higher.
- "caught ... of" counts single notes. "habits" are what's left after the coach's rule that
  one odd note is never mentioned.

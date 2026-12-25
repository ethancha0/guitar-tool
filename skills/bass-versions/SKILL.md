---
name: bass-versions
description: Makes easy, medium, hard and solo versions of the bass part in a Guitar Pro tab, checks with a script that every bar can be played, and hands back one Guitar Pro file with the new versions as extra parts. Use it whenever someone shares or mentions a Guitar Pro file (.gp, .gpx, .gp5, .gp4, .gp3) and wants its bass easier, harder, simplified, arranged for a beginner, stepped up in levels or turned into a solo, even if all they say is "this bass line is too hard for me". Use it too for changing versions made earlier ("make the chorus easier", "the solo is too fast"). It works from a tab file, not from a recording.
---

# Bass versions

You write the music. `scripts/bass-versions.mjs` in this skill's folder does the rest: it reads the tab, prints the rules for this song, checks every bar and writes the Guitar Pro file. It needs Node and nothing else.

## 1. Read the tab

```bash
node <folder of this skill>/scripts/bass-versions.mjs read "song.gp"
```

This prints the bass as numbered bars, the rules, what each version should be, and which versions are worth making. Read all of it before you write. The limits come from the tempo, the metre and the tuning, so they differ from song to song.

- **Which versions:** the ones the person asked for. If they describe a player instead ("I've played for a year"), make the one that suits that player and offer the others. If they say neither, make the ones it calls worth making and say which it left out: an easy part has no easier version. `--levels easy,solo` prints the rules for those only.
- **Which part:** if it chose the wrong one or found no bass, add `--part 2` (a number from its list) here and to every command below.
- **Which chords:** after each bar stand the notes that the other parts hold longest in it, because a plain bass line doesn't say whether a chord is major or minor. Where they leave the third out too, take it from the key, which the script names as far as the notes tell.
- **Another name:** the script goes by what is in the file, not by its ending. If a chat didn't take the `.gp` file and the person zipped or renamed it, unzip it and try what you have.
- **No Guitar Pro file:** it can't read recordings, MIDI, PDFs, pictures or text tabs. Say so and ask for a Guitar Pro file. Writing the song down from memory gives a tab that looks right and isn't.

## 2. Write one passage at a time

Make an empty folder and write a JSON file for each passage it lists, for example `work/009-024.json`:

```json
{
  "easy": { "9": [[0,1,5,8],[8,1,3,8]], "10": 9, "11": [] },
  "solo": { "9": [[0,4,7,3],[4,4,5,2],[6,3,7,6]], "10": [[2,3,5,2],[4,3,7,4,"h"]] }
}
```

Each bar stands under its own number, so nothing can slip by a bar. Its notes have the form the script prints: `[slot, string, fret, length]`, and a fifth value for a hammer-on, slide, dead, slapped or popped note. A number instead of notes means "the same as that bar of this version", and `[]` is a silent bar.

Passages that come back are copied for you. Write bars of them again only where they should differ: a last chorus that goes further, or a solo that would otherwise play its first verse twice.

Write the notes yourself, not with a program that fills bars from a pattern. The script finds bars that can't be played but not dull ones, and someone is going to practise this for weeks. You also see the whole song at once, so plan across it:

- **easy** and **medium** should be recognisable without the band. Find what people would hum, and keep that before anything else.
- **hard** needs quiet bars for its fills to stand out against.
- **solo** needs a shape: decide where it is calm, which idea comes back, and where it peaks, before you write its first bar.

Use the marks as a player would: a hammer-on where a fast run gets easier with it, a slide into a high note, dead notes to keep a groove moving. Slap and pop belong in songs that have them, or with people who ask for them. Leave easy plain.

## 3. Check after every passage

```bash
node <folder of this skill>/scripts/bass-versions.mjs check "song.gp" work
```

It names each bar that breaks a rule, and why. Correct the bar in the file it is in, with an eye on the bars around it, and check again before going on. A rule misread in the first passage would otherwise be broken all the way through.

Bars under "Look at these again" keep the rules but have a note that fits neither the original nor the key. That is usually a slip of the string or fret. Leave one only if you meant it.

Only the clear cases are listed, on strong beats and long notes, and the wrong string often gives another note of the key. So look at each passage of a solo, and anything else you aren't sure of, as note names on the beat, next to the chords:

```bash
node <folder of this skill>/scripts/bass-versions.mjs show "song.gp" work --version solo --bars 9-24
```

## 4. Write the file

```bash
node <folder of this skill>/scripts/bass-versions.mjs write "song.gp" work "song (versions).gp"
```

The new parts come after the ones that were there, named like "Bass (Easy)". The original parts stay as they are. The file is in the format of Guitar Pro 7 and 8, also when the tab was an older one. Nothing is written while a bar is missing or breaks a rule. Put the file where the person can download it (in claude.ai that is `/mnt/user-data/outputs/`) and give it to them.

If a few bars won't come right, `--replace` puts a plain, playable bar in their place and lists them. Say which they are.

## What to tell the person

Keep it short:

- What each version is like, in a line each: what it keeps, what is new, where it gets hard.
- The order to practise them in, with the original at its place: easy, medium, the original, hard. An original that is easy itself comes first. The names alone don't say that hard is harder than the original.
- That you haven't heard it. The script checks that it can be played, not that it sounds good, so ask which bars they would change.
- How to use it: the file opens in Guitar Pro 7 and 8, not in older ones. All parts sound at once there, so they should mute the basses they aren't playing.
- If they use the Fretly app: import the file as a new song, together with the recording, and choose the version among the parts. The app's Practice mode plays the original bass only.

## Changing a version later

Give the script the finished file in place of the tab. Everything is in it, so this works in a new chat too.

1. `read "song (versions).gp"` prints the rules and shows where each section is. With `--version easy --bars 33-48` it prints those bars of that version as they are now.
2. Start from what is there. "Too fast" asks for the same idea with fewer or longer notes, not for another idea.
3. Write only the bars that change, into a new, empty folder, and check. It lists every bar that changes. Where the original repeats a passage, both places change, except bars that already differed.
4. `write "song (versions).gp" work2 "song (versions 2).gp"`: under a new name, so they can go back.

Then tell them which bars changed and how, and that the rest is as it was.

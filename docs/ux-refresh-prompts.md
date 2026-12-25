# UX refresh: prompts

Two prompts for Claude Code, run in this repo. From direction A, automatic practice
time, the calendar heatmap and a recordings page are built (2026-12-24, see
[practice-history.md](practice-history.md)). The rest is not.

1. **Design prompt:** makes one Claude design artifact per direction, to compare.
2. **Build prompt:** builds the direction that was picked.

The facts in them were checked on 2026-12-24, by reading the code and running the
app with sample songs at 1440 px and 390 px wide. It ran without a Supabase
project, so the signed-in screens were read in code, not seen.

| | Direction | What you get | What it condenses |
| --- | --- | --- | --- |
| A | Profile and practice history | Profile page, automatic practice time, sessions per week, heatmaps | Progress page; bass setup and player level, now asked in several places |
| B | Home and navigation | Opens on "pick up where you left off", library search and sort, a top bar that fits a phone | Separate Drills and Progress tabs, the keyboard game's prominent spot |
| C | Simpler player | A calm playback bar, and one clear way to practise | 12 buttons in the bar, controls that appear twice |
| D | Logo and brand | Logo, app icon, favicon, empty and loading states | Placeholder mark, mixed naming |

## 1. Design prompt

To make only some of them, change the first line, for example "Make directions A and D".

```text
Make directions A, B, C and D below: one Claude design artifact for each, so I can
compare them and pick one to build. Design only. Don't change app code.

THE APP
Fretly is a web app for learning bass parts against the original recording. You
import a tab and its audio, the tab scrolls in time with the song, and it listens to
your bass and grades each note's timing, volume and length. I want it to feel more
intuitive: fewer things on screen, and the room used for what helps someone pick up
the bass and keep going.

BEFORE DESIGNING
Read docs/README.md, app/globals.css, tailwind.config.ts, components/layout/,
components/ui/ and features/progress/. Run the app and look at the current screens at
1440 px and 390 px wide, in light and dark. An empty library tells you little, so seed
sample songs and sessions in the browser's storage.

WHAT IS TRUE TODAY
Navigation
- The top bar has Coach, Drills and Progress. It doesn't show which page you're on.
- On a 390 px phone the theme and sign-in capsule is pushed off the right edge.
- The library has no search, sort, last-played date or progress. "/" redirects to it.
- "Practice" is a rhythm game played on the computer keys J K L ; and not on a bass.
  It has a button on every library row and half of the player's view switch. The mode
  that listens to your bass is called "Play along" and is one icon in the player's bar.
- Speed, loop and position in a song are forgotten when you leave it.
Player
- The desktop playback bar has 12 buttons plus the scrubber: back to start, play,
  slower, faster, loop, record, recording options, recordings, count-in, play along,
  mixer, sync diagnostics.
- Speed, count-in and tab-only each appear both on screen and in the Mixer.
- Sync diagnostics shows to everyone on purpose (see syncDiagnosticsFlag.ts). It can
  move somewhere quieter, but must stay reachable without a special URL.
- The "Approximate timing" notice covers the first bars and can show a raw error.
Setup
- Bass input and timing are set up in Play Along, on each drill and in the Coach.
- Player level is asked twice, with different answers: Play Along's "About me" and
  the Coach.
- There is no profile page. The account is an email address and a Sign out button.
History
- A graded Play Along take or drill is saved with its date, tempo, scores and each
  note's timing (practiceSessions.ts). Coach lessons save start and end times to the
  account (coach_sessions), and how well each bar of a song is known (songPlan.ts).
- Not recorded: time spent playing songs without grading, and keyboard game runs
  beyond the best score. Saved notes don't include their bar, string or fret, though
  the app knows all three when it saves.
Brand
- The mark is a thick bar then a thin one, meant as a final barline. A real final
  barline is thin then thick, so it is backwards.
- There is no favicon or app icon. The page description says "guitar", the README
  says "Learn Bass", and the app says "Fretly".

DIRECTIONS

A. Profile and practice history
A page that answers "am I practising, and is it working?" at a glance.
- Who you are: name, level, goal, and my bass (input, tuning, measured timing) set
  once here and used everywhere.
- Practice tracked automatically, with no start button. Count time spent playing, not
  time a page was open: it runs while a song, drill or lesson is going, and stops when
  nothing has happened for a couple of minutes. Split it by song, drills and coach.
- This week against last week, and sessions per week.
- A calendar heatmap of minutes per day. Clicking a day shows what was played.
- A song heatmap: every bar coloured by how cleanly it's played, with one click to
  loop the weakest bars.
- A fretboard heatmap: where on the neck notes are missed or late.
- A session history list, and the current progress charts folded in.
- Encourage without guilt: a missed day must not look like a failure.
- Show the first-day state, and which parts fill in from past data and which start
  empty.

B. Home and navigation
The first screen should get someone playing in one click.
- A "Pick up where you left off" card: song, bars, speed, and a play button.
- One suggested thing to do next, based on real results, with the reason.
- The library below it, with search, sort, last played and a small progress mark.
- Fewer top-level places. Propose the set, show where everything that moved now
  lives, and give a phone layout where all of it fits.
- Rename and move the keyboard game so nobody mistakes it for playing bass.

C. Simpler player
The tab is the point, so the controls should step back.
- Decide what stays in the bar, what goes in one menu, and what appears only when it
  is needed. Aim for about six controls on desktop. Every current function needs a
  home: include a table of where each of the 12 went.
- One obvious way to start practising with your bass, and a clear difference between
  just playing the song, being graded, and recording.
- A quieter sync notice that never covers the music, in plain words.
- Show it stopped, playing, looping, being graded, recording, and on a phone.

D. Logo and brand
- Six distinct logo ideas in black and white first, then the best two developed.
  Avoid the obvious: no plain guitar outline, plectrum or generic music note. Draw
  from what is particular to this app: four strings, frets, tab, low notes, a cursor
  moving through a bar.
- Draw as clean vector paths. Show each at 16, 32, 180 and 512 px, alone and beside
  the name, on light and dark. It has to be recognisable at 16 px.
- Show the winner in use: top bar, browser tab, phone home screen, loading, empty
  library.

RULES
- Keep the current look: its colour tokens, type, radii, glass capsules and press
  feedback. These are improvements to this app, not a new theme. Only D may propose
  changes to the brand itself.
- The accent colour means "playing now" or "needs attention" and nothing else. Give
  heatmaps their own scale, readable in light, dark and for colour-blind people, with
  a legend.
- Use real component sizes and realistic content. Invented numbers are fine but label
  them as sample data. Don't invent features beyond the direction.
- Plain, short interface text.
- Mostly frontend. Say what needs new saved data, and whether it can stay in the
  browser or needs a database change to follow someone between devices.

EACH ARTIFACT
Use the Claude Design artifact type if you have it, otherwise a single HTML page. Keep
it private. Include:
1. The main screen at 1440 px and 390 px, in light and dark.
2. The empty state and one important interaction. Make that interaction work if you can.
3. The current screen beside the new one.
4. A short note: what was removed, merged or moved, what it costs to build (small,
   medium or large), and the biggest risk.

Before finishing, open each artifact and check for clipped text, overlaps and poor
contrast, on the phone layouts too. Then give me the links, one line on each, and
which one you would build first and why.
```

## 2. Build prompt

Fill in the first two lines.

```text
Build this direction: [A, B, C or D, and the artifact link]
Changes I want to the design: [none, or list them]

Read AGENTS.md, the matching section of docs/ux-refresh-prompts.md, and the docs that
docs/README.md lists for each area you'll touch. Open the artifact and treat it as the
target. Check its facts against the code first, and tell me if something has changed.

Send me a short plan before writing code: the steps in order, the files, what is
removed or moved, and any new saved data. Wait for my go-ahead.

Then:
- Work in small commits that each leave the app working.
- Reuse components/ui and the existing colour tokens.
- Don't change scoring, note detection, sync or recording behaviour. Moving their
  controls is fine.
- Don't delete a feature unless the plan said so and I agreed. Move it instead.
- Keep everyone's saved data working. Browser storage keys start with "learn-bass.";
  don't rename them.
- New data is saved in the browser first and works signed out. If it needs a database
  change, add it to supabase/schema.sql with row-level security and tell me to run it.
  The app must still work if I haven't.
- For practice time, test the counting itself: pause, idle, a hidden tab, two tabs
  open, a reload mid-session, and practice that runs past midnight.

If the direction leaves the top bar in place, still fix it so sign-in is reachable on a
390 px phone.

Done means: tests and the production build pass; you've looked at each changed screen
at 1440 px and 390 px in light and dark, and used it with a keyboard; and the docs are
updated in the same commits. Finish with screenshots, and say plainly what you could
not test.
```

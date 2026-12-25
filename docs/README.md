# Docs

Start here before changing one of these areas. Each file records how something
works, why it was built that way, and what was tried and dropped, which the code
alone does not show.

| Area | File | Read it before touching |
| --- | --- | --- |
| Play Along scoring, and the open bug list | [play-along-plan.md](play-along-plan.md) | Pluck detection, note matching, loops, synth timing |
| The bass synth: sounds, slap and pop, tone sliders | [bass-synth.md](bass-synth.md) | `bassString.ts`, `bassVoices.ts`, `synthTone.ts`, `SynthToneControls.tsx`, `strikeSynth.ts`, playback in `trackSynth.ts` |
| Recording takes, Review take, sound feedback | [take-recording-plan.md](take-recording-plan.md) | `takeRecorder.ts`, `takes.ts`, `useTakePlayer.ts`, anything that keeps or plays back the player's bass |
| Record button, Recordings panel, Clean bass, Record video | [recorder-plan.md](recorder-plan.md) | `recordings.ts`, `recordingStore.ts`, `RecordingsPanel.tsx`, `cleanBass.ts`, `cleanBassRender.ts`, `videoTake.ts`, `videoExport.ts`, `useCamera.ts`, `useWakeLock.ts`, the recording parts of `usePlayAlong.ts` and `useTakePlayer.ts` |
| Recording studio: one-press Record, sound quality, takes in a folder on the Mac with a library, and an editor that saves finished videos and mixes (built), then tone for bass and guitar | [recording-studio-plan.md](recording-studio-plan.md) | `recordSetup.ts`, `RecordOptions.tsx`, `CameraSection.tsx`, `inputLevel.ts`, `wav.ts`, `folder*.ts`, `takeStore.ts`, `cameraQuality.ts`, `slowDown.ts`, `features/studio/`, `AddFiles.tsx`, `TakeViewer.tsx`, `FolderSettings.tsx`, and any new recording work |
| Whole sessions: recording everything, then picking clips | [sessions.md](sessions.md) | `features/sessions/`, `jumps` in `takeRecorder.ts` and `songOnTake.ts` |
| Metronome, rhythm under the tab and the counting line, drills, sound grades (timing, volume, length), saved sessions and progress | [practice-feedback.md](practice-feedback.md) | `metronome.ts`, `counting.ts`, `CountingOverlay.tsx`, `features/drills/`, `takeAnalysis.ts`, `TargetBoxes.tsx`, `practiceSessions.ts`, `supabase/schema.sql` |
| Practice time and its heatmap, the Recordings page by song | [practice-history.md](practice-history.md) | `practiceTime.ts`, `practiceLog.ts`, `PracticeHeatmap.tsx`, `RecordingsBrowser.tsx`, `recordingIndex.ts`, `useRecordingPlayer.ts`, the `practice_days` table |
| The coach | [coach.md](coach.md) | Tips, chat, prompts, what is sent to Claude |
| The voice coach at `/coach` (Coach and Tab mode, live mode, sound and hand checks, note detector accuracy, music under a take, starting on cue, what passing takes) | [ai-coach.md](ai-coach.md) | `features/coach/`, `lib/coach/live*.ts`, `openaiVoice.ts`, `access.ts`, `app/api/coach/live`, `review`, `voice`, `usage`, `pluckDetector.ts`, `scripts/bass-bench/`, `scripts/bass-clips/`, `scripts/bass-model/`, `scripts/coach-replies/`, `scripts/coach-lab/`, the `coach_*` tables |
| The trained note model: what it learned from, how it was scored, weak spots, **what to record next** | [note-model.md](note-model.md) | `noteModel.ts`, `scripts/bass-model/`, anything that asks the model about a new kind of note |
| Voice coach audit: known holes, evidence, order of work | [ai-coach-audit.md](ai-coach-audit.md) | Improving or auditing `/coach`; update an item's Status when you fix it |
| Voice coach audit 2: the lesson followed moment by moment, what to delete or merge, a recorded-lesson script | [ai-coach-audit-2.md](ai-coach-audit-2.md) | The matcher, what counts as clean, the count-in and interruptions, live mode against quiet mode; update the Status column when you fix a finding |
| Voice coach ideas: five worked out, fifteen set aside, with sources | [coach-ideas.md](coach-ideas.md) | Any new coach feature: check it isn't already weighed here |
| Voice coach plan: what "best" means, what to build, research | [ai-coach-plan.md](ai-coach-plan.md) | Any new coach feature, voice, model or camera work |
| **Sync and imports: read this first** | [sync.md](sync.md) | `align/`, `SyncMap`, anchors, alphaTab sync points, how a recording is loaded for playback, `lib/songsterr/`, `lib/youtube/`, `services/yt-dlp-worker/` |
| Song cuts: sections, shortened arrangements, how they play and join | [song-cuts.md](song-cuts.md) | `features/cuts/`, `app/cuts/`, `cut` in `AlphaTabPlayer.tsx`, `songPlaces.ts`, `noBass.ts`, `scripts/mac-audio/`, the `song_sections` and `song_cuts` tables |
| Sync and imports, in depth: how the parts work together, what is stored where, recipes, traps | [sync-system.md](sync-system.md) | Changing something `sync.md` only touches on |
| Sync: checking the 2026-12 rebuild independently | [sync-handoff.md](sync-handoff.md) | A chat that didn't build it. It has the claims, how to test them, what is untested, and the text to start with |
| Sync: what that check found | [sync-review.md](sync-review.md) | Merging the rebuild, or fixing what it lists. Its tools are in `scripts/sync-review/` |
| Sync: the evidence, and what is planned | [sync-audit.md](sync-audit.md), [2](sync-audit-2.md), [3](sync-audit-3.md), [4: scored on real bass lines](sync-audit-4.md) ([its plan](sync-audit-4-plan.md)), [fix plan](sync-fix-plan.md) | Auditing again, or doubting a number in `sync.md` |
| UX refresh (only practice time and its heatmap are built): prompts for profile and practice history, home, player, logo | [ux-refresh-prompts.md](ux-refresh-prompts.md) | Redesigning the navigation, library, progress page, playback bar or logo |
| Phones: looping by touch, sliders, volume on iOS | [touch-controls.md](touch-controls.md) | `Slider.tsx`, `useTouchBarSelect.ts`, `LoopControl.tsx`, `useMediaLevel` in `audioEngine.ts` |
| YouTube import | [youtube-import-pipeline.md](youtube-import-pipeline.md) | Audio import and its hosting limits |
| What each Songsterr or YouTube error means | [sync-audit-4.md, last section](sync-audit-4.md#youtube-search-and-the-songsterr-downloader) | Import errors |
| What Songsterr lets an app do, and what the owner decided | [sync-fix-plan.md, 1.2](sync-fix-plan.md#songsterrs-rules) | `lib/songsterr/`, its bookmark |

## Keeping them useful

With any big change (a new feature, a new data flow, or a decision someone would
otherwise undo), update the area's file in the same commit, or add one and list it
here. Write down:

- what it does and which files hold it
- the rules the code depends on, and why
- what was tried and did not work
- what is tested, and what is not

Small fixes don't need an entry.

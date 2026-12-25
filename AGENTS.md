<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project docs

`docs/README.md` lists what is written down about each area: how it works, why, and what was already tried. Read the matching file before changing that area. With any big change, update its file, or add one and list it there, in the same commit.

## Sync and imports

`docs/sync.md` is the short, current summary of how the tab is lined up with the recording and how songs are imported: the pipeline, how accurate it is, open faults, rules not to break, dead ends.

- Read it before touching `align/`, `lib/songsterr/`, `lib/youtube/`, `services/yt-dlp-worker/`, or anything in `features/player/data/` about sync, clocks, the aligner or playing the recording.
- Keep it current without being asked. When a change fixes or finds a fault, moves a score, or makes a line there untrue, correct that line in the same commit. Replace lines instead of adding to them.

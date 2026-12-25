#!/usr/bin/env node
/**
 * Records a failed alignment run on the song's row, so the app can stop waiting
 * and say why. Run by the workflow's `if: failure()` step, which may follow a
 * failed `npm ci`, so this uses nothing but Node itself.
 *
 *   node scripts/align-report.mjs <songId>
 *
 * Writes `sync_map.lastRun = { state: "failed", message, reason, alignerVersion, at, url }` and
 * keeps the rest of `sync_map`: a song that already has a map goes on playing on it.
 * A song without one gets `points: []`, which every reader treats as no map.
 *
 * Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and optionally
 * ALIGN_ERROR_FILE (what align-song.mjs wrote: `{ message, reason, alignerVersion,
 * tabPath }`), ALIGN_STARTED ("true" when that script was the step that failed) and RUN_URL.
 */

import { readFile } from "node:fs/promises";

const songId = process.argv[2];
const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!songId || !url || !key) {
  console.error("usage: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… align-report.mjs <songId>");
  process.exit(2);
}

const written = process.env.ALIGN_ERROR_FILE
  ? await readFile(process.env.ALIGN_ERROR_FILE, "utf8").catch(() => "")
  : "";
const { message, reason, alignerVersion, tabPath } = written
  ? JSON.parse(written)
  : {
      // Nothing written means that it was stopped, or never got that far.
      message:
        process.env.ALIGN_STARTED === "true"
          ? "Lining up the tab took too long and was stopped. Try again."
          : "The alignment run failed before it could start aligning. Try again.",
      reason: "interrupted",
    };

const headers = { apikey: key, Authorization: `Bearer ${key}` };
const row = `${url}/rest/v1/songs?id=eq.${encodeURIComponent(songId)}`;

try {
  const res = await fetch(`${row}&select=sync_map,tab_path`, { headers });
  if (!res.ok) throw new Error(`read ${res.status} ${await res.text()}`);
  const [song] = await res.json();
  if (!song) throw new Error(`no song row with id ${songId}`);
  if (tabPath && tabPath !== song.tab_path) {
    throw new Error("the song has another tab by now, which gets a run of its own");
  }

  const patch = await fetch(row, {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      sync_map: {
        ...(song.sync_map ?? { points: [] }),
        lastRun: {
          state: "failed",
          message: message.slice(0, 500),
          reason,
          alignerVersion,
          at: Date.now(),
          url: process.env.RUN_URL || undefined,
        },
      },
    }),
  });
  if (!patch.ok) throw new Error(`write ${patch.status} ${await patch.text()}`);
  console.log(`Reported the failure on ${songId}: ${message}`);
} catch (err) {
  // The run has already failed; this only loses the explanation.
  console.error(`Could not report the failure: ${err.message}`);
}

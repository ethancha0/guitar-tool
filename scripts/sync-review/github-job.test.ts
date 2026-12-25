/**
 * The two scripts of the GitHub job, run for real against a stand-in account that lets something
 * happen between their reading of the song and their writing. A fault here is a fault in the job.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

type Row = Record<string, unknown> & { tab_path: string; sync_map: Record<string, unknown> | null };

async function report(row: Row, error: object, between: (row: Row) => void) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    if (req.method === "GET") {
      res.end(JSON.stringify([row]));
      between(row); // the person does something just after the script has read the row
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const tab = url.searchParams.get("tab_path");
    if (!tab || tab === `eq.${row.tab_path}`) Object.assign(row, JSON.parse(body));
    res.end("[]");
  });
  await new Promise<void>((r) => server.listen(0, r));
  const file = path.join(mkdtempSync(path.join(tmpdir(), "job-")), "error.json");
  writeFileSync(file, JSON.stringify(error));
  const child = spawn("node", ["scripts/align-report.mjs", "song"], {
    env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, SUPABASE_SERVICE_ROLE_KEY: "k", ALIGN_ERROR_FILE: file },
  });
  await new Promise((r) => child.on("close", r));
  server.close();
  return row;
}

it("control: a failure is noted next to the map the song has", async () => {
  const row = await report({ tab_path: "a", sync_map: { points: [1, 2] } }, { message: "No.", alignerVersion: 4, tabPath: "a" }, () => {});
  expect(row.sync_map).toMatchObject({ points: [1, 2], lastRun: { message: "No.", alignerVersion: 4 } });
});

it("doesn't put the old tab's map back when the song gets another tab meanwhile", async () => {
  const row = await report({ tab_path: "a", sync_map: { points: ["old tab"] } }, { message: "No.", tabPath: "a" }, (r) =>
    Object.assign(r, { tab_path: "b", sync_map: null }));
  expect(row.sync_map).toBeNull();
});

it("keeps a place set by hand meanwhile", async () => {
  const row = await report({ tab_path: "a", sync_map: { points: [1, 2] } }, { message: "No.", tabPath: "a" }, (r) =>
    Object.assign(r, { sync_map: { points: [1, 2], anchors: ["mine"] } }));
  expect(row.sync_map).toMatchObject({ anchors: ["mine"] });
});

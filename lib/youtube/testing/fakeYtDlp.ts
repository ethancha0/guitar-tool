import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

interface Answer {
  stdout?: string;
  stderr?: string;
  code?: number;
}

/**
 * A stand-in for yt-dlp: a script that notes what it is called with and gives `answer`.
 * `updatesTo` is the version it turns itself into on `--update`, as yt-dlp does.
 */
export function fakeYtDlp(options: { version: string; answer?: Answer; updatesTo?: string }) {
  const dir = mkdtempSync(path.join(tmpdir(), "fake-yt-dlp-"));
  const file = path.join(dir, "yt-dlp");
  const log = path.join(dir, "calls.jsonl");
  const { version, answer = {}, updatesTo } = options;

  writeFileSync(
    file,
    `#!${process.execPath}
const fs = require("node:fs");
const version = ${JSON.stringify(version)};
const answer = ${JSON.stringify(answer)};
const updatesTo = ${JSON.stringify(updatesTo ?? null)};
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ file: __filename, version, args }) + "\\n");
if (args[0] === "--version") {
  console.log(version);
} else if (args[0] === "--update") {
  if (!updatesTo) {
    console.error("ERROR: Unable to obtain version info");
    process.exit(100);
  }
  const code = fs.readFileSync(__filename, "utf8");
  fs.writeFileSync(__filename, code.replace(JSON.stringify(version), JSON.stringify(updatesTo)));
} else {
  process.stdout.write(answer.stdout ?? "");
  process.stderr.write(answer.stderr ?? "");
  process.exitCode = answer.code ?? 0;
}
`,
  );
  chmodSync(file, 0o755);

  return {
    file,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line) as { file: string; version: string; args: string[] })
        : [],
  };
}

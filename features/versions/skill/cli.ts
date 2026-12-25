/** What `scripts/build-skill.mjs` packs into the skill: `tool.ts` with files and a screen. */

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as alphaTab from "@coderline/alphatab";
import { ToolError, run, type Files } from "./tool";

/** Says which file is the trouble instead of showing a stack trace. */
function reach<T>(path: string, action: () => T): T {
  try {
    return action();
  } catch (err) {
    throw new ToolError(`${path}: ${(err as Error).message}`);
  }
}

const files: Files = {
  read: (path) => reach(path, () => new Uint8Array(readFileSync(path))),
  readJson: (folder) =>
    reach(folder, () =>
      readdirSync(folder)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => ({ name, text: readFileSync(join(folder, name), "utf8") })),
    ),
  write: (path, bytes) => reach(path, () => writeFileSync(path, bytes)),
};

const { text, ok } = run(alphaTab, files, process.argv.slice(2));
console.log(text);
process.exitCode = ok ? 0 : 1;

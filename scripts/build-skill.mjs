/**
 * Packs the bass-versions skill for claude.ai and Claude Code.
 *
 *   npm run build:skill   ->   build/bass-versions.skill (a zip)
 *
 * The script inside is features/versions/skill with the app's rules and
 * alphaTab in one file, so nothing has to be installed where it runs.
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const NAME = "bass-versions";
const folder = at(`build/${NAME}`);

rmSync(folder, { recursive: true, force: true });
rmSync(`${folder}.skill`, { force: true });
mkdirSync(`${folder}/scripts`, { recursive: true });
cpSync(at(`skills/${NAME}/SKILL.md`), `${folder}/SKILL.md`);

await build({
  input: at("features/versions/skill/cli.ts"),
  platform: "node",
  resolve: {
    alias: {
      "@": at("."),
      // Without the parts that only a browser needs.
      "@coderline/alphatab": at("node_modules/@coderline/alphatab/dist/alphaTab.core.min.mjs"),
    },
  },
  output: {
    file: `${folder}/scripts/${NAME}.mjs`,
    format: "esm",
    minify: true,
    banner: "/*! Contains alphaTab (Mozilla Public License 2.0). Its source: https://github.com/CoderLine/alphaTab */",
  },
});

execFileSync("zip", ["-qr", `${NAME}.skill`, NAME], { cwd: at("build") });
console.log(`Packed build/${NAME}.skill`);

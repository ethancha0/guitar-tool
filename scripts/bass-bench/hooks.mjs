import { existsSync } from "node:fs"; import { fileURLToPath, pathToFileURL } from "node:url";
export async function resolve(s, c, next) {
  const root = process.env.BENCH_REPO + "/";
  let base = s.startsWith("@/") ? root + s.slice(2) : s.startsWith(".") && c.parentURL ? fileURLToPath(new URL(s, c.parentURL)) : null;
  if (base) for (const f of [base + ".ts", base + ".tsx", base + "/index.ts"]) if (existsSync(f)) return next(pathToFileURL(f).href, c);
  return next(s, c);
}

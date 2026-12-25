// The review's own tests: `npx vitest run --config scripts/sync-review/vitest.config.mts`.
// They are kept out of the app's suite because some show faults and fail until those are mended.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("../..", import.meta.url));
export default defineConfig({
  root,
  resolve: { alias: { "@": root.replace(/\/$/, "") } },
  test: { environment: "node", include: ["scripts/sync-review/*.test.ts"], testTimeout: 60_000 },
});

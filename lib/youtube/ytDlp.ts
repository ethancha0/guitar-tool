import { explainFailure } from "../../services/yt-dlp-worker/failure.mjs";
import { type ProcessResult, runTool } from "./metadata";
import { YouTubeToolError } from "./types";

/**
 * Runs yt-dlp on this machine. It gets Node to work with, because YouTube hands its audio
 * only to something that can run its JavaScript. What it warns about goes to the log.
 */
export async function runYtDlp(args: string[], timeoutMs: number): Promise<ProcessResult> {
  const result = await runTool(
    "yt-dlp",
    ["--js-runtimes", `node:${process.execPath}`, "--no-progress", "--no-playlist", ...args],
    { timeoutMs },
  );
  const warnings = result.stderr.split("\n").filter((line) => line.startsWith("WARNING:"));
  if (result.code === 0 && warnings.length) console.warn(warnings.join("\n"));
  return result;
}

/** `failed` is what didn't work, as the start of a sentence. */
export async function ytDlpError(failed: string, stderr: string): Promise<YouTubeToolError> {
  const version = await runTool("yt-dlp", ["--version"]).catch(() => null);
  const { code, message } = explainFailure(failed, stderr, {
    version: version?.stdout.trim() ?? null,
    howToUpdate: "Update it, for example with: brew upgrade yt-dlp",
  });
  return new YouTubeToolError(code, message, stderr);
}

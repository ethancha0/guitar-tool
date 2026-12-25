export function ageInDays(version: string | null | undefined, now?: number): number | null;

export function explainFailure(
  failed: string,
  stderr: string,
  options: { version: string | null; howToUpdate: string; now?: number },
): { code: "OUTDATED" | "BOT_CHECK" | "DOWNLOAD_FAILED"; message: string };

import { diffChangedFiles, snapshotChangedFiles } from "../tools/changed-files.js";

const MAX_LISTED = 40;

export function resumedFilesNotice(changed: readonly string[] | undefined): string {
  if (changed && !changed.length) return "";
  const files = changed
    ? `Files that changed during the wait (JSON): ${JSON.stringify(changed.slice(0, MAX_LISTED))}${changed.length > MAX_LISTED ? ` and ${changed.length - MAX_LISTED} more` : ""}.`
    : "The changed files could not be listed: any file may have changed.";
  return `[RESUMED_AFTER_USAGE_LIMIT]\nWork stopped for a usage limit and has just resumed. ${files}\nWhat you read earlier may be out of date: read a file again before editing it or relying on its content, and keep the changes made by others.\n[/RESUMED_AFTER_USAGE_LIMIT]`;
}

export async function watchFilesDuringWait(cwd: string): Promise<() => Promise<string>> {
  const before = await snapshotChangedFiles(cwd).catch(() => undefined);
  return async () => {
    const after = before && await snapshotChangedFiles(cwd).catch(() => undefined);
    return resumedFilesNotice(before && after ? diffChangedFiles(before, after) : undefined);
  };
}

import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";

export function writeCrashReport(error: unknown, origin: string, directory = join(talosConfigDir(process.env), "logs")): string | undefined {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, "crash.jsonl");
    try { if (statSync(path).size > 1024 * 1024) renameSync(path, path + ".previous"); } catch { }
    const detail = error instanceof Error ? error.stack ?? error.message : String(error);
    appendFileSync(path, JSON.stringify({ time: new Date().toISOString(), origin,
      pid: process.pid, runtime: process.versions, platform: process.platform,
      memory: process.memoryUsage(), error: detail.slice(0, 16000) }) + "\n", { mode: 0o600 });
    return path;
  } catch { return undefined; }
}

export function installCrashMonitor(): void {
  process.on("uncaughtExceptionMonitor", (error, origin) => { writeCrashReport(error, origin); });
}

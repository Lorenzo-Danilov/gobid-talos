import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";

const LOCK_FILE = ".memory.lock";
const WAIT_MS = 3_000;
const STEP_MS = 15;
const STALE_MS = 10_000;
const pause = new Int32Array(new SharedArrayBuffer(4));

export class MemoryBusyError extends Error {
  constructor(dir: string) {
    super(`memoria occupata da un'altra sessione (${join(dir, LOCK_FILE)}): riprova`);
    this.name = "MemoryBusyError";
  }
}

export function withMemoryLock<T>(dir: string, fn: () => T): T {
  const path = join(dir, LOCK_FILE);
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    let fd: number | undefined;
    try {
      fd = openSync(path, "wx");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    if (fd !== undefined) {
      try {
        writeSync(fd, String(process.pid));
      } finally {
        closeSync(fd);
      }
      try {
        return fn();
      } finally {
        try { unlinkSync(path); } catch { }
      }
    }
    if (stale(path)) {
      try { unlinkSync(path); } catch { }
      continue;
    }
    if (Date.now() >= deadline) throw new MemoryBusyError(dir);
    Atomics.wait(pause, 0, 0, STEP_MS);
  }
}

function stale(path: string): boolean {
  try {
    if (Date.now() - statSync(path).mtimeMs > STALE_MS) return true;
    const pid = Number(readFileSync(path, "utf8").trim());
    if (!Number.isInteger(pid) || pid <= 0) return false;
    if (pid === process.pid) return false;
    process.kill(pid, 0);
    return false;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "ESRCH" || code === "ENOENT";
  }
}

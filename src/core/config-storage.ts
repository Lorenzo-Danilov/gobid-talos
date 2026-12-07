import { closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { withLockSync } from "../gobidgroup/file-lock.js";

type ConfigObject = Record<string, unknown>;

export function readConfigObject(path: string): ConfigObject {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("La configurazione deve essere un oggetto JSON");
  }
  return value as ConfigObject;
}

function replaceConfig(path: string, content: string): void {
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  try {
    fd = openSync(temporary, "wx", 0o600);
    writeFileSync(fd, content, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, path);
  } finally {
    if (fd !== undefined) closeSync(fd);
    try { unlinkSync(temporary); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

export function updateConfigObject(path: string, update: (current: ConfigObject) => ConfigObject): void {
  withLockSync(path, () => {
    const current = readConfigObject(path);
    const next = update(current);
    const content = JSON.stringify(next, null, 2) + "\n";
    replaceConfig(path, content);
  });
}

export function mutateConfigObject(path: string, update: (current: ConfigObject) => ConfigObject | undefined, afterWrite?: () => void): boolean {
  return withLockSync(path, () => {
    const next = update(readConfigObject(path));
    if (next === undefined) return false;
    replaceConfig(path, JSON.stringify(next, null, 2) + "\n");
    afterWrite?.();
    return true;
  });
}

export function resetInvalidConfig(path: string): string | null {
  return withLockSync(path, () => {
    const original = readFileSync(path);
    try {
      const value: unknown = JSON.parse(original.toString("utf8"));
      if (value && typeof value === "object" && !Array.isArray(value)) return null;
    } catch { }
    const backup = `${path}.corrupt-${Date.now()}-${randomUUID()}.bak`;
    const fd = openSync(backup, "wx", 0o600);
    try { writeFileSync(fd, original); fsyncSync(fd); } finally { closeSync(fd); }
    if (!readFileSync(path).equals(original)) throw new Error("Configurazione cambiata durante il ripristino; riprova.");
    replaceConfig(path, "{}\n");
    return backup;
  });
}

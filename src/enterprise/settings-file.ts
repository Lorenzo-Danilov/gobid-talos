import { accessSync, chownSync, closeSync, constants, existsSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { sha256Hex } from "../core/sha256.js";
import { isRecord } from "../core/values.js";
import { withLockSync } from "../gobidgroup/file-lock.js";
import { EnterpriseError } from "./errors.js";

type Fields = Readonly<Record<string, unknown>>;
export interface SettingsFile { readonly revision: string; readonly values: Fields }

const DENIED = ["EACCES", "EPERM", "EROFS"];

export function readSettingsFile(path: string): SettingsFile {
  let text = "";
  try { text = readFileSync(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  let values: unknown;
  try { values = text ? JSON.parse(text) : {}; }
  catch { throw new EnterpriseError(`${path} non e' un JSON valido`, "conflict"); }
  if (!isRecord(values)) throw new EnterpriseError(`${path} deve contenere un oggetto JSON`, "conflict");
  return { revision: text ? sha256Hex(text).slice(0, 24) : "new", values };
}

function replaceFile(path: string, text: string, newMode: number): void {
  const before = existsSync(path) ? statSync(path) : undefined, temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const file = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(file, text, "utf8");
      if (before && process.platform !== "win32" && before.uid !== statSync(temporary).uid) chownSync(temporary, before.uid, before.gid);
      fchmodSync(file, before ? before.mode & 0o777 : newMode);
      fsyncSync(file);
    } finally { closeSync(file); }
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}

export function changeSettingsFile(path: string, revision: string, change: (current: Fields) => Fields, newMode = 0o600): string {
  try {
    const target = existsSync(path) ? realpathSync(path) : path, folder = dirname(target);
    mkdirSync(folder, { recursive: true, mode: newMode === 0o600 ? 0o700 : 0o755 });
    accessSync(folder, constants.W_OK);
    return withLockSync(target, () => {
      const current = readSettingsFile(target);
      if (current.revision !== revision) throw new EnterpriseError("i dati sono cambiati dopo la lettura: rileggi e riprova", "conflict");
      replaceFile(target, JSON.stringify(change(current.values), null, 2) + "\n", newMode);
      return readSettingsFile(target).revision;
    });
  } catch (error) {
    if (DENIED.includes((error as NodeJS.ErrnoException).code ?? "")) throw new EnterpriseError(`chi ha avviato gli endpoint non puo' scrivere ${path}`, "forbidden");
    throw error;
  }
}

export function patched(current: Fields, set: Fields, remove: readonly string[]): Fields {
  return Object.fromEntries(Object.entries({ ...current, ...set }).filter(([name]) => !remove.includes(name)));
}

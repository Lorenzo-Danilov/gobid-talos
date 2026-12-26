import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { sessionFilePath, validateSessionId } from "./session.js";

export interface SessionTransfer { readonly moved: boolean; undo(): void }

function sessionEntries(directory: string, id: string): readonly string[] {
  const own = readdirSync(directory).filter(name => (name === id || name.startsWith(id + ".")) && !/\.(?:lock|tmp)$/.test(name));
  const queue = join("queues", id + ".json");
  return [...own, ...(existsSync(join(directory, queue)) ? [queue] : [])].filter(name => !lstatSync(join(directory, name)).isSymbolicLink());
}

export function copySessionTo(from: string, to: string, sessionId: string): SessionTransfer {
  const id = validateSessionId(sessionId);
  if (resolve(from) === resolve(to) || !existsSync(sessionFilePath(from, id))) return { moved: false, undo: () => {} };
  const entries = sessionEntries(from, id);
  if (entries.some(name => existsSync(join(to, name)))) throw new Error(`la sessione ${id} esiste gia'`);
  const undo = (): void => { for (const name of entries) rmSync(join(to, name), { recursive: true, force: true }); };
  mkdirSync(to, { recursive: true, mode: 0o700 });
  try {
    for (const name of entries) cpSync(join(from, name), join(to, name), { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
  } catch (error) { undo(); throw error; }
  return { moved: true, undo };
}

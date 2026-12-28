import { constants, copyFileSync, cpSync, existsSync, lstatSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { Session, prepareSessionFile, sessionFilePath } from "./session.js";
import { sessionDataDir } from "./session-log.js";
import { MODEL_FRAME_FILE } from "./session-model-store.js";

export class SessionForkError extends Error {}

export function newSessionId(): string {
  return `s-${Date.now().toString(36)}-${randomUUID()}`;
}

export function forkSession(baseDir: string, sourceId: string, targetId = newSessionId()): string {
  const source = sessionFilePath(baseDir, sourceId);
  if (!existsSync(source) || lstatSync(source).isSymbolicLink()) throw new SessionForkError(`sessione non trovata: ${sourceId}`);
  const target = prepareSessionFile(baseDir, targetId);
  if (existsSync(target.file)) throw new SessionForkError(`la sessione ${target.id} esiste gia'`);
  copyFileSync(source, target.file, constants.COPYFILE_EXCL);
  const data = sessionDataDir(baseDir, sourceId);
  if (existsSync(data) && !lstatSync(data).isSymbolicLink()) {
    cpSync(data, sessionDataDir(baseDir, target.id), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, filter: path => basename(path) !== MODEL_FRAME_FILE });
  }
  const forked = Session.load(baseDir, target.id, { cold: true });
  if (forked.archived) forked.setArchived(false);
  if (forked.pinned) forked.setPinned(false);
  return target.id;
}

export function archiveSession(baseDir: string, id: string, archived = true): void {
  const file = sessionFilePath(baseDir, id);
  if (!existsSync(file)) throw new SessionForkError(`sessione non trovata: ${id}`);
  const session = Session.load(baseDir, id, { cold: true });
  if (session.archived !== archived) session.setArchived(archived);
}

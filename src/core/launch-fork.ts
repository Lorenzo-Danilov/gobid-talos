import { CliArgumentError } from "./cli-args.js";
import { SessionForkError, forkSession } from "./session-fork.js";
import { migrateLegacySessionQuietly } from "./session-migration.js";

export function forkForLaunch(sessionDir: string, sourceId: string | undefined): string {
  if (!sourceId) throw new CliArgumentError("non c'è ancora una chat da copiare in questo progetto", "there is no chat to copy in this project yet");
  migrateLegacySessionQuietly(sessionDir, sourceId);
  try {
    return forkSession(sessionDir, sourceId);
  } catch (error) {
    if (error instanceof SessionForkError) throw new CliArgumentError("chat da copiare non trovata: {id}", "chat to copy not found: {id}", { id: sourceId });
    throw error;
  }
}

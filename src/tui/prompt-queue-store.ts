import { tr } from "./i18n.js";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { validateSessionId } from "../core/session.js";
import type { QueuedPrompt } from "./prompt-queue.js";
import { storageHealth } from "../core/storage-health.js";
import { processAlive } from "../core/process-alive.js";

export interface QueueSnapshot { readonly entries: readonly QueuedPrompt[]; readonly paused: boolean; }
export interface QueuePersistence {
  load(): QueueSnapshot | undefined;
  save(snapshot: QueueSnapshot): void;
}
interface QueueFile extends QueueSnapshot {
  readonly version: 1;
  readonly sessionId: string;
  readonly updatedAt: number;
  readonly ownerPid: number;
}

export class PromptQueueFile implements QueuePersistence {
  constructor(private readonly base: string, readonly sessionId: string) { validateSessionId(sessionId); }

  private path(create = false): string {
    const directory = join(this.base, "queues");
    if (create) mkdirSync(directory, { recursive: true });
    if (existsSync(directory) && lstatSync(directory).isSymbolicLink()) throw new Error(tr("La cartella dei messaggi in attesa è un collegamento, non una cartella vera.", "The waiting-messages folder is a link, not a real folder."));
    const file = join(directory, `${this.sessionId}.json`);
    if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error(tr("Il file dei messaggi in attesa è un collegamento, non un file vero.", "The waiting-messages file is a link, not a real file."));
    return file;
  }

  load(): QueueFile | undefined {
    const file = this.path();
    if (!existsSync(file)) return undefined;
    const data = JSON.parse(readFileSync(file, "utf8")) as QueueFile;
    if (data.version !== 1 || data.sessionId !== this.sessionId || !Array.isArray(data.entries)
      || typeof data.paused !== "boolean" || !Number.isFinite(data.updatedAt)) throw new Error(tr("Il file dei messaggi in attesa è rovinato.", "The waiting-messages file is damaged."));
    const ids = new Set<string>();
    for (const e of data.entries) {
      if (!e || typeof e.id !== "string" || !e.id || ids.has(e.id) || typeof e.text !== "string" || !e.text.trim()
        || !Number.isFinite(e.queuedAt) || !["after-turn", "during-turn", "immediate"].includes(e.delivery)
        || (e.teamBatchId !== undefined && (typeof e.teamBatchId !== "string" || !e.teamBatchId))
        || !Array.isArray(e.parts) || !e.parts.length || !e.parts.every((p: { type?: unknown; text?: unknown; data?: unknown; mime?: unknown }) => p &&
          (p.type === "text" ? typeof p.text === "string" : p.type === "image" && typeof p.data === "string" && typeof p.mime === "string"))) {
        throw new Error(tr("Un messaggio in attesa è rovinato.", "A waiting message is damaged."));
      }
      ids.add(e.id);
    }
    return data;
  }

  save(snapshot: QueueSnapshot): void {
    storageHealth.write({ directory: this.base, sessionId: this.sessionId, kind: "queue" }, () => this.write(snapshot));
  }

  private write(snapshot: QueueSnapshot): void {
    const file = this.path(true);
    const temporary = `${file}.${randomUUID()}.tmp`;
    const data: QueueFile = { version: 1, sessionId: this.sessionId, updatedAt: Date.now(), ownerPid: process.pid, ...snapshot };
    writeFileSync(temporary, JSON.stringify(data) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  }
}

export function recoverableQueue(base: string, alive = processAlive): string | undefined {
  let files: string[];
  try { files = readdirSync(join(base, "queues")); } catch { return undefined; }
  const found: QueueFile[] = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const id = file.slice(0, -5);
      const saved = new PromptQueueFile(base, id).load();
      if (saved?.entries.length && existsSync(join(base, `${id}.jsonl`)) && !alive(saved.ownerPid)) found.push(saved);
    } catch { }
  }
  return found.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.sessionId;
}

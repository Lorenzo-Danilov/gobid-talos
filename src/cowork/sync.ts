import { appendFileSync, existsSync, mkdirSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { dirname } from "node:path";
import type { CoworkSyncEvent, CoworkSyncListener, CoworkSyncType } from "./types.js";
import { withCoworkLock } from "./store.js";

function readSyncLog(file: string): CoworkSyncEvent[] {
  if (!existsSync(file)) return [];
  const out: CoworkSyncEvent[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as CoworkSyncEvent);
    } catch {
    }
  }
  return out;
}

function maxSeq(file: string): number {
  let max = 0;
  for (const e of readSyncLog(file)) if (e.seq > max) max = e.seq;
  return max;
}

export class CoworkSyncChannel {
  private watcher: FSWatcher | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastSeq = 0;
  private readonly listeners = new Set<CoworkSyncListener>();
  private closed = false;

  constructor(
    readonly workspaceId: string,
    private readonly file: string,
    private readonly clientId: string,
    private readonly pollMs = 1000,
  ) {
    mkdirSync(dirname(this.file), { recursive: true });
    this.lastSeq = maxSeq(this.file);
  }

  publish<P>(type: CoworkSyncType, payload: P): CoworkSyncEvent<P> {
    this.drain();
    const event = withCoworkLock(this.file + ".lock", () => {
      const seq = maxSeq(this.file) + 1;
      const ev: CoworkSyncEvent<P> = {
        seq,
        type,
        workspaceId: this.workspaceId,
        origin: this.clientId,
        ts: Date.now(),
        payload,
      };
      appendFileSync(this.file, JSON.stringify(ev) + "\n", "utf8");
      return ev;
    });
    if (event.seq > this.lastSeq) this.lastSeq = event.seq;
    return event;
  }

  subscribe(listener: CoworkSyncListener): () => void {
    this.listeners.add(listener);
    this.ensureWatching();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stopWatching();
    };
  }

  private drain(): void {
    if (this.closed) return;
    const events = readSyncLog(this.file).filter((e) => e.seq > this.lastSeq);
    if (events.length === 0) return;
    for (const ev of events.sort((a, b) => a.seq - b.seq)) {
      if (ev.seq > this.lastSeq) this.lastSeq = ev.seq;
      if (ev.origin === this.clientId) continue;
      for (const l of this.listeners) {
        try {
          l(ev);
        } catch {
        }
      }
    }
  }

  private ensureWatching(): void {
    if (this.watcher || this.pollTimer) return;
    try {
      this.watcher = watch(dirname(this.file), (_event, filename) => {
        if (!filename || String(filename).startsWith("sync.jsonl")) this.drain();
      });
    } catch {
    }
    this.pollTimer = setInterval(() => this.drain(), this.pollMs);
    if (typeof this.pollTimer.unref === "function") this.pollTimer.unref();
  }

  private stopWatching(): void {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
      }
      this.watcher = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  poll(): void {
    this.drain();
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
    this.stopWatching();
  }
}

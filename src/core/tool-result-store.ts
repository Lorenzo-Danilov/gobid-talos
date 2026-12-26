import { createHash } from "node:crypto";
import { withLockSync } from "../gobidgroup/file-lock.js";
import type { ToolResultPart } from "./types.js";
import { sessionArtifactDir } from "./session-layout.js";
import { oncePerPass } from "./read-pass.js";

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

export interface StoredToolOutput {
  readonly id: string;
  readonly callId: string;
  readonly name: string;
  readonly chars: number;
  readonly at: number;
  readonly sha256?: string;
  readonly pageChars?: number;
}

interface IndexFile {
  readonly version: 1;
  readonly nextSeq: number;
  readonly entries: Readonly<Record<string, StoredToolOutput>>;
}

const EMPTY: IndexFile = { version: 1, nextSeq: 1, entries: {} };

export class ToolOutputStore {
  private index: IndexFile = EMPTY;
  private signature = "";

  private constructor(private readonly dir: string, readonly scope: string) {
    this.index = this.read();
  }

  static open(sessionDir: string, sessionId: string): ToolOutputStore {
    return new ToolOutputStore(sessionArtifactDir(sessionDir, sessionId, "tool-outputs"), sessionId);
  }

  put(callId: string, name: string, output: string, result?: ToolResultPart, pageChars?: number): StoredToolOutput | null {
    const key = String(callId || "");
    if (!key || !output) return null;
    try {
      return withLockSync(join(this.dir, "index.json"), () => {
        this.index = this.read(true);
        const existing = Object.hasOwn(this.index.entries, key) ? this.index.entries[key] : undefined;
        if (existing) return existing;
        const id = `tr${this.index.nextSeq}`;
        writeFileSync(join(this.dir, `${id}.txt`), output, "utf8");
        const entry: StoredToolOutput = {
          id,
          callId: key,
          name: String(name || "strumento"),
          chars: output.length,
          at: Date.now(),
          sha256: createHash("sha256").update(output).digest("hex"),
          ...(pageChars ? { pageChars } : {}),
        };
        this.index = {
          version: 1,
          nextSeq: this.index.nextSeq + 1,
          entries: { ...this.index.entries, [key]: entry },
        };
        if (result) writeFileSync(join(this.dir, id + ".json"), JSON.stringify(result), "utf8");
        this.writeIndex();
        return entry;
      });
    } catch {
      return null;
    }
  }

  alias(callId: string, id: string): StoredToolOutput | null {
    const key = String(callId || "");
    if (!key) return null;
    try {
      return withLockSync(join(this.dir, "index.json"), () => {
        this.index = this.read(true);
        const existing = Object.hasOwn(this.index.entries, key) ? this.index.entries[key] : undefined;
        if (existing) return existing;
        const target = Object.values(this.index.entries).find((entry) => entry.id === id);
        if (!target) return null;
        const entry: StoredToolOutput = { ...target, callId: key };
        this.index = {
          ...this.index,
          entries: { ...this.index.entries, [key]: entry },
        };
        mkdirSync(this.dir, { recursive: true });
        this.writeIndex();
        return entry;
      });
    } catch {
      return null;
    }
  }

  byCallId(callId: string): StoredToolOutput | null {
    oncePerPass(this, () => { this.refresh(); });
    return Object.hasOwn(this.index.entries, callId) ? this.index.entries[callId] ?? null : null;
  }

  entry(id: string): StoredToolOutput | null {
    this.refresh();
    for (const value of Object.values(this.index.entries)) {
      if (value.id === id) return value;
    }
    return null;
  }

  text(id: string): string | null {
    if (!/^tr\d+$/.test(id)) return null;
    try {
      const path = join(this.dir, `${id}.txt`);
      return existsSync(path) ? readFileSync(path, "utf8") : null;
    } catch {
      return null;
    }
  }

  result(id: string): ToolResultPart | null {
    if (!/^tr\d+$/.test(id)) return null;
    try { return JSON.parse(readFileSync(join(this.dir, id + ".json"), "utf8")) as ToolResultPart; }
    catch { return null; }
  }

  private refresh(): void {
    try {
      const stat = statSync(join(this.dir, "index.json"));
      const signature = stat.size + ":" + stat.mtimeMs + ":" + stat.ctimeMs;
      if (signature !== this.signature) { this.index = this.read(); this.signature = signature; }
    } catch { }
  }

  private writeIndex(): void {
    const path = join(this.dir, "index.json");
    const temp = path + "." + process.pid + ".tmp";
    writeFileSync(temp, JSON.stringify(this.index), "utf8");
    renameSync(temp, path);
    this.signature = "";
  }

  private read(strict = false): IndexFile {
    try {
      const path = join(this.dir, "index.json");
      if (!existsSync(path)) return EMPTY;
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<IndexFile>;
      if (!parsed || typeof parsed !== "object" || !parsed.entries || Array.isArray(parsed.entries)) throw new Error("indice output non valido");
      const seq = Number(parsed.nextSeq);
      const ids = Object.values(parsed.entries).map((entry) => /^tr(\d+)$/.exec(entry?.id ?? "")?.[1]).map(Number);
      if (!Number.isInteger(seq) || seq <= 0 || ids.some((id) => !Number.isFinite(id) || id >= seq)) throw new Error("sequenza output non valida");
      return {
        version: 1,
        nextSeq: Number.isFinite(seq) && seq > 0 ? Math.trunc(seq) : 1,
        entries: parsed.entries as Readonly<Record<string, StoredToolOutput>>,
      };
    } catch (error) {
      if (strict) throw error;
      return EMPTY;
    }
  }
}

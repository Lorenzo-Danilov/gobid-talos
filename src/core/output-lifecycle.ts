import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";

export interface OutputRegion {
  readonly id: string;
  readonly command: string;
  readonly start: number;
  readonly length: number;
  readonly open: boolean;
}

export interface OutputSnapshot {
  readonly regions: readonly OutputRegion[];
}

interface PersistedOpenState {
  readonly version: 1;
  readonly open: ReadonlyArray<{ readonly id: string; readonly command: string; readonly summary: string }>;
  readonly ts: number;
}

export interface OutputHost {
  length(): number;
  removeLines(start: number, count: number): void;
  onShift?(from: number, count: number): void;
}

interface RegionState {
  id: string;
  command: string;
  start: number;
  length: number;
  open: boolean;
  summary: string;
}

let seq = 0;
function regionId(): string {
  seq += 1;
  return `out-${Date.now().toString(36)}-${seq.toString(36)}`;
}

export class OutputLifecycle {
  private readonly regions: RegionState[] = [];
  private readonly listeners = new Set<(snap: OutputSnapshot) => void>();

  constructor(
    private readonly host: OutputHost,
    private readonly stateFile?: string,
  ) {}

  register(opts: {
    command: string;
    start: number;
    length: number;
    summary?: string;
    id?: string;
  }): string {
    const id = opts.id ?? regionId();
    this.regions.push({
      id,
      command: opts.command,
      start: opts.start,
      length: Math.max(0, opts.length),
      open: true,
      summary: opts.summary ?? "",
    });
    this.emit();
    this.persist();
    return id;
  }

  grow(id: string, length: number, summary?: string): void {
    const r = this.regions.find((x) => x.id === id);
    if (!r || !r.open) return;
    r.length = Math.max(0, length);
    if (summary !== undefined) r.summary = summary;
    this.emit();
    this.persist();
  }

  close(id: string): boolean {
    const idx = this.regions.findIndex((x) => x.id === id);
    if (idx === -1) return false;
    const r = this.regions[idx]!;
    if (!r.open) return false;
    const removed = r.length;
    if (removed > 0) {
      this.host.removeLines(r.start, removed);
      this.host.onShift?.(r.start, removed);
      for (const other of this.regions) {
        if (other.id === r.id) continue;
        if (other.start >= r.start + removed) other.start -= removed;
      }
    }
    this.regions.splice(idx, 1);
    this.emit();
    this.persist();
    return removed > 0;
  }

  closeAll(): number {
    const open = [...this.regions].sort((a, b) => b.start - a.start);
    let total = 0;
    for (const r of open) {
      total += r.length;
      this.close(r.id);
    }
    return total;
  }

  openIds(): readonly string[] {
    return this.regions
      .filter((r) => r.open)
      .sort((a, b) => a.start - b.start)
      .map((r) => r.id);
  }

  snapshot(): OutputSnapshot {
    return {
      regions: this.regions
        .slice()
        .sort((a, b) => a.start - b.start)
        .map((r) => ({ id: r.id, command: r.command, start: r.start, length: r.length, open: r.open })),
    };
  }

  onChange(fn: (snap: OutputSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private persist(): void {
    if (!this.stateFile) return;
    try {
      const open = this.regions.filter((r) => r.open);
      if (open.length === 0) {
        if (existsSync(this.stateFile)) rmSync(this.stateFile);
        return;
      }
      const data: PersistedOpenState = {
        version: 1,
        open: open.map((r) => ({ id: r.id, command: r.command, summary: r.summary })),
        ts: Date.now(),
      };
      mkdirSync(dirname(this.stateFile), { recursive: true });
      writeFileSync(this.stateFile, JSON.stringify(data), "utf8");
    } catch {
    }
  }

  clearPersisted(): void {
    if (!this.stateFile) return;
    try {
      if (existsSync(this.stateFile)) rmSync(this.stateFile);
    } catch {
    }
  }

  loadPersistedOpen(): ReadonlyArray<{ id: string; command: string; summary: string }> {
    if (!this.stateFile || !existsSync(this.stateFile)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.stateFile, "utf8")) as PersistedOpenState;
      if (parsed.version !== 1 || !Array.isArray(parsed.open)) return [];
      return parsed.open.map((o) => ({ id: o.id, command: o.command, summary: o.summary }));
    } catch {
      return [];
    }
  }
}

export function outputStatePath(talosDir: string): string {
  return `${talosDir}/output-state.json`;
}

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";


export interface FakeOutputHost {
  length(): number;
  removeLines(start: number, count: number): void;
  onShift?(from: number, count: number): void;
  lines(): readonly string[];
  shifts(): ReadonlyArray<{ from: number; count: number }>;
  push(...rows: readonly string[]): number;
}

export function makeFakeHost(initial: readonly string[] = []): FakeOutputHost {
  const log: string[] = [...initial];
  const shiftLog: Array<{ from: number; count: number }> = [];
  return {
    length: () => log.length,
    removeLines: (start, count) => {
      log.splice(start, count);
    },
    onShift: (from, count) => {
      shiftLog.push({ from, count });
    },
    lines: () => [...log],
    shifts: () => [...shiftLog],
    push: (...rows) => {
      const start = log.length;
      log.push(...rows);
      return start;
    },
  };
}


export interface FakeCtl {
  writeBlock(text: string): number;
  removeBlock(id: number): boolean;
  blocks(): ReadonlyArray<{ id: number; text: string }>;
  blockCount(): number;
  hasBlock(id: number): boolean;
}

export function makeFakeCtl(): FakeCtl {
  const blocks = new Map<number, string>();
  let nextId = 1;
  return {
    writeBlock: (text) => {
      const id = nextId++;
      blocks.set(id, text);
      return id;
    },
    removeBlock: (id) => blocks.delete(id),
    blocks: () => [...blocks.entries()].map(([id, text]) => ({ id, text })),
    blockCount: () => blocks.size,
    hasBlock: (id) => blocks.has(id),
  };
}


export interface CollapsibleLike {
  list(): ReadonlyArray<{ id: string; state: "open" | "closed" }>;
  isOpen(id: string): boolean;
  render(id: string): string | undefined;
  onChange(fn: () => void): () => void;
}

export function bridgeToFakeCtl(registry: CollapsibleLike, ctl: FakeCtl): () => void {
  const blockOf = new Map<string, number>();
  const sync = () => {
    const openNow = new Set(registry.list().filter((x) => x.state === "open").map((x) => x.id));
    for (const id of openNow) {
      if (!blockOf.has(id)) {
        const text = registry.render(id) ?? "";
        blockOf.set(id, ctl.writeBlock(text));
      }
    }
    for (const [id, blockId] of [...blockOf.entries()]) {
      if (!openNow.has(id)) {
        ctl.removeBlock(blockId);
        blockOf.delete(id);
      }
    }
  };
  const unsub = registry.onChange(sync);
  sync();
  return unsub;
}


export function makeTalosDir(): string {
  return mkdtempSync(join(tmpdir(), "talos-output-"));
}

export function fakeLongContent(label: string, rows = 40): string {
  return Array.from({ length: rows }, (_, i) => `${label} riga ${i + 1}`).join("\n");
}


export function assertOpen(registry: CollapsibleLike, id: string): void {
  const r = registry.list().find((x) => x.id === id);
  assert.ok(r, `regione ${id} assente da list()`);
  assert.equal(r?.state, "open", `regione ${id} dovrebbe essere aperta`);
}

export function assertClosed(registry: CollapsibleLike, id: string): void {
  const r = registry.list().find((x) => x.id === id);
  assert.ok(!r || r.state === "closed", `regione ${id} dovrebbe essere chiusa`);
}

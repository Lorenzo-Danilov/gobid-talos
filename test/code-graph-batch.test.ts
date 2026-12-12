import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CodeGraphMemory } from "../src/gobidgroup/code-graph-memory.js";
import {
  type CodeEventSink,
  FanoutCodeEventSink,
  InMemoryCodeEventSink,
  MemoryStoreCodeEventSink,
  limitCodeEvents,
} from "../src/gobidgroup/code-events.js";
import { CodeEventIndex } from "../src/gobidgroup/code-event-index.js";
import type { CodeEvent } from "../src/gobidgroup/code-graph-types.js";
import { MemoryStore, type MemoryEvent, type MemoryEventInput } from "../src/gobidgroup/memory-store.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "talos-cg-batch-"));
}

function moduleSource(functions: number, prefix = "fn"): string {
  const lines = [`import { helper } from "./helper.js";`, `import { join } from "node:path";`];
  for (let i = 0; i < functions; i++) {
    lines.push(`export function ${prefix}${i}(value: string): string { return helper(join(value, "${i}")); }`);
  }
  return lines.join("\n");
}

function perEventOnly(sink: CodeEventSink): CodeEventSink {
  return { emit: (event) => sink.emit(event) };
}

function syntheticCodeEvent(position: number): MemoryEventInput {
  const file = `src/generated/file${position % 400}.ts`;
  const symbol = `${file}#symbol${position}`;
  return {
    type: "code.symbol.changed",
    domain: "code",
    subject: symbol,
    summary: `added function symbol${position}`,
    body: `@simbolo[${symbol}]: kind=function, exported=true, line=${position}`,
    payload: { file, symbol, signature: `function symbol${position}()`, exported: true, change: "added" },
    createdAt: position,
  };
}

test("sink: un indexFile diventa un solo batch con id consecutivi", () => {
  const dir = tmp();
  try {
    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    const graph = new CodeGraphMemory({ sink, now: () => 10 });
    const events = graph.indexFile("src/big.ts", moduleSource(40));

    assert.ok(events.length > 80, `attesi molti eventi, ricevuti ${events.length}`);
    assert.deepEqual(sink.stats(), { batches: 1, written: events.length, skipped: 0 });

    const stored = MemoryStore.open(dir, "sess1").query({ domain: "code" });
    assert.deepEqual(stored.map((event) => event.id), events.map((_, position) => `E${position + 1}`));
    assert.deepEqual(stored.map((event) => event.type), events.map((event) => event.type));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: gli eventi dello stesso batch si collegano fra loro", () => {
  const dir = tmp();
  try {
    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    new CodeGraphMemory({ sink, now: () => 10 }).indexFile("src/one.ts", `export function alpha(): void {}`);

    const stored = MemoryStore.open(dir, "sess1").query({ domain: "code" });
    const touched = stored.find((event) => event.type === "code.file.touched");
    const symbol = stored.find((event) => event.type === "code.symbol.changed");
    const contract = stored.find((event) => event.type === "code.contract.changed");
    assert.ok(touched && symbol && contract);
    assert.ok(symbol.links.some((link) => link.rel === "same-file" && link.target === touched.id));
    assert.ok(contract.links.some((link) => link.rel === "same-symbol" && link.target === symbol.id));
    assert.ok(stored.every((event) => event.links.every((link) => link.target !== event.id)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: i collegamenti restano al massimo 8 e preferiscono simbolo, import e file", () => {
  const dir = tmp();
  try {
    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    let clock = 0;
    const graph = new CodeGraphMemory({ sink, now: () => ++clock });
    graph.indexFile("src/helper.ts", `export function helper(value: string): string { return value; }`);
    graph.indexFile("src/big.ts", moduleSource(30));
    graph.indexFile("src/big.ts", moduleSource(30).replace("fn3(value: string)", "fn3(value: string, extra = 1)"));

    const stored = MemoryStore.open(dir, "sess1").query({ domain: "code" });
    const ids = new Set(stored.map((event) => event.id));
    for (const event of stored) {
      const related = event.links.filter((link) => /^E\d+$/.test(link.target));
      assert.ok(related.length <= 8, `${event.id} ha ${related.length} collegamenti`);
      assert.ok(related.every((link) => ids.has(link.target)));
    }
    const helperIds = new Set(stored.filter((event) => event.payload["file"] === "src/helper.ts").map((event) => event.id));
    const imported = stored.find((event) => event.type === "code.import.added" && event.payload["import"] === "./helper.js");
    assert.ok(imported?.links.some((link) => link.rel === "imports" && helperIds.has(link.target)));
    const modified = stored.find((event) => event.type === "code.symbol.changed" && event.payload["change"] === "modified");
    assert.ok(modified);
    assert.equal(modified.links.find((link) => /^E\d+$/.test(link.target))?.rel, "same-symbol");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: un grafo nuovo sullo stesso store non riemette simboli e import", () => {
  const dir = tmp();
  try {
    const source = moduleSource(25);
    const first = MemoryStoreCodeEventSink.open(dir, "sess1");
    new CodeGraphMemory({ sink: first, now: () => 1 }).indexFile("src/big.ts", source);
    const before = MemoryStore.open(dir, "sess1").count();

    const second = MemoryStoreCodeEventSink.open(dir, "sess1");
    const replay = new CodeGraphMemory({ sink: second, now: () => 2 }).indexFile("src/big.ts", source);
    assert.deepEqual(replay.map((event) => event.type), ["code.file.touched"]);
    assert.equal(MemoryStore.open(dir, "sess1").count(), before + 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: senza stato ripristinato gli eventi identici gia' salvati vengono saltati", () => {
  const dir = tmp();
  try {
    const source = moduleSource(25);
    const first = MemoryStoreCodeEventSink.open(dir, "sess1");
    new CodeGraphMemory({ sink: perEventOnly(first), now: () => 1 }).indexFile("src/big.ts", source);
    const before = MemoryStore.open(dir, "sess1").count();

    const second = MemoryStoreCodeEventSink.open(dir, "sess1");
    const replay = new CodeGraphMemory({ sink: perEventOnly(second), now: () => 2 }).indexFile("src/big.ts", source);
    assert.ok(replay.length > 50, "il grafo senza stato ripropone tutto come added");
    assert.equal(MemoryStore.open(dir, "sess1").count(), before + 1);
    assert.deepEqual(second.stats(), { batches: 1, written: 1, skipped: replay.length - 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: un grafo nuovo registra solo le differenze reali, rimozioni comprese", () => {
  const dir = tmp();
  try {
    const first = MemoryStoreCodeEventSink.open(dir, "sess1");
    new CodeGraphMemory({ sink: first, now: () => 1 }).indexFile(
      "src/service.ts",
      `export function serve(a: string): string { return a; }\nexport function stop(): void {}\nconst local = 1;`,
    );

    const second = MemoryStoreCodeEventSink.open(dir, "sess1");
    const diff = new CodeGraphMemory({ sink: second, now: () => 2 }).indexFile(
      "src/service.ts",
      `export function serve(a: string, timeout = 30): string { return a; }\nconst local = 1;`,
    );

    const summary = diff.map((event) => `${event.type}:${event.change ?? ""}:${event.symbol?.name ?? ""}`);
    assert.deepEqual(summary.sort(), [
      "code.api.changed::",
      "code.contract.changed::serve",
      "code.file.touched::",
      "code.symbol.changed:modified:serve",
      "code.symbol.changed:removed:stop",
    ]);
    const contract = diff.find((event) => event.type === "code.contract.changed");
    assert.match(contract?.previousSignature ?? "", /serve\(a: string\)/);
    const removed = diff.find((event) => event.change === "removed");
    assert.equal(removed?.symbol?.kind, "function");
    assert.equal(removed?.symbol?.line, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: un simbolo che torna alla firma iniziale viene registrato di nuovo", () => {
  const dir = tmp();
  try {
    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    const graph = new CodeGraphMemory({ sink, now: () => 1 });
    graph.indexFile("src/a.ts", `export function run(a: string): void {}`);
    graph.indexFile("src/a.ts", `export function run(a: string, b: number): void {}`);
    graph.indexFile("src/a.ts", `export function run(a: string): void {}`);

    const changes = MemoryStore.open(dir, "sess1")
      .query({ domain: "code", type: "code.symbol.changed" })
      .map((event) => event.payload["change"]);
    assert.deepEqual(changes, ["added", "modified", "modified"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink: vede gli eventi scritti da un altro writer senza riaprire lo store", () => {
  const dir = tmp();
  try {
    const mine = MemoryStoreCodeEventSink.open(dir, "sess1");
    const other = MemoryStoreCodeEventSink.open(dir, "sess1");
    const source = moduleSource(5);
    new CodeGraphMemory({ sink: perEventOnly(mine), now: () => 1 }).indexFile("src/a.ts", `export const seed = 1;`);
    new CodeGraphMemory({ sink: perEventOnly(other), now: () => 2 }).indexFile("src/big.ts", source);
    const before = MemoryStore.open(dir, "sess1").count();

    new CodeGraphMemory({ sink: perEventOnly(mine), now: () => 3 }).indexFile("src/big.ts", source);
    assert.equal(MemoryStore.open(dir, "sess1").count(), before + 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("indice: la sincronizzazione legge solo gli eventi nuovi", () => {
  const target: MemoryEvent[] = [];
  for (let i = 0; i < 5000; i++) {
    const input = syntheticCodeEvent(i);
    target.push({ id: `E${i + 1}`, terms: [], links: [], body: "", payload: {}, createdAt: 0, ...input });
  }
  let reads = 0;
  const events = new Proxy(target, {
    get(array, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(array, key, receiver);
    },
  });

  const index = new CodeEventIndex();
  index.sync(events);
  assert.equal(reads, 5000);

  for (let i = 5000; i < 5003; i++) {
    const input = syntheticCodeEvent(i);
    target.push({ id: `E${i + 1}`, terms: [], links: [], body: "", payload: {}, createdAt: 0, ...input });
  }
  reads = 0;
  index.sync(events);
  assert.equal(reads, 3);

  reads = 0;
  const probe: CodeEvent = {
    type: "code.symbol.changed",
    file: "src/generated/file7.ts",
    change: "added",
    symbol: {
      id: "src/generated/file7.ts#symbol7",
      name: "symbol7",
      kind: "function",
      file: "src/generated/file7.ts",
      exported: true,
      line: 7,
      signature: "function symbol7()",
    },
    at: 9000,
  };
  assert.equal(index.isRedundant(probe), true);
  const links = index.linksFor(probe);
  assert.equal(links.length, 8);
  assert.equal(links[0]?.rel, "same-symbol");
  assert.equal(links[0]?.target, "E8");
  assert.ok(index.snapshotOf("src/generated/file7.ts"));
  index.sync(events);
  assert.equal(reads, 0);
});

test("sink: il costo di un batch non cresce con gli eventi gia' salvati", () => {
  const dir = tmp();
  try {
    const store = MemoryStore.open(dir, "sess1");
    const existing: MemoryEventInput[] = [];
    for (let i = 0; i < 20000; i++) existing.push(syntheticCodeEvent(i));
    store.appendMany(existing);

    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    const graph = new CodeGraphMemory({ sink, now: () => 50000 });
    const warm = graph.indexFile("src/warm.ts", `export const warm = 1;`);

    const started = performance.now();
    const events = graph.indexFile("src/big.ts", moduleSource(150));
    const elapsed = performance.now() - started;

    assert.ok(events.length > 300);
    assert.equal(sink.stats().batches, 2);
    assert.ok(elapsed < 1500, `batch di ${events.length} eventi su 20000 esistenti: ${elapsed.toFixed(0)} ms`);
    assert.equal(MemoryStore.open(dir, "sess1").count(), 20000 + warm.length + events.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tetto: limitCodeEvents tiene file, api e contratti e rispetta l'ordine", () => {
  const sink = new InMemoryCodeEventSink();
  const graph = new CodeGraphMemory({ sink, now: () => 1 });
  const all = graph.indexFile("src/big.ts", `${moduleSource(20)}\nconst hidden = 1;\nconst other = 2;`);

  const limited = limitCodeEvents(all, 12);
  assert.equal(limited.length, 12);
  assert.equal(limited[0]?.type, "code.file.touched");
  assert.ok(limited.some((event) => event.type === "code.api.changed"));
  assert.equal(limited.filter((event) => event.type === "code.contract.changed").length, 10);
  assert.ok(limited.every((event) => event.symbol?.name !== "hidden"));
  assert.deepEqual(limited, all.filter((event) => limited.includes(event)));
  assert.equal(limitCodeEvents(all, all.length), all);
});

test("tetto: CodeGraphMemory non supera maxEventsPerIndex per singolo indexFile", () => {
  const sink = new InMemoryCodeEventSink();
  const graph = new CodeGraphMemory({ sink, now: () => 1, maxEventsPerIndex: 16 });
  const events = graph.indexFile("src/big.ts", moduleSource(200));

  assert.equal(events.length, 16);
  assert.equal(sink.all().length, 16);
  assert.equal(graph.symbolsOf("src/big.ts").length, 200);
});

test("fanout: inoltra il batch intero e ricade su emit per i sink semplici", () => {
  const batches: number[] = [];
  const batchSink: CodeEventSink = {
    emit() {
      throw new Error("emit non atteso");
    },
    emitBatch(events) {
      batches.push(events.length);
    },
  };
  const plain = new InMemoryCodeEventSink();
  const broken: CodeEventSink = {
    emit() {
      throw new Error("nope");
    },
  };
  const graph = new CodeGraphMemory({ sink: new FanoutCodeEventSink([broken, batchSink, plain]), now: () => 1 });
  const events = graph.indexFile("src/m.ts", `export const A = 1; export const B = 2;`);

  assert.deepEqual(batches, [events.length]);
  assert.equal(plain.all().length, events.length);
});

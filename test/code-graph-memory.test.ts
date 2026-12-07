import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseSource, publicApiOf, isTestFile } from "../src/gobidgroup/code-parser.js";
import { CodeGraphMemory } from "../src/gobidgroup/code-graph-memory.js";
import {
  InMemoryCodeEventSink,
  MemoryStoreCodeEventSink,
  FanoutCodeEventSink,
  codeEventToMemoryInput,
} from "../src/gobidgroup/code-events.js";
import { featureAreaOf, symbolId } from "../src/gobidgroup/code-graph-types.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { candidateFromEvent, kindFromEvent } from "../src/gobidgroup/context-candidate.js";

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}


test("parseSource estrae funzioni, classi, interfacce, tipi, const e import", () => {
  const src = `
import { readFileSync } from "node:fs";
import { Foo } from "./foo.js";
import type { Bar } from "./bar.js";

export function parse(x: string): number { return 1; }
export class Engine {}
export interface Shape { a: number; }
export type Id = string;
const internal = 42;
export const VERSION = "1.0";
export const make = (n: number) => n + 1;
`;
  const p = parseSource("src/sample.ts", src);
  const names = p.symbols.map((s) => s.name).sort();
  assert.ok(names.includes("parse"));
  assert.ok(names.includes("Engine"));
  assert.ok(names.includes("Shape"));
  assert.ok(names.includes("Id"));
  assert.ok(names.includes("VERSION"));
  assert.ok(names.includes("make"));
  assert.ok(names.includes("internal"));

  const parse = p.symbols.find((s) => s.name === "parse")!;
  assert.equal(parse.kind, "function");
  assert.equal(parse.exported, true);

  const internal = p.symbols.find((s) => s.name === "internal")!;
  assert.equal(internal.exported, false);

  const make = p.symbols.find((s) => s.name === "make")!;
  assert.equal(make.kind, "function");

  const modules = p.imports.map((i) => i.module).sort();
  assert.deepEqual(modules, ["./bar.js", "./foo.js", "node:fs"]);
  const fsImp = p.imports.find((i) => i.module === "node:fs")!;
  assert.equal(fsImp.external, true);
  assert.ok(fsImp.names.includes("readFileSync"));
  const fooImp = p.imports.find((i) => i.module === "./foo.js")!;
  assert.equal(fooImp.external, false);
  assert.ok(fooImp.names.includes("Foo"));
});

test("publicApiOf ritorna solo gli export; isTestFile riconosce i test", () => {
  const p = parseSource("src/x.ts", "export function a(){} function b(){} export const c=1;");
  assert.deepEqual([...publicApiOf(p)].sort(), ["a", "c"]);

  assert.equal(isTestFile("test/foo.test.ts"), true);
  assert.equal(isTestFile("src/foo.spec.tsx"), true);
  assert.equal(isTestFile("__tests__/x.ts"), true);
  assert.equal(isTestFile("src/foo.ts"), false);
});

test("featureAreaOf deriva l'area dalla cartella di dominio", () => {
  assert.equal(featureAreaOf("src/gobidgroup/foo.ts"), "gobidgroup");
  assert.equal(featureAreaOf("src/backend/bar.ts"), "backend");
  assert.equal(featureAreaOf("README.md"), "root");
  assert.equal(symbolId("a.ts", "x"), "a.ts#x");
});

test("commenti non producono falsi simboli/import", () => {
  const src = `
// import { fake } from "./nope.js"
/* export function ghost() {} */
export function real() {}
`;
  const p = parseSource("src/c.ts", src);
  assert.deepEqual(p.symbols.map((s) => s.name), ["real"]);
  assert.equal(p.imports.length, 0);
});


test("primo indexFile emette file.touched, symbol.changed(added), api.changed, contract", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1000 });
  const ev = g.indexFile("src/m.ts", `export function f(a: number): number { return a; }`);

  const types = ev.map((e) => e.type);
  assert.ok(types.includes("code.file.touched"));
  assert.ok(types.includes("code.symbol.changed"));
  assert.ok(types.includes("code.api.changed"));
  assert.ok(types.includes("code.contract.changed"));

  const added = sink.ofType("code.symbol.changed");
  assert.equal(added[0]!.change, "added");
  assert.equal(added[0]!.symbol!.name, "f");

  const api = sink.ofType("code.api.changed")[0]!;
  assert.deepEqual([...api.apiAdded!], ["f"]);
});

test("re-index con firma cambiata emette modified + contract.changed con firma precedente", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1 });
  g.indexFile("src/m.ts", `export function f(a: number): number { return a; }`);
  sink.all();

  const before = sink.ofType("code.contract.changed").length;
  g.indexFile("src/m.ts", `export function f(a: number, b: number): number { return a + b; }`);

  const mods = sink.ofType("code.symbol.changed").filter((e) => e.change === "modified");
  assert.equal(mods.length, 1);
  const contracts = sink.ofType("code.contract.changed");
  assert.ok(contracts.length > before);
  const last = contracts[contracts.length - 1]!;
  assert.match(last.previousSignature ?? "", /function f\(a: number\)/);
});

test("re-index senza modifiche non emette symbol.changed", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1 });
  const code = `export const A = 1;`;
  g.indexFile("src/m.ts", code);
  const countBefore = sink.ofType("code.symbol.changed").length;
  g.indexFile("src/m.ts", code);
  assert.equal(sink.ofType("code.symbol.changed").length, countBefore);
});

test("rimozione simbolo emette symbol.changed(removed) e api.changed(removed)", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1 });
  g.indexFile("src/m.ts", `export function a(){} export function b(){}`);
  g.indexFile("src/m.ts", `export function a(){}`);
  const removed = sink.ofType("code.symbol.changed").filter((e) => e.change === "removed");
  assert.equal(removed.length, 1);
  assert.equal(removed[0]!.symbol!.name, "b");
  const apiRem = sink.ofType("code.api.changed").find((e) => (e.apiRemoved ?? []).includes("b"));
  assert.ok(apiRem);
});

test("import.added emesso solo per moduli nuovi", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1 });
  g.indexFile("src/m.ts", `import { a } from "./a.js";`);
  g.indexFile("src/m.ts", `import { a } from "./a.js"; import { b } from "./b.js";`);
  const adds = sink.ofType("code.import.added");
  assert.equal(adds.length, 2);
  assert.equal(adds[0]!.import!.module, "./a.js");
  assert.equal(adds[1]!.import!.module, "./b.js");
});


test("dependencyGraph e dependents risolvono import relativi a file indicizzati", () => {
  const g = new CodeGraphMemory();
  g.indexFile("src/a.ts", `export const A = 1;`);
  g.indexFile("src/b.ts", `import { A } from "./a.js"; export const B = A;`);

  const edges = g.dependencyGraph();
  assert.equal(edges.length, 1);
  assert.deepEqual(edges[0], { from: "src/b.ts", to: "src/a.ts" });
  assert.deepEqual([...g.dependents("src/a.ts")], ["src/b.ts"]);
});

test("test mapping: coveredBy e testsFor derivati dagli import", () => {
  const g = new CodeGraphMemory();
  g.indexFile("src/calc.ts", `export function add(a:number,b:number){return a+b;}`);
  g.indexFile("test/calc.test.ts", `import { add } from "../src/calc.js"; add(1,2);`);

  const mappings = g.testMappings();
  assert.equal(mappings.length, 1);
  assert.deepEqual([...mappings[0]!.covers], ["src/calc.ts"]);
  assert.ok(mappings[0]!.symbols.includes("src/calc.ts#add"));
  assert.deepEqual([...g.coveredBy("test/calc.test.ts")], ["src/calc.ts"]);
  assert.deepEqual([...g.testsFor("src/calc.ts")], ["test/calc.test.ts"]);
});

test("featureAreas raggruppa per cartella di dominio", () => {
  const g = new CodeGraphMemory();
  g.indexFile("src/gobidgroup/a.ts", `export const A=1;`);
  g.indexFile("src/gobidgroup/b.ts", `export const B=1;`);
  g.indexFile("src/backend/c.ts", `export const C=1;`);
  const areas = g.featureAreas();
  const gobidgroup = areas.find((a) => a.id === "gobidgroup")!;
  assert.deepEqual([...gobidgroup.files], ["src/gobidgroup/a.ts", "src/gobidgroup/b.ts"]);
  assert.ok(areas.find((a) => a.id === "backend"));
});

test("recordTestResult emette test.failed/test.passed con covers derivati", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1 });
  g.indexFile("src/calc.ts", `export function add(){}`);
  g.indexFile("test/calc.test.ts", `import { add } from "../src/calc.js";`);

  const fail = g.recordTestResult("test/calc.test.ts", false, { message: "expected 3" });
  assert.equal(fail.type, "code.test.failed");
  assert.deepEqual([...fail.covers!], ["src/calc.ts"]);
  assert.match(fail.message!, /expected 3/);

  const pass = g.recordTestResult("test/calc.test.ts", true);
  assert.equal(pass.type, "code.test.passed");
  assert.equal(sink.ofType("code.test.failed").length, 1);
  assert.equal(sink.ofType("code.test.passed").length, 1);
});


test("codeEventToMemoryInput produce un blocco Danilov dominio code con terms layout", () => {
  const input = codeEventToMemoryInput({
    type: "code.test.failed",
    file: "test/x.test.ts",
    testFile: "test/x.test.ts",
    covers: ["src/x.ts"],
    message: "boom",
    area: "gobidgroup",
    at: 5,
  });
  assert.equal(input.domain, "code");
  assert.ok((input.terms ?? []).includes("test"));
  assert.ok((input.terms ?? []).includes("fail"));
  assert.ok((input.terms ?? []).includes("code"));
  assert.match(input.body, /INDICE/);
  assert.match(input.body, /DEFINIZIONI/);
  assert.match(input.body, /OUTPUT:/);
  assert.equal((input.payload as Record<string, unknown>)["confidence"], "high");
});

test("MemoryStoreCodeEventSink persiste eventi code richiamabili e candidabili", () => {
  const dir = tmp("talos-cgm-");
  try {
    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    const g = new CodeGraphMemory({ sink, now: () => 1 });
    g.indexFile("src/gobidgroup/parser.ts", `export function parseSource(){}`);
    g.recordTestResult("test/parser.test.ts", false, { message: "fail X", covers: ["src/gobidgroup/parser.ts"] });

    const store = MemoryStore.open(dir, "sess1");
    const codeEvents = store.query({ domain: "code" });
    assert.ok(codeEvents.length >= 2);

    for (const e of codeEvents) {
      assert.equal(kindFromEvent(e), "file");
      const cand = candidateFromEvent(e);
      assert.equal(cand.domain, "code");
      assert.equal(cand.kind, "file");
    }

    const hits = store.search("parseSource", { domain: "code" });
    assert.ok(hits.length > 0);

    const failed = store.query({ domain: "code", type: "code.test.failed" });
    assert.equal(failed.length, 1);
    assert.match(failed[0]!.body, /fail X/);
    assert.equal(candidateFromEvent(failed[0]!).dependency, true);

    const touched = store.query({ domain: "code", type: "code.file.touched" })[0];
    assert.ok(touched);
    assert.equal(candidateFromEvent(touched).dependency, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MemoryStoreCodeEventSink collega import e file tramite id di eventi recuperabili", () => {
  const dir = tmp("talos-cgm-links-");
  try {
    const sink = MemoryStoreCodeEventSink.open(dir, "sess1");
    const g = new CodeGraphMemory({ sink, now: () => 1 });
    g.indexFile("src/auth.ts", `export function login(){}`);
    g.indexFile("src/callback.ts", `import { login } from "./auth.js"; export const callback = login;`);

    const events = MemoryStore.open(dir, "sess1").query({ domain: "code" });
    const sourceIds = new Set(
      events.filter((event) => event.payload["file"] === "src/auth.ts").map((event) => event.id),
    );
    const importEvent = events.find((event) =>
      event.type === "code.import.added" && event.payload["file"] === "src/callback.ts");
    assert.ok(importEvent);
    assert.equal(importEvent.payload["import"], "./auth.js");
    assert.ok(
      importEvent.links.some((link) => link.rel === "imports" && sourceIds.has(link.target)),
      "l'import deve puntare a un candidato persistito, non soltanto al path semantico",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FanoutCodeEventSink inoltra a piu' sink e inghiotte errori", () => {
  const a = new InMemoryCodeEventSink();
  const boom = {
    emit() {
      throw new Error("nope");
    },
  };
  const fan = new FanoutCodeEventSink([boom, a]);
  const g = new CodeGraphMemory({ sink: fan, now: () => 1 });
  g.indexFile("src/m.ts", `export const A=1;`);
  assert.ok(a.all().length > 0);
});

test("removeFile emette removed per i simboli del file rimosso", () => {
  const sink = new InMemoryCodeEventSink();
  const g = new CodeGraphMemory({ sink, now: () => 1 });
  g.indexFile("src/m.ts", `export function a(){} export function b(){}`);
  const ev = g.removeFile("src/m.ts");
  const removed = ev.filter((e) => e.type === "code.symbol.changed" && e.change === "removed");
  assert.equal(removed.length, 2);
  assert.equal(g.indexedFiles().length, 0);
});

test("indexFromDisk usa il reader iniettato", () => {
  const sink = new InMemoryCodeEventSink();
  const files: Record<string, string> = { "src/m.ts": `export const Z = 1;` };
  const g = new CodeGraphMemory({
    sink,
    now: () => 1,
    reader: (f) => files[f] ?? null,
  });
  const ev = g.indexFromDisk("src/m.ts");
  assert.ok(ev.some((e) => e.type === "code.symbol.changed"));
  assert.equal(g.symbol("src/m.ts#Z")!.kind, "const");
  assert.deepEqual([...g.indexFromDisk("src/missing.ts")], []);
});

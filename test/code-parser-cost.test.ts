import { test } from "node:test";
import assert from "node:assert/strict";

import { parseSource } from "../src/gobidgroup/code-parser.js";

function generated(functions: number): string {
  const lines: string[] = [];
  for (let i = 0; i < functions; i++) {
    lines.push(`export function handler${i}(input: string,   count = ${i}): string {`);
    lines.push(`  return input.repeat(count);`);
    lines.push(`}`);
    lines.push(`export const arrow${i} = (value: number): number => value + ${i};`);
  }
  return lines.join("\n");
}

function braceless(functions: number): string {
  const lines: string[] = [];
  for (let i = 0; i < functions; i++) {
    lines.push(`export declare function declared${i}(input: string,   count: number): string;`);
  }
  return lines.join("\n");
}

function wholeTailSignature(source: string, from: number): string {
  const trimmed = source.slice(from).trim().replace(/\s+/g, " ");
  const body = trimmed.search(/[{]/);
  const sig = body > 0 ? trimmed.slice(0, body).trim() : trimmed;
  return sig.replace(/\s*=\s*$/, "").slice(0, 200);
}

function comparedFunctions(source: string): number {
  const functions = parseSource("src/probe.ts", source).symbols.filter((symbol) => symbol.kind === "function");
  for (const symbol of functions) {
    const from = source.indexOf(`function ${symbol.name}(`);
    assert.ok(from >= 0, symbol.name);
    assert.equal(symbol.signature, wholeTailSignature(source, from), symbol.name);
  }
  return functions.length;
}

function fastest(source: string, runs: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    parseSource("src/generated.ts", source);
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

test("parser: righe e firme restano corrette lontano dall'inizio del file", () => {
  const parsed = parseSource("src/generated.ts", generated(1000));
  const byName = new Map(parsed.symbols.map((symbol) => [symbol.name, symbol]));

  assert.equal(parsed.symbols.length, 2000);
  assert.equal(byName.get("handler0")?.line, 1);
  assert.equal(byName.get("handler999")?.line, 999 * 4 + 1);
  assert.equal(byName.get("handler999")?.signature, "export function handler999(input: string, count = 999): string");
  assert.equal(byName.get("arrow999")?.line, 999 * 4 + 4);
  assert.equal(byName.get("arrow999")?.signature, "export const arrow999 = (value: number): number => value + 999;");
  assert.equal(byName.get("arrow999")?.kind, "function");
});

test("parser: una dichiarazione senza graffe dopo di se' conserva la firma intera", () => {
  const parsed = parseSource("src/tail.ts", `export function first(): void {}\nexport function last(a: string): void;\n`);
  const last = parsed.symbols.find((symbol) => symbol.name === "last");
  assert.equal(last?.signature, "export function last(a: string): void;");
});

test("parser: la firma limitata coincide con quella calcolata sul resto intero del file", () => {
  const declarations = Array.from(
    { length: 40 },
    (_, i) => `declare function plain${i}(input: string,   count: number): string;`,
  ).join("\n");
  const wideParams = Array.from({ length: 30 }, (_, i) => `${" ".repeat(60)}param${i}: string,`).join("\n");
  const farBrace = `function far(${"value: string, ".repeat(80)}): void {\n}\n`;

  assert.equal(comparedFunctions(declarations), 40);
  assert.equal(comparedFunctions(`${declarations}\nfunction closing(a: string): void {\n}\n`), 41);
  assert.equal(comparedFunctions(`function wide(\n${wideParams}\n): void;\n${declarations}\nconst tail = {};\n`), 41);
  assert.equal(comparedFunctions(`${farBrace}${declarations}`), 41);
  assert.equal(comparedFunctions(`function near(a: string): string {\n  return a;\n}\n${declarations}`), 41);
  assert.equal(comparedFunctions(`${declarations}\nfunction assigned(a: string) =`), 41);
  assert.equal(comparedFunctions(`function spaced(a: string)${" ".repeat(3000)}: void;\n${declarations}`), 41);

  for (let length = 196; length <= 206; length++) {
    const head = `function edge${length}(`;
    const collapsedHead = `${head}${"a".repeat(length - head.length)}`;
    assert.equal(collapsedHead.length, length);
    assert.equal(comparedFunctions(`${collapsedHead} =${" ".repeat(400)}${"tail ".repeat(200)}`), 1);
    assert.equal(comparedFunctions(`${collapsedHead} =${" ".repeat(400)}`), 1);
    assert.equal(comparedFunctions(`${collapsedHead}=${" ".repeat(600)}${"tail ".repeat(200)}{`), 1);
  }
});

test("parser: un file senza graffe resta lineare", () => {
  const small = braceless(250);
  const large = braceless(2000);
  fastest(small, 2);

  const smallMs = fastest(small, 5);
  const largeMs = fastest(large, 3);
  const parsed = parseSource("src/declared.d.ts", large);

  assert.ok(large.length > small.length * 7.9);
  assert.equal(parsed.symbols.length, 2000);
  assert.equal(parsed.symbols[0]?.signature.length, 200);
  assert.equal(parsed.symbols[1999]?.signature, "function declared1999(input: string, count: number): string;");
  assert.ok(
    largeMs < smallMs * 24 + 20,
    `file 8 volte piu' grande: ${smallMs.toFixed(1)} ms -> ${largeMs.toFixed(1)} ms (quadratico sarebbe 64 volte)`,
  );
});

test("parser: il costo cresce in modo lineare con la dimensione del file", () => {
  const small = generated(500);
  const large = generated(4000);
  fastest(small, 2);

  const smallMs = fastest(small, 5);
  const largeMs = fastest(large, 3);

  assert.ok(large.length > small.length * 7.9);
  assert.ok(
    largeMs < smallMs * 24 + 20,
    `file 8 volte piu' grande: ${smallMs.toFixed(1)} ms -> ${largeMs.toFixed(1)} ms (quadratico sarebbe 64 volte)`,
  );
});

function unclosedGlobs(count: number): string {
  const lines: string[] = [];
  for (let i = 0; i < count; i++) lines.push(`export const glob${i} = "src/*";`);
  return lines.join("\n");
}

test("parser: commenti a blocco rimossi, /* mai chiuso in una stringa non nasconde i simboli", () => {
  const parsed = parseSource("src/comments.ts", [
    "/* export function hidden(): void {} */",
    "export function visible(): void {}",
    "/** doc */ export function documented(): void {}",
    "export const glob = \"src/*\";",
    "export function after(): void {}",
  ].join("\n"));
  const names = parsed.symbols.map((symbol) => symbol.name);

  assert.equal(names.includes("hidden"), false);
  for (const name of ["visible", "documented", "glob", "after"]) assert.ok(names.includes(name), name);
});

test("parser: tanti /* mai chiusi restano lineari", () => {
  const small = unclosedGlobs(300);
  const large = unclosedGlobs(2400);
  fastest(small, 2);

  const smallMs = fastest(small, 5);
  const largeMs = fastest(large, 3);

  assert.ok(large.length > small.length * 7.9);
  assert.equal(parseSource("src/globs.ts", large).symbols.length, 2400);
  assert.ok(
    largeMs < smallMs * 24 + 20,
    `file 8 volte piu' grande: ${smallMs.toFixed(1)} ms -> ${largeMs.toFixed(1)} ms (quadratico sarebbe 64 volte)`,
  );
});

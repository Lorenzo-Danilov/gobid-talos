import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { globTool, grepTool, readTool, waitTool } from "../src/tools/builtin.js";

function fileGrande(dir: string, righe = 40_000): string {
  const corpo = Array.from({ length: righe }, (_, i) => `riga-${i + 1} ${"x".repeat(60)}`).join("\n");
  writeFileSync(join(dir, "grande.log"), corpo);
  return "grande.log";
}
import type { ToolContext } from "../src/core/types.js";

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-search-"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "src", "a.ts"), "export function loadProjectContext() {}\nconst x = 1\n");
  writeFileSync(join(dir, "src", "b.tsx"), "const y = 2\n");
  writeFileSync(join(dir, "package.json"), '{"name":"demo"}\n');
  writeFileSync(join(dir, "node_modules", "junk.ts"), "loadProjectContext ignorami\n");
  return dir;
}

function ctx(cwd: string): ToolContext {
  return { cwd, signal: new AbortController().signal, confirm: async () => true };
}

test("glob: trova file per pattern, salta node_modules", async () => {
  const dir = fixture();
  const out = await globTool.handler({ pattern: "**/*.ts" }, ctx(dir));
  assert.match(out, /src\/a\.ts/);
  assert.doesNotMatch(out, /node_modules/);
});

test("glob: pattern senza slash combacia sul basename ovunque", async () => {
  const dir = fixture();
  const out = await globTool.handler({ pattern: "*.tsx" }, ctx(dir));
  assert.match(out, /b\.tsx/);
});

test("grep: trova il pattern nel contenuto con path:riga", async () => {
  const dir = fixture();
  const out = await grepTool.handler({ pattern: "loadProjectContext" }, ctx(dir));
  assert.match(out, /src\/a\.ts:1:/);
  assert.doesNotMatch(out, /node_modules/);
});

test("grep: filtro glob sui file", async () => {
  const dir = fixture();
  const out = await grepTool.handler({ pattern: "const", glob: "*.tsx" }, ctx(dir));
  assert.match(out, /b\.tsx/);
  assert.doesNotMatch(out, /a\.ts:/);
});

test("grep: regex invalida ritorna errore chiaro", async () => {
  const dir = fixture();
  const out = await grepTool.handler({ pattern: "(" }, ctx(dir));
  assert.match(errorText(out), /errore regex/);
});

test("grep: budget di tempo esaurito = risultati parziali dichiarati", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-budget-"));
  for (let i = 0; i < 400; i += 1) {
    writeFileSync(join(dir, `f${i}.txt`), `contenuto ${i}\n`);
  }
  const out = await grepTool.handler({ pattern: "introvabile_xyz", max_ms: 1 }, ctx(dir));
  assert.match(out, /budget di tempo/);
  assert.match(out, /risultati parziali/);
  assert.match(out, /path=<cartella>/);
});

test("grep: righe fuori misura sondate solo in testa", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-lunghe-"));
  writeFileSync(join(dir, "lungo.js"), "x".repeat(3000) + "BERSAGLIO_IN_CODA\n");
  writeFileSync(join(dir, "corto.ts"), "const BERSAGLIO_IN_TESTA = 1;\n");
  const out = await grepTool.handler({ pattern: "BERSAGLIO" }, ctx(dir));
  assert.match(out, /corto\.ts/);
  assert.doesNotMatch(out, /lungo\.js/);
});

test("grep: le estensioni binarie note non vengono lette", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-bin-"));
  writeFileSync(join(dir, "finta.png"), "MATCH_DENTRO\n");
  writeFileSync(join(dir, "vera.ts"), "MATCH_DENTRO\n");
  const out = await grepTool.handler({ pattern: "MATCH_DENTRO" }, ctx(dir));
  assert.match(out, /vera\.ts/);
  assert.doesNotMatch(out, /finta\.png/);
});

test("read_file: un file grande senza limit ritorna una finestra finita, non tutto", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-bigread-"));
  const rel = fileGrande(dir);
  const out = await readTool.handler({ path: rel }, ctx(dir));
  assert.match(out, /riga-1 /);
  assert.match(out, /file grande/);
  assert.doesNotMatch(out, /riga-39999 /);
});

test("read_file: offset/limit su un file grande leggono la finestra giusta", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-bigread-"));
  const rel = fileGrande(dir);
  const out = await readTool.handler({ path: rel, offset: 25_000, limit: 3 }, ctx(dir));
  assert.match(out, /riga-25000 /);
  assert.match(out, /riga-25002 /);
  assert.doesNotMatch(out, /riga-25003 /);
  assert.match(out, /righe 25000-25002/);
});

test("read_file: oltre la fine di un file grande la risposta e' onesta", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-bigread-"));
  const rel = fileGrande(dir);
  const out = await readTool.handler({ path: rel, offset: 90_000, limit: 5 }, ctx(dir));
  assert.match(out, /nessuna riga da 90000/);
});

test("read_file: lettura parziale per righe con offset/limit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-read-"));
  writeFileSync(join(dir, "f.txt"), "r1\nr2\nr3\nr4\nr5\n");
  const out = await readTool.handler({ path: "f.txt", offset: 2, limit: 2 }, ctx(dir));
  assert.match(out, /r2/);
  assert.match(out, /r3/);
  assert.doesNotMatch(out, /r5/);
  assert.match(out, /righe 2-3 di/);
});

test("read_file: un file corto senza offset/limit resta integrale", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-read-"));
  writeFileSync(join(dir, "f.txt"), "a\nb\n");
  const out = await readTool.handler({ path: "f.txt" }, ctx(dir));
  assert.match(out, /a/);
  assert.match(out, /b/);
  assert.doesNotMatch(out, /righe \d/);
});

test("read_file: senza limit legge il file intero in una chiamata", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-read-window-"));
  const lines = Array.from({ length: 3000 }, (_, i) => `line-${i + 1}`);
  writeFileSync(join(dir, "f.txt"), lines.join("\n"));
  const full = await readTool.handler({ path: "f.txt" }, ctx(dir));
  assert.equal(full, lines.join("\n"));
  const next = await readTool.handler({ path: "f.txt", offset: 201, limit: 200 }, ctx(dir));
  assert.match(next, /^line-201\n/);
  assert.match(next, /line-400\n/);
  assert.doesNotMatch(next, /line-401\b/);
  assert.match(next, /offset=401 limit=200/);
});

test("read_file: oltre il limite di caratteri si ferma a riga intera e allow_large legge di piu'", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-read-budget-"));
  const lines = Array.from({ length: 2000 }, (_, i) => `${String(i + 1).padStart(5, "0")}${"x".repeat(95)}`);
  writeFileSync(join(dir, "f.txt"), lines.join("\n"));
  const first = await readTool.handler({ path: "f.txt" }, ctx(dir));
  assert.match(first, /\[righe 1-990 di 2000; continua con read_file offset=991; fermato al limite di 100k caratteri/);
  assert.match(first, /allow_large=true/);
  assert.ok(first.split("\n[righe")[0]!.length <= 100_000);
  const rest = await readTool.handler({ path: "f.txt", offset: 991 }, ctx(dir));
  assert.match(rest, /^00991x/);
  assert.match(rest, /\[righe 991-1980 di 2000; continua con read_file offset=1981;/);
  const large = await readTool.handler({ path: "f.txt", allow_large: true }, ctx(dir));
  assert.equal(large, lines.join("\n"));
});

test("read_file: una riga unica oltre il limite viene troncata e segnalata", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-read-long-line-"));
  writeFileSync(join(dir, "f.txt"), "y".repeat(150_000));
  const out = await readTool.handler({ path: "f.txt" }, ctx(dir));
  assert.match(out, /riga troncata/);
  assert.equal(out.split("\n[righe")[0]!.length, 100_000);
});

test("wait: sleep breve ritorna 'atteso Ns'", async () => {
  const out = await waitTool.handler({ seconds: 1 }, ctx(process.cwd()));
  assert.match(out, /atteso 1s/);
});

test("wait: until con check che riesce subito ritorna 'pronto'", async () => {
  const out = await waitTool.handler({ until: "exit 0", attempts: 1 }, ctx(process.cwd()));
  assert.match(out, /pronto al tentativo 1/);
});

test("wait: si interrompe se il signal e' gia' abortito", async () => {
  const ac = new AbortController();
  ac.abort();
  const out = await waitTool.handler({ seconds: 5 }, { cwd: process.cwd(), signal: ac.signal, confirm: async () => true });
  assert.match(errorText(out), /interrotta/);
});

test("read_file: accetta path stile Git-Bash /c/... su Windows", { skip: process.platform !== "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-msys-"));
  writeFileSync(join(dir, "f.txt"), "contenuto-msys");
  const msys = "/" + dir[0]!.toLowerCase() + dir.slice(2).split("\\").join("/") + "/f.txt";
  const out = await readTool.handler({ path: msys }, ctx(process.cwd()));
  assert.match(out, /contenuto-msys/);
});
function errorText(value: unknown): string {
  const result = normalizeMcpToolResult(value);
  assert.equal(result.isError, true);
  return textFromMcpToolResult(result);
}

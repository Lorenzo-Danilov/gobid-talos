import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPendingVocabulary, clearSourceCache, enclosingScope, findFiles, findFilesAsync, grepProject, listSourceFiles, outlineSource } from "../src/tools/code-search.js";
import { isIgnored, parseGitignore } from "../src/tools/gitignore.js";
import { createCodeSearchTool, createMermaidRenderTool } from "../src/tools/code-search-tool.js";
import type { ToolContext } from "../src/core/types.js";

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "talos-code-search-"));
  mkdirSync(join(root, "src", "audio"), { recursive: true });
  mkdirSync(join(root, "output"), { recursive: true });
  mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), "output/\n*.log\n!keep.log\n");
  writeFileSync(join(root, "src", "audio", "transcription.ts"), [
    "export interface TranscriptMode { live: boolean }",
    "export class Recorder {",
    "  start(mode: TranscriptMode): void {",
    "    const transcription = mode.live;",
    "  }",
    "}",
    "export function stopTranscription(): void {}",
  ].join("\n"));
  writeFileSync(join(root, "src", "voice.py"), "class Voice:\n    def dictate(self):\n        return 'transcription'\n");
  writeFileSync(join(root, "README.md"), "# Progetto\n## Voce\n```\n# non un titolo\n```\n");
  writeFileSync(join(root, "output", "big.txt"), "transcription");
  writeFileSync(join(root, "debug.log"), "transcription");
  writeFileSync(join(root, "keep.log"), "transcription");
  writeFileSync(join(root, "node_modules", "pkg", "index.js"), "transcription");
  writeFileSync(join(root, "image.png"), Buffer.from([0, 1, 2]));
  return root;
}

const context = (cwd: string): ToolContext => ({ cwd } as ToolContext);
const gate = async (ctx: ToolContext, raw: string) => join(ctx.cwd, raw);

test("gitignore: directory, estensioni, negazioni e regole ancorate", () => {
  const rules = parseGitignore("output/\n*.log\n!keep.log\n/root-only.txt\nsrc/**/gen\n# commento\n", "");
  assert.equal(isIgnored(rules, "output", true), true);
  assert.equal(isIgnored(rules, "output", false), false);
  assert.equal(isIgnored(rules, "a/b/debug.log", false), true);
  assert.equal(isIgnored(rules, "keep.log", false), false);
  assert.equal(isIgnored(rules, "root-only.txt", false), true);
  assert.equal(isIgnored(rules, "sub/root-only.txt", false), false);
  assert.equal(isIgnored(rules, "src/a/b/gen", true), true);
  assert.equal(isIgnored(parseGitignore("*.tmp", "pkg"), "pkg/x.tmp", false), true);
  assert.equal(isIgnored(parseGitignore("*.tmp", "pkg"), "other/x.tmp", false), false);
});

test("l'elenco dei file rispetta gitignore, cartelle escluse e binari", () => {
  const root = project();
  try {
    assert.deepEqual(listSourceFiles(root).map(file => file.rel), [".gitignore", "README.md", "keep.log", "src/audio/transcription.ts", "src/voice.py"]);
    assert.ok(listSourceFiles(root, { gitignore: false }).some(file => file.rel === "output/big.txt"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("outline per TypeScript, Python e Markdown con profondita'", () => {
  assert.deepEqual(outlineSource("export class A {\n  run(x: number): void {\n  }\n}\nexport const f = async (a) => a;\nfunction g() {}", "ts").map(s => `${s.depth}:${s.kind}:${s.name}:${s.line}`),
    ["0:class:A:1", "1:method:run:2", "0:function:f:5", "0:function:g:6"]);
  assert.deepEqual(outlineSource("class Voice:\n    def dictate(self):\n        pass\ndef top():\n    pass", "py").map(s => `${s.depth}:${s.kind}:${s.name}`),
    ["0:class:Voice", "1:method:dictate", "0:function:top"]);
  assert.deepEqual(outlineSource("# A\n```\n# no\n```\n## B", "md").map(s => `${s.depth}:${s.name}`), ["0:A", "1:B"]);
  assert.deepEqual(outlineSource("pub fn main() {}\nimpl Display for Thing {\n    fn fmt(&self) {}\n}", "rs").map(s => `${s.kind}:${s.name}`), ["function:main", "class:Thing", "method:fmt"]);
  assert.deepEqual(outlineSource("x", "unknown"), []);
  const symbols = outlineSource("class A {\n  run(): void {\n    x();\n  }\n}", "ts");
  assert.equal(enclosingScope(symbols, 3), "A.run");
});

test("grep raggruppa per file con lo scope e supporta regex e maiuscole", () => {
  const root = project();
  try {
    const report = grepProject(root, { query: "transcription" });
    assert.deepEqual(report.files.map(file => file.rel), ["keep.log", "src/audio/transcription.ts", "src/voice.py"]);
    const ts = report.files.find(file => file.rel.endsWith(".ts"))!;
    assert.deepEqual(ts.hits.map(hit => `${hit.line}:${hit.scope}`), ["4:Recorder.start"]);
    assert.equal(grepProject(root, { query: "TRANSCRIPTION", ignoreCase: true }).matches, 4 + 0);
    assert.equal(grepProject(root, { query: "stop\\w+\\(", regex: true }).matches, 1);
    assert.throws(() => grepProject(root, { query: "(", regex: true }));
    const limited = grepProject(root, { query: "transcription", limit: 1 });
    assert.equal(limited.files.reduce((sum, file) => sum + file.hits.length, 0), 1);
    assert.equal(limited.truncated, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("la cache dei contenuti vede le modifiche ai file", () => {
  const root = project();
  try {
    clearSourceCache();
    assert.equal(grepProject(root, { query: "nuovoSimbolo" }).matches, 0);
    const file = join(root, "src", "voice.py");
    writeFileSync(file, "def nuovoSimbolo():\n    pass\n");
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(grepProject(root, { query: "nuovoSimbolo" }).matches, 1);
    writeFileSync(join(root, "src", "added.ts"), "export const nuovoSimbolo = 1;");
    assert.equal(grepProject(root, { query: "nuovoSimbolo" }).matches, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("find mette prima i file con nome, simboli e contenuto pertinenti, con o senza vocabolario", async () => {
  const root = project();
  try {
    const report = findFiles(root, { terms: ["transcription transcript voice"] });
    assert.equal(report.results[0]!.rel, "src/audio/transcription.ts");
    assert.ok(report.results[0]!.reasons.includes("nome=transcription"));
    assert.ok(report.results[0]!.symbols.some(symbol => symbol.name === "TranscriptMode"));
    assert.ok(report.results.some(result => result.rel === "src/voice.py"));
    assert.deepEqual(findFiles(root, { terms: ["a"] }).results, []);
    buildPendingVocabulary();
    const indexed = await findFilesAsync(root, { terms: ["transcription transcript voice"] });
    assert.deepEqual(indexed.results.map(result => [result.rel, result.score]), report.results.map(result => [result.rel, result.score]));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("lo strumento code_search risponde a grep, find e outline", async () => {
  const root = project();
  try {
    const tool = createCodeSearchTool(gate);
    const grep = await tool.handler({ action: "grep", query: "transcription", glob: "*.ts" }, context(root));
    assert.match(String((grep as { output: string }).output), /src\/audio\/transcription\.ts \(1\)\n  4 \[Recorder\.start\]/);
    const find = await tool.handler({ action: "find", query: "transcription" }, context(root));
    assert.match(String((find as { output: string }).output), /^find "transcription"/);
    const outline = await tool.handler({ action: "outline", path: "src/audio/transcription.ts" }, context(root));
    assert.match(String((outline as { output: string }).output), /2  class Recorder\n  3  method start/);
    const bad = await tool.handler({ action: "nope" }, context(root));
    assert.equal((bad as { isError: boolean }).isError, true);
    const empty = await tool.handler({ action: "grep" }, context(root));
    assert.equal((empty as { isError: boolean }).isError, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("lo strumento mermaid_render restituisce testo o SVG", async () => {
  const tool = createMermaidRenderTool(gate);
  const text = await tool.handler({ source: "graph LR; A-->B" }, context(tmpdir()));
  assert.match(String((text as { output: string }).output), /│ A │─+[▶►]│ B │/);
  const svg = await tool.handler({ source: "graph LR; A-->B", format: "svg" }, context(tmpdir()));
  assert.match(String((svg as { output: string }).output), /^<svg/);
  const unsupported = await tool.handler({ source: "gantt\n title x", format: "svg" }, context(tmpdir()));
  assert.equal((unsupported as { isError: boolean }).isError, true);
  const empty = await tool.handler({}, context(tmpdir()));
  assert.equal((empty as { isError: boolean }).isError, true);
});

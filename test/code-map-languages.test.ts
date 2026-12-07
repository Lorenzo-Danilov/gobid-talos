import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { codeMapTool } from "../src/tools/builtin.js";
import { buildCodeMap } from "../src/gobidgroup/code-wiki-model.js";
import { patchReadConfig, planFor } from "../src/gobidgroup/code-wiki-read.js";
import { LanguageSpecError } from "../src/gobidgroup/code-wiki-generic.js";
import { closeCodeWikiCapsules } from "../src/gobidgroup/code-wiki-store.js";

const symbols = (build: ReturnType<typeof buildCodeMap>, file: string) =>
  build.nodes.filter((node) => node.kind === "symbol" && node.file === file).map((node) => node.label).sort();
const edge = (build: ReturnType<typeof buildCodeMap>, from: string, to: string, kind = "imports") =>
  build.edges.some((item) => item.from === from && item.to === to && item.kind === kind);

test("rust: funzioni, struct, trait, metodi di impl, mod e use risolti", () => {
  const build = buildCodeMap([
    { path: "src/lib.rs", source: "pub mod auth;\nmod util;\n// pub fn nel_commento() {}\npub fn run() -> u8 { let s = \"pub fn finta() {}\"; 0 }\n" },
    { path: "src/auth.rs", source: "use crate::util::hash;\n\npub struct Token { raw: String }\n\nimpl Token {\n    pub fn verify(&self) -> bool {\n        hash(&self.raw).len() > 0\n    }\n    fn private_helper<'a>(&'a self) {}\n}\n\npub trait Signer {\n    fn sign(&self) -> String;\n}\n" },
    { path: "src/util.rs", source: "pub fn hash(v: &str) -> String { v.to_string() }\n" },
    { path: "tests/auth_test.rs", source: "use mycrate::auth::Token;\n#[test]\nfn verifies() {}\n" },
  ]);
  assert.deepEqual(symbols(build, "src/auth.rs"), ["Signer", "Token", "Token.verify"]);
  assert.deepEqual(symbols(build, "src/lib.rs"), ["run"], "commenti e stringhe non danno simboli");
  assert.ok(edge(build, "src/lib.rs", "src/auth.rs"), "mod auth; porta al file");
  assert.ok(edge(build, "src/auth.rs", "src/util.rs"), "use crate::util::hash risolto");
  assert.ok(edge(build, "tests/auth_test.rs", "src/auth.rs", "tests"), "il test copre il modulo");
});

test("go: funzioni, metodi con ricevitore, tipi e import di package", () => {
  const build = buildCodeMap([
    { path: "internal/store/store.go", source: "package store\n\nimport (\n    \"fmt\"\n    \"example.com/app/internal/model\"\n)\n\ntype Store struct{}\n\nfunc (s *Store) Save(m model.User) error { return fmt.Errorf(\"x\") }\nfunc helper() {}\nfunc New() *Store { return &Store{} }\n" },
    { path: "internal/model/user.go", source: "package model\n\ntype User struct{ Name string }\n" },
  ]);
  assert.deepEqual(symbols(build, "internal/store/store.go"), ["New", "Store", "Store.Save"]);
  assert.ok(edge(build, "internal/store/store.go", "internal/model/user.go"));
});

test("java: classe e metodi, if non e' un metodo, import di classe", () => {
  const build = buildCodeMap([
    { path: "src/main/java/com/acme/Service.java", source: "package com.acme;\nimport com.acme.model.User;\npublic class Service {\n  public User find(String id) {\n    if (id == null) { return null; }\n    return null;\n  }\n  private void hidden() {}\n}\n" },
    { path: "src/main/java/com/acme/model/User.java", source: "package com.acme.model;\npublic record User(String id) {}\n" },
  ]);
  assert.deepEqual(symbols(build, "src/main/java/com/acme/Service.java"), ["Service", "Service.find"]);
  assert.ok(edge(build, "src/main/java/com/acme/Service.java", "src/main/java/com/acme/model/User.java"));
});

test("config: include, only, exclude, alias e linguaggio personalizzato", () => {
  const zig = { id: "zig", extensions: [".zig"], blocks: "braces", lineComments: ["//"], exported: "\\bpub\\b",
    symbols: [{ pattern: "^\\s*(?:pub\\s+)?fn\\s+(\\w+)", kind: "function" }],
    imports: [{ pattern: "@import\\(\"([^\"]+)\"\\)", resolve: "path" }] };
  const config = patchReadConfig(undefined, { include: ["sql"], exclude: ["vendor", "gen/**"], languages: [zig] });
  const plan = planFor(config);
  assert.equal(plan.languageOf("a.zig")?.id, "zig");
  assert.equal(plan.languageOf("schema.sql"), null, "estensione inclusa senza linguaggio");
  assert.equal(plan.languageOf("a.txt"), undefined);
  assert.ok(plan.isExcluded("vendor/x.go") && plan.isExcluded("a/vendor/x.go") && plan.isExcluded("gen/a/b.rs"));
  assert.ok(!plan.isExcluded("src/gen.rs"));
  const build = buildCodeMap([
    { path: "main.zig", source: "const u = @import(\"util.zig\");\npub fn main() void {}\nfn hidden() void {}\n" },
    { path: "util.zig", source: "pub fn add() void {}\n" },
  ], { plan });
  assert.deepEqual(symbols(build, "main.zig"), ["main"]);
  assert.ok(edge(build, "main.zig", "util.zig"));
  const only = planFor(patchReadConfig(config, { only: [".rs"] }));
  assert.deepEqual(only.extensions(), [".rs"]);
  assert.equal(planFor(patchReadConfig(undefined, { aliases: { ".mdx": "typescript" } })).languageOf("a.mdx")?.id, "typescript");
  assert.throws(() => patchReadConfig(undefined, { languages: [{ id: "x", extensions: [".x"], symbols: [{ pattern: "(" }] }] }), LanguageSpecError);
  assert.throws(() => patchReadConfig(undefined, { aliases: { ".x": "klingon" } }), LanguageSpecError);
  assert.throws(() => patchReadConfig(undefined, { colori: true }), LanguageSpecError);
});

test("tool code_map: build segnala le estensioni non lette, config le aggiunge", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "code-map-lang-"));
  const config = mkdtempSync(join(tmpdir(), "code-map-lang-cfg-"));
  t.after(() => { closeCodeWikiCapsules(); rmSync(root, { recursive: true, force: true }); rmSync(config, { recursive: true, force: true }); });
  const write = (path: string, source: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), source); };
  write("src/main.rs", "mod net;\nfn main() {}\n");
  write("src/net.rs", "pub fn connect() {}\n");
  write("vendor/lib.rs", "pub fn vendored() {}\n");
  write("src/app.zig", "pub fn start() void {}\n");
  const ctx: ToolContext = { cwd: root, signal: new AbortController().signal, confirm: async () => true, env: { ...process.env, TALOS_CONFIG_DIR: config } };
  const run = async (input: Record<string, unknown>) => {
    const out = await codeMapTool.handler(input, ctx);
    return typeof out === "string" ? { output: out, isError: false } : { output: String(out.output ?? ""), isError: Boolean(out.isError) };
  };
  const first = await run({ action: "build", map: "svc" });
  assert.equal(first.isError, false, first.output);
  assert.match(first.output, /estensioni non lette: \.zig \(1\)/);
  assert.equal((await run({ action: "node", map: "svc", id: "vendor/lib.rs#vendored" })).isError, false);

  const bad = await run({ action: "config", map: "svc", read: { languages: [{ id: "zig", extensions: [".zig"], symbols: [{ pattern: "[" }] }] } });
  assert.equal(bad.isError, true);
  assert.match(bad.output, /non salvata/);

  const saved = await run({ action: "config", map: "svc", read: { exclude: ["vendor"], languages: [{ id: "zig", extensions: [".zig"], blocks: "braces", exported: "\\bpub\\b", symbols: [{ pattern: "^\\s*(?:pub\\s+)?fn\\s+(\\w+)", kind: "function" }] }] } });
  assert.equal(saved.isError, false, saved.output);
  assert.match(saved.output, /zig\*: \.zig/);
  assert.match((await run({ action: "config", map: "svc" })).output, /escluse: vendor/);

  const second = await run({ action: "build", map: "svc" });
  assert.doesNotMatch(second.output, /estensioni non lette/);
  assert.equal((await run({ action: "node", map: "svc", id: "src/app.zig#start" })).isError, false, "il linguaggio aggiunto legge i simboli");
  assert.equal((await run({ action: "node", map: "svc", id: "vendor/lib.rs#vendored" })).isError, true, "la cartella esclusa esce");
  assert.match((await run({ action: "node", map: "svc", id: "src/main.rs" })).output, /importa \(1\): src\/net\.rs/);

  assert.equal((await run({ action: "config", map: "svc", reset: true })).isError, false);
  assert.doesNotMatch((await run({ action: "config", map: "svc" })).output, /zig\*/, "il linguaggio personalizzato non c'e' piu'");
});

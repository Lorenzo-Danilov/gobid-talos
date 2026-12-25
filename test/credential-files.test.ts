import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editTool, grepTool, readTool, writeTool } from "../src/tools/builtin.js";
import { modFileChange } from "../src/tools/mod-file-change.js";
import { maskTalosSettings } from "../src/core/credential-files.js";
import type { ToolContext } from "../src/core/types.js";

const KEY = ["valore", "finto", "di", "prova", "42"].join("-");
const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-credential-files-")), cwd = join(root, "progetto"), config = join(root, "config");
  mkdirSync(cwd); mkdirSync(join(config, "projects", "p-1", "vault"), { recursive: true }); mkdirSync(join(config, "projects", "p-1", "memory"));
  writeFileSync(join(config, "config.json"), JSON.stringify({ model: "demo/uno", providers: { demo: { apiKey: KEY, baseUrl: "https://example.test" } } }, null, 2));
  writeFileSync(join(config, "mcp-credentials.json"), JSON.stringify({ servers: { x: { accessToken: KEY } } }));
  writeFileSync(join(config, "projects", "p-1", "vault", "values.json"), KEY);
  writeFileSync(join(config, "projects", "p-1", "memory", "nota.md"), "nota normale\n");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: config, CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"), GEMINI_CLI_HOME: root };
  const ctx = { cwd, env, signal: new AbortController().signal, confirm: async () => true } as ToolContext;
  return { root, cwd, config, ctx };
}

test("gli strumenti file non leggono ne' scrivono le credenziali, nemmeno con tutte le conferme date", async t => {
  const { config, ctx, root } = fixture(t);
  mkdirSync(join(root, "claude")); writeFileSync(join(root, "claude", ".credentials.json"), KEY);
  for (const path of [join(config, "mcp-credentials.json"), join(config, "openrouter.json"), join(config, "plugin-secrets.json"), join(config, "config.json.123.tmp"),
    join(config, "scope-secrets", "a", "plugin-secrets.json"), join(config, "projects", "p-1", "vault", "values.json"), join(root, "claude", ".credentials.json")]) {
    const read = text(await readTool.handler({ path }, ctx));
    assert.match(read, /percorso protetto/, path); assert.ok(!read.includes(KEY));
    assert.match(text(await writeTool.handler({ path, content: "x" }, ctx)), /percorso protetto/, path);
  }
  assert.equal(existsSync(join(config, "openrouter.json")), false);
  assert.ok(readFileSync(join(config, "mcp-credentials.json"), "utf8").includes(KEY));
});

test("config.json si legge con le chiavi mascherate e non si modifica", async t => {
  const { config, ctx } = fixture(t), path = join(config, "config.json"), before = readFileSync(path, "utf8");
  const shown = text(await readTool.handler({ path }, ctx));
  assert.match(shown, /demo\/uno/); assert.match(shown, /https:\/\/example\.test/); assert.ok(!shown.includes(KEY));
  assert.match(text(await readTool.handler({ path, structured: true, as: "bytes" }, ctx)), /non consentita/);
  assert.match(text(await editTool.handler({ path, old_string: "demo/uno", new_string: "demo/due" }, ctx)), /percorso protetto/);
  assert.match(text(await writeTool.handler({ path, content: "{}" }, ctx)), /percorso protetto/);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.ok(!maskTalosSettings("{ rotto " + KEY).includes(KEY));
});

test("collegamenti simbolici, anche verso file che non esistono ancora, e collegamenti fisici non aggirano il blocco", async t => {
  const { cwd, config, ctx } = fixture(t);
  symlinkSync(join(config, "mcp-credentials.json"), join(cwd, "a.json"));
  symlinkSync(join(config, "openrouter.json"), join(cwd, "b.json"));
  symlinkSync(join(config, "config.json"), join(cwd, "c.json"));
  linkSync(join(config, "mcp-credentials.json"), join(cwd, "d.json"));
  for (const path of ["a.json", "c.json", "d.json"]) {
    const read = text(await readTool.handler({ path }, ctx));
    assert.match(read, /percorso protetto/, path); assert.ok(!read.includes(KEY));
  }
  assert.match(text(await writeTool.handler({ path: "b.json", content: "x" }, ctx)), /percorso protetto/);
  assert.equal(existsSync(join(config, "openrouter.json")), false);
});

test("ricerca e spostamenti di cartelle non espongono le credenziali; memoria e altre impostazioni restano libere", async t => {
  const { config, ctx } = fixture(t);
  const found = text(await grepTool.handler({ pattern: "valore|nota", path: config }, ctx));
  assert.ok(!found.includes(KEY));
  await assert.rejects(async () => modFileChange.handler({ action: "copy", path: config, to: "copia" }, ctx), /percorso protetto/);
  await assert.rejects(async () => modFileChange.handler({ action: "remove", path: join(config, "projects") }, ctx), /percorso protetto/);
  const memory = join(config, "projects", "p-1", "memory", "nota.md");
  assert.match(text(await readTool.handler({ path: memory }, ctx)), /nota normale/);
  assert.doesNotMatch(text(await writeTool.handler({ path: join(config, "rules", "mie.md"), content: "regola" }, ctx)), /percorso protetto/);
  assert.equal(readFileSync(join(config, "rules", "mie.md"), "utf8"), "regola");
});

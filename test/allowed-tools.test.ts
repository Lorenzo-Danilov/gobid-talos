import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap, createToolRegistry } from "../src/core/bootstrap.js";
import { CliArgumentError, parseCliArgs } from "../src/core/cli-args.js";
import { unknownAllowedTools } from "../src/core/allowed-tools.js";
import type { Tool } from "../src/core/types.js";

const tool = (name: string): Tool => ({ name, description: name, schema: { type: "object", properties: {} }, handler: async () => "ok" });

test("--tools lascia solo gli strumenti scelti, tutti visibili al modello", () => {
  const tools = createToolRegistry({ TALOS_TOOLS: "read_file, grep" });
  assert.deepEqual([...tools.names()].sort(), ["grep", "read_file"]);
  assert.deepEqual(tools.defs().map(item => item.name).sort(), ["grep", "read_file"]);
  assert.equal(tools.compact, false);
});

test("anche gli strumenti registrati dopo e quelli dei sub agent rispettano la scelta", () => {
  const tools = createToolRegistry({ TALOS_TOOLS: "read_file,mcp__docs__*" });
  tools.register(tool("mcp__docs__cerca"), true); tools.register(tool("mcp__altro__cerca"), true); tools.register(tool("plugin_tool"));
  assert.deepEqual([...tools.names()].sort(), ["mcp__docs__cerca", "read_file"]);
  assert.ok(tools.defs().some(item => item.name === "mcp__docs__cerca"));
  const worker = tools.scoped({});
  worker.register(tool("bash")); worker.register(tool("mcp__docs__leggi"), true);
  assert.equal(worker.get("bash"), undefined);
  assert.ok(worker.defs().some(item => item.name === "mcp__docs__leggi"));
});

test("l'esclusione vince e il profilo compatto resta se i suoi strumenti sono concessi", () => {
  assert.deepEqual(createToolRegistry({ TALOS_TOOLS: "read_file,bash", TALOS_EXCLUDE_TOOLS: "bash" }).names(), ["read_file"]);
  const compact = createToolRegistry({ TALOS_TOOLS: "resolve,execute,read_file" });
  assert.equal(compact.compact, true);
  assert.deepEqual([...compact.names()].sort(), ["execute", "read_file", "resolve"]);
  assert.throws(() => createToolRegistry({ TALOS_TOOLS: "read_file", TALOS_TOOL_PROFILE: "compact" }), /requires/);
});

test("Talos parte anche senza strumenti e segnala i nomi sbagliati", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-tools-"));
  const harness = await bootstrap({ cwd, env: { HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_TOOLS: "none" } });
  try { assert.deepEqual(harness.tools.names(), []); } finally { await harness.dispose(); }
  assert.deepEqual(unknownAllowedTools({ TALOS_TOOLS: "read_file,bahs,mcp__x__y" }, ["read_file"]), ["bahs"]);
});

test("la riga di comando accetta --tools più volte, vuoto e con un valore mancante si ferma", () => {
  assert.deepEqual(parseCliArgs(["--tools", "read_file,grep", "--tools", "bash"]).tools, ["read_file", "grep", "bash"]);
  assert.deepEqual(parseCliArgs(["--tools", ""]).tools, []);
  assert.equal(parseCliArgs([]).tools, undefined);
  assert.throws(() => parseCliArgs(["--tools"]), CliArgumentError);
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completionSpec } from "../src/core/completion-spec.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { _resetModelsDevCache } from "../src/providers/models-dev.js";
import { runModelsCommand } from "../src/tui/cli-model-list.js";
import { cliTable } from "../src/tui/cli-table.js";
import { terminalWidth } from "../src/tui/terminal-text.js";

function fixture(t: TestContext, extra: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), "talos-model-list-")), original = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("no network"); }) as unknown as typeof fetch;
  _resetModelsDevCache();
  t.after(() => { globalThis.fetch = original; _resetModelsDevCache(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, "cache"));
  writeFileSync(join(root, "cache/models.dev.json"), JSON.stringify({ fetchedAt: Date.now(), data: { acme: { id: "acme", name: "Acme", models: { big: { id: "big", name: "Big One", limit: { context: 1000000, output: 100 }, cost: { input: 2, output: 8 } } } } } }));
  const env = { HOME: root, TALOS_CONFIG_DIR: root, ...extra } as NodeJS.ProcessEnv, out: string[] = [], warnings: string[] = [];
  const registry = () => { const providers = new ProviderRegistry(); providers.register(new OpenAICompatProvider("acme", "Acme", "http://127.0.0.1:9", "k", ["big", "small"])); return providers; };
  const run = (...argv: string[]) => runModelsCommand(argv, { env, cwd: root, columns: 60, tr: (_it, en) => en, write: text => { out.push(text); }, warn: text => { warnings.push(text); } }, registry);
  return { root, run, out, warnings };
}

test("talos models lists the usable models and filters them by id or name", async t => {
  const { run, out } = fixture(t);
  assert.equal(await run("--json"), 0);
  assert.deepEqual(JSON.parse(out[0]!), [{ model: "acme/big", name: "Big One", context: 1000000, inputPrice: 2, outputPrice: 8 },
    { model: "acme/small", name: null, context: null, inputPrice: null, outputPrice: null }]);
  assert.equal(await run("big", "one"), 0);
  assert.deepEqual(out[1]!.split("\n").map(line => line.split(/\s+/)), [["Model", "Window", "Input", "Output"], ["acme/big", "1M", "$2", "$8"]]);
  assert.equal(await run("missing"), 1);
  await assert.rejects(run("--wrong"), /--wrong/);
});

test("talos models leaves out the models company rules exclude", async t => {
  const { root, run, out } = fixture(t, { TALOS_MANAGED_PERMISSIONS: join(tmpdir(), `managed-models-${process.pid}.json`) });
  const managed = join(tmpdir(), `managed-models-${process.pid}.json`);
  writeFileSync(managed, JSON.stringify({ allowedModels: ["acme/small"] }));
  t.after(() => rmSync(managed, { force: true }));
  assert.ok(root);
  await run("--json");
  assert.deepEqual(JSON.parse(out[0]!).map((item: { model: string }) => item.model), ["acme/small"]);
});

test("tables fit narrow terminals and the command is completed with Tab", () => {
  const lines = cliTable([["Model", "Price"], ["provider/" + "long".repeat(20), "$1"], ["\x1b[31mred", "$22"]], 40);
  assert.ok(lines.every(line => terminalWidth(line) <= 40)); assert.doesNotMatch(lines.join(""), /\x1b/);
  assert.ok(completionSpec().steps.find(step => step.path === "")!.words.some(([name]) => name === "models"));
});

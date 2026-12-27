import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseIntegrationMap } from "../src/integrations/definition.js";
import { runUsage } from "../src/integrations/runs.js";
import { IntegrationStore } from "../src/integrations/store.js";
import { RpcIntegrations } from "../src/rpc/integrations.js";

const contract = JSON.parse(readFileSync(new URL("./compatibility-fixtures/integration-contract-2026-12-27.json", import.meta.url), "utf8"));

function fixture(t: TestContext, flow?: string) {
  const root = mkdtempSync(join(tmpdir(), "talos-integrations-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), ...(flow ? { TALOS_AUTOMATION_FLOW: flow } : {}) };
  return { root, store: new IntegrationStore(env) };
}

test("the wire format of an integration stays compatible with the applications already connected", t => {
  const { store } = fixture(t, "schede-beni"), rpc = new RpcIntegrations(store, { sessionId: () => "s", usage: () => ({ requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }) });
  const { updatedAt, automationFlow, ...saved } = rpc.handle(contract.register).integration!;
  assert.deepEqual(saved, contract.saved);
  assert.equal(automationFlow, "schede-beni");
  assert.ok(updatedAt > 0);
  const run = rpc.handle({ action: "run_start", integration: "schede-beni" }).run!;
  assert.deepEqual(Object.keys(run).sort(), contract.runKeys);
  const step = rpc.handle({ action: "step", integration: "schede-beni", run: run.id, node: "leggi", state: "running" }).step!;
  const ended = rpc.handle({ action: "step", integration: "schede-beni", run: run.id, node: "leggi", state: "completed", step: step.id }).step!;
  assert.equal(ended.id, step.id);
  assert.deepEqual(Object.keys(ended).sort(), contract.stepKeys);
  assert.equal(rpc.handle({ action: "run_end", integration: "schede-beni", run: run.id, state: "completed" }).run!.state, "completed");
  assert.deepEqual(store.read("schede-beni").nodes, contract.saved.nodes);
});

test("a map with unsafe or inconsistent content is refused", () => {
  const base = { id: "prova", name: "Prova", nodes: [{ id: "a" }], edges: [] };
  assert.equal(parseIntegrationMap(base).kind, "flow");
  for (const wrong of [{ id: "../fuori" }, { id: "Prova" }, { name: "due\nrighe" }, { name: "colore \x1b[31m" }, { kind: "altro" }, { schema: 2 }, { nodes: [{ id: "a" }, { id: "a" }] },
    { edges: [{ from: "a", to: "manca" }] }, { url: "javascript:alert(1)" }, { url: "https://utente:chiave@example.com" }, { nodes: Array.from({ length: 501 }, (_, index) => ({ id: String(index) })) }])
    assert.throws(() => parseIntegrationMap({ ...base, ...wrong }), undefined, JSON.stringify(wrong).slice(0, 80));
});

test("runs keep steps, totals and errors, and refuse unknown or closed targets", t => {
  const { store, root } = fixture(t);
  store.register({ id: "prova", name: "Prova", nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }] });
  const run = store.startRun("prova"), usage = { requests: 1, inputTokens: 10, outputTokens: 5, costUsd: 0.5 };
  for (const node of ["a", "b", "a"]) store.step("prova", run.id, { node, state: "completed", usage });
  store.step("prova", run.id, { node: "b", state: "failed", error: "riga uno\nriga due" });
  assert.throws(() => store.step("prova", run.id, { node: "c", state: "running" }), /sconosciuto/);
  assert.throws(() => store.step("prova", "../../map", { node: "a", state: "running" }), /non valido/);
  assert.throws(() => store.startRun("prova", run.id), /gia' presente/);
  const saved = store.endRun("prova", run.id, "failed");
  assert.deepEqual(runUsage(saved), { requests: 3, inputTokens: 30, outputTokens: 15, costUsd: 1.5 });
  assert.equal(saved.steps[3]!.error, "riga uno riga due");
  assert.throws(() => store.step("prova", run.id, { node: "a", state: "running" }), /chiusa/);
  if (process.platform !== "win32") assert.equal(statSync(join(root, "config/integrations/prova/map.json")).mode & 0o077, 0);
  store.remove("prova");
  assert.deepEqual(store.catalog(), { integrations: [], broken: [] });
});

test("a run left open by a program that no longer exists is shown as interrupted", t => {
  const { store, root } = fixture(t);
  store.register({ id: "prova", name: "Prova" });
  const run = store.startRun("prova"), file = join(root, "config/integrations/prova/runs", run.id + ".json");
  assert.equal(store.run("prova", run.id).state, "running");
  writeFileSync(file, JSON.stringify({ ...run, pid: spawnSync(process.execPath, ["--version"]).pid }));
  assert.equal(store.run("prova", run.id).state, "interrupted");
});

test("a broken map does not hide the other integrations and old runs are cleaned", t => {
  const { store, root } = fixture(t);
  for (const id of ["buona", "rotta"]) store.register({ id, name: id });
  writeFileSync(join(root, "config/integrations/rotta/map.json"), "{");
  const catalog = store.catalog();
  assert.deepEqual(catalog.integrations.map(item => item.id), ["buona"]);
  assert.deepEqual(catalog.broken.map(item => item.id), ["rotta"]);
  for (let count = 0; count < 203; count++) store.endRun("buona", store.startRun("buona").id, "completed");
  assert.ok(readdirSync(join(root, "config/integrations/buona/runs")).filter(name => name.endsWith(".json")).length <= 201);
});

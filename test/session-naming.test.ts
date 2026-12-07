import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nameSession } from "../src/core/session-naming.js";
import { Session } from "../src/core/session.js";
import { buildConfig } from "../src/core/config.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { readSessionUsage } from "../src/core/session-usage.js";
import type { Provider, AgentEvent } from "../src/core/types.js";

function setup(provider: Provider) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-naming-"));
  const config = { ...buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1" } }), model: "selected-model", effort: "medium" as const };
  const session = Session.create(config.sessionDir, "naming-test");
  return { config, session, provider, tools: new ToolRegistry(), confirm: async () => false };
}

test("title uses the selected model, bounded prompt, no tools, and persists usage without adding messages", async () => {
  let calls = 0;
  const deps = setup({ id: "fake", models: [], complete: async req => {
    calls++;
    assert.equal(req.model, "selected-model");
    assert.equal(req.effort, "medium");
    assert.equal(req.messages.length, 1);
    assert.deepEqual(req.tools, []);
    assert.equal(req.maxTokens, 1024);
    return { text: "Correzione icone Git", toolCalls: [], stopReason: "end", usage: { inputTokens: 20, outputTokens: 5 } };
  } });
  const events: AgentEvent[] = [];
  await nameSession(deps, "Puoi correggere le icone nella cronologia Git?", event => events.push(event), new AbortController().signal);
  assert.equal(Session.load(deps.config.sessionDir, deps.session.id).name, "Correzione icone Git");
  assert.equal(deps.session.history().length, 0);
  assert.equal(readSessionUsage(deps.config.sessionDir, deps.session.id).records.length, 1);
  assert.deepEqual(events.filter(e => e.type === "session_naming").map(e => e.phase), ["start", "end"]);
  await nameSession(deps, "Second prompt", () => {}, new AbortController().signal);
  assert.equal(calls, 1);
  deps.session.setName("Previous manual name");
  await nameSession(deps, "Rename explicitly", () => {}, new AbortController().signal, true);
  assert.equal(calls, 2);
  assert.equal(deps.session.name, "Correzione icone Git");
});

test("manual title wins over a late model response", async () => {
  let release!: (value: Awaited<ReturnType<Provider["complete"]>>) => void;
  const deps = setup({ id: "fake", models: [], complete: () => new Promise(resolve => { release = resolve; }) });
  const pending = nameSession(deps, "Original prompt", () => {}, new AbortController().signal);
  deps.session.setName("My chosen title");
  release({ text: "Generated title", toolCalls: [], stopReason: "end" });
  await pending;
  assert.equal(deps.session.name, "My chosen title");
});

test("aborting naming clears its state even when the provider ignores cancellation", async () => {
  const deps = setup({ id: "fake", models: [], complete: () => new Promise(() => {}) });
  const controller = new AbortController();
  const events: AgentEvent[] = [];
  const pending = nameSession(deps, "Keep this fallback", e => events.push(e), controller.signal);
  controller.abort();
  await pending;
  assert.equal(deps.session.name, "Keep this fallback");
  assert.equal(events.at(-1)?.type, "session_naming");
  assert.equal((events.at(-1) as { phase: string }).phase, "end");
});

test("quota waiting aborts naming immediately and keeps the fallback", async () => {
  let aborted = false;
  const deps = setup({ id: "fake", models: [], complete: req => {
    req.signal.addEventListener("abort", () => { aborted = true; }, { once: true });
    req.onActivity?.("Limite sessione di 5 ore raggiunto · reset alle 19:10");
    return new Promise(() => {});
  } });
  const events: AgentEvent[] = [];
  await nameSession(deps, "Keep fallback", event => events.push(event), new AbortController().signal);
  assert.equal(aborted, true);
  assert.equal(deps.session.name, "Keep fallback");
  assert.equal((events.at(-1) as { phase: string }).phase, "end");
});

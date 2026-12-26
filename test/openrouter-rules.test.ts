import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRouterRules } from "../src/providers/openrouter-rules.js";
import { defaultRegistry } from "../src/providers/registry.js";
import type { CompletionRequest } from "../src/core/types.js";

function setup(t: { after(run: () => void): void }, openrouter?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "openrouter-rules-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const save = (value: unknown) => writeFileSync(join(root, "config.json"), JSON.stringify({ openrouter: value }));
  if (openrouter !== undefined) save(openrouter);
  return { root, save, env: { TALOS_CONFIG_DIR: root } as NodeJS.ProcessEnv };
}

test("the saved rules become the fields OpenRouter documents", t => {
  const { env } = setup(t, { order: ["anthropic", " "], only: ["a"], ignore: ["b"], sort: "price", maxPrice: { input: 3, output: 15 }, allowFallbacks: false,
    requireParameters: true, dataCollection: "deny", zeroDataRetention: true });
  assert.deepEqual(openRouterRules(env), { order: ["anthropic"], only: ["a"], ignore: ["b"], sort: "price", max_price: { prompt: 3, completion: 15 }, allow_fallbacks: false,
    require_parameters: true, data_collection: "deny", zdr: true });
});

test("no rule sends nothing, a change is seen at once and a wrong privacy value stays strict", t => {
  const { env, save } = setup(t);
  assert.equal(openRouterRules(env), undefined);
  save({ sort: "boh", maxPrice: { input: -1 } }); assert.equal(openRouterRules(env), undefined);
  save({ dataCollection: "negato", zeroDataRetention: "si" }); assert.deepEqual(openRouterRules(env), { data_collection: "deny", zdr: true });
  assert.equal(openRouterRules({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), undefined);
});

test("the variable picks one provider and keeps the privacy rules", t => {
  const { env } = setup(t, { order: ["x", "y"], zeroDataRetention: true });
  assert.deepEqual(openRouterRules({ ...env, TALOS_OPENROUTER_PROVIDER: "solo" }), { order: ["solo"], allow_fallbacks: false, zdr: true });
});

test("the rules reach OpenRouter only, and the project folder cannot change them", async t => {
  const { env, root } = setup(t, { dataCollection: "deny" });
  const project = join(root, "progetto", ".talos"); mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "config.json"), JSON.stringify({ openrouter: { dataCollection: "allow" } }));
  const original = globalThis.fetch, cwd = process.cwd(), bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body)));
    return new Response("data: [DONE]\n\n"); }) as unknown as typeof fetch;
  try {
    process.chdir(join(root, "progetto"));
    const registry = defaultRegistry({ ...env, OPENROUTER_API_KEY: "k", MISTRAL_API_KEY: "k" }, { detectOAuth: false });
    for (const id of ["openrouter", "mistral"]) await registry.get(id)!.complete({ model: "m", system: "", messages: [], tools: [], maxTokens: 10,
      signal: new AbortController().signal } as unknown as CompletionRequest);
  } finally { process.chdir(cwd); globalThis.fetch = original; }
  assert.deepEqual(bodies.map(body => body["provider"]), [{ data_collection: "deny" }, undefined]);
});

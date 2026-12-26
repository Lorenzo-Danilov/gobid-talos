import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandKey, keyCommand } from "../src/providers/key-command.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { saveCredential } from "../src/core/credentials.js";
import { providerRows } from "../src/tui/provider-menu.js";
import type { CompletionRequest } from "../src/core/types.js";

type After = { after(run: () => void): void };
const CALM = { TALOS_PROVIDER_MAX_RETRIES: "0" };

function setup(t: After, script: string, provider = "groq", more: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), "key-command-")), program = join(root, "chiave.cjs"), calls = join(root, "chiamate");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(calls, ""); writeFileSync(program, `require("fs").appendFileSync(${JSON.stringify(calls)}, "x");\nconst volta = require("fs").readFileSync(${JSON.stringify(calls)}, "utf8").length;\n${script}`);
  writeFileSync(join(root, "config.json"), JSON.stringify({ ...more, apiKeyCommands: { [provider]: { command: [process.execPath, program] } } }));
  return { root, env: { ...CALM, PATH: process.env["PATH"], TALOS_CONFIG_DIR: root } as NodeJS.ProcessEnv, calls: () => readFileSync(calls, "utf8").length };
}

function network(t: After, answer: (key: string | null) => Response) {
  const original = globalThis.fetch, keys: (string | null)[] = [];
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => { const headers = new Headers(init.headers), key = headers.get("authorization") ?? headers.get("x-api-key"); keys.push(key); return answer(key); }) as unknown as typeof fetch;
  return keys;
}
const ask = (env: NodeJS.ProcessEnv, model: string) => { const found = defaultRegistry(env, { detectOAuth: false }).resolve(model)!;
  return found.provider.complete({ model: found.modelId, system: "", messages: [], tools: [], maxTokens: 10, signal: new AbortController().signal } as unknown as CompletionRequest); };
const OK = () => new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');

test("the first printed line is the key, asked once and kept in memory", async t => {
  const { root, env, calls } = setup(t, 'console.log("\\nchiave-finta-1\\nutente: x")'), keys = network(t, OK);
  const before = JSON.stringify(env);
  assert.equal(calls(), 0);
  assert.equal((await ask(env, "groq/m")).text, "ok"); await ask(env, "groq/m");
  assert.deepEqual([keys, calls()], [["Bearer chiave-finta-1", "Bearer chiave-finta-1"], 1]);
  assert.equal(JSON.stringify(env), before); assert.doesNotMatch(readFileSync(join(root, "config.json"), "utf8"), /chiave-finta/);
  const row = providerRows(env, defaultRegistry(env, { detectOAuth: false }), "groq/m").find(item => item.id === "groq")!;
  assert.deepEqual([row.configured, row.source], [true, "saved"]);
});

test("a refused key is asked again once and never appears in the error", async t => {
  const { env, calls } = setup(t, 'console.log("chiave-finta-" + volta)'), keys = network(t, key => key === "Bearer chiave-finta-2" ? OK() : new Response("bad key " + key, { status: 401 }));
  assert.equal((await ask(env, "groq/m")).text, "ok");
  assert.deepEqual([keys, calls()], [["Bearer chiave-finta-1", "Bearer chiave-finta-2"], 2]);
  const always = setup(t, 'console.log("chiave-fissa")'), refused = network(t, key => new Response("bad key " + key, { status: 401 }));
  const turn = await ask(always.env, "groq/m");
  assert.equal(turn.stopReason, "error"); assert.doesNotMatch(turn.text, /chiave-fissa/); assert.equal(refused.length, 1);
});

test("a failing command says which program failed and nothing it printed", async t => {
  const { env } = setup(t, 'console.log("mezza-chiave"); console.error("dettaglio-segreto"); process.exit(7)'), keys = network(t, OK);
  const turn = await ask(env, "groq/m");
  assert.equal(turn.stopReason, "error"); assert.match(turn.text, /codice 7/); assert.doesNotMatch(turn.text, /mezza-chiave|dettaglio-segreto|chiave\.cjs/); assert.equal(keys.length, 0);
  const wrong = await ask(setup(t, 'console.log("due parole")').env, "groq/m");
  assert.match(wrong.text, /non ha stampato una chiave valida/); assert.doesNotMatch(wrong.text, /due parole/);
});

test("the command wins over a saved key, works for Anthropic and survives saving another key", async t => {
  const { env } = setup(t, 'console.log("dal-comando")', "anthropic"), keys = network(t, () => new Response("no", { status: 400 }));
  assert.equal(saveCredential(env, "groq", { apiKey: "altra" }), true);
  await ask({ ...env, ANTHROPIC_API_KEY: "salvata" }, "anthropic/claude-opus-5-5");
  assert.equal(keys[0], "dal-comando");
});

test("only the personal settings can name a command", t => {
  const root = mkdtempSync(join(tmpdir(), "key-command-project-")), cwd = process.cwd(); t.after(() => { process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });
  const project = join(root, "progetto"), config = join(root, "conf"); mkdirSync(join(project, ".talos"), { recursive: true }); mkdirSync(config);
  const own = JSON.stringify({ apiKeyCommands: { groq: { command: ["id"] } } });
  for (const file of [".talos/config.json", "talos.json", ".talos.json"]) writeFileSync(join(project, file), own);
  process.chdir(project);
  assert.equal(keyCommand({ TALOS_CONFIG_DIR: config }, "groq"), undefined);
  assert.equal(defaultRegistry({ TALOS_CONFIG_DIR: config }, { detectOAuth: false }).get("groq"), undefined);
  writeFileSync(join(config, "config.json"), own);
  assert.deepEqual(keyCommand({ TALOS_CONFIG_DIR: config }, "groq"), { program: "id", args: [], ttlMs: 3_600_000 });
  assert.equal(keyCommand({ TALOS_CONFIG_DIR: config, TALOS_NO_GLOBAL_CONFIG: "1" }, "groq"), undefined);
  for (const command of ["id", [], ["./chiave"], ["bin/chiave"], [1]]) {
    writeFileSync(join(config, "config.json"), JSON.stringify({ apiKeyCommands: { groq: { command, ttlMinutes: 5 } }, giro: JSON.stringify(command) + Math.random() }));
    assert.equal(keyCommand({ TALOS_CONFIG_DIR: config }, "groq"), undefined, JSON.stringify(command));
  }
});

test("the key expires, requests in parallel share one command and it does not see the saved keys", async () => {
  let now = 0, runs = 0, seen: NodeJS.ProcessEnv = {};
  const source = new CommandKey("groq", { program: "x", args: [], ttlMs: 1000 }, { TALOS_OPENAI_API_KEY: "k", TALOS_X_API_KEYS: "k", OP_SERVICE_ACCOUNT_TOKEN: "op" },
    async (_program, _args, env) => { runs++; seen = env; return "k" + runs; }, () => now);
  assert.deepEqual(await Promise.all([source.get(), source.get()]), ["k1", "k1"]);
  now = 999; assert.equal(await source.get(), "k1"); now = 1000; assert.equal(source.known, undefined); assert.equal(await source.get(), "k2");
  assert.equal(await source.get("k1"), "k2"); assert.equal(await source.get("k2"), "k3");
  assert.deepEqual(seen, { OP_SERVICE_ACCOUNT_TOKEN: "op" });
});

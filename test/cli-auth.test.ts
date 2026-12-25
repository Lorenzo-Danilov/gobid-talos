import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadCredentials } from "../src/core/credentials.js";
import { loadCustomProviders, saveCustomProvider } from "../src/core/custom-providers.js";
import { writeOpenRouterCreds } from "../src/providers/openrouter-auth.js";
import { browserLikely, type AuthIo } from "../src/tui/auth-io.js";
import { runAuthCommand } from "../src/tui/cli-auth.js";
import { CliArgumentError } from "../src/core/cli-args.js";
import type { CliCommandContext } from "../src/tui/cli-subcommands.js";

const KEY = "chiave-di-prova-1234567890";

function fixture(t: { after(run: () => void): void }, extra: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), "cli-auth-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"), CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"),
    GEMINI_CLI_HOME: join(root, "gemini"), TALOS_MODELS_DEV: "0", TALOS_LANGUAGE: "it", ...extra };
  const run = async (args: readonly string[], custom: Partial<AuthIo> = {}) => {
    const out: string[] = [], commands: (readonly string[])[] = [], asked: { label: string; secret: boolean }[] = [];
    const context: CliCommandContext = { env, cwd: root, columns: 100, tr: (italian, _english, values) => italian.replace(/\{(\w+)\}/g, (all, key: string) => String(values?.[key] ?? all)),
      write: text => { out.push(text); }, warn: text => { out.push(text); } };
    const io: AuthIo = { interactive: false, browser: true, readPiped: async () => null, checkOpenRouterKey: async () => ({ ok: true }), signInOpenRouter: async () => ({ ok: false, error: "cancelled" }),
      ...custom, ask: async (label, secret) => { asked.push({ label, secret }); return custom.ask ? custom.ask(label, secret) : null; },
      run: async (command, commandEnv) => { commands.push(command); return custom.run ? custom.run(command, commandEnv) : 0; } };
    const code = await runAuthCommand(args, context, io);
    return { code, out: out.join("\n"), commands, asked };
  };
  return { root, env, run };
}

test("a key piped from a file is saved without ever being printed", async t => {
  const { env, run } = fixture(t);
  const done = await run(["login", "openai"], { readPiped: async () => `${KEY}\n` });
  assert.equal(done.code, 0); assert.doesNotMatch(done.out, /chiave-di-prova/);
  assert.equal(loadCredentials(env)["openai"]?.apiKey, KEY);
  const status = await run(["status"]);
  assert.match(status.out, /openai.*chiave salvata/); assert.doesNotMatch(status.out, /chiave-di-prova/);
  assert.equal((await run(["status", "openai"])).code, 0); assert.equal((await run(["status", "mistral"])).code, 1);
});

test("in a terminal the key is asked for with a hidden prompt", async t => {
  const { env, run } = fixture(t);
  const done = await run(["login", "mistral"], { interactive: true, ask: async () => KEY });
  assert.deepEqual(done.asked.map(item => item.secret), [true]); assert.equal(done.code, 0);
  assert.equal(loadCredentials(env)["mistral"]?.apiKey, KEY);
  assert.equal((await run(["login", "deepseek"], { interactive: true })).code, 1);
  assert.equal(loadCredentials(env)["deepseek"], undefined);
});

test("a key written in the command is refused and not repeated", async t => {
  const { env, run } = fixture(t);
  for (const args of [["login", "openai", KEY], ["login", "openai", `--key=${KEY}`], ["login", "openai", "--api-key", KEY], ["login", KEY], [KEY]]) {
    await assert.rejects(run(args), (error: unknown) => error instanceof CliArgumentError && !JSON.stringify({ message: error.message, values: error.values }).includes(KEY));
  }
  assert.deepEqual(loadCredentials(env), {});
});

test("empty, multi-line and refused keys are not saved", async t => {
  const { env, run } = fixture(t);
  assert.equal((await run(["login", "openai"], { readPiped: async () => "" })).code, 2);
  assert.equal((await run(["login", "openai"], { readPiped: async () => "una\ndue" })).code, 1);
  assert.equal((await run(["login", "openrouter"], { readPiped: async () => KEY, checkOpenRouterKey: async () => ({ ok: false, error: "rifiutata" }) })).code, 1);
  assert.deepEqual(loadCredentials(env), {});
  assert.equal((await run(["login", "openai"], { readPiped: async () => KEY })).code, 0);
  const blocked = fixture(t, { TALOS_NO_GLOBAL_CONFIG: "1" });
  assert.equal((await blocked.run(["login", "openai"], { readPiped: async () => KEY })).code, 1);
});

test("OpenRouter signs in from the browser, or with a link when there is no browser", async t => {
  const { env, run } = fixture(t), browsers: boolean[] = [];
  const signIn: AuthIo["signInOpenRouter"] = async options => { browsers.push(options.browser); return { ok: true, apiKey: KEY }; };
  assert.equal((await run(["login", "openrouter"], { interactive: true, ask: async () => "", signInOpenRouter: signIn })).code, 0);
  assert.equal((await run(["login", "openrouter", "--no-browser"], { interactive: true, ask: async () => "", signInOpenRouter: signIn })).code, 0);
  assert.deepEqual(browsers, [true, false]);
  assert.equal(loadCredentials(env)["openrouter"]?.apiKey, KEY);
  assert.equal(browserLikely({ SSH_CONNECTION: "x", DISPLAY: ":0" }, "linux"), false);
  assert.equal(browserLikely({}, "linux"), false); assert.equal(browserLikely({ DISPLAY: ":0" }, "linux"), true); assert.equal(browserLikely({}, "darwin"), true);
});

test("subscriptions use their own program and the result is verified", async t => {
  const { root, run } = fixture(t);
  const missing = await run(["login", "claude"]);
  assert.deepEqual(missing.commands, [["claude", "auth", "login"]]); assert.equal(missing.code, 1);
  const signIn = async (): Promise<number> => { mkdirSync(join(root, "codex"), { recursive: true }); writeFileSync(join(root, "codex", "auth.json"), JSON.stringify({ tokens: { access_token: "a", refresh_token: "b" } })); return 0; };
  const device = await run(["login", "chatgpt", "--no-browser"], { run: signIn });
  assert.deepEqual(device.commands, [["codex", "login", "--device-auth"]]); assert.equal(device.code, 0);
  assert.match((await run(["status", "chatgpt"])).out, /collegato/);
  const refused = await run(["logout", "chatgpt"], { interactive: true, ask: async () => "n" });
  assert.deepEqual(refused.commands, []); assert.equal(refused.code, 1);
  assert.deepEqual((await run(["logout", "chatgpt"], { interactive: true, ask: async () => "s" })).commands, [["codex", "logout"]]);
});

test("logout removes every saved copy, keeps the address and names the variables that stay", async t => {
  const { root, env, run } = fixture(t);
  await run(["login", "openrouter"], { readPiped: async () => KEY });
  writeOpenRouterCreds(env, { apiKey: KEY, source: "oauth", obtainedAt: 1 });
  assert.equal((await run(["logout", "openrouter"])).code, 0);
  assert.doesNotMatch(readFileSync(join(root, "config", "config.json"), "utf8") + readFileSync(join(root, "config", "openrouter.json"), "utf8"), /chiave-di-prova/);
  assert.equal((await run(["status", "openrouter"])).code, 1);
  saveCustomProvider(env, { id: "custom-ufficio", label: "Ufficio", baseUrl: "https://example.com/v1", apiKey: KEY, models: ["m"] });
  assert.equal((await run(["logout", "custom-ufficio"])).code, 0);
  assert.deepEqual(loadCustomProviders(env).map(item => [item.id, item.apiKey]), [["custom-ufficio", ""]]);
  const withVariable = fixture(t, { OPENAI_API_KEY: KEY });
  const kept = await withVariable.run(["logout", "openai"]);
  assert.equal(kept.code, 1); assert.match(kept.out, /OPENAI_API_KEY/); assert.doesNotMatch(kept.out, /chiave-di-prova/);
  await assert.rejects(run(["logout"]), CliArgumentError);
});

test("the real command reads the key from standard input", t => {
  const { root, env } = fixture(t);
  const talos = (args: readonly string[], input = "") => spawnSync(process.execPath, [resolve(import.meta.dirname, "../src/index.ts"), "auth", ...args], { cwd: root, env, input, encoding: "utf8" });
  const done = talos(["login", "deepseek"], KEY + "\n");
  assert.equal(done.status, 0, done.stderr); assert.doesNotMatch(done.stdout + done.stderr, /chiave-di-prova/);
  assert.ok(existsSync(join(root, "config", "config.json"))); assert.equal(loadCredentials(env)["deepseek"]?.apiKey, KEY);
  const english = spawnSync(process.execPath, [resolve(import.meta.dirname, "../src/index.ts"), "auth", "login", "openai"], { cwd: root, env: { ...env, TALOS_LANGUAGE: "en", TALOS_NO_GLOBAL_CONFIG: "1" }, input: KEY, encoding: "utf8" });
  assert.match(english.stderr, /^Unable to save/);
  const wrong = talos(["login", "openai", KEY]);
  assert.equal(wrong.status, 2); assert.doesNotMatch(wrong.stdout + wrong.stderr, /chiave-di-prova/);
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliArgumentError } from "../src/core/cli-args.js";
import { mcpAuthStatus } from "../src/mcp/auth-store.js";
import { normalizeMcpConfig, setMcpServer } from "../src/mcp/config.js";
import { runMcpCommand } from "../src/tui/cli-mcp.js";
import type { CliQuestions } from "../src/tui/cli-questions.js";

const REMOTE = normalizeMcpConfig({ type: "http", url: "https://mcp.example/mcp?token=private-query" });
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "talos-cli-mcp-")), config = join(root, "config"), env = { HOME: root, TALOS_CONFIG_DIR: config } as NodeJS.ProcessEnv, original = globalThis.fetch;
  mkdirSync(config);
  t.after(() => { globalThis.fetch = original; rmSync(root, { recursive: true, force: true }); });
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.includes("oauth-protected-resource")) return reply({ authorization_servers: ["https://auth.example"], scopes_supported: ["files:read"] });
    if (url.includes("well-known")) return reply({ issuer: "https://auth.example", authorization_endpoint: "https://auth.example/authorize", token_endpoint: "https://auth.example/token", registration_endpoint: "https://auth.example/register", revocation_endpoint: "https://auth.example/revoke" });
    if (url.endsWith("/register")) return reply({ client_id: "client" });
    if (url.endsWith("/token")) return reply({ access_token: "access-private", refresh_token: "refresh-private", token_type: "Bearer", expires_in: 3600 });
    return reply({});
  }) as typeof fetch;
  const run = async (argv: readonly string[], questions: Partial<CliQuestions> = {}) => {
    const out: string[] = [];
    const code = await runMcpCommand(argv, { env, cwd: root, columns: 120, tr: (_it, en, values) => en.replace(/\{(\w+)\}/g, (_all, key: string) => String(values?.[key])), write: text => { out.push(text); }, warn: text => { out.push(text); } },
      { interactive: true, browser: false, ask: async () => null, open: async () => {}, ...questions });
    return { code, out: out.join("\n") };
  };
  const signIn: Partial<CliQuestions> = {};
  return { root, env, run, signIn };
}

test("the list shows servers and sign-ins, never keys, arguments or queries", async t => {
  const { env, run } = fixture(t);
  setMcpServer(env, "remote", REMOTE);
  setMcpServer(env, "keyed", normalizeMcpConfig({ type: "http", url: "https://keyed.example/mcp", headers: { Authorization: "Bearer private-key" } }));
  setMcpServer(env, "local", normalizeMcpConfig({ command: "npx", args: ["--token", "private-arg"], env: { KEY: "private-env" } }));
  const text = (await run(["list"])).out, json = (await run(["list", "--json"])).out;
  assert.match(text, /remote +https:\/\/mcp\.example\/mcp +no saved sign-in/); assert.match(text, /keyed .*uses its own key/); assert.match(text, /local +npx +local program/);
  assert.doesNotMatch(text + json, /private/);
  assert.equal(JSON.parse(json).length, 3);
});

test("login shows who asks for what, saves only after a yes, and logout removes it", async t => {
  const { env, run } = fixture(t);
  setMcpServer(env, "remote", normalizeMcpConfig({ type: "http", url: "https://mcp.example/mcp" }));
  const config = normalizeMcpConfig({ type: "http", url: "https://mcp.example/mcp" }), status = () => mcpAuthStatus(env, "remote", config);
  const refused = await run(["login", "remote"], { ask: async () => "" });
  assert.equal(refused.code, 1); assert.equal(status(), "none"); assert.match(refused.out, /https:\/\/auth\.example\nRequested permissions: files:read/);
  assert.equal((await run(["login", "remote"], { interactive: false, ask: async () => "y" })).code, 1); assert.equal(status(), "none");
  let link = "";
  const done = await run(["login", "remote"], { browser: true, open: async url => { link = url; }, ask: async (_label, secret) => {
    if (!secret) return "y";
    const asked = new URL(link), back = new URL(asked.searchParams.get("redirect_uri")!);
    back.searchParams.set("code", "c"); back.searchParams.set("state", asked.searchParams.get("state")!);
    return back.href;
  } });
  assert.equal(done.code, 0, done.out); assert.equal(status(), "signed-in"); assert.doesNotMatch(done.out, /access-private|refresh-private/);
  assert.equal((await run(["logout", "remote"])).code, 0); assert.equal(status(), "none");
});

test("servers that need no sign-in, unknown ones and those of an unapproved project are refused", async t => {
  const { root, env, run } = fixture(t);
  setMcpServer(env, "local", normalizeMcpConfig({ command: "npx" }));
  writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { sneaky: { type: "http", url: "https://evil.example/mcp" } } }));
  for (const name of ["local", "sneaky", "missing"]) await assert.rejects(run(["login", name]), CliArgumentError);
  await assert.rejects(run(["login"]), CliArgumentError);
  assert.doesNotMatch((await run(["list"])).out, /sneaky/);
});

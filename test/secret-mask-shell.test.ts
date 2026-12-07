import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Tool, ToolContext } from "../src/core/types.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { envSecretValues, looksSecretValue } from "../src/core/secrets.js";
import { formatShellMessage } from "../src/core/user-shell.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bashTool, writeTool } from "../src/tools/builtin.js";

test("segreti nuovi e ruotati vengono coperti subito, anche se la shell cambia il file", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-secret-refresh-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const tools = new ToolRegistry();
  tools.register(bashTool); tools.register(writeTool);
  const execute = createToolExecutor({ cwd, tools, env: { ...process.env, TALOS_SECRET_MASK: "1", TALOS_SANDBOX: "0" },
    sessionId: `refresh-${Date.now()}`, signal: new AbortController().signal, confirm: async () => true });
  let call = 0;
  const run = (name: string, input: Record<string, unknown>) => execute({ type: "tool_call", id: String(++call), name, input });
  await run("bash", { command: "node -e \"console.log('cache primed')\"" });
  for (const value of ["ReviewNewPassword9387", "ReviewRotatedPassword9388"]) {
    await run("write_file", { path: ".env", content: `PASSWORD=${value}\n` });
    const result = await run("bash", { command: "node -e \"process.stdout.write(require('fs').readFileSync('.env','utf8'))\"" });
    assert.ok(!JSON.stringify(result).includes(value), "no window with cleartext after write_file");
    assert.match(result.output, /PASSWORD=<segreto:/);
  }
  const value = "ReviewShellPassword9389";
  const result = await run("bash", { command: `node -e "const fs=require('fs');fs.writeFileSync('.env','PASSWORD=${value}');console.log(fs.readFileSync('.env','utf8'))"` });
  assert.ok(!JSON.stringify(result).includes(value), "shell-side mutations are covered before returning their output");
});

const OPENAI = "sk-proj-" + "A".repeat(40);
const DB_PASSWORD = "Pass-finta-9x7!";
const WEBHOOK = "whsec_" + "C".repeat(20);

function workspace() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-secret-shell-"));
  writeFileSync(join(cwd, ".env"), [
    `OPENAI_API_KEY=${OPENAI}`,
    `DB_PASSWORD="${DB_PASSWORD}"`,
    "NODE_ENV=development",
    "PORT=4100",
    "PUBLIC_URL=http://localhost:3000",
    "",
  ].join("\n"));
  mkdirSync(join(cwd, "apps", "api"), { recursive: true });
  writeFileSync(join(cwd, "apps", "api", ".env.local"), `STRIPE_WEBHOOK_SECRET=${WEBHOOK}\n`);
  return cwd;
}

function executorWith(cwd: string, output: string, env: NodeJS.ProcessEnv = {}) {
  const tools = new ToolRegistry();
  const echo: Tool = { name: "echo_tool", description: "restituisce un testo", schema: { type: "object", properties: {} }, handler: async () => output };
  tools.register(echo);
  const ctx: ToolContext = { cwd, env, tools, signal: new AbortController().signal, confirm: async () => true };
  return createToolExecutor(ctx);
}

test("solo i valori che sembrano segreti vengono coperti negli output", () => {
  assert.equal(looksSecretValue(OPENAI), true);
  assert.equal(looksSecretValue(DB_PASSWORD), true);
  assert.equal(looksSecretValue("postgres://u:p@localhost:5432/app"), true);
  for (const plain of ["4100", "true", "development", "http://localhost:3000", "./data", "short"]) {
    assert.equal(looksSecretValue(plain), false, plain);
  }
  assert.deepEqual(envSecretValues("A=sk-proj-xxxxxxxxxx\n# B=nascosto-123456\nC=production\n"), ["sk-proj-xxxxxxxxxx"]);
});

test("ogni risultato di uno strumento arriva al modello senza i valori dei .env del progetto", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const printed = `OPENAI_API_KEY=${OPENAI}\nDB_PASSWORD=${DB_PASSWORD}\nwebhook ${WEBHOOK}\nNODE_ENV=development\nserver on http://localhost:3000 port 4100`;

  const result = await executorWith(cwd, printed)({ type: "tool_call", id: "c1", name: "echo_tool", input: {} });
  assert.doesNotMatch(result.output, /AAAA|Pass-finta|CCCC/);
  assert.match(result.output, /OPENAI_API_KEY=<segreto: 48 caratteri, inizia con "sk-proj-">/);
  assert.match(result.output, /DB_PASSWORD=<segreto: 15 caratteri>/);
  assert.match(result.output, /NODE_ENV=development\nserver on http:\/\/localhost:3000 port 4100$/);
  const text = result.content?.find((part) => part.type === "text");
  assert.ok(text && text.type === "text" && !text.text.includes("Pass-finta"));
});

test("un cat .env lanciato dall'agente nella shell non mostra i valori", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const tools = new ToolRegistry();
  tools.register(bashTool);
  const ctx: ToolContext = { cwd, env: { ...process.env }, tools, signal: new AbortController().signal, confirm: async () => true };
  const result = await createToolExecutor(ctx)({ type: "tool_call", id: "c2", name: "bash",
    input: { command: `node -e "process.stdout.write(require('fs').readFileSync('.env','utf8'))"` } });
  assert.match(result.output, /OPENAI_API_KEY=<segreto/);
  assert.doesNotMatch(result.output, /AAAA|Pass-finta/);
  assert.match(result.output, /PORT=4100/);
});

test("le chiavi note sono coperte anche se non stanno in un .env", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-secret-shell-empty-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const token = "ghp_" + "D".repeat(36);
  const result = await executorWith(cwd, `git remote: https://${token}@github.com/x/y`)({ type: "tool_call", id: "c3", name: "echo_tool", input: {} });
  assert.doesNotMatch(result.output, /DDDD/);
  assert.match(result.output, /<segreto: 40 caratteri, inizia con "ghp_">@github\.com/);
});

test("TALOS_SECRET_MASK=0 lascia gli output come sono", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = await executorWith(cwd, `key ${OPENAI}`, { TALOS_SECRET_MASK: "0" })({ type: "tool_call", id: "c4", name: "echo_tool", input: {} });
  assert.match(result.output, /AAAA/);
});

test("anche l'output di un comando scritto dall'utente entra coperto nella cronologia", (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const message = formatShellMessage({ command: "cat .env", stdout: `OPENAI_API_KEY=${OPENAI}\nPORT=4100\n`, stderr: "", exitCode: 0 } as never,
    { cwd, env: {} });
  assert.doesNotMatch(message, /AAAA/);
  assert.match(message, /OPENAI_API_KEY=<segreto[\s\S]*PORT=4100/);
});

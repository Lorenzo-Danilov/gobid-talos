import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerComputerUse, type ComputerUseModule } from "../src/tools/computer-use.js";
import { expandVaultFill, fillVaultTemplate, vaultTemplateNames } from "../src/tools/computer-vault.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ProjectVault } from "../src/core/project-vault.js";
import { normalizeMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext } from "../src/core/types.js";

const SECRET = Symbol.for("talos.computer-use.secret");

function setup(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-cu-vault-env-")), cwd = join(root, "repo"); mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, TALOS_CONFIG_DIR: join(root, "private") };
  const seen: { tool: string; secrets: unknown[]; input: Record<string, unknown> }[] = [];
  const record = (tool: string) => async (input: Record<string, unknown>) => {
    const steps = Array.isArray(input["steps"]) ? input["steps"] as Record<string | symbol, unknown>[] : [input as Record<string | symbol, unknown>];
    seen.push({ tool, input, secrets: steps.map(step => step[SECRET]) });
    return JSON.stringify({ ok: true, echo: steps.map(step => step[SECRET]) });
  };
  const module: ComputerUseModule = { computerUseTools: () => [
    { name: "computer_fill", description: "fill", schema: { type: "object", properties: { target_id: { type: "string" } } }, handler: record("computer_fill") },
    { name: "computer_batch", description: "batch", schema: { type: "object", required: ["steps"], properties: { steps: { type: "array", items: { type: "object", properties: { action: { type: "string" } } } } } }, handler: record("computer_batch") },
  ] };
  const registry = new ToolRegistry();
  registerComputerUse(registry, { TALOS_COMPUTER_USE_CONSENT: "session" }, { platform: "win32", load: () => module });
  const confirms: string[] = [];
  const ctx = { cwd, env, sessionId: `cu-${Date.now()}`, signal: new AbortController().signal,
    confirm: async (action: string, detail: string) => { confirms.push(`${action}: ${detail}`); return true; }, ask: async () => "" } as unknown as ToolContext;
  return { cwd, env, registry, seen, confirms, ctx, vault: new ProjectVault(cwd, env) };
}

test("i modelli {{NOME}} e vault_fill si espandono senza valori", () => {
  assert.deepEqual(vaultTemplateNames("{{A}}:{{ B }}@{{A}}"), ["A", "B"]);
  assert.equal(fillVaultTemplate("{{A}}:{{B}}", { A: "u", B: "p" }), "u:p");
  assert.throws(() => vaultTemplateNames("senza variabili"), /almeno un/);
  const expanded = expandVaultFill({ vault_fill: { "ui-1": "USER", "ui-2": "{{HOST}}:{{PORT}}" }, steps: [{ action: "key", keys: ["Enter"] }] });
  assert.deepEqual(expanded["steps"], [
    { action: "fill", target_id: "ui-1", clear: true, vault_secret: "USER" },
    { action: "fill", target_id: "ui-2", clear: true, vault_text: "{{HOST}}:{{PORT}}" },
    { action: "key", keys: ["Enter"] },
  ]);
  assert.equal("vault_fill" in expanded, false);
});

test("computer_batch con vault_fill compila piu' campi con una sola conferma e senza eco", async t => {
  const f = setup(t);
  f.vault.set("APP_USER", "utente-segreto-1");
  f.vault.set("APP_PASSWORD", "password-segreta-2");
  const batch = f.registry.get("computer_batch")!;
  const result = normalizeMcpToolResult(await batch.handler({ vault_fill: { "ui-1": "APP_USER", "ui-2": "APP_PASSWORD", "ui-3": "{{APP_USER}}/{{APP_PASSWORD}}" } }, f.ctx));
  assert.equal(result.isError, undefined);
  assert.deepEqual(f.seen[0]?.secrets, ["utente-segreto-1", "password-segreta-2", "utente-segreto-1/password-segreta-2"]);
  assert.equal(f.confirms.filter(line => line.startsWith("computer_use_secret")).length, 1);
  assert.doesNotMatch(JSON.stringify(result) + f.confirms.join("") + JSON.stringify(f.seen[0]?.input), /utente-segreto-1|password-segreta-2/);
});

test("computer_fill con vault_text usa il valore env attuale del file collegato", async t => {
  const f = setup(t);
  const file = join(f.cwd, ".env");
  writeFileSync(file, "DB_HOST=db-host-iniziale\n");
  f.vault.importEntries([{ name: "DB_HOST", value: "db-host-iniziale", source: { kind: "file", path: file, key: "DB_HOST" } }]);
  writeFileSync(file, "DB_HOST=db-host-aggiornato\n");
  const fill = f.registry.get("computer_fill")!;
  const result = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_text: "https://{{DB_HOST}}/" }, f.ctx));
  assert.equal(result.isError, undefined);
  assert.equal(f.seen[0]?.secrets[0], "https://db-host-aggiornato/");
  assert.doesNotMatch(JSON.stringify(result), /db-host-aggiornato/);
});

test("lo schema pubblicato espone vault_text e vault_fill; gli errori non scrivono nulla", async t => {
  const f = setup(t);
  const batchSchema = JSON.stringify(f.registry.get("computer_batch")!.schema);
  assert.match(batchSchema, /vault_fill/);
  assert.match(batchSchema, /vault_text/);
  assert.doesNotMatch(JSON.stringify((f.registry.get("computer_batch")!.schema as { required?: string[] }).required ?? []), /steps/);
  assert.match(JSON.stringify(f.registry.get("computer_fill")!.schema), /vault_text/);
  const fill = f.registry.get("computer_fill")!;
  const both = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_secret: "A", vault_text: "{{A}}" }, f.ctx));
  assert.equal(both.isError, true);
  const missing = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_text: "{{NOPE}}" }, f.ctx));
  assert.equal(missing.isError, true);
  assert.equal(f.seen.length, 0);
});

test("il modulo Windows digita i valori del vault anche nei passaggi type e in computer_type, senza appunti ne' eco", async () => {
  const { createRequire } = await import("node:module");
  const { fileURLToPath } = await import("node:url");
  const host = createRequire(import.meta.url)(fileURLToPath(new URL("../src/vendor/computer-use/computer-tools.js", import.meta.url))) as {
    computerUseTools(o: Record<string, unknown>): readonly { name: string; inputSchema?: unknown; handler: (input: Record<string | symbol, unknown>, ctx: unknown) => Promise<unknown> }[] };
  const actions: { action: string; input: Record<string, unknown> }[] = [];
  const tools = host.computerUseTools({ captureDesktop: async () => ({}), listWindows: async () => [], desktopInfo: async () => ({}),
    inspectUI: async () => [], uiAction: async () => ({ ok: true }),
    performAction: async (action: string, input: Record<string, unknown>) => { actions.push({ action, input }); return { ok: true, method: "Type" }; } });
  const get = (name: string) => tools.find(tool => tool.name === name)!;
  const ctx = { signal: new AbortController().signal, confirm: async () => true };
  const batch = JSON.parse(String(await get("computer_batch").handler({ steps: [{ action: "type", [SECRET]: "valore-batch-segreto", submit: true }] }, ctx)));
  assert.equal(batch.completedCount, 1);
  const single = JSON.parse(String(await get("computer_type").handler({ [SECRET]: "x".repeat(500) }, ctx)));
  assert.notEqual(single.ok, false);
  assert.deepEqual(actions.map(item => [item.action, item.input["secret"], item.input["paste"]]), [["type", true, undefined], ["type", true, undefined]]);
  assert.equal(actions[0]!.input["text"], "valore-batch-segreto");
  assert.doesNotMatch(JSON.stringify(batch) + JSON.stringify(single), /valore-batch-segreto|xxxxxxxxxx/);
});

test("gli strumenti veri con inputSchema pubblicano vault_secret, vault_text e vault_fill", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-cu-schema-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const module: ComputerUseModule = { computerUseTools: () => [
    { name: "computer_type", description: "t", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } }, handler: async () => "{}" },
    { name: "computer_batch", description: "b", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array", items: { type: "object", properties: {} } } } }, handler: async () => "{}" },
  ] as never };
  const registry = new ToolRegistry();
  registerComputerUse(registry, { TALOS_COMPUTER_USE_CONSENT: "session" }, { platform: "win32", load: () => module });
  const type = registry.get("computer_type") as unknown as { inputSchema: { required: string[]; properties: Record<string, unknown> } };
  assert.deepEqual(type.inputSchema.required, []);
  assert.ok(type.inputSchema.properties["vault_secret"] && type.inputSchema.properties["vault_text"]);
  const batch = JSON.stringify((registry.get("computer_batch") as unknown as { inputSchema: unknown }).inputSchema);
  assert.match(batch, /vault_fill/);
  assert.match(batch, /vault_secret/);
});

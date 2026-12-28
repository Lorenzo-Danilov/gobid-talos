import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { plainAnswer } from "../src/plugins/mod-plain-answer.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { modTierOf, pluginPolicy } from "../src/plugins/plugin-policy.js";
import { validatePlugin } from "../src/plugins/plugin-validate.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { modDiagnosticRows } from "../src/tui/mod-diagnostics-menu.js";

async function mod(t: TestContext, body: string, tier: "user" | "append" = "user") {
  const root = mkdtempSync(join(tmpdir(), "mod-classic-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name: "prova", version: "1.0.0", description: "x" }));
  writeFileSync(join(root, "hooks/hooks.json"), JSON.stringify({ modules: ["register.mjs"] }));
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){${body}}`);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, root);
  await host.setBundle("prova", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), life.signal, undefined, tier));
  return { root, host, registry: tools.middleware, emit: (event: string, data: Record<string, unknown> = {}) => host.emit("lifecycle", { event, data }) };
}
const call = (host: ExtensionHost, command: string) => host.emit("tool_call", { toolName: "bash", input: { command } });

test("a mod answers the classic hook events with their own fields", async t => {
  const { host, emit, root } = await mod(t, `
    on('classic.Stop',async($,e,next)=>({...await next(e),block:'manca '+e.last_assistant_message}));
    on('classic.PostToolBatch',async()=>({additionalContext:['uno','due']}));
    on('classic.PreToolUse',{tool:'Bash'},async($,e)=>e.input.command==='rm'?{deny:'vietato'}:e.input.command==='mv'?{ask:'sicuro?'}:undefined);`);
  const stop = (await emit("Stop", { last_assistant_message: "la prova" })).find(item => item.block);
  assert.equal(stop?.reason, "manca la prova");
  assert.match((await emit("PostToolBatch")).map(item => item.systemAppend ?? "").join(""), /uno\ndue/);
  assert.deepEqual((await call(host, "rm")).filter(item => item.block).map(item => item.reason), ["vietato"]);
  assert.equal((await call(host, "mv")).some(item => item.ask), true);
  assert.equal((await call(host, "ls")).some(item => item.block || item.ask), false);
  assert.deepEqual(validatePlugin(root).contents.flatMap(item => item.errors), []);
});

test("a broken classic hook of the user is skipped and leaves a trace, a company one still blocks", async t => {
  const own = await mod(t, "on('classic.PreToolUse',async()=>{throw new Error('rotto qui');});");
  assert.equal((await call(own.host, "ls")).some(item => item.block), false); await call(own.host, "ls");
  const [skipped] = own.registry.skippedHooks();
  assert.deepEqual([skipped?.plugin, skipped?.event, skipped?.message, skipped?.count], ["prova", "classic.PreToolUse", "rotto qui", 2]);
  assert.match(modDiagnosticRows(own.registry.diagnostics(), Date.now(), own.registry.skippedHooks())[0]!.detail!, /rotto qui/);
  const company = await mod(t, "on('classic.PreToolUse',async()=>{throw new Error('rotto qui');});", "append");
  assert.equal((await call(company.host, "ls")).some(item => item.block), true);
});

test("an answer written as { value } is opened, stored data with that shape is not", async () => {
  const raw = async (stored: unknown, handler: (next: () => Promise<unknown>) => unknown) => plainAnswer("store.get", async () => stored, handler as never);
  assert.equal(await raw("a", () => ({ value: "b" })), "b");
  assert.equal(await raw("a", () => ({ value: "b", version: 2 })), "b");
  assert.equal(await raw("a", () => ({ value: undefined })), null);
  assert.deepEqual(await raw({ value: 1 }, next => next()), { value: 1 });
  assert.deepEqual(await raw({ value: 1 }, async next => { await next(); return { value: 2 }; }), { value: 2 });
  assert.deepEqual(await raw("a", () => ({ value: 1, altro: 2 })), { value: 1, altro: 2 });
  assert.deepEqual(await raw("a", () => ({ deny: "no" })), { deny: "no" });
});

test("the company level needs the source chosen by the company, not only the name", t => {
  const root = mkdtempSync(join(tmpdir(), "mod-tier-")), file = join(root, "managed.json"); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(file, JSON.stringify({ prependPlugins: ["guardia@azienda"], appendPlugins: ["libera"] }));
  const policy = pluginPolicy({ HOME: root, TALOS_CONFIG_DIR: root, TALOS_MANAGED_PERMISSIONS: file }, root);
  const tier = (name: string, source: string, company = false) => modTierOf(policy, name, source, company);
  assert.deepEqual([tier("guardia", "guardia@azienda"), tier("guardia", "guardia@altro"), tier("guardia", "dir:/tmp/x"), tier("guardia", "dir:/opt/x", true), tier("libera", "libera@altro"), tier("libera", "dir:/tmp/x"), tier("altra", "altra@azienda")],
    ["prepend", "user", "user", "prepend", "append", "user", "user"]);
});

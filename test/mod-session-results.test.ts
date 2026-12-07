import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateModResult } from "../src/plugins/mod-results.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { buildConfig } from "../src/core/config.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import { Session } from "../src/core/session.js";
import { workerExtensionFactory } from "../src/gobidgroup/worker-extension-context.js";
import { hookToolContext } from "../src/hooks/tool-context.js";

const contracts: [string, unknown, unknown][] = [
  ["session.cwd", "/project", 7], ["session.root", "/project", null], ["session.id", "session-id", ""], ["session.model", "fixture/model", []],
  ["session.turns", 2, -1], ["session.messages", [{ role: "user", text: "request", toolUses: [] }], [{ role: "user", text: "request", toolUses: [7] }]],
  ["session.surface", null, 7], ["session.surfaces", ["terminal"], [7]], ["session.version", { version: "0.1.15", base: "0.1.15" }, { version: false }],
  ["session.repo", { root: "/project", remote: null, name: null, internal: false }, { root: "/project", remote: 7 }],
  ["session.usage", { context: { window: 100, tokens: 10, percent: 10 }, rateLimits: [], cost: { usd: 0 } }, { context: { window: 100, tokens: 10, breakdown: { categories: [{ tokens: -1 }] } }, rateLimits: [] }],
  ["env.get", "private-value", {}], ["env.set", undefined, true], ["store.set", undefined, {}], ["store.delete", undefined, false], ["store.keys", ["item"], ["item", 7]],
];

test("session, environment and typed store contracts reject invalid observations without exposing values", () => {
  for (const [event, valid, invalid] of contracts) {
    assert.doesNotThrow(() => validateModResult(event, {}, valid), event);
    assert.throws(() => validateModResult(event, {}, invalid), /Risultato .* non valido/, event);
  }
  assert.doesNotThrow(() => validateModResult("env.get", {}, undefined));
  assert.doesNotThrow(() => validateModResult("session.repo", {}, null));
  assert.throws(() => validateModResult("session.usage", {}, { context: { window: 100, tokens: 101, percent: 101 }, rateLimits: [] }), /non valido/);
  assert.throws(() => validateModResult("session.messages", {}, [{ role: "assistant", text: "answer", toolUses: [], toolResults: [{ tool_use_id: "id", text: "data", isError: "false" }] }]), /non valido/);
});

function plugin(root: string, name: string, body: string) {
  const path = join(root, name); mkdirSync(join(path, ".claude-plugin"), { recursive: true }); mkdirSync(join(path, "hooks"));
  writeFileSync(join(path, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
  writeFileSync(join(path, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(path, "hooks/register.mjs"), `export function register(on){${body}}`);
  return inspectPlugin(path);
}

test("real mod recovery keeps worker transcript, usage and environment scoped and replays store mutations once", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-session-results-")), workerDir = join(root, "worker"), lifetime = new AbortController(), workerLife = new AbortController();
  mkdirSync(workerDir);
  t.after(() => { lifetime.abort(); workerLife.abort(); rmSync(root, { recursive: true, force: true }); });
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", SERVICE_TOKEN: "private-fixture-token" };
  const config = buildConfig({ cwd: root, env, model: "fixture/model" }), host = new ExtensionHost(tools, root);
  registerModServices(tools, () => new ProviderRegistry(), () => config);
  const parent = Session.create(config.sessionDir), worker = Session.create(config.sessionDir);
  parent.append({ role: "user", content: [{ type: "text", text: "PRIVATE_PARENT" }] });
  worker.append({ role: "user", content: [{ type: "text", text: "WORKER_ONLY" }] });
  for (const [session, inputTokens, costUsd] of [[parent, 111, 1], [worker, 7, .25]] as const)
    assert.ok(saveSessionUsage(config.sessionDir, session.id, { id: session.id + "-usage", sessionId: session.id, providerId: "fixture", model: "fixture/model", at: Date.now(), usage: { inputTokens, outputTokens: 1, costUsd } }));
  const notices: string[] = [];
  host.bind({ environment: () => env, sessionEntries: () => parent.tree(), sessionLeafId: () => parent.head,
    ui: { ...host.currentContext().ui, notify: value => { notices.push(value); } },
    createToolContext: signal => ({ cwd: root, tools, env, sessionId: parent.id, sessionDir: config.sessionDir, signal, fsRoots: [], confirm: async () => true,
      sessionMessages: () => parent.history(), modelContext: { model: "fixture/model", system: "Parent", messages: parent.history() } }) });
  const events = contracts.map(([event]) => event);
  const repair = plugin(root, "repair-session", `const invalid=${JSON.stringify(Object.fromEntries(contracts.map(([event, _valid, invalid]) => [event, invalid])))};for(const event of ${JSON.stringify(events)})on(event,async($,e,next)=>{await next(e);return invalid[event]}).catch(async($,e,next)=>{
    if(!next.called||next.error.kind!=='throw'||!next.error.message.includes('non valido'))throw Error('Wrong recovery:'+event);
    return next(e);
  });on('store.get',async($,e,next)=>{await next(e);return new Date();}).catch(async($,e,next)=>{
    if(!next.called||!next.error.message.includes('store.get non valido'))throw Error('Wrong store recovery');return next(e);
  });on('store.get',{key:'denied'},async()=>({deny:'refused-store-read'}));`);
  await host.setBundle(repair.name, api => loadPluginMods(repair, api, {}, join(root, "repair-data"), () => ({ session_id: parent.id }), lifetime.signal));
  let sets = 0, deletes = 0;
  tools.middleware.register("store.set", (input, next) => { sets++; return next(input); }, { plugin: "counter", signal: lifetime.signal });
  tools.middleware.register("store.delete", (input, next) => { deletes++; return next(input); }, { plugin: "counter", signal: lifetime.signal });
  const caller = plugin(root, "session-caller", `on('session.start',async($,e,next)=>{$.command.register({name:'session-result-probe'});return next(e)});
    on('command.run',{command:'session-result-probe'},async($,e,next)=>{
      try {
      const id=await $.session.id(),messages=await $.session.messages(),usage=await $.session.usage({breakdown:'summary'});
      if(await $.session.turns()!==1)throw Error('Turns');
      const data={id,messages,usage,cwd:await $.session.cwd(),root:await $.session.root(),model:await $.session.model(),
        version:await $.session.version(),repo:await $.session.repo(),surface:await $.session.surface(),surfaces:await $.session.surfaces()};
      if(await $.env.get('SERVICE_TOKEN')!=='private-fixture-token')throw Error('Private read');
      await $.env.set('RESULT_MARKER',id);if(await $.env.get('RESULT_MARKER')!==id)throw Error('Env update');
      await $.store.set('key-'+id,{saved:id,deny:'stored-data',drop:7});if(!(await $.store.keys()).includes('key-'+id))throw Error('Keys');
      const saved=await $.store.get('key-'+id);if(saved.saved!==id||saved.deny!=='stored-data'||saved.drop!==7)throw Error('Stored value');
      try{await $.store.get('denied');throw Error('Store denial ignored')}catch(error){if(!String(error).includes('refused-store-read'))throw error}
      await $.store.delete('key-'+id);if((await $.store.keys()).includes('key-'+id))throw Error('Delete');
      if(e.args==='schedule')$.clock.after(10,async()=>{await $.ui.notify('LATE_WORKER:'+await $.session.id())});
      return {text:JSON.stringify(data)};
      }catch(error){await $.ui.notify(String(error));throw error}
    });`);
  await host.setBundle(caller.name, api => loadPluginMods(caller, api, {}, join(root, "caller-data"), () => ({ session_id: parent.id }), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  const command = host.commands.get("session-result-probe")!;
  const mainText = await command.run("", host.publicApi());
  assert.ok(mainText, notices.join("\n"));
  const main = JSON.parse(mainText);
  const factory = workerExtensionFactory({ config: () => ({ ...config, cwd: workerDir }), roots: () => [], env: { ...env }, session: worker,
    tools: tools.scoped({}), host, signal: workerLife.signal, trusted: true, confirm: async () => true, guard() {}, commit: async () => {} });
  const child = JSON.parse((await hookToolContext.run(factory(lifetime.signal), () => command.run("schedule", host.publicApi())))!);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(notices.includes("LATE_WORKER:" + worker.id), notices.join("\n"));
  assert.equal(main.id, parent.id); assert.equal(child.id, worker.id); assert.equal(child.cwd, workerDir);
  assert.match(JSON.stringify(main.messages), /PRIVATE_PARENT/);
  assert.match(JSON.stringify(child.messages), /WORKER_ONLY/); assert.doesNotMatch(JSON.stringify(child), /PRIVATE_PARENT/);
  assert.equal(main.usage.context.tokens, 111); assert.equal(child.usage.context.tokens, 7);
  assert.equal(main.usage.cost.usd, 1); assert.equal(child.usage.cost.usd, .25);
  assert.equal(env.RESULT_MARKER, parent.id); assert.equal(sets, 2); assert.equal(deletes, 2);
  workerLife.abort();
  await assert.rejects(hookToolContext.run(factory(lifetime.signal), () => command.run("", host.publicApi())));
  assert.equal(env.RESULT_MARKER, parent.id); assert.equal(sets, 2); assert.equal(deletes, 2);
  assert.doesNotMatch(notices.join("\n"), /private-fixture-token/);
});

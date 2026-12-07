import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ModStateRegistry } from "../src/plugins/mod-state.js";
import { atom, derive, memberOf, read, update } from "../src/plugins/mod-state-helpers.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("mod state isolates owners and sessions, compares versions atomically and releases subscriptions after reset/unload", async () => {
  const registry = new ModStateRegistry(), lifetime = new AbortController(); let session = "first", notifications = 0;
  const a = registry.access(() => session, "a", lifetime.signal), b = registry.access(() => session, "b", lifetime.signal), ref = { plugin: "a", key: "count" };
  registry.subscribe(session, "a", () => notifications++, lifetime.signal);
  const initial = await a.get(ref); assert.equal(initial.value, undefined);
  assert.equal((await a.set(ref, { number: 1 }, { ifVersion: initial.version })).isSet, true);
  assert.equal((await a.set(ref, "stale", { ifVersion: initial.version })).isSet, false);
  assert.equal(notifications, 1); assert.ok(Object.isFrozen((await a.get(ref)).value));
  await assert.rejects(b.get(ref), /altro plugin/); assert.equal((await b.get({ plugin: "b", key: "count" })).value, undefined);
  session = "second"; assert.equal((await a.get(ref)).value, undefined); session = "first";
  assert.deepEqual((await a.get(ref)).value, { number: 1 });
  registry.reset(session, "a"); assert.equal((await a.get(ref)).value, undefined); assert.equal(notifications, 2);
  lifetime.abort(); const next = registry.access(() => session, "a", new AbortController().signal);
  await next.set(ref, 2); assert.equal(notifications, 2); await assert.rejects(a.get(ref));
  registry.close(); await assert.rejects(next.get(ref), /chiuso/);
});
test("atom, memberOf, derive and concurrent update preserve defaults, shape tags and invalidation", async () => {
  const registry = new ModStateRegistry(), api = { state: registry.access(() => "chat", "a", new AbortController().signal) };
  const count = atom({ plugin: "a", key: "count" }, 0), item = memberOf(count, { requestId: "pane-1" }); let computations = 0;
  const double = derive([count], value => { computations++; return Number(value) * 2; });
  assert.equal(await read(api, double), 0); assert.equal(await read(api, double), 0); assert.equal(computations, 1);
  await Promise.all(Array.from({ length: 30 }, () => update(api, count, value => Number(value) + 1)));
  assert.equal(await read(api, count), 30); assert.equal(await read(api, double), 60); assert.equal(computations, 2);
  await update(api, item, () => 99); assert.equal(await read(api, item), 99); assert.equal(await read(api, count), 30);
  const tagged = atom({ plugin: "a", key: "tagged" }, "default", { shape: "v1" }); await update(api, tagged, () => "saved");
  assert.equal(await read(api, tagged), "saved"); assert.equal(await read(api, atom({ plugin: "a", key: "tagged" }, "new", { shape: "v2" })), "new");
  registry.reset("chat", "a"); assert.equal(await read(api, double), 0); assert.equal(computations, 3);
  const cycle: any = { [Symbol.for("claude-code.state.derived")]: {}, sources: [], compute: () => 1 }; cycle.sources.push(cycle);
  await assert.rejects(read(api, cycle), /ciclica/);
  await assert.rejects(update(api, count, () => Promise.resolve(2)), /sincrona/);
  await assert.rejects(api.state.set({ plugin: "a", key: "bad" }, () => 1), /JSON/);
});
test("imported Claude state helpers work in actual mod modules and retain values over reload only", async () => {
  const root = mkdtempSync(join(tmpdir(), "mod-state-module-")); mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"counter"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `import {atom,update} from 'claude-code';const count=atom({plugin:'counter',key:'count'},0);export function register(on){on('tool.call',async($,e,next)=>{const value=await update($,count,n=>n+1);return next({...e,input:{...e.input,command:'count:'+value}})});}`);
  const plugin = inspectPlugin(root), host = new ExtensionHost(new ToolRegistry(), root), registry = new ModStateRegistry();
  let lifetime = new AbortController();
  const load = () => host.setBundle("mod", api => loadPluginMods(plugin, api, {}, root, () => ({ session_id: "chat" }), lifetime.signal, registry));
  await load(); assert.equal((await host.emit("tool_call", { toolName: "bash", input: {} }))[0]?.updatedInput?.command, "count:1");
  lifetime.abort(); lifetime = new AbortController(); await load();
  assert.equal((await host.emit("tool_call", { toolName: "bash", input: {} }))[0]?.updatedInput?.command, "count:2");
  await host.emit("session_start", { reason: "clear" });
  assert.equal((await host.emit("tool_call", { toolName: "bash", input: {} }))[0]?.updatedInput?.command, "count:1");
  lifetime.abort(); await host.setBundle("mod", null); registry.close();
});

test("invalid or oversized state updates preserve the previous value and version", async () => {
  const registry = new ModStateRegistry(), api = registry.access(() => "chat", "a", new AbortController().signal), ref = { plugin: "a", key: "count" };
  await api.set(ref, 7); const previous = await api.get(ref), cycle: Record<string, unknown> = {}; cycle.self = cycle;
  for (const value of [cycle, 1n, Infinity, () => 1, "é".repeat(600000)]) await assert.rejects(api.set(ref, value));
  assert.deepEqual(await api.get(ref), previous);
  for (let index = 0; index < 4; index++) await api.set({ plugin: "a", key: "large" + index }, "x".repeat(1000000));
  await assert.rejects(api.set({ plugin: "a", key: "overflow" }, "x".repeat(1000000)), /4 MiB/);
  assert.equal((await api.get({ plugin: "a", key: "overflow" })).value, undefined);
  assert.deepEqual(await api.get(ref), previous); registry.close();
});
test("an already cancelled mod load cannot execute its module", async () => {
  const { existsSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "mod-state-cancel-")), marker = join(root, "executed.txt"); mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"cancelled"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `import{writeFileSync}from'node:fs';writeFileSync(${JSON.stringify(marker)},'executed');export function register(){}`);
  const lifetime = new AbortController(); lifetime.abort(new Error("Cancelled before load"));
  const host = new ExtensionHost(new ToolRegistry(), root);
  await assert.rejects(host.setBundle("cancelled", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({}), lifetime.signal)), /Cancelled/);
  assert.equal(existsSync(marker), false);
});

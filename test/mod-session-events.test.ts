import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { gateCompaction, gateConversationLoad, gateSessionSend, receiveWithMods } from "../src/core/mod-native-events.js";
import { onPath, sessionPlatform } from "../src/plugins/mod-session-extra.js";
import { ModSessionMeasure } from "../src/tui/mod-session-measure.js";
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("$.session info, machine, redact, identity, waitUntil and $.turn.abort work inside a real mod", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-session-extra-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"probe"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `let done=false;export function register(on){
 on('session.start',async($,e,next)=>{
  const info=await $.session.info(),machine=await $.session.machine(),identity=await $.session.identity();
  const masked=await $.session.redact('key sk-ant-api03-'+'A'.repeat(90));
  $.session.waitUntil(new Promise(r=>setTimeout(()=>{done=true;r()},20)),{label:'flush'});
  await $.turn.abort({});
  $.ui.notify(JSON.stringify({info,machine,identity,masked}));return next(e);});
 on('session.end',($,e,next)=>next(e));
 globalThis.__probeDone=()=>done;}`);
  const notices: string[] = []; const aborts: string[] = [];
  const host = new ExtensionHost(new ToolRegistry(), root);
  host.bind({ mode: "tui", abortTurn: source => { aborts.push(source); return true; }, ui: { confirm: async () => false, input: async () => null, select: async () => null,
    notify: text => notices.push(text), setStatus() {}, setWidget() {} } });
  await host.setBundle("probe", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s1" }), life.signal));
  await host.emit("session_start", { reason: "startup" });
  const shown = JSON.parse(notices.at(-1)!);
  assert.equal(shown.info.platform, sessionPlatform()); assert.equal(shown.info.agentType, "main"); assert.ok(shown.info.configRoot);
  assert.equal(typeof shown.machine.sysname, "string"); assert.ok(Array.isArray(shown.machine.runtimes));
  assert.deepEqual(shown.identity, { kind: "local" });
  assert.doesNotMatch(shown.masked, /A{90}/);
  assert.deepEqual(aborts, ["session"]);
  await host.emit("session_shutdown", { reason: "other" });
  assert.equal((globalThis as unknown as { __probeDone(): boolean }).__probeDone(), true);
});

test("onPath finds node on PATH and misses a made-up command", () => {
  assert.equal(onPath("node", process.env) || onPath("bun", process.env), true);
  assert.equal(onPath("talos-no-such-command-xyz", process.env), false);
});

test("session.compact, session.load, session.send and session.receive let a mod steer the session", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const messages = [{ role: "user", content: [{ type: "text", text: "hi" }] }];
  assert.deepEqual(await gateCompaction(registry, { trigger: "manual", instructions: "keep tests", messages }, life.signal), { instructions: "keep tests" });
  registry.register("session.compact", (e, next) => e.trigger === "auto" ? { skip: "busy" } : next({ ...e, instructions: "keep tests and plan" }), { plugin: "c", signal: life.signal });
  assert.deepEqual(await gateCompaction(registry, { trigger: "auto", messages }, life.signal), { skip: "busy" });
  assert.deepEqual(await gateCompaction(registry, { trigger: "manual", instructions: "keep tests", messages }, life.signal), { instructions: "keep tests and plan" });
  registry.register("session.load", (e, next) => e.id === "locked" ? { skip: "read only" } : next(e), { plugin: "l", signal: life.signal });
  assert.equal(await gateConversationLoad(registry, { id: "locked" }, life.signal), "read only");
  assert.equal(await gateConversationLoad(registry, { id: "open" }, life.signal), undefined);
  registry.register("session.send", (e, next) => String(e.text).includes("secret") ? { isDelivered: false, reason: "leak" } : next({ ...e, text: String(e.text).toUpperCase() }), { plugin: "s", signal: life.signal });
  assert.deepEqual(await gateSessionSend(registry, { to: "peer", text: "hello" }, life.signal), { text: "HELLO" });
  assert.deepEqual(await gateSessionSend(registry, { to: "peer", text: "a secret" }, life.signal), { refused: "leak" });
  registry.register("session.receive", (e, next) => e.origin && (e.origin as { kind: string }).kind === "peer-send-message" && String(e.text).startsWith("spam") ? { consumed: "muted" } : next(e), { plugin: "r", signal: life.signal });
  assert.equal(await receiveWithMods(registry, { origin: { kind: "peer-send-message" }, text: "spam now" }, life.signal), null);
  assert.equal(await receiveWithMods(registry, { origin: { kind: "task-notification" }, text: "spam ok" }, life.signal), "spam ok");
});

test("session.measure pushes only the units that changed", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const seen: unknown[] = [];
  registry.register("session.measure", (e, next) => { seen.push(e.changed); return next(e); }, { plugin: "m", signal: life.signal });
  let usage = { context: { tokens: 10, window: 100 }, rateLimits: [] as unknown[] };
  const measure = new ModSessionMeasure(registry, life.signal, () => usage);
  measure.observe(); await tick();
  measure.observe(); await tick();
  usage = { ...usage, context: { tokens: 20, window: 100 } }; measure.observe(); await tick();
  assert.deepEqual(seen, [["context", "rateLimits", "cost"], ["context"]]);
});

test("a web client joining and leaving a backend conversation raises session.attach and session.detach", async t => {
  const { EngineBridge } = await import("../src/backend/engine.js");
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const seen: unknown[] = [];
  for (const event of ["session.attach", "session.detach"]) registry.register(event, (e, next) => { seen.push([event, e]); return next(e); }, { plugin: "lobby", signal: life.signal });
  const bridge = new EngineBridge({ cwd: tmpdir(), sessionDir: tmpdir(), autoApprove: false } as never);
  (bridge as unknown as { live: Map<string, unknown> }).live.set("c1", { harness: { tools: { middleware: registry } }, controller: null });
  await bridge.attach("c1", "m", "client-1"); await tick();
  bridge.detach("c1", "client-1"); await tick();
  assert.deepEqual(seen, [["session.attach", { surface: "web", clientId: "client-1" }], ["session.detach", { surface: "web", clientId: "client-1", reason: "detach" }]]);
});

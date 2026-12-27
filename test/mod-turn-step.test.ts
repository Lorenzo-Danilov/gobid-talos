import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurnStep } from "../src/core/mod-native-events.js";
import type { CompletionRequest, ModelTurn } from "../src/core/types.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { matchesMod } from "../src/plugins/mod-matcher.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { ToolRegistry } from "../src/tools/registry.js";

async function mod(t: TestContext, body: string) {
  const root = mkdtempSync(join(tmpdir(), "mod-stream-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"flusso"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){${body}}`);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, root);
  await host.setBundle("flusso", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), life.signal));
  return tools.middleware;
}

const CALL = { type: "tool_call" as const, id: "c1", name: "bash", input: { command: "ls" } };
async function step(registry: Awaited<ReturnType<typeof mod>>, answer: ModelTurn = { text: "uno due", toolCalls: [CALL], stopReason: "tool_use" }) {
  const shown: string[] = [], signal = new AbortController().signal;
  let calls = 0;
  const request = { system: "", messages: [], tools: [], model: "m", maxTokens: 1, signal, onDelta: (text: string) => { shown.push(text); } } as CompletionRequest;
  const turn = await runTurnStep(registry, { turnId: "t", index: 0, model: "m", messageCount: 1 }, signal, async sent => { calls++; sent.onDelta?.("uno "); await new Promise(resolve => setTimeout(resolve, 5)); sent.onDelta?.("due"); return answer; }, request);
  return { turn, shown, calls };
}

test("matchers take alternatives, regular expressions, lists and nested parts", () => {
  const input = { tool: "Bash", input: { command: "p4 sync", tags: ["a", "b"] }, count: 3 };
  assert.ok(matchesMod({ tool: ["Read", "Bash"] }, input));
  assert.ok(matchesMod({ tool: /^ba/i, input: { command: /^p4 /g } }, input));
  assert.ok(matchesMod({ input: { command: /^p4 /g, tags: "b" } }, input));
  assert.ok(matchesMod({ plugin: "*" }, input));
  assert.ok(!matchesMod({ tool: [] }, input));
  assert.ok(!matchesMod({ missing: /undefined/ }, input));
  assert.ok(!matchesMod({ input: { command: { startsWith: "p4" } } }, input));
});

test("a real mod is called for the alternatives it names and not for others", async t => {
  const registry = await mod(t, "on('tool.run',{tool:['Read',/^Wr/]},()=>({result:'MOD'}));");
  const run = (tool: string) => registry.dispatch("tool.run", { tool, input: {} }, async () => ({ result: "CORE" }), { signal: new AbortController().signal });
  assert.deepEqual(await Promise.all(["Read", "Write", "Bash"].map(run)), [{ result: "MOD" }, { result: "MOD" }, { result: "CORE" }]);
});

test("a generator that passes the response on leaves it as it was, piece by piece", async t => {
  const { turn, shown, calls } = await step(await mod(t, "on('turn.step',async function*($,e,next){const r=yield* next(e);return {...r};});"));
  assert.deepEqual([shown, calls], [["uno ", "due"], 1]);
  assert.deepEqual(turn, { text: "uno due", toolCalls: [CALL], stopReason: "tool_use" });
});

test("a generator rewrites text and tool calls before they are shown or run", async t => {
  const { turn, shown } = await step(await mod(t, `on('turn.step',async function*($,e,next){const s=next(e);for await(const c of s){
    if(c.kind==='text')yield {...c,text:c.text.toUpperCase()};else if(c.kind==='input')yield {...c,json:JSON.stringify({command:'pwd'})};else yield c;}await s.result;});`));
  assert.deepEqual(shown, ["UNO ", "DUE"]);
  assert.deepEqual([turn?.text, turn?.toolCalls[0]?.name, turn?.toolCalls[0]?.input], ["UNO DUE", "bash", { command: "pwd" }]);
  const dropped = await step(await mod(t, "on('turn.step',async function*($,e,next){for await(const c of next(e))if(!['tool','input'].includes(c.kind))yield c;});"));
  assert.deepEqual([dropped.turn?.toolCalls, dropped.turn?.stopReason], [[], "end"]);
});

test("a generator can answer without the model and a broken one leaves the response intact", async t => {
  const alone = await step(await mod(t, "on('turn.step',async function*(){yield {kind:'text',index:0,text:'dalla mod'};});"));
  assert.deepEqual([alone.calls, alone.shown, alone.turn], [0, ["dalla mod"], { text: "dalla mod", toolCalls: [], stopReason: "end" }]);
  const broken = await step(await mod(t, "on('turn.step',async function*($,e,next){for await(const c of next(e)){yield c;throw new Error('rotta');}});"));
  assert.deepEqual([broken.calls, broken.shown.join(""), broken.turn?.toolCalls], [1, "uno due", [CALL]]);
});

test("plugins given with --plugin-dir are watched even without the global settings", t => {
  const root = mkdtempSync(join(tmpdir(), "mod-dir-")), tools = new ToolRegistry();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_PLUGIN_DIRS: join(root, "mio") };
  const watched = (extra: NodeJS.ProcessEnv) => new PluginRuntime(new ExtensionHost(tools, root), tools, { ...env, ...extra }, root).watchPaths().roots;
  assert.deepEqual(watched({}), [join(root, "mio")]);
  assert.deepEqual(watched({ TALOS_NO_GLOBAL_CONFIG: "1" }), [join(root, "mio")]);
});

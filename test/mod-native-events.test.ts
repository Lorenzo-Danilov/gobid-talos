import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { runToolWithMods } from "../src/core/mod-native-events.js";
import type { CompletionRequest } from "../src/core/types.js";

test("turn.step, tool.offer and tool.run reach a real mod during an agent turn", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-native-events-")), lifetime = new AbortController();
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_DEFAULT_TRUST: "deny",
    TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0", TALOS_KINGDOM_WORKTREE: "0", TALOS_COMPACTION: "0", TALOS_TOOL_PROFILE: "standard" };
  const harness = await bootstrap({ cwd, env }); t.after(() => { lifetime.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  writeFileSync(join(cwd, "note.txt"), "original");
  const root = join(cwd, "plugin"); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"observer"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
 on('turn.step',async($,e,next)=>{const r=await next(e);$.ui.notify(JSON.stringify({kind:'step',index:e.index,stop:r.stopReason,tools:r.toolUses.map(u=>u.name)}));return r;});
 on('tool.offer',async($,e,next)=>e.tool==='Bash'?{isOffered:false}:next(e));
 on('tool.run',async($,e,next)=>{if(e.tool==='Read')return {result:'FROM_MOD'};return next(e);});}`);
  const notices: string[] = []; harness.host.bind({ ui: { ...harness.host.currentContext().ui, notify: text => notices.push(text) } });
  await harness.host.setBundle("observer", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: harness.session.id }), lifetime.signal));
  const requests: CompletionRequest[] = []; let calls = 0;
  const provider = { id: "fixture", models: ["model"], complete: async (request: CompletionRequest) => {
    requests.push(request); calls++;
    return calls === 1 ? { text: "", toolCalls: [{ type: "tool_call" as const, id: "read-1", name: "read_file", input: { path: "note.txt" } }], stopReason: "tool_use" as const }
      : { text: "Done", toolCalls: [], stopReason: "end" as const };
  } };
  harness.providers.register(provider);
  const config = { ...harness.config, model: "fixture/model" };
  await runTurn({ ...harness.deps(async () => true), config, provider }, "leggi note.txt", () => {}, lifetime.signal);
  assert.equal(calls, 2);
  assert.ok(!requests[0]!.tools.some(tool => tool.name === "bash"), "tool.offer hides Bash from the model");
  assert.ok(requests[0]!.tools.some(tool => tool.name === "read_file"));
  assert.match(JSON.stringify(requests[1]!.messages), /FROM_MOD/);
  assert.doesNotMatch(JSON.stringify(requests[1]!.messages), /original/);
  const steps = notices.map(text => JSON.parse(text)).filter(note => note.kind === "step");
  assert.deepEqual(steps.map(step => [step.index, step.stop, step.tools]), [[0, "tool_use", ["Read"]], [1, "end", []]]);
});

test("tool.run without hooks runs the tool and a deny stops it", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  let runs = 0;
  const run = async () => { runs++; return "ran"; };
  assert.equal(await runToolWithMods(registry, { id: "c", name: "bash", input: {} }, life.signal, run, String), "ran");
  registry.register("tool.run", () => ({ deny: "blocked by policy" }), { plugin: "guard", signal: life.signal });
  await assert.rejects(runToolWithMods(registry, { id: "c", name: "bash", input: {} }, life.signal, run, String), /blocked by policy/);
  assert.equal(runs, 1);
});

test("tool.judge can answer before the auto-mode reviewer and otherwise sees its verdict", async t => {
  const { judgeWithMods } = await import("../src/core/mod-native-events.js");
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  let reviews = 0;
  const review = async () => { reviews++; return { decision: "ask" as const, reason: "reviewer unsure" }; };
  const call = { type: "tool_call" as const, id: "j1", name: "read_file", input: { path: "a.txt" } };
  assert.deepEqual(await judgeWithMods(registry, call, life.signal, review), { decision: "ask", reason: "reviewer unsure" });
  const seen: unknown[] = [];
  registry.register("tool.judge", async (e, next) => {
    if ((e as { tool: string }).tool === "Read") return { decision: "allow", reason: "reads are fine" };
    const verdict = await next(e); seen.push(verdict); return verdict;
  }, { plugin: "lab", signal: life.signal });
  assert.deepEqual(await judgeWithMods(registry, call, life.signal, review), { decision: "allow", reason: "reads are fine" });
  assert.equal(reviews, 1);
  assert.equal((await judgeWithMods(registry, { ...call, name: "bash", input: { command: "ls" } }, life.signal, review)).decision, "ask");
  assert.deepEqual(seen, [{ decision: "ask", reason: "reviewer unsure" }]);
  assert.equal(reviews, 2);
  assert.equal((await judgeWithMods(registry, undefined, life.signal, review)).decision, "ask");
});

test("agent.report rewrites, flags or consumes a sub agent report before the parent sees it", async t => {
  const { reportAgent } = await import("../src/core/mod-native-events.js");
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const report = { slug: "reader", ok: true, summary: "secret=abc found" };
  assert.equal(await reportAgent(registry, report, { stopped: false }, life.signal), report);
  const seen: unknown[] = [];
  registry.register("agent.report", async (e, next) => {
    seen.push(e);
    if ((e as { agentId: string }).agentId === "silent") return { consumed: "stored elsewhere" };
    const out = await next(e) as { text: string };
    return { text: out.text.replace(/secret=\w+/, "secret=[redacted]"), warning: "redacted one value" };
  }, { plugin: "redactor", signal: life.signal });
  const rewritten = await reportAgent(registry, report, { subagentType: "Explore", parent: "lead", stopped: false }, life.signal);
  assert.equal(rewritten.summary, "secret=[redacted] found\n[warning] redacted one value");
  assert.deepEqual(seen[0], { agentId: "reader", parentAgentId: "lead", subagentType: "Explore", provider: { plugin: "engine", tier: "core" }, status: "completed", text: "secret=abc found" });
  const failed = await reportAgent(registry, { slug: "silent", ok: false, summary: "", error: "boom" }, { stopped: true }, life.signal);
  assert.equal(failed.error, "[report consumed: stored elsewhere]");
  assert.equal((seen[1] as { status: string }).status, "stopped");
});

test("prompt.mention can keep an @file out of the prompt and sees the line range", async t => {
  const { modMentionGate } = await import("../src/core/mod-native-events.js");
  const { expandFileMentionsWith } = await import("../src/tui/file-mentions.js");
  const cwd = mkdtempSync(join(tmpdir(), "mod-mention-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(cwd, { recursive: true, force: true }); });
  writeFileSync(join(cwd, "open.txt"), "one\ntwo\nthree"); writeFileSync(join(cwd, ".env"), "TOKEN=x");
  const registry = new MiddlewareRegistry(), seen: unknown[] = [];
  registry.register("prompt.mention", (e, next) => { seen.push(e); return String(e.path).endsWith(".env") ? { type: null } : next(e); }, { plugin: "guard", signal: life.signal });
  const out = await expandFileMentionsWith("see @open.txt#2-3 and @.env", cwd, [], modMentionGate(registry, life.signal), cwd);
  assert.match(out, /2\ttwo\n3\tthree/);
  assert.doesNotMatch(out, /TOKEN/);
  assert.deepEqual(seen.map(e => [(e as { mention: string }).mention, (e as { offset?: number }).offset, (e as { limit?: number }).limit]), [["@open.txt#2-3", 2, 2], ["@.env", undefined, undefined]]);
});

test("a mod hooking every T04 event loads without unsupported-event errors", async t => {
  const { ExtensionHost } = await import("../src/extensions/loader.js");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const root = mkdtempSync(join(tmpdir(), "mod-all-events-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  const events = ["plugin.register", "turn.step", "tool.offer", "tool.judge", "tool.run", "telemetry.log", "telemetry.mark", "attribution.text", "agent.report",
    "prompt.change", "prompt.mention", "prompt.autocomplete", "ui.key", "ui.pointer", "ui.tip", "ui.fault", "ui.offer"];
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"every"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){for(const e of ${JSON.stringify(events)})on(e,($,x,next)=>next(x));}`);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, root);
  await host.setBundle("every", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), life.signal));
  for (const event of events) assert.ok(tools.middleware.has(event), event);
});

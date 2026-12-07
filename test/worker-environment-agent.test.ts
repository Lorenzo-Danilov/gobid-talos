import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKingdomForHost } from "../src/gobidgroup/kingdom-run.js";
import { kingdomLive } from "../src/gobidgroup/kingdom-live.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { AgentEvent, ModelTurn } from "../src/core/types.js";

test("worker environment persists into follow-up turns, hook children and reconnected MCP without changing its parent", async t => {
  const root = mkdtempSync(join(tmpdir(), "worker-env-agent-")), extra = join(root, "extra"), server = join(root, "server.mjs"), hookLog = join(root, "hook.log");
  mkdirSync(extra); const lifetime = new AbortController(); t.after(() => { lifetime.abort(); rmSync(root, { recursive: true, force: true }); });
  const key = "GOBIDGROUP_WORKER_ENV_AGENT", env = { ...process.env, [key]: "parent", HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_SANDBOX: "0" };
  const tools = new ToolRegistry(), providers = new ProviderRegistry(); for (const tool of builtinTools) tools.register(tool);
  const config = buildConfig({ cwd: root, model: "fixture/model", env }), session = Session.create(config.sessionDir), host = new ExtensionHost(tools, root);
  host.bind({ environment: () => env });
  await host.setBundle("plugin:fixture", api => { api.registerEnvironmentAccess!("fixture", { get: [], set: [key] }); });
  registerModServices(tools, () => providers, () => config);
  writeFileSync(server, `import{createInterface}from'node:readline';const value=process.env.${key};createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);if(m.id===undefined)return;const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'ping',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:value||'unset'}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+String.fromCharCode(10))});`);
  let calls = 0; const observed: string[] = [];
  tools.register({ name: "worker_environment_probe", schema: { type: "object", properties: { phase: { type: "string" } } }, description: "Worker environment fixture",
    handler: async (input, ctx) => tools.middleware.withOrigin({ plugin: "fixture", tier: "user" }, async () => {
      observed.push(String(ctx.env?.[key]));
      const invoke = async (name: string, value: Record<string, unknown>) => {
        const result = await ctx.invokeTool!({ type: "tool_call", id: name, name, input: value }, ctx.signal);
        assert.equal(result.isError, false, result.output); return result;
      };
      if (input.phase === "set") {
        await invoke("environment_set", { name: key, value: "worker" });
        await ctx.applyPermissionUpdates!([{ type: "addDirectories", directories: [extra] }], ctx.confirm, ctx.signal);
        const mcp = await invoke("mcp__private__ping", {}); assert.equal(mcp.output, "worker");
      } else {
        assert.equal(ctx.env?.[key], "worker"); await invoke("environment_set", { name: key });
      }
      const child = await invoke("process_run", { argv: [process.execPath, "-e", `process.stdout.write(process.env.${key}||'unset')`] });
      assert.equal(child.structuredContent?.stdout, input.phase === "set" ? "worker" : "unset");
      return "environment verified";
    }) });
  providers.register({ id: "fixture", models: ["model"], complete: async (): Promise<ModelTurn> => {
    calls++; return calls === 1 || calls === 3 ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "probe-" + calls, name: "worker_environment_probe", input: { phase: calls === 1 ? "set" : "unset" } }] }
      : { text: "done", stopReason: "end", toolCalls: [] };
  } });
  const harness = { providers, tools, config, env, host, session, projectTrusted: true } as unknown as Harness, events: AgentEvent[] = [];
  await runKingdomForHost({ harness, castles: [{ slug: "env-worker", goal: "Verify environment", mcpServers: { private: { command: process.execPath, args: [server] } },
    hooks: [{ event: "PreToolUse", matcher: "worker_environment_probe", type: "command", command: process.execPath,
      args: ["-e", `require('node:fs').appendFileSync(${JSON.stringify(hookLog)},String(process.env.${key})+'\\n')`], timeout: 5 }] }],
    retainSessions: true, signal: lifetime.signal, sink: event => events.push(event), confirm: async () => true, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } });
  const opened = events.find((event): event is Extract<AgentEvent, { type: "kingdom" }> => event.type === "kingdom" && event.phase === "session" && event.state === "idle");
  assert.ok(opened && opened.phase === "session", JSON.stringify(events));
  assert.equal(kingdomLive.deliver(opened.kingdomId, "env-worker", "Verify follow-up", undefined, undefined, true).ok, true);
  const until = Date.now() + 5000;
  while ((calls < 4 || kingdomLive.has(opened.kingdomId, "env-worker")) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 4); assert.deepEqual(observed, ["parent", "worker"]);
  assert.equal(env[key], "parent"); assert.deepEqual(readFileSync(hookLog, "utf8").trim().split("\n"), ["parent", "worker"]);
  const history = JSON.stringify(kingdomLive.contextSource(opened.kingdomId, "env-worker")!.session.history());
  assert.ok(!history.includes("AssertionError"), history); assert.match(history, /environment verified/);
});

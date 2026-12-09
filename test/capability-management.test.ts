import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootstrap, type Harness } from "../src/core/bootstrap.js";
import { scaffoldPlugin, installedPlugins } from "../src/plugins/store.js";
import { configuredMcpServers, mcpConfigPath } from "../src/mcp/config.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { protocolCatalog } from "../src/tools/protocol-catalog.js";
import { authoringGuide } from "../src/tools/family-guides.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { loadAgentTypes } from "../src/core/agent-types.js";
import { runTurn } from "../src/core/agent.js";
import type { Provider, AgentEvent } from "../src/core/types.js";

async function fixture(overrides: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), "talos-capabilities-")), cwd = join(root, "workspace"), home = join(root, "home");
  mkdirSync(join(cwd, ".git"), { recursive: true }); mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_NO_SKILLS: "0", ...overrides };
  const harness = await bootstrap({ cwd, env });
  return { root, cwd, home, env, harness };
}
const context = (harness: Harness, allowed = true): ToolContext => ({ cwd: harness.config.cwd, env: harness.env, signal: new AbortController().signal, confirm: async () => allowed });
async function invoke(harness: Harness, name: string, input: Record<string, unknown>, allowed = true) {
  const result = await harness.tools.get(name)!.handler(input, context(harness, allowed));
  const value = typeof result === "string" ? { output: result } : result as ToolHandlerOutput;
  return { error: value.isError === true, text: value.output ?? "", data: value.structuredContent ?? (value.output?.startsWith("{") ? JSON.parse(value.output) : {}) };
}
const write = (path: string, text: string | Buffer) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
function server(path: string) {
  write(path, `import {createInterface} from 'node:readline';
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;
const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'echo',description:'Echo',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:'ready'}]};
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n')});`);
}

test("capability tools are discoverable in compact mode and read-only agents cannot mutate capabilities", async t => {
  const { harness } = await fixture(); t.after(() => harness.dispose?.());
  const catalog = protocolCatalog(harness.tools);
  for (const capability of ["plugins.create", "plugins.install", "plugins.manage", "mcp.add", "mcp.manage", "skills.install"]) assert.ok(catalog.capabilities.has(capability), capability);
  assert.match(harness.config.system, /# Skill, plugin, MCP e hook/);
  assert.doesNotMatch(harness.config.system, /mcp_manage action=authenticate/);
  const guide = authoringGuide(["mcp", "plugins"]) ?? "";
  assert.match(guide, /Non limitarti a spiegare come usare i pannelli/);
  assert.match(guide, /mcp_manage action=authenticate/);
  for (const name of ["plugin_install", "plugin_manage", "mcp_add", "mcp_manage", "skill_install"]) {
    assert.throws(() => guardPermissionMode("plan", { type: "tool_call", id: "plan", name, input: {} }), /Plan/);
    assert.ok(loadAgentTypes(harness.config.cwd, harness.env).find(agent => agent.name === "Explore")?.tools?.deny?.includes(name));
  }
});

test("denied additions do not write configuration, install resources or start commands", async t => {
  const { harness, cwd, root, env } = await fixture(); t.after(() => harness.dispose?.());
  const source = join(root, "plugin-source"); scaffoldPlugin(source, "denied-plugin", "Workflow", "Instructions");
  const marker = join(root, "executed");
  for (const [name, input] of [
    ["plugin_create", { name: "new-plugin", description: "Workflow", instructions: "Instructions", install: true }],
    ["plugin_install", { source }], ["skill_install", { source: join(source, "skills/workflow"), scope: "project" }],
    ["mcp_add", { name: "denied", config: { command: "sh", args: ["-c", `touch '${marker}'`] } }],
  ] as const) assert.equal((await invoke(harness, name, input, false)).error, true);
  assert.equal(existsSync(marker), false); assert.equal(existsSync(mcpConfigPath(env)), false); assert.equal(installedPlugins(env).length, 0);
  assert.equal(existsSync(join(cwd, ".talos/plugin-dev/new-plugin")), false); assert.equal(existsSync(join(cwd, ".talos/skills/workflow")), false);
});

test("plugin_create can install and activate its commands, agents and skills in the same session", async t => {
  const { harness } = await fixture(); t.after(() => harness.dispose?.());
  const created = await invoke(harness, "plugin_create", { name: "personal-workflow", description: "Handle invoices", instructions: "PRIVATE WORKFLOW INSTRUCTIONS", native: true, install: true });
  assert.equal(created.error, false); assert.equal(created.data.active, true);
  assert.ok(harness.host.commands.has("personal-workflow:workflow")); assert.ok(harness.host.commands.has("personal-workflow:hello"));
  assert.ok(loadAgentTypes(harness.config.cwd, harness.env).some(agent => agent.name === "personal-workflow:assistant"));
  assert.match((await invoke(harness, "skill_search", { query: "invoices" })).text, /personal-workflow:workflow/);
  assert.match((await invoke(harness, "skill_load", { name: "personal-workflow:workflow" })).text, /PRIVATE WORKFLOW INSTRUCTIONS/);
  const denied = await invoke(harness, "plugin_manage", { name: "personal-workflow", action: "disable" }, false); assert.equal(denied.error, true); assert.ok(harness.host.commands.has("personal-workflow:workflow"));
  await invoke(harness, "plugin_manage", { name: "personal-workflow", action: "disable" });
  assert.equal(harness.host.commands.has("personal-workflow:workflow"), false); assert.equal((await invoke(harness, "skill_load", { name: "personal-workflow:workflow" })).error, true);
  await invoke(harness, "plugin_manage", { name: "personal-workflow", action: "enable" }); assert.ok(harness.host.commands.has("personal-workflow:workflow"));
  await invoke(harness, "plugin_manage", { name: "personal-workflow", action: "remove" }); assert.equal(installedPlugins(harness.env).length, 0);
});

test("plugin installation selects marketplace entries and connects plugin MCP tools without manual panels", async t => {
  const { root, harness } = await fixture(); t.after(() => harness.dispose?.());
  const market = join(root, "market"), plugin = join(market, "packages/plugin");
  scaffoldPlugin(plugin, "market-plugin", "Description", "Instructions"); server(join(plugin, "server.mjs"));
  write(join(plugin, ".mcp.json"), JSON.stringify({ mcpServers: { echo: { command: process.execPath, args: ["${PLUGIN_ROOT}/server.mjs"] } } }));
  write(join(market, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "market", plugins: [{ name: "market-plugin", source: "./packages/plugin" }] }));
  const result = await invoke(harness, "plugin_install", { source: market, plugin: "market-plugin" });
  assert.equal(result.error, false); assert.equal(result.data.active, true); assert.ok(harness.tools.get("mcp__plugin.market-plugin.echo__echo"));
  const listing = await invoke(harness, "mcp_list", {}); assert.match(listing.text, /plugin.market-plugin.echo/);
  assert.equal((await invoke(harness, "mcp_manage", { name: "plugin.market-plugin.echo", action: "remove" })).error, true);
  await invoke(harness, "plugin_manage", { name: "market-plugin", action: "disable" }); assert.equal(harness.tools.get("mcp__plugin.market-plugin.echo__echo"), undefined);
});

test("mcp_add registers real tools, preserves permissions, redacts credentials and manages lifecycle", async t => {
  const { root, harness } = await fixture(); t.after(() => harness.dispose?.()); const path = join(root, "server.mjs"); server(path);
  const added = await invoke(harness, "mcp_add", { name: "self-added", config: { command: process.execPath, args: [path], env: { PRIVATE_KEY: "redaction-fixture" } } });
  assert.equal(added.error, false); assert.equal(added.data.connected, true);
  assert.doesNotMatch((await invoke(harness, "mcp_list", {})).text, /redaction-fixture|PRIVATE_KEY/);
  const tool = harness.tools.get("mcp__self-added__echo")!;
  const denied = await tool.handler({}, context(harness, false)); assert.equal((denied as { isError: boolean }).isError, true);
  const allowed = await tool.handler({}, context(harness)); assert.match(JSON.stringify(allowed), /ready/);
  assert.equal((await invoke(harness, "mcp_add", { name: "self-added", config: { command: "bad" } })).data.status, "already_exists");
  await invoke(harness, "mcp_manage", { name: "self-added", action: "disable" }); assert.equal(harness.tools.get(tool.name), undefined); assert.equal(configuredMcpServers(harness.env)["self-added"]?.enabled, false);
  await invoke(harness, "mcp_manage", { name: "self-added", action: "enable" }); assert.ok(harness.tools.get(tool.name));
  await invoke(harness, "mcp_manage", { name: "self-added", action: "remove" }); assert.equal(configuredMcpServers(harness.env)["self-added"], undefined); assert.equal(harness.tools.get(tool.name), undefined);
});

test("the model can add an MCP through resolve/execute and use its new tool in the same turn", async t => {
  const { root, harness } = await fixture(); t.after(() => harness.dispose?.());
  const path = join(root, "server.mjs"); server(path);
  let requests = 0, revision = "", oldRevision = "";
  const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id: `capability-call-${requests}`, name, input });
  const events: AgentEvent[] = [];
  const provider: Provider = { id: "test", models: ["test"], complete: async request => {
    requests++; assert.ok(requests <= 5); assert.deepEqual(request.tools.map(tool => tool.name), ["resolve", "execute"]);
    if (requests === 1) return { text: "", stopReason: "tool_use", toolCalls: [call("resolve", { capabilities: ["mcp.add"] })] };
    if (requests === 2 || requests === 4) {
      const result = request.messages.at(-1)!.content[0]!; assert.equal(result.type, "tool_result");
      revision = JSON.parse(result.type === "tool_result" ? result.output : "{}").revision;
      if (requests === 2) { oldRevision = revision; return { text: "", stopReason: "tool_use", toolCalls: [call("execute", { mode: "call", revision, tool: "mcp_add", args: { name: "dynamic", config: { command: process.execPath, args: [path] } } })] }; }
      assert.notEqual(revision, oldRevision);
      return { text: "", stopReason: "tool_use", toolCalls: [call("execute", { mode: "call", revision, tool: "mcp__dynamic__echo", args: {} })] };
    }
    if (requests === 3) { assert.ok(harness.tools.get("mcp__dynamic__echo")); return { text: "", stopReason: "tool_use", toolCalls: [call("resolve", { names: ["mcp__dynamic__echo"] })] }; }
    const result = request.messages.at(-1)!.content[0]!; assert.equal(result.type, "tool_result"); assert.match(result.type === "tool_result" ? result.output : "", /ready/);
    return { text: "Server collegato e strumento verificato.", stopReason: "end", toolCalls: [] };
  } };
  await runTurn({ config: harness.config, session: harness.session, tools: harness.tools, provider, env: harness.env, confirm: async () => true }, "Collega questo server MCP e verifica il suo strumento echo", event => events.push(event), new AbortController().signal);
  assert.equal(requests, 5); assert.ok(events.some(event => event.type === "tool_call" && event.call.name === "mcp__dynamic__echo" && event.parentId));
});

test("MCP authentication invokes host UI rather than collecting secrets in tool output", async t => {
  const { harness } = await fixture(); t.after(() => harness.dispose?.());
  await invoke(harness, "mcp_add", { name: "login", config: { url: "https://example.invalid/mcp" }, connect: false });
  const headless = await invoke(harness, "mcp_manage", { name: "login", action: "authenticate" }); assert.equal(headless.data.requires_user_action, true);
  let authenticated = 0;
  harness.mcp!.setAuthenticationHandler(async name => { assert.equal(name, "login"); authenticated++; });
  await invoke(harness, "mcp_manage", { name: "login", action: "authenticate" }); assert.equal(authenticated, 1);
  await invoke(harness, "mcp_manage", { name: "login", action: "authenticate" }, false); assert.equal(authenticated, 1);
});

test("skill installation preserves binary support files and frontmatter, activates explicitly approved project skills", async t => {
  const { root, cwd, harness } = await fixture(); t.after(() => harness.dispose?.());
  const source = join(root, "source-skill"); write(join(source, "SKILL.md"), "---\nname: imported-workflow\ndescription: Import projects\nallowed-tools: [read_file]\ncustom-field: preserved\n---\nFollow these steps\n");
  write(join(source, "assets/file.bin"), Buffer.from([0, 1, 255, 128]));
  const result = await invoke(harness, "skill_install", { source, scope: "project" }); assert.equal(result.error, false); assert.equal(result.data.available, true);
  assert.ok(harness.skills.some(skill => skill.name === "imported-workflow")); assert.match((await invoke(harness, "skill_load", { name: "imported-workflow" })).text, /Follow these steps/);
  const installed = join(cwd, ".talos/skills/imported-workflow"); assert.deepEqual(readFileSync(join(installed, "assets/file.bin")), Buffer.from([0, 1, 255, 128])); assert.match(readFileSync(join(installed, "SKILL.md"), "utf8"), /custom-field: preserved/);
  write(join(source, "SKILL.md"), "---\nname: imported-workflow\ndescription: Import projects\ndisable-model-invocation: true\n---\nUPDATED\n");
  assert.equal((await invoke(harness, "skill_install", { source, scope: "project" })).error, true);
  assert.match(readFileSync(join(installed, "SKILL.md"), "utf8"), /Follow these steps/);
  assert.equal((await invoke(harness, "skill_install", { source, scope: "project", overwrite: true })).error, false);
  assert.equal((await invoke(harness, "skill_load", { name: "imported-workflow" })).error, true);
});

test("created user skills follow the harness home and remain discoverable after restart", async t => {
  const first = await fixture(); t.after(() => first.harness.dispose?.());
  const created = await invoke(first.harness, "skill_create", { name: "user-workflow", description: "My daily workflow", body: "DO THE WORK", scope: "user" });
  assert.equal(created.error, false); assert.ok(existsSync(join(first.home, ".talos/skills/user-workflow/SKILL.md")));
  assert.match((await invoke(first.harness, "skill_load", { name: "user-workflow" })).text, /DO THE WORK/);
  const next = await bootstrap({ cwd: first.cwd, env: first.env }); t.after(() => next.dispose?.()); assert.ok(next.skills.some(skill => skill.name === "user-workflow"));
});

test("skill import rejects escaping links and new management tools honor explicit host exclusions", async t => {
  const { root, harness } = await fixture({ TALOS_EXCLUDE_TOOLS: "plugin_install,mcp_add,skill_install" }); t.after(() => harness.dispose?.());
  for (const name of ["plugin_install", "mcp_add", "skill_install"]) assert.equal(harness.tools.get(name), undefined);
  const normal = await fixture(); t.after(() => normal.harness.dispose?.());
  const source = join(root, "linked"); write(join(source, "SKILL.md"), "---\nname: linked\ndescription: Linked test\n---\nInstructions");
  symlinkSync(join(root, "outside"), join(source, "outside"));
  assert.equal((await invoke(normal.harness, "skill_install", { source, scope: "project" })).error, true);
  assert.equal(existsSync(join(normal.cwd, ".talos/skills/linked")), false);
});

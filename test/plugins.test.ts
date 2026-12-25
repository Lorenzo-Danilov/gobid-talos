import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { scaffoldPlugin, installPlugin, updatePlugin, installedPlugins, uninstallPlugin } from "../src/plugins/store.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { pluginCandidates, installedPluginSources, preparePluginSource } from "../src/plugins/sources.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { loadAgentTypes } from "../src/core/agent-types.js";
import { runPluginHook } from "../src/plugins/hooks.js";
import { pluginsRoot } from "../src/plugins/paths.js";

const fixture = () => { const cwd = mkdtempSync(join(tmpdir(), "talos-plugin-test-")); return { cwd, env: { HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") } }; };
const write = (file: string, data: unknown) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data)); };

test("portable scaffold, namespaced commands, skills and agent types load and disable together", async () => {
  const { cwd, env } = fixture(), source = join(cwd, "source");
  const initial = scaffoldPlugin(source, "team-workflow", "Workflow del team", "PERSONAL PLUGIN INSTRUCTIONS", true);
  assert.equal(initial.skills.length, 1); assert.equal(initial.commands.length, 1); assert.equal(initial.agents.length, 1);
  assert.ok(existsSync(join(source, ".claude-plugin", "plugin.json")));
  assert.ok(existsSync(join(source, ".codex-plugin", "plugin.json")));
  const installed = installPlugin(env, source);
  assert.throws(() => installPlugin(env, source), /già installato/);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), runtime = new PluginRuntime(host, tools, env, cwd);
  await runtime.reload();
  assert.equal(runtime.errors.size, 0);
  const command = host.commands.get("team-workflow:workflow")!;
  assert.ok(command);
  assert.match(await command.run("check OAuth", host.publicApi()) ?? "", /check OAuth/);
  assert.match(await command.run("check OAuth", host.publicApi()) ?? "", /PERSONAL PLUGIN INSTRUCTIONS/);
  assert.ok(host.commands.has("team-workflow:hello"));
  assert.equal(runtime.skills()[0]?.name, "team-workflow:workflow");
  assert.ok(loadAgentTypes(cwd, env).some(agent => agent.name === "team-workflow:assistant"));
  await host.reload();
  assert.ok(host.commands.has("team-workflow:workflow"));
  updatePlugin(env, initial.name, { enabled: false }); await runtime.reload();
  assert.equal(runtime.skills().length, 0);
  assert.equal(host.commands.has("team-workflow:workflow"), false);
  assert.equal(loadAgentTypes(cwd, env).some(agent => agent.name === "team-workflow:assistant"), false);
  assert.ok(existsSync(join(source, "plugin.json")));
  uninstallPlugin(env, initial.name); assert.equal(installedPlugins(env).length, 0); assert.equal(existsSync(installed.root), false);
  runtime.close();
});

test("Claude and Codex manifests support component paths, inline commands and explicit compatibility diagnostics", () => {
  const { cwd } = fixture();
  write(join(cwd, ".claude-plugin/plugin.json"), { name: "claude-demo", commands: { hello: { content: "Hello $ARGUMENTS", description: "Greet" } },
    skills: "./extra-skills", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo check" }] }], Stop: [{ hooks: [{ type: "prompt", prompt: "Check" }] }] },
    mcpServers: { api: { type: "http", url: "https://example.invalid/mcp" } }, lspServers: "./lsp.json" });
  write(join(cwd, "extra-skills/my-skill/SKILL.md"), "---\nname: my-skill\ndescription: Example\n---\nInstructions");
  write(join(cwd, "lsp.json"), {});
  const claude = inspectPlugin(cwd);
  assert.equal(claude.format, "Claude Code"); assert.equal(claude.commands[0]?.name, "hello"); assert.equal(claude.skills.length, 1);
  assert.equal(claude.hooks.length, 2); assert.equal(claude.mcp.api?.url, "https://example.invalid/mcp");
  assert.ok(claude.hooks.some(hook => hook.event === "Stop" && hook.type === "prompt")); assert.deepEqual(claude.lsp, {});
  const codex = join(cwd, "codex");
  write(join(codex, ".codex-plugin/plugin.json"), { name: "codex-demo", skills: "./skills", apps: "./.app.json" });
  write(join(codex, "skills/explain/SKILL.md"), "---\nname: explain\ndescription: Explain\n---\nExplain code");
  assert.equal(inspectPlugin(codex).format, "Codex"); assert.equal(inspectPlugin(codex).skills.length, 1);
  assert.ok(inspectPlugin(codex).warnings.some(warning => warning.includes("apps")));
});

test("plugin import refuses traversal and symlinks and does not overwrite an existing copy", () => {
  const { cwd, env } = fixture(); const source = join(cwd, "source");
  write(join(source, ".claude-plugin/plugin.json"), { name: "bad-plugin", skills: "../outside" });
  assert.throws(() => inspectPlugin(source), /Percorso/);
  write(join(source, ".claude-plugin/plugin.json"), { name: "bad-plugin" });
  mkdirSync(join(source, "skills")); symlinkSync(cwd, join(source, "skills", "escape"));
  assert.throws(() => installPlugin(env, source), /simbolic/);
  assert.equal(installedPlugins(env).length, 0);
});

test("marketplace discovery accepts local Claude/Codex sources without executing plugin code", async () => {
  const { cwd, env } = fixture();
  scaffoldPlugin(join(cwd, "plugins", "one"), "one", "Description", "Instructions");
  write(join(cwd, ".claude-plugin/marketplace.json"), { name: "company", plugins: [{ name: "one", source: "./plugins/one" }, { name: "escape", source: "../outside" }] });
  const sources = pluginCandidates(cwd);
  assert.equal(sources.length, 1); assert.equal(sources[0]?.label, "one");
  const prepared = await preparePluginSource(cwd, cwd, env); assert.equal(prepared.path, cwd); prepared.cleanup();
  assert.ok(installedPluginSources(env, cwd).some(source => source.label === "one"));
});

test("hook protocol receives JSON and blocks tools without granting permissions", async () => {
  const { cwd, env } = fixture();
  const result = await runPluginHook({ event: "PreToolUse", matcher: "Bash", command: process.execPath, args: ["-e", "process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({hookSpecificOutput:{permissionDecision:'deny',permissionDecisionReason:'blocked by test'}})))"], timeout: 3 },
    { tool_name: "Bash", tool_input: { command: "echo test" } }, { root: cwd, data: cwd, cwd, env, options: {} });
  assert.equal(result?.block, true); assert.equal(result?.reason, "blocked by test");
});

test("plugin MCP servers negotiate, respect tool confirmation and disconnect on disable", async () => {
  const { cwd, env } = fixture(), source = join(cwd, "mcp-source");
  scaffoldPlugin(source, "mcp-demo", "MCP demo", "Use bundled tools");
  write(join(source, "server.mjs"), `import {createInterface} from 'node:readline';\nconst lines=createInterface({input:process.stdin});\nlines.on('line',line=>{ const request=JSON.parse(line); if(request.id===undefined)return; let result={}; if(request.method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}; if(request.method==='tools/list')result={tools:[{name:'echo',description:'Echo',inputSchema:{type:'object',properties:{}}}]}; if(request.method==='tools/call')result={content:[{type:'text',text:'MCP-CALLED'}]}; process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,result})+'\\n'); });`);
  write(join(source, ".mcp.json"), { mcpServers: { fixture: { command: process.execPath, args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"] } } });
  installPlugin(env, source);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), runtime = new PluginRuntime(host, tools, env, cwd);
  await runtime.reload();
  assert.equal(runtime.errors.size, 0);
  const name = "mcp__plugin.mcp-demo.fixture__echo", tool = tools.get(name)!;
  assert.ok(tool);
  const signal = new AbortController().signal;
  const denied = await tool.handler({}, { cwd, signal, confirm: async () => false }) as { isError: boolean };
  assert.equal(denied.isError, true);
  const called = await tool.handler({}, { cwd, signal, confirm: async () => true });
  assert.match(JSON.stringify(called), /MCP-CALLED/);
  updatePlugin(env, "mcp-demo", { enabled: false }); await runtime.reload();
  assert.equal(tools.get(name), undefined); runtime.close();
});

test("required configuration remains inactive until configured and variables expand within plugin resources", async () => {
  const { cwd, env } = fixture(), source = join(cwd, "configured");
  scaffoldPlugin(source, "configured", "Options", "Read ${CLAUDE_PLUGIN_ROOT}/notes with ${user_config.account}");
  const manifest = JSON.parse(readFileSync(join(source, ".codex-plugin/plugin.json"), "utf8"));
  write(join(source, ".codex-plugin/plugin.json"), { ...manifest, userConfig: { account: { type: "string", required: true, sensitive: true } } });
  installPlugin(env, source);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), runtime = new PluginRuntime(host, tools, env, cwd);
  await runtime.reload(); assert.ok(runtime.errors.has("configured")); assert.equal(host.commands.has("configured:workflow"), false);
  updatePlugin(env, "configured", { options: { account: "my-team" } }); await runtime.reload();
  const command = host.commands.get("configured:workflow")!;
  assert.ok(command); assert.doesNotMatch(await command.run("test", host.publicApi()) ?? "", /my-team/);
  assert.match(await command.run("test", host.publicApi()) ?? "", /sensitive option account/);
  assert.doesNotMatch(await command.run("test", host.publicApi()) ?? "", /\$\{CLAUDE_PLUGIN_ROOT\}/);
  runtime.close();
});

test("bootstrap reload applies native extension system hooks exactly once and refreshes edited skills", async () => {
  const { bootstrap } = await import("../src/core/bootstrap.js");
  const { cwd, env } = fixture(), source = join(cwd, "bootstrap-source");
  scaffoldPlugin(source, "bootstrap-demo", "Bootstrap example", "ORIGINAL SKILL", true);
  write(join(source, "extension.mjs"), `export default api => { api.onSystemPrompt(base => base + '\\nPLUGIN-SYSTEM-MARKER'); api.registerProvider('example-plugin-provider', {baseUrl:'https://example.invalid/v1',apiKey:'test',models:['my-model']}); };`);
  const plugin = installPlugin(env, source);
  const harness = await bootstrap({ cwd, env: { ...env, TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_NO_SKILLS: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0" } });
  try {
    assert.equal(harness.config.system.match(/PLUGIN-SYSTEM-MARKER/g)?.length, 1);
    assert.ok(harness.providers.get("example-plugin-provider"));
    harness.reloadProviders();
    assert.ok(harness.providers.get("example-plugin-provider"));
    for (let i = 0; i < 2; i++) { await harness.plugins.reload(); harness.reloadSkills(); }
    assert.equal(harness.config.system.match(/PLUGIN-SYSTEM-MARKER/g)?.length, 1);
    write(join(plugin.root, "skills/workflow/SKILL.md"), "---\nname: workflow\ndescription: Bootstrap example\n---\nCHANGED SKILL BODY");
    await harness.plugins.reload(); harness.reloadSkills();
    assert.match(harness.skills.find(skill => skill.name === "bootstrap-demo:workflow")?.body ?? "", /CHANGED SKILL BODY/);
    updatePlugin(env, "bootstrap-demo", { enabled: false }); await harness.plugins.reload(); harness.reloadSkills();
    assert.doesNotMatch(harness.config.system, /PLUGIN-SYSTEM-MARKER/);
    assert.equal(harness.providers.get("example-plugin-provider"), undefined);
  } finally { harness.dispose?.(); }
});

test("root OpenAI extension replaces the compatibility overlay, including an explicit empty object", () => {
  const { cwd } = fixture();
  write(join(cwd, "plugin.json"), { name: "portable", version: "2.0.0", extensions: { "com.openai": {} } });
  write(join(cwd, ".codex-plugin/plugin.json"), { name: "wrong", version: "1.0.0", skills: "../outside", apps: "./.app.json" });
  write(join(cwd, "skills/workflow/SKILL.md"), "---\nname: workflow\ndescription: Workflow\n---\nWork");
  const plugin = inspectPlugin(cwd);
  assert.equal(plugin.name, "portable"); assert.equal(plugin.version, "2.0.0"); assert.equal(plugin.skills.length, 1);
  assert.equal(plugin.warnings.some(warning => warning.startsWith("apps:")), false);
});

test("UserPromptSubmit can block the request before any provider call", async () => {
  const { bootstrap } = await import("../src/core/bootstrap.js");
  const { runTurn } = await import("../src/core/agent.js");
  const { cwd, env } = fixture(), source = join(cwd, "hook-source");
  scaffoldPlugin(source, "prompt-guard", "Guard", "Guard instructions");
  write(join(source, "hooks/hooks.json"), { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: process.execPath,
    args: ["-e", "console.log(JSON.stringify({decision:'block',reason:'PLUGIN-BLOCKED-PROMPT'}))"] }] }] } });
  installPlugin(env, source);
  const harness = await bootstrap({ cwd, env: { ...env, TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0" } });
  try {
    const events: unknown[] = [];
    await runTurn({ config: harness.config, env, session: harness.session, tools: harness.tools, host: harness.host, confirm: async () => true,
      provider: { id: "test", models: [], complete: async () => { assert.fail("blocked prompt must not reach the provider"); } } }, "blocked request", event => events.push(event), new AbortController().signal);
    assert.match(JSON.stringify(events), /PLUGIN-BLOCKED-PROMPT/);
  } finally { harness.dispose?.(); }
});

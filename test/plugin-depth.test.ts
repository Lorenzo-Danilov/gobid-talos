import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { dependencyVersionMatches, resolvePluginDependencies } from "../src/plugins/dependencies.js";
import { installPlugin, updatePlugin, installedPlugins } from "../src/plugins/store.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { pluginSecretsPath } from "../src/plugins/secrets.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { loadAgentTypes } from "../src/core/agent-types.js";
import { pluginsRoot } from "../src/plugins/paths.js";

function setup() { const cwd = mkdtempSync(join(tmpdir(), "plugin-depth-")); return { cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" } }; }
function write(path: string, value: unknown) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value)); }
function source(cwd: string, name: string, fields: Record<string, unknown> = {}) {
  const root = join(cwd, name); write(join(root, ".claude-plugin/plugin.json"), { name, version: "1.2.3", ...fields });
  write(join(root, "skills/main/SKILL.md"), "---\nname: main\ndescription: Main workflow\n---\nDo useful work"); return root;
}

test("hook modules resolve relative to every declared hook file, deduplicate and reject escapes", () => {
  const { cwd } = setup(), root = source(cwd, "modules", { hooks: ["./custom/events.json", "./custom/events.json"] });
  write(join(root, "shared/register.mjs"), "export function register() {}");
  write(join(root, "hooks/hooks.json"), { modules: ["../shared/register.mjs"], hooks: {} });
  write(join(root, "custom/events.json"), { modules: ["../shared/register.mjs"], hooks: {} });
  assert.deepEqual(inspectPlugin(root).modules, [join(root, "shared/register.mjs")]);
  write(join(root, "custom/events.json"), { modules: ["../../outside.mjs"] });
  assert.throws(() => inspectPlugin(root), /Percorso/);
  write(join(root, "custom/events.json"), { modules: [false] });
  assert.throws(() => inspectPlugin(root), /modules/);
  write(join(root, "custom/events.json"), { modules: ["missing.mjs"] });
  assert.throws(() => inspectPlugin(root), /Modulo/);
});

test("plugin dependency order, version ranges and cycles determine actual activation", () => {
  const { cwd, env } = setup();
  installPlugin(env, source(cwd, "consumer", { dependencies: [{ name: "base", version: "^1.0.0" }] }));
  const inspect = (name: string) => inspectPlugin(join(pluginsRoot(env), name));
  assert.match(resolvePluginDependencies(installedPlugins(env), inspect).errors.get("consumer") ?? "", /Dipendenza/);
  installPlugin(env, source(cwd, "base"));
  assert.deepEqual(resolvePluginDependencies(installedPlugins(env), inspect).ordered.map(row => row.plugin.name), ["base", "consumer"]);
  assert.equal(dependencyVersionMatches("1.2.3", "^1.0.0"), true); assert.equal(dependencyVersionMatches("2.0.0", "^1.0.0"), false);
  assert.equal(dependencyVersionMatches("0.2.9", "^0.2.1"), true); assert.equal(dependencyVersionMatches("0.3.0", "^0.2.1"), false);
  write(join(pluginsRoot(env), "base/.claude-plugin/plugin.json"), { name: "base", version: "1.2.3", dependencies: ["consumer"] });
  assert.equal(resolvePluginDependencies(installedPlugins(env), inspect).ordered.length, 0);
});

test("sensitive plugin options stay outside ordinary config and all model instructions", async t => {
  const { cwd, env } = setup(), root = source(cwd, "private", { userConfig: { key: { type: "string", required: true, sensitive: true } } });
  write(join(root, "skills/main/SKILL.md"), "---\nname: main\ndescription: Main\n---\n${user_config.key}");
  write(join(root, "agents/helper.md"), "---\nname: helper\ndescription: Helper\n---\n${user_config.key}");
  installPlugin(env, root); updatePlugin(env, "private", { options: { key: "SECRET-FIXTURE" } });
  assert.doesNotMatch(readFileSync(join(env.TALOS_CONFIG_DIR, "plugins.json"), "utf8"), /SECRET-FIXTURE/);
  assert.match(readFileSync(pluginSecretsPath(env), "utf8"), /SECRET-FIXTURE/);
  if (process.platform !== "win32") assert.equal(statSync(pluginSecretsPath(env)).mode & 0o777, 0o600);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), runtime = new PluginRuntime(host, tools, env, cwd); t.after(() => runtime.close());
  await runtime.reload(); assert.equal(runtime.errors.size, 0);
  assert.doesNotMatch(runtime.skills()[0]!.body, /SECRET-FIXTURE/);
  assert.doesNotMatch(JSON.stringify(loadAgentTypes(cwd, env)), /SECRET-FIXTURE/);
});

test("plugin LSP is lazy, permission gated, sends document changes and disappears on disable", async t => {
  const { cwd, env } = setup(), marker = join(cwd, "started"), root = source(cwd, "language");
  write(join(root, ".lsp.json"), { fixture: { command: process.execPath, args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"], extensionToLanguage: { ".ts": "typescript" } } });
  write(join(root, "server.mjs"), `import {writeFileSync} from 'node:fs';
writeFileSync(${JSON.stringify(marker)},'started'); let buffer=Buffer.alloc(0), text='';
const send=m=>{const b=Buffer.from(JSON.stringify({jsonrpc:'2.0',...m}));process.stdout.write('Content-Length: '+b.length+'\\r\\n\\r\\n');process.stdout.write(b);};
process.stdin.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);while(true){const end=buffer.indexOf('\\r\\n\\r\\n');if(end<0)return;const n=Number(/Content-Length: (\\d+)/i.exec(buffer.subarray(0,end).toString())[1]);if(buffer.length<end+4+n)return;const m=JSON.parse(buffer.subarray(end+4,end+4+n));buffer=buffer.subarray(end+4+n);
if(m.method==='textDocument/didOpen')text=m.params.textDocument.text;if(m.method==='textDocument/didChange')text=m.params.contentChanges[0].text;
if(m.id!==undefined)send({id:m.id,result:m.method==='initialize'?{capabilities:{}}:{contents:text}});}});`);
  installPlugin(env, root); const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), runtime = new PluginRuntime(host, tools, env, cwd); t.after(() => runtime.close());
  await runtime.reload(); assert.equal(runtime.errors.size, 0); assert.equal(existsSync(marker), false);
  const tool = tools.get("lsp__language__fixture")!; assert.ok(tool);
  const path = join(cwd, "demo.ts"); writeFileSync(path, "first"); const input = { operation: "hover", path };
  const denied = await tool.handler(input, { cwd, signal: new AbortController().signal, confirm: async () => false });
  assert.match(JSON.stringify(denied), /non autorizzata/); assert.equal(existsSync(marker), false);
  const ctx = { cwd, signal: new AbortController().signal, confirm: async () => true };
  assert.match(JSON.stringify(await tool.handler(input, ctx)), /first/);
  writeFileSync(path, "second"); assert.match(JSON.stringify(await tool.handler(input, ctx)), /second/);
  updatePlugin(env, "language", { enabled: false }); await runtime.reload(); assert.equal(tools.get(tool.name), undefined);
});

test("channel userConfig fields are configurable, kept private and applied to their MCP server", async () => {
  const root = mkdtempSync(join(tmpdir(), "plugin-channel-")), source = join(root, "source"); mkdirSync(join(source, ".claude-plugin"), { recursive: true });
  writeFileSync(join(source, ".claude-plugin/plugin.json"), JSON.stringify({ name: "bridge", mcpServers: { chat: { command: process.execPath, args: [join(source, "server.mjs")], env: { BOT_TOKEN: "${user_config.bot_token}" } } }, channels: [{ server: "chat", displayName: "Chat", userConfig: { bot_token: { type: "string", sensitive: true, required: true } } }] }));
  writeFileSync(join(source, "server.mjs"), `import{createInterface}from'node:readline';createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);if(!m.id)return;const r=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{},experimental:{'claude/channel':{}}}}:{tools:[]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:r})+'\\n')});`);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" };
  const plugin = installPlugin(env, source); assert.ok(plugin.userConfig.bot_token); assert.equal(plugin.channels?.[0]?.displayName, "Chat");
  updatePlugin(env, plugin.name, { options: { bot_token: "PRIVATE-CHANNEL-TOKEN" } });
  assert.doesNotMatch(readFileSync(join(root, "config/plugins.json"), "utf8"), /PRIVATE-CHANNEL-TOKEN/);
  const tools = new ToolRegistry(), runtime = new PluginRuntime(new ExtensionHost(tools, root), tools, env, root);
  try { await runtime.reload(); assert.equal(runtime.errors.size, 0); assert.equal(runtime.mcp.configurations()["plugin.bridge.chat"]?.env?.BOT_TOKEN, "PRIVATE-CHANNEL-TOKEN"); }
  finally { runtime.close(); }
});

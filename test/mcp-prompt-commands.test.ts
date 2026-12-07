import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { setMcpServer } from "../src/mcp/config.js";
import { normalizePromptCatalog, resolvePromptCommand, expandMcpPrompt } from "../src/mcp/prompt-commands.js";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("prompt arguments follow catalog order and ambiguous sanitized aliases fail explicitly", () => {
  const prompts = normalizePromptCatalog("git.hub", [{ name: "review", arguments: [{ name: "path", required: true }, { name: "mode" }] }]);
  assert.deepEqual(resolvePromptCommand(prompts, "git.hub:review", "file.ts strict"), { server: "git.hub", name: "review", arguments: { path: "file.ts", mode: "strict" } });
  assert.equal(resolvePromptCommand(prompts, "mcp__git_hub__review", "file.ts")?.arguments.mode, undefined);
  assert.throws(() => resolvePromptCommand(prompts, "git.hub:review", ""), /richiesto/);
  assert.throws(() => resolvePromptCommand(prompts, "git.hub:review", "a b c"), /Troppi/);
  assert.throws(() => resolvePromptCommand([...prompts, ...normalizePromptCatalog("git_hub", [{ name: "review" }])], "mcp__git_hub__review", "a"), /ambiguo/);
  assert.throws(() => normalizePromptCatalog("server", [{ name: "same" }, { name: "same" }]), /duplicato/);
});
test("actual MCP prompt commands inspect raw input before remote retrieval, respect worker scopes and refresh live catalogs", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mcp-prompt-command-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const server = join(cwd, "server.mjs"), retrieved = join(cwd, "retrieved.txt"), checked = join(cwd, "checked.txt");
  writeFileSync(server, `import{createInterface}from'node:readline';import{appendFileSync,existsSync}from'node:fs';let changed=false,broken=false,racing=false,latest=false;const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;const done=result=>send({id:m.id,result});
if(m.method==='initialize')return done({protocolVersion:'2025-06-18',capabilities:{tools:{},prompts:{listChanged:true}}});
if(m.method==='tools/list')return done({tools:[{name:'change',inputSchema:{type:'object'}}]});
if(m.method==='prompts/list'){if(racing&&!latest){latest=true;send({method:'notifications/prompts/list_changed'});setTimeout(()=>done({prompts:[{name:'stale'}]}),30);return;}return done({prompts:[{name:broken?'bad name':latest?'latest':changed?'updated':'review',arguments:[{name:'path',required:true}]}]});}
if(m.method==='prompts/get'){if(!existsSync(${JSON.stringify(checked)}))return send({id:m.id,error:{code:-1,message:'raw command was not checked'}});appendFileSync(${JSON.stringify(retrieved)},m.params.arguments.path+'\\n');return done({messages:[{role:'user',content:{type:'text',text:'Review '+m.params.arguments.path}}]});}
if(m.method==='tools/call'){changed=true;broken=m.params.arguments?.bad===true;racing=m.params.arguments?.race===true;done({content:[{type:'text',text:'changed'}]});send({method:'notifications/prompts/list_changed'});return;}
send({id:m.id,error:{code:-32601,message:'unknown'}});});`);
  setMcpServer(env, "github", { command: process.execPath, args: [server] });
  const harness = await bootstrap({ cwd, env }); t.after(() => { harness.mcp?.close(); harness.dispose?.(); });
  assert.equal(harness.mcp?.prompts()[0]?.name, "review");
  const signal = new AbortController().signal, options = { root: cwd, cwd, data: cwd, env, options: {}, signal, context: () => ({}) };
  const inspect = normalizeHookSpec({ command: process.execPath, args: ["-e", `let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{const d=JSON.parse(s);if(d.expansion_type!=='mcp_prompt'||d.prompt!=='/github:review file.ts')process.exit(2);require('node:fs').writeFileSync(${JSON.stringify(checked)},'checked');console.log(JSON.stringify({additionalContext:'MCP_PROMPT_CONTEXT_ONCE'}))})`] }, "UserPromptExpansion");
  let models = 0;
  const provider = { id: "fixture", models: [], complete: async (request: { system: string; messages: readonly unknown[] }) => {
    models++; assert.equal(request.system.split("MCP_PROMPT_CONTEXT_ONCE").length - 1, 1);
    assert.match(JSON.stringify(request.messages), /Review file.ts/); return { text: "Done", toolCalls: [], stopReason: "end" as const };
  } };
  const deps = { ...harness.deps(async () => true), provider, hookBindings: [{ hook: inspect, options }] };
  await runTurn(deps, "/github:review file.ts", () => {}, signal);
  assert.equal(models, 1); assert.equal(readFileSync(retrieved, "utf8"), "file.ts\n");
  const deny = { hook: normalizeHookSpec({ command: process.execPath, args: ["-e", "console.error('prompt denied');process.exit(2)"] }, "UserPromptExpansion"), options };
  await assert.rejects(runTurn({ ...deps, hookBindings: [deny] }, "/github:review file.ts", () => {}, signal), /prompt denied/);
  await assert.rejects(runTurn({ ...deps, tools: harness.tools.scoped({ allow: ["read_file"] }) }, "/github:review file.ts", () => {}, signal), /sconosciuto/);
  await assert.rejects(runTurn({ ...deps, confirm: async () => false }, "/github:review file.ts", () => {}, signal), /non autorizzata/);
  assert.equal(models, 1); assert.equal(readFileSync(retrieved, "utf8"), "file.ts\n");
  await invokeToolCall({ type: "tool_call", id: "change", name: "mcp__github__change", input: {} }, { cwd, env, signal, tools: harness.tools, sessionId: harness.session.id, confirm: async () => true });
  const until = Date.now() + 1000; while (harness.mcp?.prompts()[0]?.name !== "updated" && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(harness.mcp?.prompts()[0]?.name, "updated");
  const mutate = (input: Record<string, unknown>) => invokeToolCall({ type: "tool_call", id: "change-catalog", name: "mcp__github__change", input }, { cwd, env, signal, tools: harness.tools, sessionId: harness.session.id, confirm: async () => true });
  await mutate({ bad: true });
  const badUntil = Date.now() + 1000; while (!harness.mcp?.promptErrors.has("github") && Date.now() < badUntil) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(harness.mcp?.promptErrors.has("github"), true); assert.equal(harness.mcp?.prompts()[0]?.name, "updated");
  await mutate({ race: true });
  const raceUntil = Date.now() + 1000; while (harness.mcp?.prompts()[0]?.name !== "latest" && Date.now() < raceUntil) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(harness.mcp?.prompts()[0]?.name, "latest"); assert.equal(harness.mcp?.promptErrors.has("github"), false);
  harness.mcp?.disconnect("github"); assert.deepEqual(harness.mcp?.prompts(), []);
});
test("unsupported prompt media and oversized responses fail before reaching the model", async () => {
  const tools = new ToolRegistry(), signal = new AbortController().signal;
  tools.register({ name: "mcp_get_prompt", description: "fixture", schema: { type: "object" }, handler: async () => JSON.stringify({ server: "server", data: { messages: [{ role: "user", content: { type: "image", data: "fixture" } }] } }) });
  const ctx = { cwd: tmpdir(), signal, tools, confirm: async () => true }, request = { server: "server", name: "prompt", arguments: {} };
  await assert.rejects(expandMcpPrompt(request, ctx), /non testuali/);
  tools.register({ name: "mcp_get_prompt", description: "fixture", schema: { type: "object" }, handler: async () => "x".repeat(128001) }, true);
  await assert.rejects(expandMcpPrompt(request, ctx), /128 KiB/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient } from "../src/mcp/client.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { validateElicitation, answerElicitation } from "../src/mcp/elicitation.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerMcpTools } from "../src/tools/mcp-tools.js";
import type { ToolContext } from "../src/core/types.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";

test("elicitation hooks validate automatic answers, prioritize decline and transform dialog results", async () => {
  const params = { message: "Count", requestedSchema: { type: "object", properties: { count: { type: "integer", minimum: 1 } }, required: ["count"] } };
  let prompts = 0, results = 0;
  const signal = new AbortController().signal;
  const interaction = { prompt: async () => { prompts++; return '{"count":2}'; },
    elicitationHook: async (event: string) => { if (event === "ElicitationResult") results++; return [{ elicitation: { action: "accept" as const, content: { count: 3 } } }]; } };
  assert.deepEqual(await answerElicitation(params, interaction, signal), { action: "accept", content: { count: 3 } });
  assert.equal(prompts, 0); assert.equal(results, 0);
  assert.deepEqual(await answerElicitation(params, { ...interaction, elicitationHook: async () => [{ elicitation: { action: "accept", content: { count: 0 } } }] }, signal), { action: "decline" });
  assert.deepEqual(await answerElicitation(params, { ...interaction, elicitationHook: async () => [{ elicitation: { action: "accept", content: { count: 3 } } }, { block: true }] }, signal), { action: "decline" });
  assert.deepEqual(await answerElicitation(params, { ...interaction, elicitationHook: async event => event === "Elicitation" ? [] : [{ elicitation: { action: "accept", content: { count: 4 } } }] }, signal), { action: "accept", content: { count: 4 } });
  assert.equal(prompts, 1);
  const controller = new AbortController();
  assert.deepEqual(await answerElicitation(params, { ...interaction, elicitationHook: async () => { controller.abort(); return [{ elicitation: { action: "accept", content: { count: 3 } } }]; } }, controller.signal), { action: "cancel" });
});

test("real MCP elicitation reaches scoped lifecycle hooks without opening a dialog", async () => {
  const f = fixture(), registry = new ToolRegistry(), runtime = new McpRuntime(registry, f.env, f.root, () => ({ fixture: f.config }));
  try {
    await runtime.reload();
    const events: string[] = [];
    const result = await registry.get("mcp__fixture__ask")!.handler({}, { cwd: f.root, signal: new AbortController().signal,
      confirm: async () => true, emitLifecycle: async (event, data) => {
        events.push(event); assert.equal(data.mcp_server_name, "fixture");
        return [{ elicitation: { action: "accept", content: { count: 5 } } }];
      } });
    assert.match(textFromMcpToolResult(normalizeMcpToolResult(result)), /"count":5/);
    assert.deepEqual(events, ["Elicitation"]);
  } finally { runtime.close(); }
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-depth-")), path = join(root, "server.mjs");
  writeFileSync(path, `import { createInterface } from 'node:readline';
let pending, changed=false; const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line), p=m.params||{};
if(m.id===900){ send({id:pending,result:{content:[{type:'text',text:JSON.stringify(m.result)}]}}); return; }
if(m.id===undefined)return;
const done=result=>send({id:m.id,result});
if(m.method==='initialize')return done({protocolVersion:'2025-06-18',capabilities:{tools:{listChanged:true},resources:{},prompts:{}}});
if(m.method==='tools/list')return done({tools:[{name:changed?'new_tool':'ask',inputSchema:{type:'object'}}]});
if(m.method==='resources/list')return done({resources:p.cursor?[{uri:'test://two',name:'two'}]:[{uri:'test://one',name:'one'}],...(!p.cursor?{nextCursor:'next'}:{})});
if(m.method==='resources/templates/list')return done({resourceTemplates:[{uriTemplate:'test://{id}',name:'record'}]});
if(m.method==='resources/read')return done({contents:[{uri:p.uri,text:'resource text'}]});
if(m.method==='prompts/list')return done({prompts:[{name:'review',arguments:[{name:'path',required:true}]}]});
if(m.method==='prompts/get')return done({messages:[{role:'user',content:{type:'text',text:'Review '+p.arguments.path}}]});
if(m.method==='tools/call'&&p.arguments?.task){done({resultType:'task',taskId:'durable-job'});return;}
if(m.method==='tasks/get'){done({resultType:'complete',taskId:p.taskId,status:'completed',result:{content:[{type:'text',text:'Saved result'}]}});return;}
if(m.method==='tools/call'&&p.arguments?.channel){done({content:[{type:'text',text:'ok'}]});send({method:'notifications/claude/channel',params:{text:'event'}});return;}
if(m.method==='tools/call'&&p.name==='ask'&&!p.arguments?.change){ pending=m.id; send({id:900,method:'elicitation/create',params:{message:'Choose count',requestedSchema:{type:'object',properties:{count:{type:'integer',minimum:1}},required:['count']}}}); return; }
if(m.method==='tools/call'){ changed=true;done({content:[{type:'text',text:'ok'}]});send({method:'notifications/tools/list_changed'});return; }
send({id:m.id,error:{code:-32601,message:'unknown'}});
});`);
  return { root, config: { command: process.execPath, args: [path] }, env: { ...process.env, TALOS_CONFIG_DIR: root } };
}

test("worker tool restrictions survive live MCP catalog replacement and reconnect", async () => {
  const f = fixture(), parent = new ToolRegistry(), registry = parent.scoped({ deny: ["mcp__private__new_tool"] });
  const runtime = new McpRuntime(registry, f.env, f.root, () => ({ private: f.config }));
  try {
    await runtime.reload();
    await registry.get("mcp__private__ask")!.handler({ change: true }, { cwd: f.root, signal: new AbortController().signal, confirm: async () => true });
    const deadline = Date.now() + 1000;
    while (registry.get("mcp__private__ask") && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(registry.get("mcp__private__ask"), undefined);
    assert.equal(registry.get("mcp__private__new_tool"), undefined);
    await runtime.reconnect("private");
    assert.ok(registry.get("mcp__private__ask")); assert.equal(registry.get("mcp__private__new_tool"), undefined);
    const nested = registry.scoped(); nested.register({ name: "mcp__private__new_tool", description: "Excluded", schema: {}, handler: async () => "bad" });
    assert.equal(nested.get("mcp__private__new_tool"), undefined);
    assert.equal(parent.names().length, 0);
  } finally { runtime.close(); }
});

test("MCP discovers paginated resources, templates and prompts, and actually reads them", async () => {
  const f = fixture(), client = new McpClient(f.config, f.env, f.root), signal = new AbortController().signal;
  try {
    await client.connect();
    assert.equal((await client.list("resources")).length, 2); assert.equal((await client.list("resourceTemplates")).length, 1);
    assert.equal((await client.list("prompts"))[0]?.name, "review");
    assert.match(JSON.stringify(await client.readResource("test://one", signal)), /resource text/);
    assert.match(JSON.stringify(await client.getPrompt("review", { path: "a.ts" }, signal)), /Review a.ts/);
  } finally { client.close(); }
});

test("MCP elicitation uses the current tool's user interaction and rejects invalid input", async () => {
  const f = fixture(), client = new McpClient(f.config, f.env, f.root), signal = new AbortController().signal;
  try {
    await client.connect(); let asked = 0;
    const result = await client.call("ask", {}, signal, { prompt: async () => { asked++; return '{"count":2}'; } });
    assert.equal(asked, 1); assert.match(JSON.stringify(result), /accept/);
    assert.equal(validateElicitation({ properties: { count: { type: "integer", minimum: 1 } }, required: ["count"] }, { count: -1 }), false);
    const declined = await client.call("ask", {}, signal, { prompt: async () => '{"count":"wrong"}' });
    assert.match(JSON.stringify(declined), /decline/);
    assert.deepEqual(await answerElicitation({ requestedSchema: { type: "object" } }, undefined, signal), { action: "cancel" });
    assert.deepEqual(await answerElicitation({ mode: "url", url: "file:///etc/passwd" }, { prompt: async () => "accept" }, signal), { action: "decline" });
  } finally { client.close(); }
});

test("resource tools remain permission gated and do not execute returned prompts", async () => {
  const f = fixture(), tools = new ToolRegistry(), runtime = new McpRuntime(tools, f.env, f.root, () => ({ example: f.config }));
  const plugins = new McpRuntime(tools, f.env, f.root, () => ({}));
  registerMcpTools(tools, f.env, runtime, plugins); await runtime.reload();
  const ctx: ToolContext = { cwd: f.root, signal: new AbortController().signal, confirm: async () => false };
  try {
    const read = tools.get("mcp_read_resource")!;
    assert.equal(normalizeMcpToolResult(await read.handler({ server: "example", uri: "test://one" }, ctx)).isError, true);
    const result = normalizeMcpToolResult(await read.handler({ server: "example", uri: "test://one" }, { ...ctx, confirm: async () => true }));
    assert.match(textFromMcpToolResult(result), /resource text/);
    const prompt = tools.get("mcp_get_prompt")!;
    assert.match(textFromMcpToolResult(normalizeMcpToolResult(await prompt.handler({ server: "example", name: "review", arguments: { path: "x.ts" } }, { ...ctx, confirm: async () => true }))), /Review x.ts/);
  } finally { runtime.close(); plugins.close(); }
});


test("MCP tools/list_changed replaces the live catalog and invalidates stale revisions", async () => {
  const f = fixture(), tools = new ToolRegistry(), runtime = new McpRuntime(tools, f.env, f.root, () => ({ example: f.config }));
  try {
    await runtime.reload(); const before = tools.revision;
    const tool = tools.get("mcp__example__ask")!; assert.ok(tool);
    await tool.handler({ change: true }, { cwd: f.root, signal: new AbortController().signal, confirm: async () => true });
    const until = Date.now() + 2000;
    while (!tools.get("mcp__example__new_tool") && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(tools.get("mcp__example__new_tool")); assert.equal(tools.get("mcp__example__ask"), undefined);
    assert.notEqual(tools.revision, before);
  } finally { runtime.close(); }
});


test("MCP channels require opt-in, retain it across reconnect, and never notify other sessions", async () => {
  const { runtimeEvents } = await import("../src/core/runtime-events.js");
  const f = fixture(), tools = new ToolRegistry(), runtime = new McpRuntime(tools, f.env, f.root, () => ({ example: f.config }));
  const send = async () => { await tools.get("mcp__example__ask")!.handler({ channel: true }, { cwd: f.root, signal: new AbortController().signal, confirm: async () => true }); await new Promise(done => setTimeout(done, 20)); };
  try {
    await runtime.reload(); await send(); assert.equal(runtimeEvents.has("channel-owner"), false);
    runtime.setChannel("example", "channel-owner", true); await send(); assert.equal(runtimeEvents.drain("channel-owner")[0]?.source, "mcp_channel"); assert.equal(runtimeEvents.has("channel-other"), false);
    runtime.close(); await runtime.reload(); await send(); assert.equal(runtimeEvents.drain("channel-owner").length, 1);
    runtime.setChannel("example", "channel-owner", false); runtime.close(); await runtime.reload(); await send(); assert.equal(runtimeEvents.has("channel-owner"), false);
  } finally { runtime.close(); runtimeEvents.drain("channel-owner"); }
});


test("MCP task protocol persists the actual tool result and serves it while disconnected", async () => {
  const { runtimeEvents } = await import("../src/core/runtime-events.js");
  const f = fixture(), tools = new ToolRegistry(), runtime = new McpRuntime(tools, f.env, f.root, () => ({ example: f.config }));
  try {
    await runtime.reload(); const result = await tools.get("mcp__example__ask")!.handler({ task: true }, { cwd: f.root, sessionId: "task-session", signal: new AbortController().signal, confirm: async () => true });
    assert.match(JSON.stringify(result), /durable-job/);
    const until = Date.now() + 1000; while (!runtimeEvents.has("task-session") && Date.now() < until) await new Promise(done => setTimeout(done, 10));
    runtimeEvents.drain("task-session"); runtime.close();
    assert.equal(runtime.tasks("task-session")[0]?.status, "completed"); assert.match(runtime.taskResult("example", "durable-job", "task-session").text, /Saved result/);
    assert.equal(runtime.tasks("another-session").length, 0);
  } finally { runtime.close(); }
});

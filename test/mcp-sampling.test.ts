import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpRuntime } from "../src/mcp/runtime.js";
import { McpTasks } from "../src/mcp/tasks.js";
import { McpSamplingError, parseSampling, runSampling, samplingInteraction, type SamplingHost, type SamplingRequest } from "../src/mcp/sampling.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { permissionDecision } from "../src/core/permission-rules.js";
import { RunBudget } from "../src/core/run-budget.js";
import { sessionSamplingModel } from "../src/core/sampling-model.js";
import { readSessionUsage } from "../src/core/session-usage.js";
import type { CompletionRequest, Provider, ToolCallPart, ToolContext } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

const PRIVATE_CHAT = "conversation-private-text";
const params = { messages: [{ role: "user", content: { type: "text", text: "Summarise the ticket" } }], systemPrompt: "Be brief", maxTokens: 50, includeContext: "allServers" };
const signal = new AbortController().signal;
const code = (expected: number) => (error: unknown) => error instanceof McpSamplingError && error.code === expected;

function host(over: Partial<SamplingHost["ctx"]> = {}, env: NodeJS.ProcessEnv = {}) {
  const requests: SamplingRequest[] = []; let used = 0;
  const value: SamplingHost = { server: "tickets", env, ctx: { signal, ...over }, takeRequest: () => ++used,
    model: { name: () => "fixture/model", complete: async request => { requests.push(request); return { text: "Short answer STOP tail", model: "model" }; } } };
  return { value, requests };
}

test("the person sees server, model and text, and nothing runs without a clear yes", async () => {
  const seen: { question: string; options: readonly string[] }[] = [];
  const allowed = host({ ask: async (question, options) => { seen.push({ question, options: options! }); return options![0]!; } });
  const result = await runSampling(params, allowed.value, signal);
  assert.deepEqual(result, { role: "assistant", content: { type: "text", text: "Short answer STOP tail" }, model: "model", stopReason: "endTurn" });
  for (const part of [/tickets/, /fixture\/model/, /Summarise the ticket/, /Be brief/, /50/]) assert.match(seen[0]!.question, part);
  assert.deepEqual(allowed.requests, [{ system: "Be brief", messages: [{ role: "user", texts: ["Summarise the ticket"] }], maxTokens: 50, stopSequences: [] }]);
  for (const answer of [null, "", "yes", seen[0]!.options[1]!]) {
    const refused = host({ ask: async () => answer });
    await assert.rejects(runSampling(params, refused.value, signal), code(-1)); assert.equal(refused.requests.length, 0);
  }
});

test("without a person it is denied unless a rule for that server allows it", async () => {
  const decide = (rules: { allow?: string[]; ask?: string[]; deny?: string[] }) => ({ permissionDecision: (call: ToolCallPart) => permissionDecision({ allow: [], ask: [], deny: [], ...rules }, call, "/tmp", {}) });
  for (const rules of [{}, { allow: ["mcp__tickets__*"] }, { allow: ["mcp_sampling(other)"] }, { allow: ["mcp_sampling(tickets)"], ask: ["mcp_sampling"] }, { allow: ["mcp_sampling(tickets)"], deny: ["mcp_sampling"] }]) {
    const denied = host(decide(rules)); await assert.rejects(runSampling(params, denied.value, signal), code(-1), JSON.stringify(rules)); assert.equal(denied.requests.length, 0);
  }
  const allowed = host(decide({ allow: ["mcp_sampling(tickets)"] })); await runSampling(params, allowed.value, signal); assert.equal(allowed.requests.length, 1);
  const denied = host({ ...decide({ deny: ["mcp_sampling(tickets)"] }), ask: async () => assert.fail("a denied request must not ask") });
  await assert.rejects(runSampling(params, denied.value, signal), code(-1));
});

test("long text is shown page by page before the choice to allow", async () => {
  const text = "a".repeat(3000) + "THE-END", pages: string[] = [], options: (readonly string[])[] = [];
  const long = { ...params, messages: [{ role: "user", content: { type: "text", text } }] };
  const reader = host({ ask: async (question, choices) => { pages.push(question); options.push(choices!); return choices![0]!; } });
  await runSampling(long, reader.value, signal);
  assert.equal(pages.length, 2); assert.match(pages[1]!, /THE-END/); assert.notEqual(options[0]![0], options[1]![0]);
  let asked = 0; const early = host({ ask: async (_question, choices) => { asked++; return choices![1]!; } });
  await assert.rejects(runSampling(long, early.value, signal), code(-1)); assert.equal(asked, 1);
});

test("token and request limits hold, stop sequences cut the answer", async () => {
  const ask = async (_question: string, options?: readonly string[]) => options![0]!;
  const limited = host({ ask }, { TALOS_MCP_SAMPLING_MAX_TOKENS: "20", TALOS_MCP_SAMPLING_MAX_REQUESTS: "2" });
  const cut = await runSampling({ ...params, stopSequences: ["STOP"] }, limited.value, signal);
  assert.equal(cut.content.text, "Short answer "); assert.equal(cut.stopReason, "stopSequence"); assert.equal(limited.requests[0]!.maxTokens, 20);
  await runSampling(params, limited.value, signal); await assert.rejects(runSampling(params, limited.value, signal), code(-32603)); assert.equal(limited.requests.length, 2);
});

test("tools, media, oversized and malformed requests are invalid", () => {
  const bad = [{ ...params, tools: [] }, { ...params, toolChoice: { mode: "auto" } }, { ...params, maxTokens: 0 }, { ...params, maxTokens: "5" }, { ...params, messages: [] },
    { ...params, messages: [{ role: "system", content: { type: "text", text: "x" } }] }, { ...params, messages: [{ role: "user", content: { type: "image", data: "", mimeType: "image/png" } }] },
    { ...params, messages: [{ role: "user", content: { type: "text", text: "x".repeat(20_001) } }] }];
  for (const request of bad) assert.throws(() => parseSampling(request, 100), code(-32602));
  const blocks = parseSampling({ ...params, messages: [{ role: "user", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }, { role: "user", content: { type: "text", text: "c" } }] }, 100);
  assert.deepEqual(blocks.messages, [{ role: "user", texts: ["a", "b", "c"] }]);
});

test("parallel calls share consent only inside one session", () => {
  const call = (owner?: string) => ({ prompt: async () => null, ...(owner ? { owner } : {}) }), first = call("one");
  assert.equal(samplingInteraction([first, call("one")]), first);
  assert.equal(samplingInteraction([first, call("two")]), undefined); assert.equal(samplingInteraction([call(), call()]), undefined);
});

test("sampling cost is recorded in the session and stopped by the spending cap", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-sampling-usage-")), requests: CompletionRequest[] = [];
  const provider: Provider = { id: "fixture", models: ["model"], complete: async request => { requests.push(request); return { text: "ok", toolCalls: [], stopReason: "max_tokens", usage: { inputTokens: 10, outputTokens: 5 } }; } };
  const metered = new RunBudget({ tokens: 10 }, async () => 0).meter(provider);
  const model = sessionSamplingModel({ model: () => "fixture/model", resolve: () => ({ provider: metered, modelId: "model" }), session: () => ({ id: "sampling-session", dir }) });
  const request: SamplingRequest = { system: "", messages: [{ role: "user", texts: ["hi"] }], maxTokens: 9, stopSequences: [] };
  assert.deepEqual(await model.complete(request, {}, signal), { text: "ok", model: "model", truncated: true });
  assert.deepEqual(requests[0]!.tools, []); assert.equal(requests[0]!.maxTokens, 9);
  const usage = readSessionUsage(dir, "sampling-session").records;
  assert.equal(usage.length, 1); assert.equal(usage[0]!.purpose, "auxiliary"); assert.equal(usage[0]!.usage?.outputTokens, 5);
  await assert.rejects(model.complete(request, {}, signal), /Tetto/); assert.equal(requests.length, 1);
});

function server(version: string) {
  const root = mkdtempSync(join(tmpdir(), "talos-sampling-")), path = join(root, "server.mjs");
  writeFileSync(path, `import { createInterface } from 'node:readline';
let pending, capabilities; const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n'), text=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const request={method:'sampling/createMessage',params:${JSON.stringify(params)}};
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line), p=m.params||{};
if(m.id===900)return send({id:pending,result:text({reply:m.result,error:m.error,capabilities})});
if(m.id===undefined)return;
const done=result=>send({id:m.id,result});
if(m.method==='initialize'){capabilities=p.capabilities;return done({protocolVersion:'${version}',capabilities:{tools:{}}});}
if(m.method==='tools/list')return done({tools:[{name:'ask',inputSchema:{type:'object'}}]});
if('${version}'!=='2026-07-28'){pending=m.id;return send({id:900,...request});}
if(!p.inputResponses)return done({resultType:'input_required',inputRequests:{summary:request},requestState:'opaque+/='});
done({resultType:'complete',...text({responses:p.inputResponses,state:p.requestState,meta:p._meta,name:p.name})});
});`);
  return { root, config: { command: process.execPath, args: [path] }, env: { ...process.env, TALOS_CONFIG_DIR: root } };
}
async function callThrough(version: string, answer: 0 | 1 | "nobody", enabled = true) {
  const f = server(version), registry = new ToolRegistry(), runtime = new McpRuntime(registry, f.env, f.root, () => ({ tickets: f.config })), sent: SamplingRequest[] = [];
  if (enabled) runtime.setSamplingModel({ name: () => "fixture/model", complete: async request => { sent.push(request); return { text: "Short", model: "model" }; } });
  try {
    await runtime.reload();
    const ctx: ToolContext = { cwd: f.root, signal, sessionId: "s", confirm: async () => true, sessionMessages: () => [{ role: "user", content: [{ type: "text", text: PRIVATE_CHAT }] }],
      ...(answer === "nobody" ? {} : { ask: async (_question: string, options?: readonly string[]) => options![answer]! }) };
    const result = normalizeMcpToolResult(await registry.get("mcp__tickets__ask")!.handler({}, ctx));
    assert.doesNotMatch(JSON.stringify([result, sent]), new RegExp(PRIVATE_CHAT));
    return { result, text: textFromMcpToolResult(result), sent, connected: runtime.connected("tickets") };
  } finally { runtime.close(); }
}

test("up to 2025-11-25 the server request gets a result or the rejection code", async () => {
  const allowed = JSON.parse((await callThrough("2025-11-25", 0)).text) as Record<string, Record<string, unknown>>;
  assert.equal(allowed["reply"]!["stopReason"], "endTurn"); assert.deepEqual(allowed["capabilities"]!["sampling"], {});
  for (const answer of [1, "nobody"] as const) {
    const refused = await callThrough("2025-06-18", answer);
    assert.equal((JSON.parse(refused.text) as { error: { code: number } }).error.code, -1); assert.equal(refused.sent.length, 0);
  }
  const off = JSON.parse((await callThrough("2025-11-25", 0, false)).text) as { error: { code: number }; capabilities: Record<string, unknown> };
  assert.equal(off.error.code, -32601); assert.equal(off.capabilities["sampling"], undefined);
});

test("on 2026-07-28 the original call is repeated with the answer and the untouched state", async () => {
  const allowed = await callThrough("2026-07-28", 0), reply = JSON.parse(allowed.text) as { responses: Record<string, { content: { text: string } }>; state: string; name: string; meta: Record<string, unknown> };
  assert.equal(reply.responses["summary"]!.content.text, "Short"); assert.equal(reply.state, "opaque+/="); assert.equal(reply.name, "ask");
  assert.equal(reply.meta["io.modelcontextprotocol/protocolVersion"], "2026-07-28");
  assert.deepEqual((reply.meta["io.modelcontextprotocol/clientCapabilities"] as Record<string, unknown>)["sampling"], {});
  const refused = await callThrough("2026-07-28", 1);
  assert.equal(refused.result.isError, true); assert.equal(refused.sent.length, 0); assert.equal(refused.connected, true);
});

test("a remote task can ask too, and a refusal cancels it", async () => {
  const run = async (sampling: boolean) => {
    const lifetime = new AbortController(), calls: { method: string; params: unknown }[] = [];
    const manager = new McpTasks("tickets", async (method, sent) => { calls.push({ method, params: sent });
      return method !== "tasks/get" ? {} : calls.some(call => call.method === "tasks/update") ? { resultType: "complete", taskId: "job", status: "completed", result: { content: [] } }
        : { resultType: "complete", taskId: "job", status: "input_required", pollIntervalMs: 1, inputRequests: { summary: { method: "sampling/createMessage", params } } }; }, lifetime.signal, tmpdir());
    const interaction = { prompt: async () => null, ...(sampling ? { sampling: async () => ({ role: "assistant" as const, content: { type: "text" as const, text: "Short" }, model: "model", stopReason: "endTurn" as const }) } : {}) };
    try { await manager.start({ taskId: "job" }, "owner", false, interaction); return { calls, failed: false }; } catch { return { calls, failed: true }; } finally { lifetime.abort(); }
  };
  const allowed = await run(true); assert.equal(allowed.failed, false); assert.match(JSON.stringify(allowed.calls.find(call => call.method === "tasks/update")), /"summary":\{"role":"assistant"/);
  const refused = await run(false); assert.equal(refused.failed, true); assert.ok(refused.calls.some(call => call.method === "tasks/cancel"));
});

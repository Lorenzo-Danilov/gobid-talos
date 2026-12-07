import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModSession, modSessionMessages } from "../src/plugins/mod-session.js";
import { Session } from "../src/core/session.js";
import type { ExtensionContext } from "../src/extensions/types.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import { TALOS_VERSION } from "../src/core/version.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { DEFAULT_COMPACTION } from "../src/core/compaction.js";

test("session API returns owned transcript snapshots, answered tool summaries and real usage metadata", async t => {
  const cwd=mkdtempSync(join(tmpdir(),'mod-session-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const session=Session.create(join(cwd,'sessions'));
  session.append({role:'user',content:[{type:'text',text:'First'}]});
  session.append({role:'assistant',content:[{type:'text',text:'Working'},{type:'tool_call',id:'read',name:'read_file',input:{path:'file'}}]});
  session.append({role:'tool',content:[{type:'tool_result',callId:'read',output:'content',isError:false}]});
  const branch=session.head;session.append({role:'user',content:[{type:'text',text:'OTHER BRANCH'}]});session.checkout(branch);
  const ctx={cwd,mode:'sdk',getContextUsage:()=>({tokens:0,window:1000}),sessionManager:{getBranch:()=>session.nodeChain(),getLeafId:()=>session.head,entries:()=>session.tree()}} as unknown as ExtensionContext;
  const current={cwd,sessionId:session.id,sessionDir:join(cwd,'sessions'),signal:new AbortController().signal,confirm:async()=>false,
    sessionMessages:()=>session.nodeChain().map(node=>node.message),modelContext:{model:'fixture/model',system:'System',messages:session.history()}};
  const api=createModSession(ctx,()=>current,()=>session.id);
  const messages=api.messages();assert.equal(messages.length,3);assert.doesNotMatch(JSON.stringify(messages),/OTHER BRANCH/);
  assert.equal(messages[1]!.toolUses[0]!.tool,'Read');assert.equal(messages[1]!.toolUses[0]!.text,'content');
  assert.deepEqual(messages[2]!.toolResults,[{tool_use_id:'read',text:'content',isError:false,result:'content'}]);
  messages[1]!.toolUses[0]!.input.path='changed';assert.equal(api.messages()[1]!.toolUses[0]!.input.path,'file');
  assert.equal(api.turns(),1);assert.equal(api.root(),cwd);assert.equal(api.model(),'fixture/model');assert.deepEqual(api.surfaces(),[]);
  assert.equal(api.version().version,TALOS_VERSION);assert.equal(await api.repo(),null);
  saveSessionUsage(current.sessionDir,session.id,{id:'record',sessionId:session.id,providerId:'fixture',model:'model',at:Date.now(),usage:{inputTokens:10,outputTokens:2,cacheReadTokens:20,cacheWriteTokens:5,costUsd:0.25},limits:{providerId:'fixture',capturedAt:Date.now(),windows:[{id:'5h',label:'Five hours',utilization:0.25}]}});
  const usage=api.usage();assert.equal(usage.context.tokens,35);assert.equal(usage.cost?.usd,0.25);assert.equal(usage.rateLimits[0]!.percentUsed,25);
  assert.throws(()=>api.usage({breakdown:'full'}),/Breakdown/);
  const projected=modSessionMessages([{role:'system',content:[{type:'text',text:'not a user message'}]},...session.history()]);assert.equal(projected.length,3);
});

test("summary breakdown uses the calling conversation window, live tool promotion and real API counts", t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-context-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const tools = new ToolRegistry(), signal = new AbortController().signal;
  for (const name of ["mcp__direct__read", "mcp__deferred__read"]) tools.register({ name, description: "Read fixture", schema: { type: "object" }, handler: async () => "OK" }, name.includes("deferred"));
  const session = Session.create(join(cwd, "sessions")); session.append({ role: "user", content: [{ type: "text", text: "Only own messages" }] });
  const current = { cwd, signal, tools, sessionId: session.id, sessionDir: join(cwd, "sessions"), confirm: async () => false,
    modelContext: { model: "fixture/model", system: "Own system", messages: session.history(), window: 8000, compaction: { ...DEFAULT_COMPACTION, reserveTokens: 1000 } } };
  const ctx = { cwd, mode: "sdk", getContextUsage: () => ({ tokens: 999999, window: 1000000 }) } as unknown as ExtensionContext;
  const api = createModSession(ctx, () => current, () => session.id);
  const initial = api.usage({ breakdown: "summary", columns: 60 });
  assert.equal(initial.context.window, 8000); assert.equal(initial.context.breakdown?.model, "fixture/model");
  assert.equal(initial.context.breakdown?.gridRows.length, 10); assert.equal(initial.context.breakdown?.gridRows[0]?.length, 5);
  assert.equal(initial.context.breakdown?.apiUsage, null);
  assert.deepEqual(initial.context.breakdown?.mcpTools.map(tool => [tool.serverName, tool.isLoaded]), [["direct", true], ["deferred", false]]);
  const total = initial.context.breakdown!.categories.filter(row => row.kind === "used").reduce((sum, row) => sum + row.tokens, 0);
  assert.equal(initial.context.breakdown?.totalTokens, total);
  assert.equal(initial.context.breakdown?.categories.find(row => row.kind === "buffer")?.tokens, 1000);
  tools.promote("mcp__deferred__read");
  assert.equal(api.usage({ breakdown: "summary" }).context.breakdown?.mcpTools.every(tool => tool.isLoaded), true);
  saveSessionUsage(current.sessionDir, session.id, { id: "usage", sessionId: session.id, providerId: "fixture", model: "model", at: Date.now(), usage: { inputTokens: 100, outputTokens: 8, cacheReadTokens: 200, cacheWriteTokens: 50 } });
  const measured = api.usage({ breakdown: "summary", columns: 100 });
  assert.equal(measured.context.tokens, 350); assert.equal(measured.context.breakdown?.totalTokens, 350);
  assert.equal(measured.context.breakdown?.apiUsage?.cache_read_input_tokens, 200);
  assert.equal(measured.context.breakdown?.gridRows[0]?.length, 10);
  const memory = measured.context.breakdown!.categories; memory[0]!.tokens = -1;
  assert.ok(api.usage({ breakdown: "summary" }).context.breakdown!.categories[0]!.tokens >= 0);
  assert.equal(api.usage().context.breakdown, undefined);
  assert.throws(() => api.usage({ breakdown: "unknown" }), /Breakdown/);
});

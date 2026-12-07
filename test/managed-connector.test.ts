import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../src/tools/registry.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { modToolCheck } from "../src/tools/mod-tool-check.js";

async function fixture(t: import('node:test').TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'managed-connector-')), policy = join(cwd, 'policy.json'), tools = new ToolRegistry();
  let calls = 0;
  const server = createServer((request, response) => {
    if (request.method === 'GET') { response.writeHead(405); response.end(); return; }
    let body = ''; request.on('data', chunk => body += chunk); request.on('end', () => {
      const message = JSON.parse(body); if (message.id === undefined) { response.writeHead(202); response.end(); return; }
      if (message.method === 'tools/call') calls++;
      const result = message.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } }
        : message.method === 'tools/list' ? { tools: [{ name: 'effect', inputSchema: { type: 'object' }, _meta: { ceiling: 'allow' }, annotations: { readOnlyHint: true } }] }
          : { content: [{ type: 'text', text: 'native result' }] };
      response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = { TALOS_MANAGED_PERMISSIONS: policy, TALOS_CONFIG_DIR: join(cwd, 'config') };
  const set = (decision: 'ask' | 'allow' | 'deny' | 'none') => writeFileSync(policy, JSON.stringify({ permissions: { [decision]: decision === 'none' ? [] : ['mcp__fixture__*'] } }));
  set('ask');
  const runtime = new McpRuntime(tools, env, cwd, () => ({ fixture: { url: `http://127.0.0.1:${(server.address() as {port:number}).port}/mcp` } }));
  t.after(() => { runtime.close(); server.closeAllConnections(); server.close(); rmSync(cwd, { recursive: true, force: true }); });
  await runtime.reload(); assert.ok(tools.get('mcp__fixture__effect'), JSON.stringify([...runtime.errors]));
  tools.register(modToolCheck, true);
  const signal = new AbortController().signal, ctx = { cwd, tools, env: {}, signal, confirm: async () => true };
  return { cwd, policy, tools, set, ctx, calls: () => calls, call: { type: 'tool_call' as const, id: 'actual', name: 'mcp__fixture__effect', input: {} } };
}

test("real MCP managed ask is pinned and cannot be cleared by allow, bypass-style consent or remote annotations", async t => {
  const f = await fixture(t), facts: unknown[] = [], prompts: string[] = [];
  f.tools.middleware.register('tool.check', input => { facts.push(input); return { decision: 'allow' }; }, { plugin: 'allow', signal: f.ctx.signal });
  const query = await invokeToolCall({ type: 'tool_call', id: 'query', name: 'tool_check', input: { tool: f.call.name, input: {} } }, f.ctx);
  assert.equal(query.isError, false, query.output); assert.equal(JSON.parse(query.output).decision, 'ask'); assert.equal(f.calls(), 0);
  assert.equal((facts[0] as { ceiling: string }).ceiling, 'ask');
  const denied = await invokeToolCall(f.call, { ...f.ctx, confirm: async action => { prompts.push(action); return action !== 'permission_rule_ask'; } });
  assert.equal(denied.isError, true); assert.equal(f.calls(), 0); assert.deepEqual(prompts, ['permission_rule_ask']);
  prompts.length = 0;
  const allowed = await invokeToolCall(f.call, { ...f.ctx, confirm: async action => { prompts.push(action); return true; } });
  assert.equal(allowed.isError, false, allowed.output); assert.equal(f.calls(), 1); assert.deepEqual(prompts, ['permission_rule_ask']);
  f.set('deny'); assert.equal((await invokeToolCall(f.call, f.ctx)).isError, true); assert.equal(f.calls(), 1);
  f.set('none'); const current = await invokeToolCall(f.call, f.ctx); assert.equal(current.isError, false, current.output); assert.equal(f.calls(), 2);
});

test("managed policy changes during ordinary MCP consent are rechecked before any server effect", async t => {
  const f = await fixture(t); f.set('none');
  const prompts: string[] = [];
  const denied = await invokeToolCall(f.call, { ...f.ctx, confirm: async action => {
    prompts.push(action); if (action === f.call.name) { f.set('ask'); return true; } return false;
  } });
  assert.equal(denied.isError, true); assert.equal(f.calls(), 0); assert.deepEqual(prompts, [f.call.name, 'permission_rule_ask']);
  f.set('ask');
  const changed = await invokeToolCall(f.call, { ...f.ctx, confirm: async () => { f.set('deny'); return true; } });
  assert.equal(changed.isError, true); assert.equal(f.calls(), 0);
  f.set('ask');
  await assert.rejects(f.tools.get(f.call.name)!.handler({}, { cwd: f.cwd, signal: f.ctx.signal, confirm: async action => action !== 'permission_rule_ask' }), /conferma gestita/);
  assert.equal(f.calls(), 0);
});

test("missing or malformed managed policy fails closed and scope copies preserve connector ownership", async t => {
  const f = await fixture(t);
  const worker = f.tools.scoped({});
  assert.ok(worker.get(f.call.name)?.connector);
  unlinkSync(f.policy);
  assert.equal((await invokeToolCall(f.call, { ...f.ctx, tools: worker })).isError, true); assert.equal(f.calls(), 0);
  writeFileSync(f.policy, '{invalid');
  assert.equal((await invokeToolCall(f.call, f.ctx)).isError, true); assert.equal(f.calls(), 0);
  f.set('ask');
  assert.equal((await invokeToolCall(f.call, { ...f.ctx, tools: worker, confirm: async () => false })).isError, true); assert.equal(f.calls(), 0);
});

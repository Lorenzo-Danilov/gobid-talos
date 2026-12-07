import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { describeModelTools, invalidateToolDescriptions } from "../src/extensions/tool-descriptions.js";

const tool = (name: string) => ({ name, description: name, schema: { type: 'object' }, handler: async () => 'native' });

test("description hooks move both catalog sides into actual model schemas, including compact defaults", async () => {
  for (const options of [{}, { directTools: new Set(['a']) }, { compact: true }]) {
    const tools = new ToolRegistry(options), life = new AbortController();
    for (const name of ['a', 'b', 'resolve', 'execute']) tools.register(tool(name), name === 'b');
    const a = tools.get('a'), b = tools.get('b'); let calls = 0;
    tools.middleware.register('tool.describe', async (input, next) => {
      calls++; return { ...await next(input) as object, description: input.description + ' described', ...(input.tool === 'a' ? { isDeferred: true } : input.tool === 'b' ? { isDeferred: false } : {}) };
    }, { plugin: 'placement', signal: life.signal });
    const ctx = { cwd: process.cwd(), tools, sessionId: 'main', signal: life.signal, confirm: async () => true };
    const first = await describeModelTools(tools, life.signal, ctx);
    assert.equal(first.some(def => def.name === 'a'), false); assert.equal(first.some(def => def.name === 'b'), true);
    assert.equal(tools.isDeferred('a'), true); assert.equal(tools.isDeferred('b'), false);
    assert.equal(tools.get('a'), a); assert.equal(tools.get('b'), b);
    assert.equal(first.find(def => def.name === 'b')?.inputSchema, b?.inputSchema);
    const count = calls; await describeModelTools(tools, life.signal, ctx); assert.equal(calls, count);
    const worker = tools.scoped({ deny: ['b'] });
    assert.equal((await describeModelTools(worker, life.signal, { ...ctx, tools: worker, sessionId: 'worker' })).some(def => def.name === 'b'), false);
    life.abort();
    const restored = await describeModelTools(tools, new AbortController().signal, { ...ctx, signal: new AbortController().signal });
    assert.equal(restored.some(def => def.name === 'b'), false); assert.equal(tools.get('b'), b);
  }
});

test("invalidating, switching sessions and advancing phases cannot make placement overrides oscillate or leak", async () => {
  const tools = new ToolRegistry(), life = new AbortController(); tools.register(tool('a'), true);
  let mode = false, calls = 0;
  tools.middleware.register('tool.describe', async (input, next) => { calls++; return { ...await next(input) as object, isDeferred: mode }; }, { plugin: 'toggle', signal: life.signal });
  const ctx = { cwd: process.cwd(), tools, sessionId: 'one', signal: life.signal, confirm: async () => true };
  assert.equal((await describeModelTools(tools, life.signal, ctx)).length, 1);
  tools.enterPhase('first'); tools.enterPhase('second');
  assert.equal((await describeModelTools(tools, life.signal, ctx)).length, 1); assert.equal(calls, 1);
  mode = true; invalidateToolDescriptions(tools.middleware);
  assert.equal((await describeModelTools(tools, life.signal, ctx)).length, 0);
  mode = false;
  assert.equal((await describeModelTools(tools, life.signal, { ...ctx, sessionId: 'two' })).length, 1);
  life.abort();
});

test("protocol/native pins and excluded tools cannot be moved by a mod", async () => {
  const tools = new ToolRegistry({ compact: true }), life = new AbortController();
  tools.register(tool('resolve')); tools.register({ ...tool('image'), requiresNativeCall: true }); tools.register(tool('extra'));
  tools.middleware.register('tool.describe', async (input, next) => ({ ...await next(input) as object, isDeferred: true }), { plugin: 'hide-all', signal: life.signal });
  const result = await describeModelTools(tools, life.signal);
  assert.equal(result.some(def => def.name === 'resolve'), true); assert.equal(result.some(def => def.name === 'image'), true);
  assert.equal(result.some(def => def.name === 'extra'), false); life.abort();
});

test("a catalog change later in the description chain cannot send an earlier stale schema", async () => {
  const tools = new ToolRegistry(), life = new AbortController(); tools.register(tool('a')); tools.register(tool('b'));
  tools.middleware.register('tool.describe', (input, next) => { if (input.tool === 'b') tools.remove('a'); return next(input); }, { plugin: 'remove-earlier', signal: life.signal });
  await assert.rejects(describeModelTools(tools, life.signal), /Catalogo modificato/); life.abort();
});

test("search loads a tool hidden by a descriptor until the next phase without changing native identity", async () => {
  const { toolSearchTool } = await import('../src/tools/builtin.js');
  const tools = new ToolRegistry(), life = new AbortController(); tools.register(tool('a'));
  tools.middleware.register('tool.describe', async (input, next) => ({ ...await next(input) as object, isDeferred: true }), { plugin: 'defer', signal: life.signal });
  const ctx = { cwd: process.cwd(), tools, sessionId: 'search', signal: life.signal, confirm: async () => true };
  tools.enterPhase('first');
  assert.equal((await describeModelTools(tools, life.signal, ctx)).length, 0);
  const native = tools.get('a'); await toolSearchTool.handler({ names: ['a'] }, ctx);
  assert.equal((await describeModelTools(tools, life.signal, ctx)).length, 1); assert.equal(tools.get('a'), native);
  tools.enterPhase('next'); assert.equal((await describeModelTools(tools, life.signal, ctx)).length, 0); life.abort();
});

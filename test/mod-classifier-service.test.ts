import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../src/tools/registry.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { buildConfig } from "../src/core/config.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { readSessionUsage } from "../src/core/session-usage.js";
import type { CompletionRequest, ToolCallPart } from "../src/core/types.js";

test("classifier uses native small-model selection, consent, nested policy and session accounting", async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'mod-classifier-service-')); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const providers = new ProviderRegistry(), tools = new ToolRegistry(), requests: CompletionRequest[] = [], confirmations: string[] = [];
  const complete = async (request: CompletionRequest) => { requests.push(request); return { text: 'bug', toolCalls: [], stopReason: 'end' as const, usage: { inputTokens: 7, outputTokens: 1 } }; };
  providers.register({ id: 'fixture', models: ['claude-opus-5', 'claude-haiku-4-5'], complete });
  providers.register({ id: 'configured', models: ['tiny'], complete });
  const config = buildConfig({ cwd, env: { HOME: cwd, TALOS_NO_GLOBAL_CONFIG: '1' }, model: 'fixture/claude-opus-5' });
  registerModServices(tools, () => providers, () => config);
  const ctx = { cwd, tools, env: {}, sessionId: 'classifier-fixture', sessionDir: config.sessionDir, signal: new AbortController().signal,
    modelContext: { model: 'fixture/claude-opus-5', system: 'PRIVATE_CONVERSATION_SYSTEM', messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'PRIVATE_CONVERSATION_HISTORY' }] }] },
    confirm: async (action: string, detail: string) => { assert.equal(action, 'model_complete'); confirmations.push(detail); return true; } };
  const input = { text: 'Classify this issue', labels: ['bug', 'feature'], options: {} };
  const invoke = (request = input, extra = {}) => invokeToolCall({ type: 'tool_call', name: 'model_classify', id: 'classification', input: request }, { ...ctx, ...extra });
  const result = await invoke(); assert.equal(result.isError, false, result.output); assert.deepEqual(JSON.parse(result.output), { label: 'bug' });
  assert.equal(requests[0].model, 'claude-haiku-4-5'); assert.equal(requests[0].maxTokens, 128); assert.deepEqual(requests[0].tools, []);
  assert.doesNotMatch(JSON.stringify(requests[0]), /PRIVATE_CONVERSATION/); assert.match(confirmations[0], /fixture\/claude-haiku-4-5/);
  assert.equal(readSessionUsage(config.sessionDir, ctx.sessionId).records[0]?.model, 'fixture/claude-haiku-4-5');
  assert.equal((await invoke(input, { confirm: async () => false })).isError, true); assert.equal(requests.length, 1);
  assert.equal((await invoke(input, { permissionDecision: (call: ToolCallPart) => call.name === 'model_complete' ? 'deny' : 'none' })).isError, true); assert.equal(requests.length, 1);
  const configured = await invoke(input, { env: { TALOS_MOD_CLASSIFIER_MODEL: 'configured/tiny' } });
  assert.equal(configured.isError, false, configured.output); assert.equal(requests.at(-1)?.model, 'tiny');
  const explicit = await invoke({ ...input, options: { model: 'haiku' } }, { env: { TALOS_MOD_CLASSIFIER_MODEL: 'configured/tiny' } });
  assert.equal(explicit.isError, false, explicit.output); assert.equal(requests.at(-1)?.model, 'claude-haiku-4-5');
  const before = requests.length;
  assert.equal((await invoke(input, { env: { TALOS_MOD_CLASSIFIER_MODEL: 'missing/model' } })).isError, true); assert.equal(requests.length, before);
  assert.equal((await invoke({ ...input, options: { unsupported: true } })).isError, true); assert.equal(requests.length, before);
  assert.equal(tools.defs().some(tool => tool.name === 'model_classify'), false); assert.equal(tools.catalog().some(tool => tool.name === 'model_classify'), false);
  const alias = await invokeToolCall({ type: 'tool_call', id: 'alias', name: 'model_complete', input: { prompt: 'Standalone', model: 'haiku' } }, ctx);
  assert.equal(alias.isError, false, alias.output); assert.equal(JSON.parse(alias.output).model, 'fixture/claude-haiku-4-5');
});

test("portable mod classifier and auxiliary aliases use the native services", async t => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { ExtensionHost } = await import('../src/extensions/loader.js');
  const { loadPluginMods } = await import('../src/plugins/mods.js');
  const { inspectPlugin } = await import('../src/plugins/manifest.js');
  const cwd = mkdtempSync(join(tmpdir(), 'portable-classifier-')), life = new AbortController();
  t.after(() => { life.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const tools = new ToolRegistry(), providers = new ProviderRegistry(), host = new ExtensionHost(tools, cwd), models: string[] = [];
  providers.register({ id: 'fixture', models: ['claude-opus-5', 'claude-haiku-4'], complete: async request => {
    models.push(request.model); return { text: 'bug', toolCalls: [], stopReason: 'end' };
  } });
  const config = buildConfig({ cwd, env: { HOME: cwd, TALOS_NO_GLOBAL_CONFIG: '1' }, model: 'fixture/claude-opus-5' });
  registerModServices(tools, () => providers, () => config);
  host.bind({ createToolContext: signal => ({ cwd, tools, signal, env: {}, sessionId: 'portable', sessionDir: config.sessionDir,
    modelContext: { model: 'fixture/claude-opus-5', system: 'Conversation', messages: [] }, confirm: async () => true }) });
  const root = join(cwd, 'mod'); mkdirSync(join(root, '.claude-plugin'), { recursive: true }); mkdirSync(join(root, 'hooks'));
  writeFileSync(join(root, '.claude-plugin/plugin.json'), '{"name":"classify-caller"}');
  writeFileSync(join(root, 'hooks/hooks.json'), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, 'hooks/register.mjs'), `export function register(on){
    on('session.start',async($,e,next)=>{$.command.register({name:'classify-fixture'});return next(e)});
    on('command.run',{command:'classify-fixture'},async($)=>{const label=await $.model.classify('issue',['bug','feature']);const complete=await $.model.complete({model:'haiku',prompt:'Standalone'});return {text:JSON.stringify({label,model:complete.model})}})
  }`);
  const descriptor = inspectPlugin(root);
  await host.setBundle('classify-caller', api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: 'portable' }), life.signal));
  await host.emit('session_start', { reason: 'startup' });
  const result = JSON.parse((await host.commands.get('classify-fixture')!.run('', host.publicApi()))!);
  assert.deepEqual(result, { label: 'bug', model: 'fixture/claude-haiku-4' });
  assert.deepEqual(models, ['claude-haiku-4', 'claude-haiku-4']);
  await host.setBundle('classify-caller', null);
});

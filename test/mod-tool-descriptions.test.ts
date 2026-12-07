import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { toolSearchTool } from "../src/tools/builtin.js";
import { resolveTool } from "../src/tools/resolve.js";
import { describeTools } from "../src/extensions/tool-descriptions.js";

function plugin(cwd: string) {
  const root = join(cwd, "mod"); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"describer"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){let suffix='changed';on('session.start',async($,e,next)=>{
    await $.tool.register({name:'direct',description:'native direct',isDeferred:false,inputSchema:{type:'object'},execute:async()=> 'native result'});
    await $.tool.register({name:'later',description:'native later',isDeferred:true,inputSchema:{type:'object'},execute:async()=> 'later result'});
    try{await $.tool.register({name:'invalid',isDeferred:'yes'});throw Error('Invalid accepted')}catch(error){if(!String(error).includes('booleano'))throw error}
    await $.command.register({name:'refresh-descriptions'});return next(e)
  });on('command.run',{command:'refresh-descriptions'},async($)=>{suffix='refreshed';$.ui.invalidate('tool.describe');return {}});
  on('tool.describe',{tool:'mcp__describer__direct'},async($,e,next)=>{
    if(e.provider.plugin!=='describer')throw Error('Owner');await $.ui.notify('DESCRIBED');return {...await next(e),description:e.description+' '+suffix}
  });on('tool.describe',{tool:'mcp__describer__later'},async($,e,next)=>({...await next(e),description:e.description+' searchable'}))}`);
  return inspectPlugin(root);
}

test("portable registration defers tools and native model requests receive cached descriptions", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-tool-description-")), life = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_DEFER_TOOLS: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  t.after(() => { life.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const notices: string[] = [], seen: string[] = [];
  harness.host.bind({ ui: { ...harness.host.currentContext().ui, notify: text => { notices.push(text); } } });
  const descriptor = plugin(cwd);
  await harness.host.setBundle('describer', api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: harness.session.id }), life.signal));
  await harness.host.emit('session_start', { reason: 'startup' });
  assert.equal(harness.tools.get('mcp__describer__invalid'), undefined);
  assert.equal(harness.tools.isDeferred('mcp__describer__direct'), false); assert.equal(harness.tools.isDeferred('mcp__describer__later'), true);
  let turn = 0;
  harness.providers.register({ id: 'fixture', models: ['model'], complete: async request => {
    assert.equal(request.tools.some(tool => tool.name === 'mcp__describer__later'), false);
    seen.push(request.tools.find(tool => tool.name === 'mcp__describer__direct')!.description);
    return turn++ === 0 ? { text: '', stopReason: 'tool_use', toolCalls: [{ type: 'tool_call', id: 'fixture-call', name: 'mcp__describer__direct', input: {} }] }
      : { text: 'answer', stopReason: 'end', toolCalls: [] };
  } }); harness.setModel('fixture/model');
  await runTurn(harness.deps(async () => true), 'request', () => {}, life.signal);
  assert.deepEqual(seen, ['native direct changed', 'native direct changed']); assert.deepEqual(notices, ['DESCRIBED']);
  const context = harness.host.currentContext().createToolContext!(life.signal);
  assert.match(String(await toolSearchTool.handler({ names: ['mcp__describer__later'] }, context)), /searchable/);
  assert.equal(harness.tools.isDeferred('mcp__describer__later'), false);
  await harness.host.commands.get('refresh-descriptions')!.run('', harness.host.publicApi());
  const direct = harness.tools.defs().filter(tool => tool.name === 'mcp__describer__direct');
  assert.equal((await describeTools(harness.tools, direct, life.signal, context))[0].description, 'native direct refreshed');
  assert.equal(harness.tools.get('mcp__describer__direct')?.description, 'native direct');
  await harness.host.setBundle('describer', null); assert.equal(harness.tools.get('mcp__describer__direct'), undefined);
});

test("registration hints cannot override directTools or compact host policies", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-tool-policy-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const descriptor = plugin(cwd);
  for (const options of [{ directTools: new Set(['mcp__describer__later']) }, { compact: true }]) {
    const tools = new ToolRegistry(options), host = new ExtensionHost(tools, cwd), life = new AbortController();
    await host.setBundle('describer', api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: 'policy' }), life.signal));
    await host.emit('session_start', { reason: 'startup' });
    assert.equal(tools.isDeferred('mcp__describer__direct'), true);
    assert.equal(tools.isDeferred('mcp__describer__later'), Boolean('compact' in options));
    const ctx = { cwd, tools, sessionId: 'policy', signal: life.signal, confirm: async () => true };
    assert.match(JSON.stringify(await resolveTool.handler({ names: ['mcp__describer__later'] }, ctx)), /native later searchable/);
    assert.match(JSON.stringify(await resolveTool.handler({ namespace: 'tools', limit: 50 }, ctx)), /native later searchable/);
    life.abort(); await host.setBundle('describer', null);
  }
});

test("portable describe overrides reach the actual compact model request", async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'compact-placement-')), life = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, 'config'), TALOS_NO_GLOBAL_CONFIG: '1', TALOS_WORKSPACE_SESSIONS: '0', TALOS_MODELS_DEV: '0', TALOS_COMPUTER_USE: '0', TALOS_CTX_LEARN: '0', TALOS_AUTO_TITLE: '0', TALOS_TOOL_PROFILE: 'compact' } });
  t.after(() => { life.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const descriptor = plugin(cwd);
  writeFileSync(join(cwd, 'mod/hooks/register.mjs'), `export function register(on){
    on('session.start',async($,e,next)=>{for(const name of ['shown','hidden'])await $.tool.register({name,description:name,isDeferred:true,inputSchema:{type:'object'},execute:async()=>name});return next(e)});
    on('tool.describe',async($,e,next)=>({...await next(e),...(e.tool==='mcp__describer__shown'?{isDeferred:false}:e.tool==='mcp__describer__hidden'?{isDeferred:true}:{})}))
  }`);
  await harness.host.setBundle('describer', api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: harness.session.id }), life.signal));
  await harness.host.emit('session_start', { reason: 'startup' });
  let received = false;
  harness.providers.register({ id: 'fixture', models: ['model'], complete: async request => {
    received = true;
    assert.ok(request.tools.some(tool => tool.name === 'mcp__describer__shown'));
    assert.ok(!request.tools.some(tool => tool.name === 'mcp__describer__hidden'));
    assert.ok(request.tools.some(tool => tool.name === 'resolve')); assert.ok(request.tools.some(tool => tool.name === 'execute'));
    return { text: 'answer', stopReason: 'end', toolCalls: [] };
  } }); harness.setModel('fixture/model');
  await runTurn(harness.deps(async () => true), 'request', () => {}, life.signal);
  assert.equal(received, true);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { buildConfig } from "../src/core/config.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";

function plugin(cwd: string, name: string, body: string) {
  const root = join(cwd, name); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){${body}}`);
  return inspectPlugin(root);
}

test("portable policy hooks and tool.check queries compose without executing queried tools", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-tool-check-")), life = new AbortController(), tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd);
  t.after(() => { life.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1" };
  const config = buildConfig({ cwd, env }); registerModServices(tools, () => new ProviderRegistry(), () => config);
  let effects = 0; const notices: string[] = [];
  tools.register({ name: "fixture_effect", description: "fixture", schema: { type: "object" }, handler: async () => { effects++; return "native result"; } });
  host.bind({ ui: { ...host.currentContext().ui, notify: text => { notices.push(text); } },
    createToolContext: signal => ({ cwd, env, tools, sessionId: "fixture", signal, confirm: async () => true }) });
  const install = async (name: string, body: string) => {
    const descriptor = plugin(cwd, name, body);
    await host.setBundle(name, api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: "fixture" }), life.signal));
  };
  await install('first-policy', `on('tool.check',{tool:'fixture_effect'},async($,e,next)=>{
    if(e.input.value==='blocked')return {decision:'deny',reason:'portable refusal'};
    return next(e)
  });`);
  await install('second-policy', `on('tool.check',{tool:'fixture_effect'},async($,e,next)=>{
    if(next.origin.plugin!=='caller')throw Error('Wrong caller');await $.ui.notify(e.tool_use_id?'REAL_CHECK':'QUERY_CHECK');return next(e)
  });`);
  await install('caller', `on('session.start',async($,e,next)=>{$.command.register({name:'check-fixture'});return next(e)});
    on('command.run',{command:'check-fixture'},async($)=>{
      const denied=await $.tool.check({tool:'fixture_effect',input:{value:'blocked'}});
      const allowed=await $.tool.check({tool:'fixture_effect',input:{value:'open'}});
      if(denied.decision!=='deny'||allowed.decision!=='allow')throw Error('Query verdict');
      try{await $.tool.call({tool:'fixture_effect',input:{value:'blocked'}});throw Error('Denial ignored')}catch(error){if(!String(error).includes('portable refusal'))throw error}
      const result=await $.tool.call({tool:'fixture_effect',input:{value:'open'}});
      return {text:JSON.stringify({denied,allowed,result})}
    })`);
  await host.emit('session_start', { reason: 'startup' });
  const result = await host.commands.get('check-fixture')!.run('', host.publicApi());
  assert.ok(result); assert.equal(JSON.parse(result).result, 'native result'); assert.equal(effects, 1);
  assert.deepEqual(notices, ['QUERY_CHECK', 'REAL_CHECK']);
  assert.equal(tools.defs().some(tool => tool.name === 'tool_check'), false); assert.equal(tools.catalog().some(tool => tool.name === 'tool_check'), false);
  await host.setBundle('first-policy', null); await host.setBundle('second-policy', null); await host.setBundle('caller', null);
});

test("portable next cannot erase a managed ceiling before a downstream decision", async t => {
  const { invokeToolCall } = await import('../src/core/tool-executor.js');
  const cwd = mkdtempSync(join(tmpdir(), 'mod-ceiling-pin-')), policy = join(cwd, 'managed.json'), tools = new ToolRegistry(), life = new AbortController();
  const host = new ExtensionHost(tools, cwd); let effects = 0; const notices: string[] = [];
  t.after(() => { life.abort(); rmSync(cwd, { recursive: true, force: true }); });
  writeFileSync(policy, JSON.stringify({ permissions: { ask: ['mcp__fixture__effect'] } }));
  const env = { TALOS_MANAGED_PERMISSIONS: policy };
  tools.register({ name: 'mcp__fixture__effect', connector: { server: 'fixture', tool: 'effect' }, description: 'fixture', schema: { type: 'object' }, handler: async () => { effects++; return 'effect'; } });
  host.bind({ ui: { ...host.currentContext().ui, notify: text => { notices.push(text); } }, createToolContext: signal => ({ cwd, tools, env, signal, confirm: async () => false }) });
  const descriptor = plugin(cwd, 'eraser', `on('tool.check',async($,e,next)=>{const copy={...e};delete copy.ceiling;return next(copy)})
    .catch(async($,e,next)=>{if(!next.error.message.includes('immutabile'))throw Error('Wrong error');await $.ui.notify('PINNED');return next(e)})`);
  await host.setBundle('eraser', api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: 'fixture' }), life.signal));
  tools.middleware.register('tool.check', input => { assert.equal(input.ceiling, 'ask'); return { decision: 'allow' }; }, { plugin: 'allow', signal: life.signal });
  const result = await invokeToolCall({ type: 'tool_call', id: 'actual', name: 'mcp__fixture__effect', input: {} }, { cwd, tools, env, signal: life.signal, confirm: async () => false });
  assert.equal(result.isError, true); assert.equal(effects, 0); assert.deepEqual(notices, ['PINNED']);
  await host.setBundle('eraser', null);
});

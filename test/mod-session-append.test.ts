import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { Session } from "../src/core/session.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { visiblePromptText } from "../src/core/prompt-origin.js";
import { hookToolContext } from "../src/hooks/tool-context.js";
import { workerExtensionFactory } from "../src/gobidgroup/worker-extension-context.js";
import { modSessionAppend } from "../src/tools/mod-session-append.js";

function plugin(cwd: string, name: string, body: string) {
  const root = join(cwd, name); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){${body}}`);
  return inspectPlugin(root);
}

test("portable note append rewrites once, stores the pinned id and origin, and retains worker ownership", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-session-append-")), life = new AbortController(), workerLife = new AbortController();
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env });
  t.after(() => { life.abort(); workerLife.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  let confirms = 0; const notices: string[] = [];
  harness.host.bind({ ui: { ...harness.host.currentContext().ui, confirm: async () => { confirms++; return true; }, notify: text => { notices.push(text); } } });
  const install = async (name: string, body: string) => {
    const descriptor = plugin(cwd, name, body);
    await harness.host.setBundle(name, api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: harness.session.id }), life.signal));
  };
  await install('note-policy', `on('session.append',async($,e,next)=>{
    if(e.door!=='note'||e.origin.name!=='note-caller'||e.message.isMeta!==true)throw Error('Identity');
    if(e.message.content[0].text==='blocked')return {deny:'fixture refusal'};
    const result=await next({...e,message:{...e.message,content:[{type:'text',text:e.message.content[0].text+' amended'}]}});
    return {...result,uuid:'forged-result'}
  }).catch(async($,e,next)=>{if(!next.called)throw Error('No continuation');return next(e)});`);
  await install('note-caller', `on('session.start',async($,e,next)=>{$.command.register({name:'append-note-fixture'});return next(e)});
    on('command.run',{command:'append-note-fixture'},async($,e)=>{
      const result=await $.session.append({message:{type:'user',content:[{type:'text',text:e.args||'note'}]}});
      return {text:JSON.stringify(result)}
    })`);
  await harness.host.emit('session_start', { reason: 'startup' });
  const command = harness.host.commands.get('append-note-fixture')!;
  const result = JSON.parse((await command.run('', harness.host.publicApi()))!);
  const first = harness.session.nodeChain().find(node => node.id === result.uuid)!;
  assert.ok(first); assert.equal(visiblePromptText(first.message), 'note amended');
  assert.deepEqual(first.message.origin, { kind: 'plugin', name: 'note-caller' }); assert.equal(first.message.visibility, 'hidden');
  assert.equal(first.message.isMeta, true); assert.equal(harness.session.nodeCount, 1); assert.equal(confirms, 1);
  assert.equal(result.message.isMeta, true); assert.match(JSON.stringify(result.message.content), /PLUGIN_CONTEXT.*note-caller/s);
  const denied = JSON.parse((await command.run('blocked', harness.host.publicApi()))!);
  assert.deepEqual(denied, { deny: 'fixture refusal' }); assert.equal(harness.session.nodeCount, 1); assert.equal(confirms, 1);
  const worker = Session.create(harness.config.sessionDir), parentId = harness.session.id;
  const factory = workerExtensionFactory({ config: () => harness.config, roots: () => [], env, session: worker, tools: harness.tools.scoped({}), host: harness.host,
    signal: workerLife.signal, trusted: false, confirm: async () => true, guard() {}, commit: async () => {} });
  const child = JSON.parse((await hookToolContext.run(factory(life.signal), () => command.run('worker note', harness.host.publicApi())))!);
  assert.ok(worker.nodeChain().some(node => node.id === child.uuid)); assert.equal(worker.nodeCount, 1);
  assert.equal(harness.session.id, parentId); assert.equal(harness.session.nodeCount, 1);
  assert.equal(visiblePromptText(worker.nodeChain()[0].message), 'worker note amended');
  workerLife.abort(); await assert.rejects(hookToolContext.run(factory(life.signal), () => command.run('late', harness.host.publicApi())));
  assert.equal(worker.nodeCount, 1); assert.deepEqual(notices, []);
  assert.equal(harness.tools.defs().some(tool => tool.name === 'session_append'), false);
  const reloaded = Session.load(harness.config.sessionDir, harness.session.id);
  assert.ok(reloaded.nodeChain().some(node => node.id === result.uuid));
});

test("append validates roles, payloads and caller identity before invoking a session writer", async () => {
  let writes = 0;
  const ctx = { cwd: process.cwd(), sessionId: 'fixture', signal: new AbortController().signal, confirm: async () => true,
    appendSessionNote: (id: string, message: import('../src/core/types.js').Message) => { writes++; return { id, message }; } };
  for (const input of [
    { message: { type: 'assistant', content: [{ type: 'text', text: 'impersonation' }] } },
    { message: { type: 'system', content: [{ type: 'text', text: 'notice' }] } },
    { message: { type: 'user', content: [{ type: 'image', data: 'bytes' }] } },
    { message: { type: 'user', content: [{ type: 'text', text: 'x'.repeat(256001) }] } },
    { message: { type: 'user', content: [{ type: 'text', text: 'note' }] }, agentId: 'other' },
  ]) await assert.rejects(modSessionAppend.handler(input, ctx));
  await assert.rejects(modSessionAppend.handler({ message: { type: 'user', content: [{ type: 'text', text: 'note' }] } }, ctx), /plugin chiamante/);
  assert.equal(writes, 0);
});

test("retained main-session writer cannot append to a conversation switched during consent", async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'mod-note-switch-'));
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, 'config'), TALOS_NO_GLOBAL_CONFIG: '1', TALOS_WORKSPACE_SESSIONS: '0', TALOS_MODELS_DEV: '0', TALOS_COMPUTER_USE: '0' } });
  t.after(() => { harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const previous = harness.session;
  harness.host.bind({ ui: { ...harness.host.currentContext().ui, confirm: async () => { harness.newSession(); return true; } } });
  const context = harness.host.currentContext().createToolContext!(new AbortController().signal);
  await assert.rejects(harness.tools.middleware.withOrigin({ plugin: 'switcher', tier: 'user' }, () =>
    modSessionAppend.handler({ message: { type: 'user', content: [{ type: 'text', text: 'must not be stored' }] } }, context)), /conversazione.*cambiata/);
  assert.notEqual(harness.session.id, previous.id); assert.equal(previous.nodeCount, 0); assert.equal(harness.session.nodeCount, 0);
});

test("note append rechecks consent revocation and cancellation before the writer", async () => {
  const { ToolRegistry } = await import('../src/tools/registry.js');
  const tools = new ToolRegistry(), life = new AbortController(); let writes = 0, revoked = false;
  const ctx = { cwd: process.cwd(), tools, sessionId: 'fixture', signal: life.signal,
    confirm: async () => { revoked = true; return true; }, permissionDecision: () => revoked ? 'deny' as const : 'none' as const,
    appendSessionNote: (id: string, message: import('../src/core/types.js').Message) => { writes++; return { id, message }; } };
  const request = { message: { type: 'user', content: [{ type: 'text', text: 'fixture note' }] } };
  await assert.rejects(tools.middleware.withOrigin({ plugin: 'caller', tier: 'user' }, () => modSessionAppend.handler(request, ctx)), /regole correnti/);
  revoked = false;
  await assert.rejects(tools.middleware.withOrigin({ plugin: 'caller', tier: 'user' }, () => modSessionAppend.handler(request, { ...ctx, confirm: async () => { life.abort(); return true; } })));
  assert.equal(writes, 0);
});

test("note payload is redacted before consent, persistence and returned observations", async () => {
  const { ToolRegistry } = await import('../src/tools/registry.js');
  const tools = new ToolRegistry(), secret = 'sk-or-private-note-fixture-123456789', details: string[] = [];
  let stored: import('../src/core/types.js').Message | undefined;
  const ctx = { cwd: process.cwd(), tools, sessionId: 'fixture', env: { OPENROUTER_API_KEY: secret }, signal: new AbortController().signal,
    confirm: async (_action: string, detail: string) => { details.push(detail); return true; },
    appendSessionNote: (id: string, message: import('../src/core/types.js').Message) => { stored = message; return { id, message }; } };
  const output = await tools.middleware.withOrigin({ plugin: 'redacted', tier: 'user' }, () => modSessionAppend.handler({ message: {
    type: 'user', content: [{ type: 'text', text: 'sensitive: ' + secret }],
  } }, ctx));
  assert.ok(stored); assert.equal(details.length, 1);
  for (const value of [JSON.stringify(stored), String(output), ...details]) assert.ok(!value.includes(secret));
});

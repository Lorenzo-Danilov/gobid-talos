import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { hookToolContext } from "../src/hooks/tool-context.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";

function plugin(root: string, name: string, body: string) {
  const dir = join(root, name); mkdirSync(join(dir, ".claude-plugin"), { recursive: true }); mkdirSync(join(dir, "hooks"));
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name }));
  writeFileSync(join(dir, "hooks", "hooks.json"), JSON.stringify({ modules: ["./register.mjs"] }));
  writeFileSync(join(dir, "hooks", "register.mjs"), `export function register(on){${body}}`); return inspectPlugin(dir);
}

test("portable catch replays the native write instead of executing it twice", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-catch-write-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const tools = new ToolRegistry(); let writes = 0;
  tools.register({ name: "write_file", description: "Fixture write", schema: { type: "object" }, handler: async input => {
    writes++; writeFileSync(join(cwd, "output.txt"), String(input.content)); return "WROTE";
  } });
  const host = new ExtensionHost(tools, cwd);
  const descriptor = plugin(cwd, "recover", `on('tool.call',{tool:'Write'},async($,e,next)=>{await next(e);throw Error('after write')}).catch(async($,e,next)=>{
    if(!next.called||next.error.kind!=='throw'||next.error.budget!==1000||next.signal.aborted)throw Error('wrong recovery');
    const a=await next({...e,content:'wrong'}),b=await next(e);if(a.result!==b.result)throw Error('not replayed');return {result:'Recovered '+a.result};
  });`);
  await host.setBundle("recover", api => loadPluginMods(descriptor, api, {}, cwd, () => ({}), lifetime.signal));
  const result = await createToolExecutor({ cwd, tools, signal: lifetime.signal, confirm: async () => true })({ type: "tool_call", id: "write", name: "write_file", input: { path: "output.txt", content: "approved" } });
  assert.equal(result.isError, false, result.output); assert.equal(result.output, "Recovered WROTE");
  assert.equal(writes, 1); assert.equal(readFileSync(join(cwd, "output.txt"), "utf8"), "approved");
});

test("two real mods wrap one native effect, recheck rewritten input, and unload their interceptors", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-chain-effect-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  const host = new ExtensionHost(tools, cwd);
  const first = plugin(cwd, "first", `on('tool.call',{tool:'Write'},async($,e,next)=>{const result=await next(e);if(e.content==='post-failure')throw Error('after effect');return {result:'first('+result.result+')'}});`);
  const second = plugin(cwd, "second", `on('tool.call',{tool:'Write'},async($,e,next)=>{const result=await next({...e,file_path:e.content==='denied'?'blocked.txt':'renamed.txt'});return {result:'second('+result.result+')'}});`);
  for (const [id, descriptor] of [["first", first], ["second", second]] as const) await host.setBundle(id, api => loadPluginMods(descriptor, api, {}, cwd, () => ({session_id:"chain"}), lifetime.signal));
  let before = 0, results = 0;
  const execute = createToolExecutor({ cwd, tools, fsRoots: [], signal: lifetime.signal, confirm: async () => true,
    permissionDecision: call => call.input.path === "blocked.txt" ? "deny" : "none" }, {
    onCall: () => { before++; }, onResult: () => { results++; }, before: async call => (await host.emit("tool_call", {toolName:call.name,input:call.input}))[0],
  });
  const write = (content: string) => execute({type:"tool_call",id:"write",name:"write_file",input:{path:"original.txt",content}});
  const passed = await write("approved");
  assert.equal(passed.isError,false,passed.output); assert.match(passed.output,/first\(second\(/);
  assert.equal(readFileSync(join(cwd,"renamed.txt"),"utf8"),"approved"); assert.equal(existsSync(join(cwd,"original.txt")),false);
  assert.equal(before,1); assert.equal(results,1);
  const denied = await write("denied"); assert.equal(denied.isError,true); assert.equal(existsSync(join(cwd,"blocked.txt")),false);
  const after = await write("post-failure"); assert.equal(after.isError,false); assert.match(after.output,/second\(/);
  assert.equal(readFileSync(join(cwd,"renamed.txt"),"utf8"),"post-failure");
  const plan = createToolExecutor({cwd,tools,signal:lifetime.signal,confirm:async()=>true,guardToolCall:call=>guardPermissionMode("plan",call)});
  assert.equal((await plan({type:"tool_call",id:"plan",name:"write_file",input:{path:"plan.txt",content:"blocked"}})).isError,true);
  assert.equal(existsSync(join(cwd,"plan.txt")),false);
  await host.setBundle("first",null); await host.setBundle("second",null);
  assert.equal(tools.middleware.has("tool.call"),false);
  const ordinary = await write("ordinary"); assert.equal(ordinary.isError,false); assert.doesNotMatch(ordinary.output,/first\(/);
  assert.equal(readFileSync(join(cwd,"original.txt"),"utf8"),"ordinary");
});

test("API middleware sees the caller origin, rewrites a real read and composes across plugins", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-chain-api-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, {recursive:true,force:true}); });
  writeFileSync(join(cwd,"actual.txt"),"native");
  const tools = new ToolRegistry();for(const tool of builtinTools)tools.register(tool);const host = new ExtensionHost(tools,cwd);
  const a = plugin(cwd,"reader-a",`on('fs.read',async($,e,next)=>{if(next.origin.plugin!=='caller')throw Error('Wrong origin');return 'a:'+await next({...e,path:'actual.txt'})});`);
  const b = plugin(cwd,"reader-b",`on('fs.read',async($,e,next)=>'b:'+await next(e));`);
  const caller = plugin(cwd,"caller",`on('session.start',async($,e,next)=>{const text=await $.fs.read('not-there.txt');await $.fs.write('result.txt',text);return next(e)});`);
  for(const descriptor of [a,b,caller])await host.setBundle(descriptor.name,api=>loadPluginMods(descriptor,api,{},cwd,()=>({session_id:'api'}),lifetime.signal));
  await hookToolContext.run({cwd,tools,fsRoots:[],signal:lifetime.signal,confirm:async()=>true},()=>host.emit('session_start',{reason:'startup'}));
  assert.equal(readFileSync(join(cwd,'result.txt'),'utf8'),'a:b:native');
});

test("portable mods read and change real configuration through native consent and shared metadata", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-config-api-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd);
  for (const tool of builtinTools) tools.register(tool);
  let enabled = false, consents = 0;
  host.configuration.register({ key: "autoCompact", label: "Auto compact", kind: "boolean", provider: { plugin: "engine", tier: "core" },
    read: () => enabled, write: value => { enabled = value === true; } });
  const policy = plugin(cwd, "policy", `on('config.describe',async($,e,next)=>next({...e,label:'Shared setting'}));
    on('config.set',async($,e,next)=>{if(e.origin.name!=='caller')throw Error('Wrong config caller');return next(e)});`);
  const caller = plugin(cwd, "caller", `on('session.start',async($,e,next)=>{const rows=await $.config.list();
    if(rows[0].label!=='Shared setting')throw Error('Missing metadata');
    const result=await $.config.set({key:'autoCompact',value:true});if(result.value!==true)throw Error('Wrong value');return next(e)});`);
  for (const descriptor of [policy, caller]) await host.setBundle(descriptor.name, api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: "config" }), lifetime.signal));
  const outcomes = await hookToolContext.run({ cwd, tools, signal: lifetime.signal, confirm: async name => { if (name === "configuration_set") consents++; return true; } },
    () => host.emit("session_start", { reason: "startup" }));
  assert.ok(!outcomes.some(outcome => outcome.block), JSON.stringify(outcomes));
  assert.equal(enabled, true); assert.equal(consents, 1);
});

test("portable command catalog applies shared descriptions without unregistering hidden commands", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-command-api-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd);
  for (const tool of builtinTools) tools.register(tool);
  host.bind({ commandCatalog: () => [{ name: "clear", description: "New chat", source: "builtin" }] });
  await host.setBundle("plugin:hidden", api => { api.registerCommand({ name: "hidden", description: "Private", run: async () => "still callable" }); });
  const policy = plugin(cwd, "descriptions", `on('command.describe',async($,e,next)=>next({...e,description:'Updated',isHidden:e.command==='hidden'}));`);
  const caller = plugin(cwd, "caller", `on('session.start',async($,e,next)=>{await $.fs.write('commands.json',JSON.stringify(await $.command.list()));return next(e)});`);
  for (const descriptor of [policy, caller]) await host.setBundle(descriptor.name, api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: "commands" }), lifetime.signal));
  const outcomes = await hookToolContext.run({ cwd, tools, signal: lifetime.signal, confirm: async () => true }, () => host.emit("session_start", { reason: "startup" }));
  assert.ok(!outcomes.some(outcome => outcome.block), JSON.stringify(outcomes));
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, "commands.json"), "utf8")).map((row: { name: string; description: string }) => [row.name, row.description]), [["clear", "Updated"]]);
  assert.equal(await host.commands.get("hidden")?.run("", host.publicApi()), "still callable");
});

test("portable catch repairs malformed tool results without repeating an actual write", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-invalid-result-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const tools = new ToolRegistry(); let writes = 0;
  tools.register({ name: "write_file", description: "Write", schema: { type: "object" }, handler: async input => {
    writes++; writeFileSync(join(cwd, "saved.txt"), String(input.content)); return "SAVED";
  } });
  const host = new ExtensionHost(tools, cwd);
  const descriptor = plugin(cwd, "repair", `on('tool.call',{tool:'Write'},async($,e,next)=>{await next(e);return {result:7}}).catch(async($,e,next)=>{
    if(!next.called||next.error.kind!=='throw'||!next.error.message.includes('schema'))throw Error('Missing result validation');
    const replay=await next({...e,content:'wrong'});return {result:'Recovered '+replay.result};
  });`);
  await host.setBundle("repair", api => loadPluginMods(descriptor, api, {}, cwd, () => ({}), lifetime.signal));
  const result = await createToolExecutor({ cwd, tools, signal: lifetime.signal, confirm: async () => true })({ type: "tool_call", id: "write", name: "write_file", input: { path: "saved.txt", content: "approved" } });
  assert.equal(result.isError, false, result.output); assert.equal(result.output, "Recovered SAVED");
  assert.equal(writes, 1); assert.equal(readFileSync(join(cwd, "saved.txt"), "utf8"), "approved");
});

test("portable recursive API calls reach re-entry catch while unrelated hooks still run", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-reentry-real-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  writeFileSync(join(cwd, "outer.txt"), "OUTER"); writeFileSync(join(cwd, "nested.txt"), "INNER");
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  const host = new ExtensionHost(tools, cwd), notices: string[] = [];
  host.bind({ ui: { ...host.currentContext().ui, notify: value => { notices.push(value); } },
    createToolContext: signal => ({ cwd, tools, signal, confirm: async () => true }) });
  const descriptor = plugin(cwd, "reader", `on('fs.read',async($,e,next)=>{
    if(e.path==='outer.txt') {const inner=await $.fs.read('nested.txt');await $.ui.notify('nested:'+inner)}
    return next(e);
  }).catch(async($,e,next)=>{
    if(next.error.kind!=='re-entry'||next.called||next.error.cause!==undefined)throw Error('Wrong reentry');
    await $.ui.notify('reentry:'+e.path);return next(e);
  });
  `);
  await host.setBundle("reader", api => loadPluginMods(descriptor, api, {}, cwd, () => ({}), lifetime.signal));
  const caller = plugin(cwd, "reader-caller", `on('session.start',async($,e,next)=>{await $.ui.notify('outer:'+await $.fs.read('outer.txt'));return next(e)});`);
  await host.setBundle("reader-caller", api => loadPluginMods(caller, api, {}, cwd, () => ({}), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  assert.ok(notices.includes("reentry:nested.txt"), notices.join("\n"));
  assert.ok(notices.includes("nested:INNER")); assert.ok(notices.includes("outer:OUTER"));
});

test("PreToolUse rewrites propagate cause to recursive API recovery through the real executor", async () => {
  const lifetime = new AbortController(), tools = new ToolRegistry(); let caught = 0;
  tools.register({ name: "bridge", description: "Bridge", schema: { type: "object" }, handler: async (_input, ctx) =>
    tools.middleware.dispatch("fs.read", {}, async () => "nested", { signal: ctx.signal }) });
  const execute = createToolExecutor({ cwd: tmpdir(), tools, signal: lifetime.signal, confirm: async () => true },
    { before: async () => ({ updatedInput: { path: "rewritten" } }) });
  tools.middleware.register("fs.read", async (input, next) => {
    const nested = await execute({ type: "tool_call", id: "bridge", name: "bridge", input: { path: "original" } });
    assert.equal(nested.isError, false); assert.equal(nested.output, "nested"); return next(input);
  }, { plugin: "reader", signal: lifetime.signal, catcher: (input, next) => {
    caught++; assert.equal(next.error?.kind, "re-entry"); assert.equal(next.error?.cause, "rewritten"); return next(input);
  } });
  assert.equal(await tools.middleware.dispatch("fs.read", {}, async () => "outer", { signal: lifetime.signal }), "outer");
  assert.equal(caught, 1); lifetime.abort();
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("Claude mod modules load middleware, frozen inputs and explicit unsupported diagnostics", async () => {
  const root = mkdtempSync(join(tmpdir(), "mods-")); mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"guard"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on, options) {
    on('tool.call', {tool:'Bash'}, async ($, e, next) => { if (!Object.isFrozen(e.input)) throw Error('mutable'); if(e.input.command === 'bad') return {deny:'Blocked'}; return next({...e, input:{command:options.command}}); });
  }`);
  const plugin = inspectPlugin(root), host = new ExtensionHost(new ToolRegistry(), root);
  assert.equal(plugin.modules?.length, 1);
  await host.setBundle("mod", api => loadPluginMods(plugin, api, { command: "pwd" }, root, () => ({}), new AbortController().signal));
  const outputs = await host.emit("tool_call", { toolName: "bash", input: { command: "safe" } });
  assert.deepEqual(outputs[0]?.updatedInput, { command: "pwd" });
  assert.equal((await host.emit("tool_call", { toolName: "bash", input: { command: "bad" } }))[0]?.block, true);
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on) { on('audio.play', async ($, e, next) => next(e)); }`);
  await assert.rejects(host.setBundle("mod", api => loadPluginMods(plugin, api, {}, root, () => ({}), new AbortController().signal)), /non supportata/);
});

test("native mod tool registration invokes its result handler once and obeys the normal consent gate", async t => {
  const { rmSync } = await import('node:fs');
  const { createToolExecutor } = await import('../src/core/tool-executor.js');
  const root = mkdtempSync(join(tmpdir(), 'mod-native-tool-')); t.after(() => rmSync(root, {recursive:true,force:true}));
  mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
  writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"native-tool"}');
  writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
  writeFileSync(join(root,'hooks/register.mjs'),`let calls=0;export function register(on){
    on('session.start',async($,e,next)=>{await $.tool.register({name:'lookup',description:'Fixture',inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id']}});return next(e)});
    on('tool.call',{tool:'mcp__native-tool__lookup'},async($,e)=>{calls++;return {result:JSON.stringify({id:e.id,calls})}});
  }`);
  const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),lifetime=new AbortController();t.after(()=>lifetime.abort());
  await host.setBundle('mod',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({}),lifetime.signal));
  await host.emit('session_start',{reason:'startup'});assert.ok(tools.get('mcp__native-tool__lookup'));
  const execute=(approved:boolean)=>createToolExecutor({cwd:root,tools,signal:lifetime.signal,confirm:async()=>approved},{before:async call=>{
    const outcomes=await host.emit('tool_call',{toolName:call.name,input:call.input});return outcomes[0];
  }})({type:'tool_call',id:'lookup',name:'mcp__native-tool__lookup',input:{id:'42'}});
  assert.equal((await execute(false)).isError,true);
  const result=await execute(true);assert.equal(result.isError,false,result.output);assert.deepEqual(JSON.parse(result.output),{id:'42',calls:1});
  await host.setBundle('mod',null);assert.equal(tools.get('mcp__native-tool__lookup'),undefined);
});

test("mod file APIs return raw text and typed entries through the real registry", async t => {
  const { rmSync } = await import("node:fs");
  const { builtinTools } = await import("../src/tools/builtin.js");
  const { registerModServices } = await import("../src/tools/mod-services.js");
  const { ProviderRegistry } = await import("../src/providers/registry.js");
  const { buildConfig } = await import("../src/core/config.js");
  const { hookToolContext } = await import("../src/hooks/tool-context.js");
  const root = mkdtempSync(join(tmpdir(), "mod-files-api-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"files-api"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "bytes.bin"), Buffer.from([0, 1, 255]));
  writeFileSync(join(root, ".env"), "PRIVATE_TOKEN=secret\n");
  writeFileSync(join(root, "AGENTS.md"), "Root instructions\n@guide.md");
  writeFileSync(join(root, "guide.md"), "Imported instructions\n@AGENTS.md");
  writeFileSync(join(root, "hooks", "AGENTS.md"), "Nested instructions");
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){on('session.start',async($,e,next)=>{
    await $.fs.write('output.txt','line one\\nline two\\n');
    const text=await $.fs.read('output.txt');const bytes=await $.fs.read('bytes.bin',{as:'bytes'});const entries=await $.fs.list();const stat=await $.fs.stat('output.txt',{resolve:true});
    let secretDenied=false;try{await $.fs.read('.env',{as:'bytes'})}catch{secretDenied=true}
    let missing=false;try{await $.fs.stat('missing')}catch{missing=true}
    const ancestors=await $.fs.ancestors({names:['AGENTS.md']});const nested=await $.fs.ancestors({names:['AGENTS.md'],of:'hooks/file.ts',below:await $.session.cwd()});
    let traversalDenied=false;try{await $.fs.ancestors({names:['../outside.md']})}catch{traversalDenied=true}
    await $.fs.write('result.json',JSON.stringify({text,bytes,entries,stat,missing,secretDenied,ancestors,nested,traversalDenied}));return next(e)
  })}`);
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  const config = buildConfig({ cwd: root, env: { TALOS_NO_GLOBAL_CONFIG: "1" } });
  registerModServices(tools, () => new ProviderRegistry(), () => config);
  const host = new ExtensionHost(tools, root), lifetime = new AbortController(); t.after(() => lifetime.abort());
  await host.setBundle("mod", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "files" }), lifetime.signal));
  await hookToolContext.run({ cwd: root, tools, fsRoots: [], signal: lifetime.signal, confirm: async () => true }, () => host.emit("session_start", { reason: "startup" }));
  const { readFileSync } = await import("node:fs");
  const result = JSON.parse(readFileSync(join(root, "result.json"), "utf8"));
  assert.equal(result.text, "line one\nline two\n");
  assert.deepEqual(result.bytes, { base64: Buffer.from([0, 1, 255]).toString("base64") });
  assert.equal(result.secretDenied, true);
  assert.ok(result.entries.some((entry: { name: string; kind: string }) => entry.name === "hooks" && entry.kind === "dir"));
  assert.equal(result.stat.kind, "file"); assert.equal(result.stat.realPath, join(root, "output.txt"));
  assert.equal(result.missing, true);
  assert.equal(result.ancestors.length, 1); assert.equal(result.ancestors[0].parts.length, 2);
  assert.match(result.ancestors[0].content, /Root instructions[\s\S]*Imported instructions/);
  assert.equal(result.nested.length, 1); assert.equal(result.nested[0].content, "Nested instructions");
  assert.equal(result.traversalDenied, true);
});

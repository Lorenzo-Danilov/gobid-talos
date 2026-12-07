import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { validateModResult } from "../src/plugins/mod-results.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { buildConfig } from "../src/core/config.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";

const contracts: [string, Record<string, unknown>, unknown, unknown][] = [
  ["fs.read", {}, "text", 1],
  ["fs.read", { as: "bytes" }, { base64: "YQ==" }, { base64: "%%%" }],
  ["fs.write", {}, undefined, true],
  ["fs.exists", {}, true, "true"],
  ["fs.list", {}, [{ name: "a", kind: "file" }], [{ name: "a", kind: "unknown" }]],
  ["fs.stat", {}, { exists: true, kind: "file", size: 1, mtimeMs: 0, isLink: false }, { exists: true, kind: "file", size: -1 }],
  ["fs.ancestors", {}, [{ dir: "/", name: "A.md", content: "a", parts: [{ path: "/A.md", content: "a" }] }], [{ dir: "/" }]],
  ["mcp.connect", {}, "connected", { connected: true }],
  ["mcp.call", {}, '{"deny":"tool data"}', { content: [] }],
  ["process.run", {}, { stdout: "ok", stderr: "", exitCode: 3, signal: null }, { stdout: "ok", stderr: "", exitCode: "0" }],
  ["http.fetch", {}, { ok: false, status: 503, statusText: "Unavailable", url: "https://example.com", headers: {}, text: "error" }, { status: 200, text: "ok" }],
  ["model.complete", {}, { isAnswered: true, text: "ok", model: "fixture" }, { isAnswered: true, text: 7 }],
  ["model.fork", {}, { isAnswered: false, reason: "api-error", model: "fixture" }, { isAnswered: "false" }],
  ["model.classify", { labels: ["yes", "no"] }, "yes", "maybe"],
  ["prompt.read", {}, { text: "abc", cursor: 2 }, { text: "a", cursor: 9 }],
  ["prompt.fill", {}, { text: "", cursor: 0, isFilled: false }, { text: "", cursor: 0 }],
  ["prompt.suggest", {}, { isShown: true }, { isShown: 1 }],
];

test("typed mod API results reject malformed values and accept explicit refusals", () => {
  for (const [event, input, valid, invalid] of contracts) {
    assert.doesNotThrow(() => validateModResult(event, input, valid), event);
    assert.throws(() => validateModResult(event, input, invalid), /non valid/, event);
    assert.doesNotThrow(() => validateModResult(event, input, { deny: "refused" }), event);
    assert.throws(() => validateModResult(event, input, { deny: 7 }), /non valid/, event);
  }
});

function plugin(root: string, name: string, body: string) {
  const path = join(root, name); mkdirSync(join(path, ".claude-plugin"), { recursive: true }); mkdirSync(join(path, "hooks"));
  writeFileSync(join(path, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
  writeFileSync(join(path, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(path, "hooks/register.mjs"), `export function register(on){${body}}`);
  return inspectPlugin(path);
}

test("byte and array observations reject noncanonical encodings and holes", () => {
  assert.throws(() => validateModResult("fs.read", { as: "bytes" }, { base64: "AB==" }), /non valido/);
  assert.throws(() => validateModResult("fs.list", {}, new Array(2)), /non valido/);
});

test("portable API recovery preserves file, process, HTTP and model effects exactly once", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-api-result-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  let requests = 0, models = 0, writes = 0;
  const server = createServer((req, res) => { requests++; req.resume(); res.end("accepted"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const tools = new ToolRegistry(), providers = new ProviderRegistry();
  for (const tool of builtinTools) tools.register(tool.name === "write_file" ? { ...tool, handler: async (input, ctx) => { writes++; return tool.handler(input, ctx); } } : tool);
  providers.register({ id: "fixture", models: ["tiny"], complete: async request => { models++; return {
    text: request.system.includes("Classify the text") ? "yes" : "answer", toolCalls: [], stopReason: "end", usage: { inputTokens: 1, outputTokens: 1 },
  }; } });
  const config = buildConfig({ cwd, model: "fixture/tiny", env: { TALOS_NO_GLOBAL_CONFIG: "1" } });
  registerModServices(tools, () => providers, () => config);
  const host = new ExtensionHost(tools, cwd), notices: string[] = [];
  host.bind({ ui: { ...host.currentContext().ui, notify: value => { notices.push(value); } }, createToolContext: signal => ({
    cwd, tools, signal, sessionId: "main", sessionDir: config.sessionDir, fsRoots: [], confirm: async () => true,
    modelContext: { model: "fixture/tiny", system: "Fixture", messages: [{ role: "user", content: [{ type: "text", text: "Request" }] }] },
  }) });
  writeFileSync(join(cwd, "AGENTS.md"), "Instructions");
  const events = ["fs.write", "fs.read", "fs.exists", "fs.list", "fs.stat", "fs.ancestors", "process.run", "http.fetch", "model.complete", "model.fork", "model.classify", "prompt.read", "prompt.fill", "prompt.suggest"];
  const repair = plugin(cwd, "repair", `for(const name of ${JSON.stringify(events)})on(name,async($,e,next)=>{await next(e);return 7}).catch(async($,e,next)=>{
    if(next.error.kind!=='throw'||!next.called||!next.error.message.includes('non valido'))throw Error('Wrong validation:'+name);
    await $.ui.notify('recovered:'+name);return next(e);
  });`);
  const caller = plugin(cwd, "caller", `on('session.start',async($,e,next)=>{
    await $.fs.write('saved.txt','approved');
    if(await $.fs.read('saved.txt')!=='approved')throw Error('Read');
    if((await $.fs.read('saved.txt',{as:'bytes'})).base64!=='YXBwcm92ZWQ=')throw Error('Bytes');
    if(!await $.fs.exists('saved.txt'))throw Error('Exists');
    if(!(await $.fs.list('.')).some(x=>x.name==='saved.txt'))throw Error('List');
    if((await $.fs.stat('saved.txt')).kind!=='file')throw Error('Stat');
    if(!(await $.fs.ancestors({names:['AGENTS.md']})).length)throw Error('Ancestors');
    const process=await $.process.run([${JSON.stringify(process.execPath)},'-e',"require('fs').appendFileSync('process.txt','once');process.stdout.write('done')"]);
    if(process.exitCode!==0||process.stdout!=='done')throw Error('Process');
    if((await $.http.fetch(${JSON.stringify(url)},{method:'POST',body:'data'})).text!=='accepted')throw Error('HTTP');
    if((await $.model.complete({prompt:'Question'})).text!=='answer')throw Error('Complete');
    if((await $.model.fork({prompt:'Question'})).text!=='answer')throw Error('Fork');
    if(await $.model.classify('Question',['yes','no'])!=='yes')throw Error('Classify');
    if((await $.prompt.read()).text!=='')throw Error('Draft');
    if((await $.prompt.fill({text:'Draft'})).isFilled!==false)throw Error('Headless fill');
    if((await $.prompt.suggest({text:'Next request'})).isShown!==false)throw Error('Headless suggestion');
    await $.ui.notify('ALL_RESULTS_OK');return next(e);
  });`);
  for (const descriptor of [repair, caller]) await host.setBundle(descriptor.name, api => loadPluginMods(descriptor, api, {}, cwd, () => ({ session_id: "main" }), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  assert.ok(notices.includes("ALL_RESULTS_OK"), notices.join("\n"));
  for (const event of events) assert.ok(notices.includes("recovered:" + event), event);
  assert.equal(writes, 1); assert.equal(requests, 1); assert.equal(models, 3);
  assert.equal(readFileSync(join(cwd, "process.txt"), "utf8"), "once");
});

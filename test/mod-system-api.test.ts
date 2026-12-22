import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { hookToolContext } from "../src/hooks/tool-context.js";
import { maxConcurrentSubagents } from "../src/core/subagent-limit.js";

const fixtureResolved = { provider: { id: "fixture", models: ["model"], complete: async () => ({ text: "streamed reply", toolCalls: [], stopReason: "end" }) }, modelId: "model" };
const fixtureProviders = { resolve: () => fixtureResolved, refreshModels: async () => {} } as never;
const WASM_ADD = "AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=";

async function runMod(t: import("node:test").TestContext, body: string, setup?: (cwd: string) => void, confirm: (action: string, detail: string) => Promise<boolean> = async () => true, hooks = "") {
  const cwd = mkdtempSync(join(tmpdir(), "mod-system-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  setup?.(cwd);
  const root = join(cwd, "plugin"); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"sys"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){${hooks}on('session.start',async($,e,next)=>{try{const out=await (async()=>{${body}})();$.ui.notify(JSON.stringify({ok:out}))}catch(error){$.ui.notify(JSON.stringify({error:String(error.message??error)}))}return next(e)});}`);
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  registerModServices(tools, () => fixtureProviders, () => ({ model: "fixture/model" }) as never);
  const host = new ExtensionHost(tools, cwd), notices: string[] = [];
  host.bind({ ui: { confirm: async () => true, input: async () => null, select: async () => null, notify: text => notices.push(text), setStatus() {}, setWidget() {} } });
  await host.setBundle("sys", api => loadPluginMods(inspectPlugin(root), api, { level: "high" }, join(cwd, "data"), () => ({ session_id: "sys-session" }), lifetime.signal));
  const asked: string[] = [];
  await hookToolContext.run({ cwd, tools, fsRoots: [], signal: lifetime.signal, sessionId: "sys-session",
    confirm: async (action: string, detail: string) => { asked.push(action + ":" + detail); return confirm(action, detail); } } as never, () => host.emit("session_start", { reason: "startup" }));
  return { cwd, asked, shown: JSON.parse(notices.at(-1) ?? "{}") as { ok?: unknown; error?: string } };
}

test("fs.remove, fs.rename and fs.copy change real files and always ask first", async t => {
  const run = await runMod(t, `await $.fs.copy('a.txt','b.txt');await $.fs.rename('b.txt','c.txt');await $.fs.remove('a.txt');return await $.fs.exists('c.txt')`,
    cwd => writeFileSync(join(cwd, "a.txt"), "alpha"));
  assert.deepEqual(run.shown, { ok: true });
  assert.equal(existsSync(join(run.cwd, "a.txt")), false); assert.equal(readFileSync(join(run.cwd, "c.txt"), "utf8"), "alpha");
  assert.deepEqual(run.asked.filter(item => item.startsWith("file_change")), ["file_change:copia a.txt -> b.txt", "file_change:rinomina b.txt -> c.txt", "file_change:rimuovi a.txt"]);
});

test("a denied fs.remove leaves the file in place", async t => {
  const run = await runMod(t, `await $.fs.remove('keep.txt');return 'removed'`, cwd => writeFileSync(join(cwd, "keep.txt"), "x"), async action => action !== "file_change");
  assert.match(String(run.shown.error), /negata/);
  assert.equal(existsSync(join(run.cwd, "keep.txt")), true);
});

test("process.open keeps stdin open, reads pieces and reports the exit", async t => {
  const run = await runMod(t, `const {token}=await $.process.open({argv:[process.execPath,'-e','process.stdin.on("data",d=>process.stdout.write("got:"+d));process.stdin.on("end",()=>process.exit(7))']});
    await $.process.send({token,text:'hello'});const first=await $.process.read({token});await $.process.end({token});
    let piece=await $.process.read({token});while(!piece.exit)piece=await $.process.read({token});await $.process.close({token});
    const env=await $.process.hookEnv();return {first,exit:piece.exit,env:{root:!!env.CLAUDE_PLUGIN_ROOT,option:env.CLAUDE_PLUGIN_OPTION_LEVEL}}`);
  assert.deepEqual(run.shown, { ok: { first: { stream: "stdout", text: "got:hello" }, exit: { code: 7, signal: null }, env: { root: true, option: "high" } } });
  assert.ok(run.asked.some(item => item.startsWith("bash:")));
});

test("vcs.detect, status, diff and list read a real git repository", async t => {
  const run = await runMod(t, `const copy=await $.vcs.detect({path:'.'});const status=await $.vcs.status({path:'.'});const diff=await $.vcs.diff({path:'.',vcs:'git',base:'head'});
    const list=await $.vcs.list({path:'.'});return {vcs:copy.vcs,branch:copy.branch,changes:status.changes,files:diff.files.map(f=>[f.path,f.added,f.removed,f.isUntracked]),trees:list.length}`, cwd => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
    git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
    writeFileSync(join(cwd, ".gitignore"), "plugin/\ndata/\n.gitignore\n");
    writeFileSync(join(cwd, "one.txt"), "1\n"); git("add", "one.txt"); git("commit", "-q", "-m", "init");
    writeFileSync(join(cwd, "one.txt"), "1\n2\n"); writeFileSync(join(cwd, "new.txt"), "n");
  });
  const shown = run.shown.ok as { vcs: string; branch: string; changes: unknown[]; files: unknown[]; trees: number };
  assert.equal(shown.vcs, "git"); assert.equal(shown.branch, "main"); assert.equal(shown.trees, 1);
  assert.deepEqual(shown.changes, [{ path: "one.txt", state: "modified" }, { path: "new.txt", state: "untracked" }]);
  assert.deepEqual(shown.files, [["one.txt", 1, 0, false], ["new.txt", 0, 0, true]]);
});

test("wasm.compile accepts bytes and a project path, agent.limits and agent.call answer", async t => {
  const run = await runMod(t, `const bytes=Uint8Array.from(atob('${WASM_ADD}'),c=>c.charCodeAt(0));const a=await $.wasm.compile(bytes);const b=await $.wasm.compile('add.wasm');
    const sum=(await WebAssembly.instantiate(b)).exports.add(2,3);const limits=await $.agent.limits();const call=await $.agent.call({tool:'Read',input:{path:'note.txt'}});
    return {a:a instanceof WebAssembly.Module,sum,limits,read:call.text.includes('hello')}`, cwd => {
    writeFileSync(join(cwd, "add.wasm"), Buffer.from(WASM_ADD, "base64")); writeFileSync(join(cwd, "note.txt"), "hello");
  });
  assert.deepEqual(run.shown, { ok: { a: true, sum: 5, limits: { concurrent: maxConcurrentSubagents(process.env), depth: 3, isBackgroundEnabled: true }, read: true } });
});

test("vcs.isolate makes a real worktree that vcs.release removes, and a mod can answer vcs.detect itself", async t => {
  const run = await runMod(t, `const made=await $.vcs.isolate({name:'trial',from:'.',for:'agent',base:'head'});const listed=(await $.vcs.list({path:'.'})).length;
    const released=await $.vcs.release({path:made.path,name:'trial',vcs:'git',isDiscard:true,reason:'done'});const after=(await $.vcs.list({path:'.'})).length;
    return {branch:made.branch,listed,released,after}`, cwd => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
    git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
    writeFileSync(join(cwd, ".gitignore"), "plugin/\ndata/\n.talos/\n"); writeFileSync(join(cwd, "one.txt"), "1"); git("add", "."); git("commit", "-q", "-m", "init");
  });
  assert.deepEqual(run.shown, { ok: { branch: "talos/trial", listed: 2, released: { isReleased: true }, after: 1 } });
  assert.ok(run.asked.some(item => item.startsWith("bash:") && item.includes("worktree")));
});

test("a mod hooking vcs.detect answers for a custom version control", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-vcs-hook-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const root = join(cwd, "plugin"); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"jj"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
 on('vcs.detect',async($,e,next)=>({vcs:'jj',root:e.path,mainRoot:null,revision:'abc',branch:null,defaultBranch:'trunk',remote:null}));
 on('session.start',async($,e,next)=>{const copy=await $.vcs.detect({path:'.'});$.ui.notify(copy.vcs+':'+copy.defaultBranch);return next(e)});}`);
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  registerModServices(tools, () => ({}) as never, () => ({ model: "fixture/model" }) as never);
  const host = new ExtensionHost(tools, cwd), notices: string[] = [];
  host.bind({ ui: { confirm: async () => true, input: async () => null, select: async () => null, notify: text => notices.push(text), setStatus() {}, setWidget() {} } });
  await host.setBundle("jj", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), lifetime.signal));
  await hookToolContext.run({ cwd, tools, fsRoots: [], signal: lifetime.signal, sessionId: "s", confirm: async () => true } as never, () => host.emit("session_start", { reason: "startup" }));
  assert.deepEqual(notices, ["jj:trunk"]);
});

test("model.stream yields the answer a model.complete hook gives and exposes result; http.stream pieces a local response", async t => {
  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("x".repeat(20000)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const run = await runMod(t, `const parts=[];const reply=$.model.stream({prompt:'hi'});for await(const piece of reply)parts.push(piece.text);const result=await reply.result;
    const sizes=[];const http=$.http.stream('http://127.0.0.1:${port}/');let step=await http.next();while(!step.done){sizes.push(step.value.text.length);step=await http.next();}
    return {parts,text:result.text,sizes,status:step.value.status}`);
  const shown = run.shown as { ok?: { parts: string[]; text: string; sizes: number[]; status: number }; error?: string };
  if (shown.error) assert.fail(shown.error);
  assert.deepEqual(shown.ok!.parts, [shown.ok!.text]);
  assert.equal(shown.ok!.status, 200);
  assert.equal(shown.ok!.sizes.reduce((a, b) => a + b, 0) > 0, true);
});

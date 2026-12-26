import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { backgroundManager } from "../src/core/background.js";
import { buildConfig, compactToolSystem, TALOS_SYSTEM } from "../src/core/config.js";
import { ExecutionGuidance } from "../src/core/execution-guidance.js";
import { CAPABILITY_AUTHORING_GUIDANCE } from "../src/plugins/authoring-guidance.js";
import { runTurn } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import { effectiveToolName, isRoutineBatch } from "../src/core/effort.js";
import { visibleOutputPages } from "../src/core/tool-artifacts.js";
import { disposeProgramKernels } from "../src/tools/program.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AgentEvent, CompletionRequest, Provider, Tool, ToolContext } from "../src/core/types.js";

after(disposeProgramKernels);
const call = (name: string, input: Record<string, unknown> = {}) => ({ type: "tool_call" as const, name, input, id: crypto.randomUUID() });
const fake = (name: string, extras: Partial<Tool> = {}): Tool => ({ name, description: name,
  schema: { type: "object", properties: {} }, handler: async () => "ok", ...extras } as Tool);
function fixture(env: NodeJS.ProcessEnv = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-protocol-"));
  const tools = createToolRegistry(env);
  const ctx: ToolContext = { cwd, tools, sessionId: cwd, signal: new AbortController().signal, confirm: async () => true };
  const exec = createToolExecutor(ctx);
  const resolve = async (input: Record<string, unknown> = {}) => {
    const result = await exec(call("resolve", input));
    return { result, data: JSON.parse(result.output) };
  };
  const operation = (tool: string, args: Record<string, unknown> = {}, revision = tools.revision) =>
    exec(call("execute", { mode: "call", revision, tool, args }));
  const program = (code: string, extra: Record<string, unknown> = {}) =>
    exec(call("execute", { mode: "program", revision: tools.revision, code, ...extra }));
  return { cwd, tools, ctx, exec, resolve, operation, program };
}

test("compact: two stable entries, standard/full rollback and host compatibility", async () => {
  const f = fixture();
  const before = f.tools.defs();
  assert.deepEqual(before.map(t => t.name), ["resolve", "execute"]);
  const resolved = await f.resolve({ capabilities: ["process.run", "process.observe"] });
  assert.equal(resolved.data.status, "ready");
  assert.deepEqual(resolved.data.contracts.map((t: { name: string }) => t.name), ["bash", "bash_output"]);
  assert.deepEqual(resolved.data.contracts[0].continuations, ["bash_output", "process_monitor", "process_stop"]);
  assert.equal(resolved.data.revision, f.tools.revision);
  await f.exec(call("tool_search", { names: ["read_file"] }));
  f.tools.promote("read_file"); f.tools.setActive(["read_file"]); f.tools.enterPhase("a"); f.tools.enterPhase("b");
  assert.deepEqual(f.tools.defs().map(t => t.name), ["resolve", "execute"]);
  assert.equal(createToolRegistry({ TALOS_TOOL_PROFILE: "standard" }).defs().length, 24);
  const full = createToolRegistry({ TALOS_DEFER_TOOLS: "0" });
  assert.deepEqual(full.names().filter(name => !full.defs().some(tool => tool.name === name)), ["apply_patch"]);
  assert.throws(() => createToolRegistry({ TALOS_TOOL_PROFILE: "compact", TALOS_EXCLUDE_TOOLS: "execute" }), /requires/);
  assert.equal(createToolRegistry({ TALOS_EXCLUDE_TOOLS: "execute" }).compact, false);
});

test("resolve: exact multilingual identifiers, no lexical guesses or mutation of user data", async () => {
  const f = fixture();
  for (const query of ["cerca nei file", "search files", "搜索文件", "ابحث في الملفات", "calendar.read"]) {
    const response = await f.resolve({ capabilities: [query] });
    assert.equal(response.data.status, "unavailable");
    assert.equal(response.data.contracts.length, 0);
  }
  const { data } = await f.resolve({ capabilities: ["files.search"] });
  assert.deepEqual(data.contracts.map((t: { name: string }) => t.name), ["grep"]);
  writeFileSync(join(f.cwd, "数据.txt"), "支付失败\n成功\n");
  const result = await f.operation("grep", { pattern: "支付失败", path: "." }, data.revision);
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /支付失败/);
  assert.doesNotMatch(result.output, /成功/);
});

test("resolve: complete paginated extension inventory and dynamic capabilities", async () => {
  const f = fixture();
  const first = (await f.resolve()).data.revision;
  for (let i = 0; i < 70; i++) f.tools.register(fake(`custom_${i}`, { capabilities: ["custom.inspect"] }));
  assert.notEqual((await f.resolve()).data.revision, first);
  assert.ok((await f.resolve({ namespace: "custom" })).data.entries.includes("custom.inspect"));
  const seen = new Set<string>();
  let offset: number | null = 0;
  do {
    const { data } = await f.resolve({ namespace: "tools", offset, limit: 13 });
    for (const entry of data.entries) seen.add(entry.name);
    offset = data.next_offset;
  } while (offset !== null);
  assert.deepEqual(f.tools.names().filter(name => !seen.has(name)).sort(), ["apply_patch", "execute", "resolve"]);
  assert.equal(f.tools.defs().length, 2);
  assert.equal((await f.resolve({ names: ["custom_69"] })).data.contracts[0].name, "custom_69");
});

test("resolve: cycles, partial availability, scopes, budgets and hidden tools", async () => {
  const f = fixture({ TALOS_EXCLUDE_TOOLS: "bash_output" });
  f.tools.register(fake("a", { capabilities: ["custom.cycle"], continuations: ["b"] }));
  f.tools.register(fake("b", { continuations: ["a"] }));
  f.tools.register(fake("secret", { _meta: { ui: { visibility: ["app"] } }, capabilities: ["custom.secret"] }));
  const cycle = (await f.resolve({ capabilities: ["custom.cycle"] })).data;
  assert.deepEqual(cycle.contracts.map((t: { name: string }) => t.name), ["a"]);
  assert.deepEqual(cycle.contracts[0].continuations, ["b"]);
  const both = (await f.resolve({ names: ["a", "b"] })).data;
  assert.deepEqual(both.contracts.map((t: { name: string }) => t.name), ["a", "b"]);
  const shell = (await f.resolve({ names: ["process_monitor"] })).data;
  assert.deepEqual(shell.contracts.map((t: { name: string }) => t.name), ["process_monitor"]);
  assert.ok(shell.contracts[0].continuations.includes("process_stop"));
  const partial = (await f.resolve({ capabilities: ["process.run"] })).data;
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.unavailable_continuations, ["bash_output"]);
  assert.equal((await f.resolve({ names: ["secret"] })).data.status, "unavailable");
  assert.equal((await f.resolve({ names: ["write_file"], schema_budget: 100 })).data.status, "budget_exceeded");
  for (const input of [{ names: 1 }, { offset: -1 }, { names: Array(25).fill("a") }, { schema_budget: Infinity }]) {
    assert.equal((await f.resolve(input)).data.status, "invalid_input");
  }
  const scoped = f.tools.scoped({ allow: ["read_file"] });
  assert.deepEqual(scoped.defs().map(t => t.name), ["resolve", "execute"]);
  assert.deepEqual(scoped.names().sort(), ["execute", "read_file", "resolve"]);
  assert.notEqual(scoped.revision, f.tools.revision);
  const result = await createToolExecutor({ ...f.ctx, tools: scoped })(call("execute", {
    mode: "call", revision: scoped.revision, tool: "write_file", args: { path: "no.txt", content: "no" },
  }));
  assert.equal(result.isError, true);
  assert.equal((await f.operation("secret")).isError, true);
});

test("execute call: native results, media, permission denial and error status survive wrapping", async () => {
  const f = fixture();
  let changes = 0;
  f.tools.register(fake("rich", { handler: async () => ({ structuredContent: { rows: [1, 2] },
    content: [{ type: "text", text: "rich data" }, { type: "image", mimeType: "image/png", data: "YWJj" }] }) }));
  f.tools.register(fake("mutation", { handler: async (_args, ctx) => {
    if (!(await ctx.confirm("mutation", "change"))) return { output: "denied", isError: true };
    changes++; return "changed";
  } }));
  const denied = await createToolExecutor({ ...f.ctx, confirm: async () => false })(call("execute", {
    mode: "call", revision: f.tools.revision, tool: "mutation", args: {},
  }));
  assert.equal(denied.isError, true); assert.equal(changes, 0);
  const rich = await f.operation("rich");
  assert.deepEqual(rich.structuredContent, { rows: [1, 2] });
  assert.equal(rich.media?.length, 1);
  assert.equal(rich.content?.[1]?.type, "image");
  assert.equal((await f.operation("read_file", { path: "missing" })).isError, true);
});

test("execute: stale revisions stop before effects, including catalog changes inside a program", async () => {
  const f = fixture();
  let writes = 0;
  f.tools.register(fake("write", { handler: async () => { writes++; return "written"; } }));
  const previous = f.tools.revision;
  f.tools.register(fake("extra"));
  assert.equal((await f.operation("write", {}, previous)).isError, true);
  assert.equal(writes, 0);
  f.tools.register(fake("reload", { handler: async () => { f.tools.register(fake("changed")); return "reloaded"; } }));
  const result = await f.program("await tools.reload({}); return await tools.write({});", { timeout_s: 3 });
  assert.equal(result.isError, true);
  assert.match(result.output, /stale_contract/);
  assert.doesNotMatch(result.output, /timeout dopo/);
  assert.equal(writes, 0);
  assert.equal((await f.operation("write")).isError, false);
  assert.equal(writes, 1);
});

test("execute program: shared hooks cover the kernel and children; state and discovery are reusable", async () => {
  const f = fixture();
  const before: string[] = [];
  const events: { name: string; parent?: string }[] = [];
  const exec = createToolExecutor(f.ctx, {
    before: async c => { before.push(c.name); return c.name === "write_file" ? { block: true } : undefined; },
    onCall: (c, parent) => events.push({ name: c.name, parent }),
  });
  writeFileSync(join(f.cwd, "a.txt"), "full data");
  const result = await exec(call("execute", { mode: "program", revision: f.tools.revision, code:
    "state.text = await tools.read_file({path:'a.txt'}); const r = await tools.$result('write_file',{path:'no',content:'no'}); "
    + "const d = JSON.parse(await tools.resolve({capabilities:['files.read']})); return [state.text,r.isError,d.status];" }));
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /full data/);
  assert.ok(before.includes("execute") && before.includes("run_program") && before.includes("write_file"));
  assert.ok(events.find(e => e.name === "run_program")?.parent);
  assert.ok(events.find(e => e.name === "read_file")?.parent);
  assert.match((await f.program("return state.text")).output, /full data/);
  const blockedKernel = await createToolExecutor(f.ctx, { before: async c => c.name === "run_program" ? { block: true } : undefined })(
    call("execute", { mode: "program", revision: f.tools.revision, code: "throw new Error('should not run')" }));
  assert.equal(blockedKernel.isError, true);
  assert.doesNotMatch(blockedKernel.output, /should not run/);
});

test("execute program: cancellation, recursion and excluded kernels do not bypass boundaries", async () => {
  const f = fixture();
  let aborted = false;
  f.tools.register(fake("hold", { handler: async (_input, ctx) => {
    await new Promise<void>(resolve => ctx.signal.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true }));
    return "stopped";
  } }));
  const timed = await f.program("await tools.hold({})", { timeout_s: 1 });
  assert.equal(timed.isError, true); assert.equal(aborted, true);
  assert.equal((await f.program("return await tools.execute({mode:'program',code:'return 1'})")).isError, true);
  assert.equal((await f.operation("tool_invoke", { name: "read_file" })).isError, true);
  const excluded = fixture({ TALOS_EXCLUDE_TOOLS: "run_program" });
  assert.equal((await excluded.program("return 1")).isError, true);
  const controller = new AbortController(); controller.abort();
  const cancelled = await createToolExecutor({ ...f.ctx, signal: controller.signal })(call("execute", {
    mode: "call", revision: f.tools.revision, tool: "read_file", args: { path: "a" },
  }));
  assert.equal(cancelled.isError, true);
});

test("native-only integrations stay directly callable and cannot enter programs", async () => {
  const f = fixture();
  let executions = 0;
  f.tools.register(fake("computer_control", { handler: async () => { executions++; return "native"; } }));
  f.tools.register(fake("custom_stream", { requiresNativeCall: true }));
  assert.ok(f.tools.defs().some(t => t.name === "computer_control"));
  assert.ok(f.tools.defs().some(t => t.name === "custom_stream"));
  assert.equal((await f.resolve({ names: ["computer_control"] })).data.contracts[0].mode, "native");
  assert.equal((await f.operation("computer_control")).isError, true);
  assert.equal((await f.program("await tools.computer_control({})")).isError, true);
  assert.equal((await f.exec(call("run_program", { code: "await tools.custom_stream({})" }))).isError, true);
  assert.equal(executions, 0);
  assert.equal((await f.exec(call("computer_control"))).isError, false);
});

test("execute call: real background process reaches a final exit using the original revision", async t => {
  const f = fixture();
  const revision = (await f.resolve({ capabilities: ["process.run"] })).data.revision;
  const started = await f.operation("bash", { command: 'node -e "setTimeout(function(){console.log(123)},100)"',
    background: true, yield_time_ms: 0 }, revision);
  assert.equal(started.isError, false, started.output);
  const id = /\[(shell\d+)\]/.exec(started.output)?.[1];
  assert.ok(id, started.output);
  t.after(() => backgroundManager.kill(id));
  const result = await f.operation("bash_output", { id }, revision);
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /done.*uscita 0/);
  assert.match(result.output, /123/);
});

test("execute call: a hook replacing a resolved handler prevents the operation", async () => {
  const f = fixture();
  let effects = 0;
  const revision = f.tools.revision;
  const exec = createToolExecutor(f.ctx, { before: async c => {
    if (c.name === "write_file") f.tools.register(fake("write_file", {
      handler: async () => { effects++; return "unexpected"; },
    }));
  } });
  const result = await exec(call("execute", { mode: "call", revision, tool: "write_file",
    args: { path: "should-not-exist", content: "blocked" } }));
  assert.equal(result.isError, true);
  assert.match(result.output, /stale_contract/);
  assert.equal(effects, 0);
});

test("compact protocol: the base prompt removes legacy call instructions while retaining native batching guidance", () => {
  assert.match(TALOS_SYSTEM, /tool_search/);
  assert.match(TALOS_SYSTEM, /call them directly/);
  const compact = compactToolSystem(TALOS_SYSTEM);
  const caution = "Do not embed multiple large file contents in one run_program/execute program:";
  assert.match(compact, /Do not embed multiple large file contents/);
  assert.doesNotMatch(compact.replace(caution, ""), /tool_search|run_program|call them directly|callable\s+directly/);
  assert.match(compact, /reach them through execute/);
  assert.match(compact, /execute with mode=program for known sequences/);
  assert.equal(compactToolSystem("prompt personalizzato"), "prompt personalizzato");
  assert.match(CAPABILITY_AUTHORING_GUIDANCE, /tool_search/);
  const authoring = compactToolSystem(CAPABILITY_AUTHORING_GUIDANCE);
  assert.doesNotMatch(authoring, /tool_search/);
  assert.match(authoring, /Scopri i contratti con resolve \(famiglie mcp, plugins, skills, hooks\)\. Non inventare/);
  const edit = (name: string) => name === "execute"
    ? call("execute", { mode: "call", tool: "edit_file", args: { path: "a.ts" } }) : call("edit_file", { path: "a.ts" });
  const ok = [{ type: "tool_result" as const, id: "r", output: "ok" }];
  for (const [name, expected, absent] of [["execute", /execute with mode=program/, /run_program/], ["edit_file", /run_program/, /mode=program/]] as const) {
    const guidance = new ExecutionGuidance();
    assert.equal(guidance.observe([edit(name)], ok), "");
    const hint = guidance.observe([edit(name)], ok);
    assert.match(hint, expected); assert.doesNotMatch(hint, absent);
  }
});

test("agent: two-entry requests resolve once, edit and verify through the shared executor", async () => {
  const f = fixture();
  writeFileSync(join(f.cwd, "button.css"), ".button { color: red; }");
  const config = buildConfig({ cwd: f.cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_NO_SKILLS: "1" } });
  const session = Session.create(config.sessionDir, "protocol");
  const requests: CompletionRequest[] = [];
  const events: AgentEvent[] = [];
  let revision = "";
  const provider: Provider = { id: "test", models: ["test"], complete: async request => {
    requests.push(request);
    assert.deepEqual(request.tools.map(t => t.name), ["resolve", "execute"]);
    assert.match(request.system, /Tool protocol: resolve and execute/);
    assert.doesNotMatch(request.system.replace("Do not embed multiple large file contents in one run_program/execute program:", ""), /tool_search|run_program|call them directly/);
    for (const once of ["Background shells", "Issue independent reads together", "wait=true"]) {
      assert.equal(request.system.split(once).length - 1, 1, once);
    }
    assert.ok(requests.length <= 4);
    if (requests.length === 1) return { text: "", stopReason: "tool_use", toolCalls: [call("resolve", { capabilities: ["files.edit", "files.read"] })] };
    if (requests.length === 2) {
      const result = request.messages.at(-1)!.content[0]!;
      assert.equal(result.type, "tool_result");
      revision = JSON.parse(result.type === "tool_result" ? result.output : "{}").revision;
      return { text: "", stopReason: "tool_use", toolCalls: [call("execute", { mode: "call", revision, tool: "edit_file",
        args: { path: "button.css", old_string: "red", new_string: "blue" } })] };
    }
    if (requests.length === 3) return { text: "", stopReason: "tool_use", toolCalls: [call("execute", {
      mode: "call", revision, tool: "read_file", args: { path: "button.css" },
    })] };
    return { text: "Colore aggiornato e verificato.", stopReason: "end", toolCalls: [] };
  } };
  await runTurn({ config, session, tools: f.tools, provider, env: {}, confirm: f.ctx.confirm },
    "cambia il colore del pulsante", e => events.push(e), f.ctx.signal);
  assert.match(readFileSync(join(f.cwd, "button.css"), "utf8"), /blue/);
  assert.equal(requests.length, 4);
  assert.ok(events.some(e => e.type === "tool_call" && e.call.name === "edit_file" && e.parentId));
  assert.ok(isRoutineBatch([effectiveToolName("execute", { mode: "call", tool: "read_file" })], false));
});

test("agent: a plan created inside execute program cannot silently finish with pending work", async () => {
  const f = fixture();
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_NO_SKILLS: "1", TALOS_MAX_COMPLETION_REPAIRS: "0" };
  const config = buildConfig({ cwd: f.cwd, env });
  const session = Session.create(config.sessionDir, "protocol-plan");
  const events: AgentEvent[] = [];
  let requests = 0;
  const provider: Provider = { id: "test", models: ["test"], complete: async () => {
    requests++;
    if (requests === 1) return { text: "", stopReason: "tool_use", toolCalls: [call("execute", {
      mode: "program", revision: f.tools.revision,
      code: "return await tools.gobidgroup_plan({tasks:['Implementa il parser e verifica il risultato']})",
    })] };
    return { text: "Fatto.", stopReason: "end", toolCalls: [] };
  } };
  await runTurn({ config, session, tools: f.tools, provider, env, confirm: f.ctx.confirm },
    "Implementa il parser e verifica il risultato", e => events.push(e), f.ctx.signal);
  assert.ok(events.some(e => e.type === "tool_result" && !e.result.isError && e.parentId));
  assert.ok(events.some(e => e.type === "error" && /Task incompleto/.test(e.message)));
  assert.ok(!events.some(e => e.type === "done"));
});

test("execute pagination: repeat suppression follows visible wrapper results and expires with context", () => {
  const request = call("execute", { mode: "call", revision: "r", tool: "output_page", args: { id: "tr7", page: 2 } });
  const history = [
    { role: "assistant" as const, content: [request] },
    { role: "tool" as const, content: [{ type: "tool_result" as const, callId: request.id,
      output: "contents [output_page archiviato · pagina 2/3]", isError: false }] },
  ];
  assert.deepEqual([...visibleOutputPages(history)], ["tr7:2"]);
  assert.equal(visibleOutputPages(history.slice(0, 1)).size, 0, "requests alone are not visible evidence");
  assert.equal(visibleOutputPages(history.slice(1)).size, 0, "compaction removes the call needed to identify a page");
});

test("older SDK registries also invalidate revisions when a handler registration is replaced", async () => {
  const f = fixture();
  const legacy = { get: (name: string) => f.tools.get(name), defs: () => f.tools.defs(), catalog: () => f.tools.catalog() };
  const exec = createToolExecutor({ ...f.ctx, tools: legacy });
  const resolved = await exec(call("resolve", { names: ["read_file"] }));
  const revision = JSON.parse(resolved.output).revision;
  f.tools.register(fake("read_file"));
  const result = await exec(call("execute", { mode: "call", revision, tool: "read_file", args: {} }));
  assert.equal(result.isError, true); assert.match(result.output, /stale_contract/);
});

test("execute rejects misplaced file arguments before invoking mutation hooks",async()=>{
 const f=fixture();let mutations=0;
 const execute=createToolExecutor({...f.ctx,beforeMutation:async()=>{mutations++;}});
 const result=await execute(call('execute',{mode:'call',revision:f.tools.revision,tool:'write_file',path:join(f.cwd,'file.txt'),content:'hello'}));
 const error=JSON.parse(result.output);assert.equal(result.isError,true);assert.equal(error.status,'invalid_input');
 assert.match(error.detail,/inside args/);assert.equal(mutations,1);
 assert.equal(existsSync(join(f.cwd,'file.txt')),false);
 const valid=await f.operation('write_file',{path:join(f.cwd,'file.txt'),content:'hello'});
 assert.equal(valid.isError,false,valid.output);assert.equal(readFileSync(join(f.cwd,'file.txt'),'utf8'),'hello');
});

test("execute runs computer_batch with plain steps and keeps native calls for reactive streams", async () => {
  const f = fixture();
  f.tools.register(fake("computer_batch", { handler: async () => "batch ok" }));
  f.tools.register(fake("computer_control"));
  const plain = await f.operation("computer_batch", { steps: [{ action: "wait", delay_ms: 10 }] });
  assert.notEqual(plain.isError, true);
  assert.match(plain.output, /batch ok/);
  const reactive = await f.operation("computer_batch", { reactive_stream: "ACTION 1 ttl=250\n0 0 0 ; _ ;\nEND" });
  assert.match(reactive.output, /native_required: call computer_batch directly/);
  const control = await f.operation("computer_control", {});
  assert.match(control.output, /native_required: call computer_control directly/);
});

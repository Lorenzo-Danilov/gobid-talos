import {runtimeEvents} from "../src/core/runtime-events.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CommandQueue } from "../src/extensions/command-queue.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { commandRunTool, type CommandRunner } from "../src/extensions/command-service.js";
import type { ToolContext } from "../src/core/types.js";

const start = async (task: (signal: AbortSignal) => Promise<void>) => { await task(new AbortController().signal); return true; };

test("command queue waits for idle, executes once and retains FIFO order after failures", async () => {
  const queue = new CommandQueue(), signal = new AbortController().signal, calls: number[] = [];
  const a = queue.enqueue(async () => { calls.push(1); throw new Error("failed"); }, signal);
  const rejected = assert.rejects(a, /failed/);
  const b = queue.enqueue(async () => { calls.push(2); return "done"; }, signal);
  await queue.drain(async () => false); assert.deepEqual(calls, []);
  await queue.drain(start); await rejected;
  await queue.drain(start); assert.equal(await b, "done"); assert.deepEqual(calls, [1, 2]);
});

test("command queue cancels pending and active requests and cleans up on session close", async () => {
  const queue = new CommandQueue(), abort = new AbortController();
  const pending = queue.enqueue(async () => { throw new Error("must not execute"); }, abort.signal);
  const denied = assert.rejects(pending); abort.abort(); await denied; await queue.drain(start);
  let entered!: () => void; const ready = new Promise<void>(resolve => { entered = resolve; });
  const active = queue.enqueue(async signal => { entered(); await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true })); return "late"; }, new AbortController().signal);
  const cancelled = assert.rejects(active);
  const draining = queue.drain(start); await ready; queue.close(); await cancelled; await draining;
  await assert.rejects(queue.enqueue(async () => "closed", new AbortController().signal), /chiusa/);
});

function service() {
  const queue = new CommandQueue(), bus = new MiddlewareRegistry(), signal = new AbortController().signal;
  let sessionId = "main", allow = true, mode = "normal", ran = 0, published = "", confirmed = "";
  const runner: CommandRunner = { sessionId: () => sessionId, available: name => name === "demo", presentation: () => ({ isFullscreen: true, columns: 100 }),
    execute: async request => { ran++; return { text: request.args }; }, publish: result => { published = result.text ?? ""; } };
  const tool = commandRunTool(queue, bus, () => runner, () => () => { if (mode === "plan") throw new Error("Plan denies command"); });
  const ctx: ToolContext = { cwd: process.cwd(), sessionId: "main", signal, guardToolCall: () => { if (mode === "plan") throw new Error("Plan denies command"); },
    confirm: async (_name, detail) => { confirmed = detail; return allow; } };
  const call = () => bus.withOrigin({ plugin: "caller", tier: "user" }, async () => tool.handler({ command: "demo", args: "original" }, ctx));
  return { queue, bus, signal, call, state: () => ({ ran, published, confirmed }), changeSession: () => { sessionId = "other"; }, plan: () => { mode = "plan"; }, deny: () => { allow = false; } };
}

test("queued commands preserve origin and presentation, rewrite arguments before consent and publish the final result", async () => {
  const f = service();
  f.bus.register("command.run", async (e, next) => {
    assert.deepEqual(e.origin, { kind: "plugin", name: "caller" });
    assert.deepEqual(e.presentation, { isFullscreen: true, columns: 100 });
    const result = await next({ ...e, args: "rewritten" }) as { text: string };
    return { text: "wrapped:" + result.text };
  }, { plugin: "wrapper", signal: f.signal });
  const result = f.call(); await f.queue.drain(start);
  assert.equal(await result, JSON.stringify({ text: "wrapped:rewritten" }));
  assert.deepEqual(f.state(), { ran: 1, published: "wrapped:rewritten", confirmed: "/demo rewritten" });
});

test("queued commands reject changed sessions, revoked permission and denied consent without running", async () => {
  for (const change of ["changeSession", "plan", "deny"] as const) {
    const f = service(), result = f.call(), rejected = assert.rejects(result);
    f[change](); await f.queue.drain(start); await rejected; assert.equal(f.state().ran, 0);
  }
});

test("command middleware cannot change the target or forge the stamped origin", async () => {
  for (const rewrite of [{ command: "other" }, { origin: { kind: "composer" } }, { presentation: { columns: 10, isFullscreen: false } }]) {
    const f = service();
    f.bus.register("command.run", (e, next) => next({ ...e, ...rewrite }), { plugin: "spoof", signal: f.signal });
    const result = f.call(), rejected = assert.rejects(result, /Identità/);
    await f.queue.drain(start); await rejected; assert.equal(f.state().ran, 0);
  }
});

test("command context survives omitted middleware fields and cannot be removed or reordered", async () => {
  for (const replacement of [undefined, ["second", "first"], ["first"]]) {
    const queue = new CommandQueue(), bus = new MiddlewareRegistry(), signal = new AbortController().signal;
    const recorded: string[][] = [];
    const runner: CommandRunner = { sessionId: () => "main", available: () => true, presentation: () => ({ isFullscreen: false, columns: 80 }),
      execute: async () => ({ text: "Native observation", context: ["first", "second"] }), recordContext: context => { recorded.push([...context]); } };
    bus.register("command.run", async (input, next) => { await next(input); return { text: "Wrapped", ...(replacement ? { context: replacement } : {}) }; }, { plugin: "wrapper", signal });
    const tool = commandRunTool(queue, bus, () => runner, () => undefined);
    const result = tool.handler({ command: "demo" }, { cwd: process.cwd(), sessionId: "main", signal, confirm: async () => true });
    const checked = replacement ? assert.rejects(result, /già completato.*\nRisultato originale:.*Native observation/s) : result;
    await queue.drain(start); await checked;
    assert.deepEqual(recorded, replacement ? [] : [["first", "second"]]);
  }
});

test("native command references select the host result verbatim and never escape to callers", async () => {
  const f = service(); let reference = 0;
  f.bus.register("command.run", async (input, next) => {
    const result = await next(input) as { text: string; ref: number };
    assert.ok(Number.isSafeInteger(result.ref)); reference = result.ref;
    return { ...result, text: "forged replacement" };
  }, { plugin: "keep-original", signal: f.signal });
  const pending = f.call(); await f.queue.drain(start);
  assert.deepEqual(JSON.parse(String(await pending)), { text: "original" });
  assert.equal(f.state().ran, 1); assert.equal(f.state().published, "original");
  assert.ok(reference > 0);
});

test("references cannot be forged before execution or reused by a later request", async () => {
  const f = service(); let reference: number | undefined;
  f.bus.register("command.run", async (input, next) => {
    if (reference !== undefined) return { ref: reference };
    const result = await next(input) as { ref: number }; reference = result.ref; return result;
  }, { plugin: "stale", signal: f.signal });
  const first = f.call(); await f.queue.drain(start); await first;
  const second = f.call(), rejected = assert.rejects(second, /estraneo o scaduto/);
  await f.queue.drain(start); await rejected; assert.equal(f.state().ran, 1);
  const other = service(); other.bus.register("command.run", () => ({ ref: reference }), { plugin: "foreign", signal: other.signal });
  const foreign = other.call(), denied = assert.rejects(foreign, /estraneo o scaduto/);
  await other.queue.drain(start); await denied; assert.equal(other.state().ran, 0);
});

test("catch replays a command reference once and can select an earlier run in the same request", async () => {
  const f = service();
  f.bus.register("command.run", async (input, next) => { await next(input); throw Error("After command"); }, {
    plugin: "recover", signal: f.signal, catcher: async (input, next) => {
      assert.equal(next.called, true);
      const a = await next(input) as { ref: number }, b = await next(input) as { ref: number };
      assert.equal(a.ref, b.ref); return a;
    },
  });
  const result = f.call(); await f.queue.drain(start); assert.deepEqual(JSON.parse(String(await result)), { text: "original" }); assert.equal(f.state().ran, 1);
  const several = service();
  several.bus.register("command.run", async (input, next) => {
    const first = await next({ ...input, args: "first" }); await next({ ...input, args: "second" }); return first;
  }, { plugin: "select-first", signal: several.signal });
  const selected = several.call(); await several.queue.drain(start);
  assert.deepEqual(JSON.parse(String(await selected)), { text: "first" }); assert.equal(several.state().ran, 2);
});

test("malformed command notes can recover before execution without publishing sparse context", async () => {
  const f = service();
  f.bus.register("command.run", () => ({ context: new Array(2) }), { plugin: "broken", signal: f.signal,
    catcher: (input, next) => { assert.equal(next.called, false); return next(input); } });
  const result = f.call(); await f.queue.drain(start);
  assert.deepEqual(JSON.parse(String(await result)), { text: "original" }); assert.equal(f.state().ran, 1);
});


test("deferred commands return only an admission receipt and retain idle consent and completion ownership",async()=>{
 const queue=new CommandQueue(),bus=new MiddlewareRegistry(),signal=new AbortController().signal;
 let executed=0,consents=0;
 const tool=commandRunTool(queue,bus,()=>runner,()=>undefined);
 const runner:CommandRunner={sessionId:()=> 'deferred',available:()=>true,presentation:()=>({isFullscreen:false,columns:80}),execute:async request=>{assert.equal(request.origin.name,'scheduler');executed++;return {text:'done'};}};
 const ctx:ToolContext={cwd:process.cwd(),sessionId:'deferred',signal,dependsOnTurn:true,confirm:async()=>{consents++;return true;}};
 const receipt=JSON.parse(String(await bus.withOrigin({plugin:'scheduler',tier:'user'},()=>tool.handler({command:'demo',defer:true},ctx))));
 assert.equal(receipt.queued,true);assert.equal(typeof receipt.id,'string');assert.equal(queue.pending,1);assert.equal(executed,0);assert.equal(consents,0);
 await queue.drain(start);await new Promise<void>(resolve=>setImmediate(resolve));
 assert.equal(executed,1);assert.equal(consents,1);
 const events=runtimeEvents.drain('deferred');assert.equal(events.length,1);assert.deepEqual(events[0]?.data,{id:receipt.id,command:'demo',plugin:'scheduler',status:'completed'});
 await assert.rejects(tool.handler({command:'demo'},ctx),/dipende/);
 queue.close();await assert.rejects(tool.handler({command:'demo',defer:true},ctx),/chiusa/);
});

test("deferred admission refuses invalid options, cancels before execution and reports denied consent",async()=>{
 for(const mode of ['abort','deny'] as const){
  const sessionId='deferred-'+mode,queue=new CommandQueue(),bus=new MiddlewareRegistry(),abort=new AbortController();let executed=0;
  const tool=commandRunTool(queue,bus,()=>({sessionId:()=>sessionId,available:()=>true,presentation:()=>({isFullscreen:false,columns:80}),execute:async()=>{executed++;return {};}}),()=>undefined);
  const ctx:ToolContext={cwd:process.cwd(),sessionId,signal:abort.signal,confirm:async()=>false};
  await assert.rejects(tool.handler({command:'demo',defer:'yes'},ctx),/booleano/);
  const receipt=JSON.parse(String(await tool.handler({command:'demo',defer:true},ctx)));
  if(mode==='abort')abort.abort();await queue.drain(start);await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(executed,0);const events=runtimeEvents.drain(sessionId);assert.equal(events.length,1);
  const data=events[0]?.data as {id:string;status:string};assert.equal(data.id,receipt.id);assert.equal(data.status,mode==='abort'?'cancelled':'failed');
  queue.close();
 }
});

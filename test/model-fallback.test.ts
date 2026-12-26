import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { buildConfig } from "../src/core/config.js";
import { fallbackNames, fallbackReason, forgetPausedModels, ModelFallback } from "../src/core/model-fallback.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";
import { withRetry } from "../src/providers/retry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { runFallbackCommand } from "../src/tui/fallback-command.js";

type Answer = (request: CompletionRequest, call: number) => ModelTurn | Promise<ModelTurn>;
const retry = { maxRetries: 2, baseDelayMs: 0, timeoutMs: 0, networkMaxRetries: 0, networkRetryDelayMs: 0, overloadMaxAttempts: 10, overloadBaseDelayMs: 0 };
const failed = (text: string, extra: Partial<ModelTurn> = {}): ModelTurn => ({ text, toolCalls: [], stopReason: "error", ...extra });
const done = (text: string): ModelTurn => ({ text, toolCalls: [], stopReason: "end" });
const overloaded = failed('errore anthropic (529): {"type":"overloaded_error"}');
const noQuota = failed('errore openai (429): {"code":"insufficient_quota"}');

beforeEach(() => forgetPausedModels());

function chat(fallbackModel: string, answers: Record<string, Answer>) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-reserve-")), env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_FALLBACK_MODEL: fallbackModel } as NodeJS.ProcessEnv;
  const calls: string[] = [], requests: CompletionRequest[] = [], events: AgentEvent[] = [];
  const providers = new Map(Object.entries(answers).map(([name, answer]) => {
    const [id, modelId] = name.split("/") as [string, string];
    let count = 0;
    const raw: Provider = { id, models: [modelId], complete: async request => { calls.push(name); requests.push(request); return answer(request, ++count); } };
    return [name, { provider: withRetry(raw, retry), modelId }] as const;
  }));
  const config = { ...buildConfig({ cwd, env }), model: "uno" }, session = Session.create(config.sessionDir, "s");
  const failures: unknown[] = [];
  const host = { hasHandlers: () => false, emit: async (event: string, data: { event?: string }) => { if (event === "lifecycle" && data.event === "StopFailure") failures.push(data); return []; } };
  const run = (text = "ciao", signal = new AbortController().signal) => runTurn({ provider: providers.get("a/uno")!.provider, tools: new ToolRegistry(), session, config, env, host: host as never,
    confirm: async () => true, resolveSkillModel: name => providers.get(name) }, text, event => { events.push(event); }, signal);
  const switches = () => events.flatMap(event => event.type === "status" && event.category === "fallback" ? [`${event.reason} ${event.from} ${event.to}`] : []);
  const errors = () => events.flatMap(event => event.type === "error" ? [event.message] : []);
  return { run, calls, requests, events, session, failures, switches, errors };
}

test("an overloaded model gives way after three attempts and the turn does not count as failed", async () => {
  const room = chat("b/due", { "a/uno": () => overloaded, "b/due": () => done("eccomi") });
  await room.run();
  assert.deepEqual(room.calls, ["a/uno", "a/uno", "a/uno", "b/due"]);
  assert.deepEqual(room.switches(), ["overload a/uno b/due"]); assert.deepEqual(room.errors(), []); assert.deepEqual(room.failures, []);
  assert.equal(room.requests.at(-1)!.model, "due"); assert.ok(room.events.some(event => event.type === "done"));
  assert.ok(!room.events.some(event => event.type === "turn_end" && event.stopReason === "error"));
});

test("a finished quota switches at once, and the next request starts from the reserve", async () => {
  const room = chat("b/due", { "a/uno": () => noQuota, "b/due": () => done("eccomi") });
  await room.run(); await room.run("ancora");
  assert.deepEqual(room.calls, ["a/uno", "b/due", "b/due"]); assert.deepEqual(room.switches(), ["quota a/uno b/due", "quota a/uno b/due"]);
  forgetPausedModels(); await room.run("dopo");
  assert.deepEqual(room.calls.slice(3), ["a/uno", "b/due"]);
});

test("a session limit does not wait for the reset when a reserve exists, and waits as before without one", async () => {
  const resetAt = Date.now() + 3_600_000, limits = { providerId: "a", capturedAt: Date.now(), windows: [{ id: "5h", label: "5h", status: "rejected" as const, resetAt }] };
  const room = chat("b/due", { "a/uno": () => failed("usage limit reached", { limits }), "b/due": () => done("eccomi") });
  await room.run(); assert.deepEqual(room.calls, ["a/uno", "b/due"]);
  forgetPausedModels();
  const alone = chat("", { "a/uno": () => failed("usage limit reached", { limits }) }), stop = new AbortController();
  const waiting = alone.run("ciao", stop.signal);
  while (!alone.events.some(event => event.type === "status" && event.label.startsWith("Limite sessione"))) await new Promise(resolve => setTimeout(resolve, 5));
  stop.abort(); await waiting; assert.deepEqual(alone.calls, ["a/uno"]);
});

test("reserves are tried in order, then the first model gets its full attempts back", async () => {
  const room = chat("b/due,c/tre", { "a/uno": (_request, call) => call > 5 ? done("tornato") : overloaded, "b/due": () => noQuota, "c/tre": () => { throw new Error("HTTP 503 service unavailable: overloaded"); } });
  await room.run();
  assert.deepEqual(room.calls, [...Array(3).fill("a/uno"), "b/due", ...Array(3).fill("c/tre"), ...Array(3).fill("a/uno")]);
  assert.deepEqual(room.switches(), ["overload a/uno b/due", "quota b/due c/tre", "overload c/tre a/uno"]); assert.deepEqual(room.errors(), []);
});

test("an answer cut in the middle is kept and continued by the reserve", async () => {
  const room = chat("b/due", { "a/uno": request => { request.onDelta?.("Prima parte"); return failed("overloaded_error"); }, "b/due": () => done(" e seconda") });
  await room.run();
  assert.deepEqual(room.calls, ["a/uno", "b/due"]);
  const seen = JSON.stringify(room.requests.at(-1)!.messages); assert.match(seen, /Prima parte/); assert.match(seen, /Continua ESATTAMENTE/);
});

test("other errors, an interruption and spending limits never change model", async () => {
  for (const text of ["errore a (401): invalid api key", "fetch failed: ECONNRESET", "Tetto di spesa raggiunto: 2 $ su 2 $", "errore a (400): bad request"]) {
    const room = chat("b/due", { "a/uno": () => failed(text), "b/due": () => done("no") });
    await room.run(); assert.ok(!room.calls.includes("b/due"), text); assert.equal(room.errors().length, 1);
  }
  const stop = new AbortController(), room = chat("b/due", { "a/uno": () => { stop.abort(); return overloaded; }, "b/due": () => done("no") });
  await room.run("ciao", stop.signal).catch(() => {}); assert.deepEqual(room.calls, ["a/uno"]); assert.deepEqual(room.switches(), []);
});

test("without a usable reserve everything stays as before and the message says why", async () => {
  const none = chat("", { "a/uno": () => noQuota }); await none.run();
  assert.equal(none.errors().length, 1); assert.doesNotMatch(none.errors()[0]!, /riserva/);
  forgetPausedModels();
  const missing = chat("z/ignoto", { "a/uno": () => noQuota }); await missing.run();
  assert.match(missing.errors()[0]!, /Modello di riserva non disponibile: z\/ignoto/);
  forgetPausedModels();
  const retried = chat("", { "a/uno": (_request, call) => call === 10 ? done("ok") : overloaded }); await retried.run();
  assert.equal(retried.calls.length, 10); assert.deepEqual(retried.errors(), []);
});

test("names, reasons and pauses", () => {
  assert.deepEqual(fallbackNames(" a/b, c/d ,a/b,off,e/f,g/h"), ["a/b", "c/d", "e/f"]); assert.deepEqual(fallbackNames(undefined), []);
  assert.equal(fallbackReason({ text: "errore x (429): rate limit" }), "overload"); assert.equal(fallbackReason({ text: "errore x (500): interno" }), "overload");
  let now = 1000;
  const provider = { id: "a", models: [] } as unknown as Provider, primary = { provider, modelId: "uno" }, reserve = { provider, modelId: "due" };
  const build = () => new ModelFallback(primary, ["due"], () => reserve, () => now);
  assert.equal(build().next({ text: "overloaded" })?.to, "a/due");
  assert.equal(build().start()?.to, "a/due"); now += 5 * 60_000; assert.equal(build().start(), undefined);
  assert.equal(new ModelFallback(primary, ["uno"], () => primary).available, false);
});

test("the option, the settings and /fallback set the reserve", async () => {
  assert.equal(parseCliArgs(["--fallback-model", "b/due,c/tre", "-p", "x"]).fallbackModel, "b/due,c/tre");
  const saved: string[] = [], said: string[] = [];
  const host = { mainModel: "a/uno", current: "", fullName: (name: string) => ["a/uno", "b/due", "c/tre"].find(full => full === name || full.endsWith("/" + name)), save: (value: string) => { saved.push(value); }, notify: (text: string, error?: boolean) => { said.push((error ? "! " : "") + text); } };
  await runFallbackCommand("due, c/tre", host); await runFallbackCommand("off", host); await runFallbackCommand("a/uno", host); await runFallbackCommand("x/y", host); await runFallbackCommand("", host);
  await runFallbackCommand("", { ...host, pick: async () => "b/due" }); await runFallbackCommand("", { ...host, pick: async () => null });
  assert.deepEqual(saved, ["b/due,c/tre", "", "b/due"]);
  assert.equal(said.filter(text => text.startsWith("! ")).length, 2);
});

test("the instructions name the model that answers, also after a tool call and in the next request", async () => {
  const room = chat("b/due", { "a/uno": () => noQuota, "b/due": (_request, call) => call === 1
    ? { text: "", toolCalls: [{ type: "tool_call", id: "t", name: "assente", input: {} }], stopReason: "tool_use" } : done("eccomi") });
  await room.run(); await room.run("ancora");
  assert.deepEqual(room.calls, ["a/uno", "b/due", "b/due", "b/due"]);
  assert.deepEqual(room.requests.map(request => /^- Model: (.*)$/m.exec(request.system ?? "")?.[1]), ["uno", "due", "due", "due"]);
});

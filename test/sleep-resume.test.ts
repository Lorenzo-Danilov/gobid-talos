import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { backgroundManager } from "../src/core/background.js";
import { buildConfig } from "../src/core/config.js";
import { hiddenConversationMessage } from "../src/core/message-visibility.js";
import { Session } from "../src/core/session.js";
import { SleepWatch, sleepWatch } from "../src/core/sleep-watch.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider, ToolContext } from "../src/core/types.js";
import { RetryProvider, type RetryConfig } from "../src/providers/retry.js";
import { bashTool } from "../src/tools/builtin.js";
import { runtimeFailure } from "../src/tui/runtime-failure-card.js";
import { ToolRegistry } from "../src/tools/registry.js";

const HOUR = 3_600_000;
const quick: RetryConfig = { maxRetries: 0, baseDelayMs: 1, timeoutMs: 0, networkMaxRetries: 1, networkRetryDelayMs: 1, streamIdleTimeoutMs: 5000, wakeGraceMs: 40 };
const done: ModelTurn = { text: "concluso", toolCalls: [], stopReason: "end" };
const failed = (text: string): ModelTurn => ({ text, toolCalls: [], stopReason: "error" });
const request = (extra: Partial<CompletionRequest> = {}): CompletionRequest => ({ system: "", model: "m", messages: [], tools: [], maxTokens: 10, signal: new AbortController().signal, ...extra });
const provider = (complete: Provider["complete"], id = "test"): Provider => ({ id, models: ["m"], complete });
const nap = (watch: SleepWatch): void => { const now = Date.now(); watch.record({ from: now - HOUR, to: now + 1 }); };
const silent = (signal: AbortSignal): Promise<ModelTurn> => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));

test("a request cut by a sleep starts again without using up the network retries", async () => {
  for (const break_ of [() => failed("Errore di rete: connection closed prima che il provider completasse la risposta."), () => { throw new TypeError("terminated"); }]) {
    const watch = new SleepWatch(), slept: number[] = [];
    let calls = 0;
    const retry = new RetryProvider(provider(async () => {
      calls++;
      if (calls <= 2) { nap(watch); return break_(); }
      return calls === 3 ? failed("fetch failed") : done;
    }), quick, watch);
    const result = await retry.complete(request({ onSleep: span => { slept.push(span.to - span.from); } }));
    assert.equal(result.text, "concluso");
    assert.equal(calls, 4);
    assert.equal(slept.length, 2);
  }
});

test("after a sleep a silent connection is dropped soon, a living or local one is kept", async () => {
  const attempt = async (id: string, alive: boolean): Promise<number> => {
    const watch = new SleepWatch();
    let calls = 0;
    const retry = new RetryProvider(provider(async req => {
      if (++calls > 1) return done;
      nap(watch);
      if (alive) setTimeout(() => req.onTransport?.({ phase: "data", bytes: 1 } as never), 20);
      return Promise.race([silent(req.signal), new Promise<ModelTurn>(resolve => setTimeout(() => resolve(done), 150))]);
    }, id), quick, watch);
    assert.equal((await retry.complete(request())).text, "concluso");
    return calls;
  };
  assert.equal(await attempt("test", false), 2);
  assert.equal(await attempt("test", true), 1);
  assert.equal(await attempt("ollama", false), 1);
});

test("a sleep never hides a real refusal, an endless loop or a stop by the user", async () => {
  const watch = new SleepWatch();
  let calls = 0;
  const refusing = new RetryProvider(provider(async () => { calls++; nap(watch); return failed("Errore provider (400): richiesta non valida"); }), quick, watch);
  assert.match((await refusing.complete(request())).text, /400/);
  assert.equal(calls, 1);
  calls = 0;
  const napping = new RetryProvider(provider(async () => { calls++; nap(watch); return failed("fetch failed"); }), quick, watch);
  const tired = await napping.complete(request());
  assert.match(tired.text, /piu' volte/);
  assert.match(runtimeFailure(tired.text).title, /Il PC si è sospeso|kept going to sleep/);
  assert.equal(runtimeFailure(tired.text).resumable, true);
  assert.deepEqual([calls, tired.suspended], [4, undefined]);
  calls = 0;
  const controller = new AbortController();
  const stopped = new RetryProvider(provider(async () => { calls++; nap(watch); controller.abort(); return failed("fetch failed"); }), quick, watch);
  await assert.rejects(stopped.complete(request({ signal: controller.signal })), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("a sleep in the middle of an answer hands the partial answer back", async () => {
  const watch = new SleepWatch();
  let calls = 0;
  const retry = new RetryProvider(provider(async req => { calls++; req.onDelta?.("prima parte"); nap(watch); throw new TypeError("terminated"); }), quick, watch);
  const result = await retry.complete(request());
  assert.equal(calls, 1);
  assert.equal(result.stopReason, "error");
  assert.ok(result.suspended && result.suspended.to - result.suspended.from >= HOUR);
});

async function converse(id: string, inputs: readonly string[], reply: (request: CompletionRequest, index: number) => Promise<ModelTurn>) {
  const root = mkdtempSync(join(tmpdir(), "talos-sleep-")), cwd = join(root, "project");
  mkdirSync(cwd);
  try {
    const env = { ...process.env, HOME: join(root, "home"), TALOS_CONFIG_DIR: join(root, "config"), TALOS_SESSION_DIR: join(root, "sessions"), TALOS_NO_GLOBAL_CONFIG: "1" };
    const config = { ...buildConfig({ cwd, env }), model: "m" }, session = Session.create(config.sessionDir), tools = new ToolRegistry();
    session.setName("prova");
    let executed = 0;
    tools.register({ name: "conta", description: "conta", schema: {}, handler: async () => { executed++; nap(sleepWatch); return "contato"; } });
    const requests: string[] = [], events: AgentEvent[] = [];
    const inner = provider(async req => { requests.push(JSON.stringify([req.system, req.turnContext, req.messages])); return reply(req, requests.length - 1); }, id);
    for (const input of inputs) await runTurn({ provider: new RetryProvider(inner, quick), config, session, tools, env, projectTrusted: true, confirm: async () => true }, input,
      event => { events.push(event); }, new AbortController().signal);
    return { requests, events, history: session.history(), executed: () => executed };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const sleepsIn = (events: readonly AgentEvent[]): number[] => events.flatMap(event => event.type === "status" && event.category === "sleep" ? [event.sleptMs!] : []);
const textOf = (message: { content: readonly unknown[] }): string => (message.content as { text?: string }[]).map(part => part.text ?? "").join("");

for (const id of ["anthropic", "openrouter"]) {
  test(`${id}: an answer cut by a sleep goes on by itself and the model knows how long it lasted`, async () => {
    const { requests, events, history } = await converse(id, ["Scrivi la relazione", "Quanto è stato sospeso il PC?"], async (req, index) => {
      if (index === 0) { req.onDelta?.("Prima parte"); nap(sleepWatch); throw new TypeError("terminated"); }
      const text = index === 1 ? " e seconda parte." : "Circa un'ora.";
      req.onDelta?.(text);
      return { ...done, text };
    });
    assert.equal(requests.length, 3);
    assert.doesNotMatch(requests[0]!, /TALOS_SLEEP/);
    for (const later of requests.slice(1)) assert.match(later, /computer sospeso per circa 1 h/);
    assert.match(requests[1]!, /Prima parte[^]*Continua ESATTAMENTE/);
    assert.deepEqual(sleepsIn(events).map(ms => Math.round(ms / HOUR)), [1]);
    assert.equal(events.some(event => event.type === "error"), false);
    const visible = history.filter(message => !hiddenConversationMessage(message)).map(message => message.role);
    assert.deepEqual(visible, ["user", "assistant", "assistant", "user", "assistant"]);
    assert.deepEqual(history.filter(message => message.role === "assistant").map(textOf), ["Prima parte", " e seconda parte.", "Circa un'ora."]);
  });
}

test("an answer cut again and again by sleeps stops with a way to go on", async () => {
  const { requests, events } = await converse("openrouter", ["Scrivi"], async req => { req.onDelta?.("pezzo"); nap(sleepWatch); throw new TypeError("terminated"); });
  assert.equal(requests.length, 4);
  const errors = events.flatMap(event => event.type === "error" ? [event.message] : []);
  assert.equal(errors.length, 1);
  assert.equal(runtimeFailure(errors[0]!).resumable, true);
  assert.match(runtimeFailure(errors[0]!).title, /Il PC si è sospeso|kept going to sleep/);
});

test("a sleep during a tool is told at the next step and the tool is not repeated", async () => {
  const { requests, events, executed } = await converse("openrouter", ["Conta"], async (_req, index) =>
    index === 0 ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "c1", name: "conta", input: {} }] } : done);
  assert.equal(executed(), 1);
  assert.equal(requests.length, 2);
  assert.match(requests[1]!, /contato/);
  assert.match(requests[1]!, /TALOS_SLEEP/);
  assert.equal(sleepsIn(events).length, 1);
});

test("a command that was running during a sleep keeps the time it had left", { skip: process.platform === "win32" }, async () => {
  const realNow = Date.now, root = mkdtempSync(join(tmpdir(), "talos-sleep-bash-"));
  const ctx: ToolContext = { cwd: root, env: { ...process.env, TALOS_CONFIG_DIR: join(root, "config"), TALOS_SANDBOX: "0", TALOS_BASH_AUTO_BACKGROUND_MS: "300" }, signal: new AbortController().signal, confirm: async () => true };
  try {
    setTimeout(() => {
      const before = realNow();
      Date.now = () => realNow() + 3 * HOUR;
      sleepWatch.check();
      if (!sleepWatch.since(before).length) sleepWatch.record({ from: before, to: before + 3 * HOUR });
    }, 100);
    const output = String(await bashTool.handler({ command: "sleep 1.2; echo finito", timeout_seconds: 60 }, ctx));
    const id = /shell\d+/.exec(output)?.[0];
    assert.ok(id, output);
    await new Promise(resolve => setTimeout(resolve, 1600));
    const task = backgroundManager.get(id)!;
    assert.deepEqual([task.status, task.timeoutPhase], ["done", undefined]);
  } finally { Date.now = realNow; rmSync(root, { recursive: true, force: true }); }
});

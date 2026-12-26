import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { budgetLimits, RunBudget, RunBudgetError } from "../src/core/run-budget.js";
import { GoalStore } from "../src/core/goals.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { runtimeFailure } from "../src/tui/runtime-failure-card.js";
import { budgetWarningText } from "../src/tui/budget-warning.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";

const request = { model: "m", system: "", messages: [], tools: [], maxTokens: 1, signal: new AbortController().signal } as unknown as CompletionRequest;
const provider = (id: string, turn: Partial<ModelTurn> = {}): Provider => ({ id, models: ["m"], complete: async () => ({ text: "ok", toolCalls: [], stopReason: "end_turn", usage: { inputTokens: 60, outputTokens: 40 }, ...turn }) as unknown as ModelTurn });

test("the strictest limit between user and company applies, and wrong values are refused", t => {
  const root = mkdtempSync(join(tmpdir(), "run-budget-")), file = join(root, "managed.json"); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(file, JSON.stringify({ limits: { turns: 50, costUsd: 2 } }));
  assert.deepEqual(budgetLimits({ TALOS_MANAGED_PERMISSIONS: file, TALOS_LIMIT_TURNS: "10", TALOS_LIMIT_COST: "5", TALOS_LIMIT_TOKENS: "1000" }), { turns: 10, tokens: 1000, costUsd: 2 });
  assert.equal(budgetLimits({}), undefined);
  assert.throws(() => budgetLimits({ TALOS_LIMIT_COST: "free" }), RunBudgetError);
  const args = parseCliArgs(["-p", "hi", "--max-turns", "3", "--max-tokens", "900", "--max-cost", "0.5"]);
  assert.deepEqual([args.maxTurns, args.maxTokens, args.maxCost], [3, 900, 0.5]);
});

test("tokens are counted across providers and the next request is refused", async () => {
  const budget = new RunBudget({ tokens: 150 }, async () => undefined), registry = new ProviderRegistry(undefined, budget);
  registry.register(provider("one")); registry.register(provider("two"));
  await registry.resolve("one/m")!.provider.complete(request);
  await registry.resolve("two/m")!.provider.complete(request);
  assert.equal(budget.usage.tokens, 200);
  await assert.rejects(registry.resolve("one/m")!.provider.complete(request), /Tetto di token raggiunto: 200 su 150/);
  assert.equal(registry.resolve("one/m")!.provider, registry.resolve("one/m")!.provider);
  budget.restart();
  await registry.resolve("one/m")!.provider.complete(request);
});

test("spending uses the reported cost, then the list price, and never guesses", async () => {
  const budget = new RunBudget({ costUsd: 1 }, async model => model === "priced/m" ? 0.4 : undefined);
  await budget.meter(provider("openrouter", { usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.3 } })).complete(request);
  await budget.meter(provider("priced")).complete(request);
  await budget.meter(provider("ollama")).complete(request);
  assert.equal(budget.usage.costUsd, 0.7);
  await assert.rejects(budget.meter(provider("mystery")).complete(request), /prezzo di mystery\/m sconosciuto/);
  await budget.meter(provider("priced")).complete(request);
  await assert.rejects(budget.meter(provider("ollama")).complete(request), /Tetto di spesa raggiunto: 1.1 su 1/);
});

test("a run stops at its limit, pauses the goal and restarts when the user writes again", async t => {
  const root = mkdtempSync(join(tmpdir(), "run-budget-turn-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0" };
  const config = { ...buildConfig({ cwd: root, env }), sessionDir: join(root, "sessions") }, session = Session.create(config.sessionDir), tools = new ToolRegistry();
  tools.register({ name: "step", description: "step", schema: { type: "object" }, handler: async () => ({ output: "done" }) } as unknown as Parameters<ToolRegistry["register"]>[0]);
  let calls = 0;
  const looping: Provider = { id: "loop", models: ["m"], complete: async () => ({ text: "", toolCalls: [{ type: "tool_call", id: `c${++calls}`, name: "step", input: { n: calls } }], stopReason: "tool_use", usage: { inputTokens: 1, outputTokens: 1 } }) as unknown as ModelTurn };
  const budget = new RunBudget({ turns: 3 }, async () => undefined), errors: string[] = [];
  const deps = { config: { ...config, model: "m" }, provider: looping, tools, session, env, confirm: async () => true, budget } as unknown as AgentDeps;
  const sink = (event: AgentEvent) => { if (event.type === "error") errors.push(event.message); };
  const goals = new GoalStore(config.sessionDir, session.id); goals.set("finish");
  await runTurn(deps, "go", sink, new AbortController().signal);
  assert.equal(calls, 3);
  assert.deepEqual(errors, ["Tetto di turni raggiunto: 3 su 3"]);
  assert.equal(goals.read()?.state, "paused"); assert.match(goals.read()?.reason ?? "", /Tetto di turni/);
  await runTurn({ ...deps, promptOrigin: { kind: "system" } } as AgentDeps, "automatic", sink, new AbortController().signal);
  assert.equal(calls, 3);
  goals.resume();
  await runTurn({ ...deps, runtimeEventOnly: true } as AgentDeps, "", sink, new AbortController().signal);
  assert.equal(calls, 6);
  runtimeEvents.discard(session.id, () => true);
  await runTurn(deps, "continue", sink, new AbortController().signal);
  assert.equal(calls, 9);
});

test("each limit warns once at 70% and once at 85%, and starts again with a new request", async () => {
  const budget = new RunBudget({ tokens: 1000, turns: 10 }, async () => undefined), seen: string[] = [], metered = budget.meter(provider("one"));
  const release = budget.observe(({ kind, threshold }) => { seen.push(`${kind} ${threshold}`); });
  budget.observe(() => { seen.push("nested"); })();
  for (let index = 0; index < 10; index++) await metered.complete(request);
  assert.deepEqual(seen, ["tokens 70", "tokens 85"]);
  for (let index = 0; index < 10; index++) { budget.restart(); for (let turn = 0; turn < 9; turn++) budget.takeTurn(); }
  assert.deepEqual(seen.slice(2, 6), ["turns 70", "turns 85", "turns 70", "turns 85"]);
  release(); const count = seen.length; budget.restart(); for (let turn = 0; turn < 9; turn++) budget.takeTurn(); assert.equal(seen.length, count);
  const late: string[] = []; budget.observe(({ kind, threshold }) => { late.push(`${kind} ${threshold}`); }); assert.deepEqual(late, ["turns 85"]);
  assert.match(budgetWarningText({ kind: "costUsd", threshold: 70, used: 3.6, limit: 5 }), /72%.*3\.6.*5/);
});

test("a turn announces the warning with its own event, not as an error", async t => {
  const root = mkdtempSync(join(tmpdir(), "run-budget-warning-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0" };
  const config = { ...buildConfig({ cwd: root, env }), sessionDir: join(root, "sessions") }, session = Session.create(config.sessionDir), events: AgentEvent[] = [];
  const budget = new RunBudget({ tokens: 130 }, async () => undefined);
  await runTurn({ config: { ...config, model: "m" }, provider: budget.meter(provider("one")), tools: new ToolRegistry(), session, env, confirm: async () => true, budget } as unknown as AgentDeps, "go", event => { events.push(event); }, new AbortController().signal);
  assert.deepEqual(events.filter(event => event.type === "budget_warning"), [{ type: "budget_warning", kind: "tokens", threshold: 70, used: 100, limit: 130 }]);
  assert.equal(events.some(event => event.type === "error"), false);
});

test("the card explains the limit and lets the user continue", () => {
  const card = runtimeFailure("Tetto di spesa raggiunto: 1.1 su 1");
  assert.equal(card.resumable, true); assert.match(card.detail, /1\.1/);
  assert.equal(runtimeFailure("Tetto di spesa non applicabile: prezzo di x/m sconosciuto").resumable, false);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { limitSource, runBudget, RunBudget, RunBudgetError } from "../src/core/run-budget.js";
import { saveLimit, savedLimits } from "../src/core/run-limits.js";
import { liveBridgeRequest } from "../src/live/live-bridge.js";
import { LiveControlServer } from "../src/live/live-server.js";
import type { LiveHost } from "../src/live/live-protocol.js";
import { runLimitsPanel } from "../src/rpc/limits-panel.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";

const request = { model: "m", system: "", messages: [], tools: [], maxTokens: 1, signal: new AbortController().signal } as unknown as CompletionRequest;
const provider = (id: string): Provider => ({ id, models: ["m"], complete: async () => ({ text: "ok", toolCalls: [], stopReason: "end_turn", usage: { inputTokens: 60, outputTokens: 40 } }) as unknown as ModelTurn });

function workspace(t: { after(run: () => void): void }, extra: NodeJS.ProcessEnv = {}, config?: unknown): NodeJS.ProcessEnv {
  const root = mkdtempSync(join(tmpdir(), "run-limits-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const managed = join(root, "managed.json");
  mkdirSync(join(root, "config"));
  writeFileSync(managed, "{}");
  if (config) writeFileSync(join(root, "config", "config.json"), JSON.stringify(config));
  return { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: managed, ...extra };
}
const budgetOf = (env: NodeJS.ProcessEnv, price = async (): Promise<number | undefined> => undefined): RunBudget => { const source = limitSource(env); return new RunBudget(source.read(), price, source); };
const line = (budget: RunBudget, kind: string) => budget.status().find(status => status.kind === kind);

test("a limit set in one session is saved, reaches the others at their next request and keeps the rest of the configuration", async t => {
  const env = workspace(t, {}, { theme: "dark" }), first = budgetOf(env), second = budgetOf(env);
  assert.deepEqual(first.limits, {});
  await first.change("costUsd", 5);
  await first.change("turns", 20);
  assert.deepEqual(first.limits, { costUsd: 5, turns: 20 });
  assert.deepEqual(second.limits, {});
  second.restart();
  assert.deepEqual(second.limits, { costUsd: 5, turns: 20 });
  await second.change("costUsd", null);
  first.restart();
  assert.deepEqual(first.limits, { turns: 20 });
  assert.deepEqual(JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "config.json"), "utf8")), { theme: "dark", limits: { turns: 20 } });
  await second.change("turns", null);
  assert.deepEqual(JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "config.json"), "utf8")), { theme: "dark" });
});

test("the company maximum holds whatever is chosen, and a limit given at launch gives way to the one chosen later", async t => {
  const env = workspace(t, { TALOS_LIMIT_TURNS: "3" });
  writeFileSync(env["TALOS_MANAGED_PERMISSIONS"]!, JSON.stringify({ limits: { costUsd: 2 } }));
  const budget = budgetOf(env);
  assert.deepEqual(budget.limits, { costUsd: 2, turns: 3 });
  await budget.change("costUsd", 50);
  assert.equal(budget.limits.costUsd, 2);
  await budget.change("costUsd", 1);
  assert.equal(budget.limits.costUsd, 1);
  await budget.change("costUsd", null);
  assert.deepEqual(line(budget, "costUsd"), { kind: "costUsd", used: 0, limit: 2, remaining: 2, company: 2 });
  await budget.change("turns", 8);
  budget.restart();
  assert.equal(budget.limits.turns, 8);
});

test("a limit set while a request is running counts what was already used and stops it", async t => {
  const budget = budgetOf(workspace(t), async () => 0.4), metered = budget.meter(provider("priced"));
  await metered.complete(request); await metered.complete(request);
  assert.equal(budget.usage.tokens, 200);
  assert.equal(budget.usage.costUsd, 0);
  await budget.change("costUsd", 1);
  assert.deepEqual(line(budget, "costUsd"), { kind: "costUsd", used: 0.4, limit: 1, remaining: 0.6 });
  await budget.change("tokens", 150);
  assert.equal(line(budget, "tokens")?.remaining, 0);
  await assert.rejects(metered.complete(request), /Tetto di token raggiunto: 200 su 150/);
});

test("wrong amounts are refused and wrong saved ones ignored; without a configuration file the choice lasts for the session", async t => {
  const env = workspace(t, {}, { limits: { costUsd: -1, tokens: 1.5, turns: "many" } }), budget = budgetOf(env);
  assert.deepEqual(savedLimits(env), {});
  for (const [kind, value] of [["costUsd", 0], ["turns", 1.5], ["tokens", Number.NaN]] as const) await assert.rejects(budget.change(kind, value), RunBudgetError);
  const closed = { ...env, TALOS_NO_GLOBAL_CONFIG: "1" }, session = budgetOf(closed);
  assert.equal(saveLimit(closed, "turns", 4), false);
  await session.change("turns", 4);
  session.restart();
  assert.equal(session.limits.turns, 4);
  assert.deepEqual(savedLimits(env), {});
  await assert.rejects(new RunBudget({}, async () => undefined).change("turns", 4), /non si possono cambiare/);
});

test("/limits asks what to change, shows what is left and takes typed amounts", async t => {
  const language = getLanguage(); setLanguage("en"); t.after(() => setLanguage(language));
  const env = workspace(t), budget = runBudget(env), said: string[] = [], asked: { question: string; options: readonly string[] }[] = [];
  const answers: ((options: readonly string[]) => string | undefined)[] = [options => options.find(option => option.startsWith("Spending")), options => options.find(option => option === "$5.00")];
  const host = { budget, signal: new AbortController().signal, say: (text: string) => { said.push(text); }, ask: async (question: string, options: readonly string[] = []) => { asked.push({ question, options }); return answers.shift()?.(options) ?? null; } };
  await runLimitsPanel("", host);
  assert.deepEqual(asked.map(entry => entry.question), ["Limits for each request", "Limit · Spending"]);
  assert.equal(budget.limits.costUsd, 5);
  assert.match(said.at(-1)!, /Spending: \$5\.00 left of \$5\.00/);
  await runLimitsPanel("tokens 500_000", host);
  await runLimitsPanel("turns 20", host);
  assert.deepEqual(budget.limits, { costUsd: 5, tokens: 500_000, turns: 20 });
  await runLimitsPanel("cost off", host);
  assert.equal(budget.limits.costUsd, undefined);
  for (const [typed, left] of [["tokens 250,000", 250_000], ["tokens 1.000.000", 1_000_000]] as const) { await runLimitsPanel(typed, host); assert.equal(budget.limits.tokens, left); }
  for (const typed of ["cost 1,000", "turns 1.5", "tokens 5,00"]) { await runLimitsPanel(typed, host); assert.match(said.at(-1)!, /is not a number/); }
  assert.deepEqual(budget.limits, { tokens: 1_000_000, turns: 20 });
  await runLimitsPanel("turns many", host);
  assert.match(said.at(-1)!, /many is not a number/);
  await runLimitsPanel("speed 3", host);
  assert.match(said.at(-1)!, /\/limits cost 5/);
  assert.equal(budget.limits.turns, 20);
});

test("the company maximum is the highest amount offered", async t => {
  const language = getLanguage(); setLanguage("en"); t.after(() => setLanguage(language));
  const env = workspace(t); writeFileSync(env["TALOS_MANAGED_PERMISSIONS"]!, JSON.stringify({ limits: { costUsd: 2 } }));
  let offered: readonly string[] = [];
  await runLimitsPanel("cost", { budget: runBudget(env), signal: new AbortController().signal, say: () => {}, ask: async (_question, options = []) => { offered = options; return null; } });
  assert.deepEqual(offered, ["Company maximum only", "$0.50", "$1.00", "$2.00"]);
});

test("the desktop app changes the limits of the tab it shows and gets back what is left", async t => {
  const budget = budgetOf(workspace(t)), tabs: string[] = [];
  const host = { subscribe: () => () => {}, state: () => ({ viewed: "main", panelOpen: false, waitingForUser: false, tabs: [{ id: "main", title: "Main", running: false }] }),
    limit: async (tab: string, kind: "costUsd", value: number | null) => { tabs.push(tab); await budget.change(kind, value); return budget.status(); } } as unknown as LiveHost;
  const server = new LiveControlServer(host, { token: "t" }), run = (text: string) => server.handle({ id: 1, method: "workflow_run", params: { tab: "main", text } });
  assert.equal(liveBridgeRequest(1, 'live:limit {"kind":"turns"}', "main", false)?.method, "limit");
  const reply = await run('live:limit {"kind":"costUsd","value":5}') as { limits: unknown[] };
  assert.deepEqual(reply.limits[0], { kind: "costUsd", used: 0, limit: 5, remaining: 5 });
  await run('live:limit {"kind":"costUsd"}');
  assert.equal(budget.limits.costUsd, undefined);
  assert.deepEqual(tabs, ["main", "main"]);
  await assert.rejects(run('live:limit {"kind":"speed","value":5}'), /kind must be one of/);
  await assert.rejects(run('live:limit {"kind":"turns","value":"5"}'), /must be a number/);
});

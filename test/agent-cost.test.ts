import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";
import { CostTracker, type CostEstimate } from "../src/tui/cost-tracker.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { Usage } from "../src/core/types.js";

function fixture() {
  const store = new AgentSessions();
  let prices: Record<string, number> = {}, sequence = 0;
  store.priceWith(new CostTracker((model, input, output): CostEstimate => {
    const price = prices[model];
    return price === undefined ? { inputCost: 0, outputCost: 0, totalCost: 0, known: false } : { inputCost: 0, outputCost: 0, totalCost: (input + output) * price, known: true };
  }).price);
  const worker = (id: string) => store.record({ type: "kingdom", phase: "session", kingdomId: "team", sessionId: id, slug: id, state: "spawned", at: 1000, goal: "Lavoro" });
  const spend = (id: string, model: string, usage: Partial<Usage> = {}) => store.record({ type: "usage", persisted: true, record: { id: "u" + sequence++, sessionId: id, actor: id, providerId: model.split("/")[0]!, model, at: 2000,
    usage: { inputTokens: 100, outputTokens: 20, ...usage } } });
  const row = (id: string) => plainText(new AgentSessionsScreen(store).render(160, 20).filter((line) => plainText(line).includes(id) && plainText(line).includes("tokens")).join("\n"));
  return { store, worker, spend, row, setPrices: (next: Record<string, number>) => { prices = next; } };
}

test("ogni collaboratore mostra la propria spesa, stimata o dichiarata dal servizio", () => {
  const f = fixture();
  f.setPrices({ "openai/gpt": 0.01 });
  f.worker("alfa"); f.worker("beta"); f.worker("gamma");
  f.spend("alfa", "openai/gpt", { cacheReadTokens: 80 });
  f.spend("beta", "openrouter/x", { costUsd: 0.25 });
  f.spend("beta", "openrouter/x", { costUsd: 0.5 });
  f.spend("gamma", "openai/gpt");
  f.spend("gamma", "sconosciuto/y");
  assert.match(f.row("alfa"), /tokens · ~\$2\.00/);
  assert.match(f.row("beta"), /tokens · \$0\.750/);
  assert.match(f.row("gamma"), /tokens · ≥~\$1\.20/);
});

test("con un abbonamento o un prezzo ignoto non compare nessun importo", () => {
  const f = fixture();
  f.setPrices({ "chatgpt/gpt": 0.01, "claude-code/opus": 0.01 });
  f.worker("alfa"); f.worker("beta"); f.worker("gamma");
  f.spend("alfa", "chatgpt/gpt", { costUsd: 3 });
  f.spend("beta", "claude-code/opus");
  f.spend("gamma", "sconosciuto/y");
  for (const id of ["alfa", "beta", "gamma"]) {
    assert.match(f.row(id), /120 tokens/);
    assert.doesNotMatch(f.row(id), /\$/);
  }
});

test("il prezzo arriva anche per i consumi registrati prima che il listino sia pronto", () => {
  const f = fixture();
  f.worker("alfa");
  f.spend("alfa", "openai/gpt");
  assert.equal(f.store.get("alfa")!.cost, undefined);
  f.setPrices({ "openai/gpt": 0.01 });
  assert.deepEqual(f.store.get("alfa")!.cost, { usd: 1.2, estimated: true, partial: false });
  f.spend("main", "openai/gpt");
  assert.equal(f.store.get("main")!.cost, undefined, "la spesa della chat resta nel suo riepilogo");
});

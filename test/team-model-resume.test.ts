import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKingdomForHost } from "../src/gobidgroup/kingdom-run.js";
import { AGENT_ASSIGNMENT, registerTeam, teamForSession, __resetTeams } from "../src/gobidgroup/team-session.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { buildConfig } from "../src/core/config.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { ModelTurn, Provider, SpawnAgentSpec, ToolContext } from "../src/core/types.js";

const ENV = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv;

const fakeProvider: Provider = {
  id: "fake",
  models: ["m"],
  async complete(): Promise<ModelTurn> {
    return { text: "fatto", toolCalls: [], stopReason: "end" };
  },
};

function harnessWith(dir: string, sessionId: string): Harness {
  const providers = new ProviderRegistry();
  providers.register(fakeProvider);
  const tools = new ToolRegistry();
  const config = buildConfig({ cwd: dir, model: "fake/m", env: ENV });
  return { providers, tools, config, session: { id: sessionId } } as unknown as Harness;
}

async function run(name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const found = builtinTools.find((t) => t.name === name);
  assert.ok(found, `tool ${name} non registrato`);
  const out = await found.handler(input, ctx);
  return typeof out === "string" ? out : JSON.stringify(out);
}

test("team_engage: il modello dell'harness viene salvato nell'assegnazione se il castello non ha modello esplicito (CC 2.1.327)", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "talos-team-model-"));
  try {
    await runKingdomForHost({
      harness: harnessWith(dir, "s-team-nessun-model"),
      castles: [{ slug: "analista", goal: "analizza il codice" }],
      signal: new AbortController().signal,
      sink: () => {},
      confirm: async () => true,
      env: ENV,
      detach: true,
    });
    const team = teamForSession("s-team-nessun-model");
    assert.ok(team, "la squadra deve essere registrata");
    const member = team.members.find((m) => m.slug === "analista");
    assert.ok(member, "il membro analista deve essere registrato");
    const assignment = member[AGENT_ASSIGNMENT];
    assert.ok(assignment, "AGENT_ASSIGNMENT deve essere presente");
    assert.equal(
      assignment.model,
      "fake/m",
      "il modello dell'harness viene salvato nell'assegnazione anche senza modello esplicito",
    );
  } finally { __resetTeams(); }
});

test("team_engage: il modello esplicito del castello non viene alterato (CC 2.1.327)", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "talos-team-model-expl-"));
  try {
    await runKingdomForHost({
      harness: harnessWith(dir, "s-team-explicit-model"),
      castles: [{ slug: "revisore", goal: "rivedi il codice", model: "anthropic/claude-haiku" }],
      signal: new AbortController().signal,
      sink: () => {},
      confirm: async () => true,
      env: ENV,
      detach: true,
    });
    const team = teamForSession("s-team-explicit-model");
    assert.ok(team, "la squadra deve essere registrata");
    const member = team.members.find((m) => m.slug === "revisore");
    assert.ok(member, "il membro revisore deve essere registrato");
    const assignment = member[AGENT_ASSIGNMENT];
    assert.ok(assignment, "AGENT_ASSIGNMENT deve essere presente");
    assert.equal(
      assignment.model,
      "anthropic/claude-haiku",
      "il modello esplicito del castello non viene alterato dall'effectiveAssignment",
    );
  } finally { __resetTeams(); }
});

test("team_engage: alla ripresa (send_message) il membro usa il suo modello originale, non quello del chiamante (CC 2.1.327)", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "talos-team-model-resume-"));
  try {
    registerTeam({
      id: "t-riprende-team",
      sessionId: "s-riprende-team",
      at: 1,
      members: [{
        slug: "compagno",
        role: "Compagno",
        mandate: "lavoro di analisi",
        [AGENT_ASSIGNMENT]: {
          slug: "compagno",
          role: "Compagno",
          goal: "lavoro di analisi",
          model: "fake/m",
        } as SpawnAgentSpec,
      }],
      work: Promise.resolve("fatto"),
    });
    await teamForSession("s-riprende-team")!.work;

    const specs: SpawnAgentSpec[] = [];
    const ctx = {
      cwd: dir,
      signal: new AbortController().signal,
      sessionId: "s-riprende-team",
      sessionDir: dir,
      modelContext: { model: "diverso/modello-cambiato", system: "", messages: [] },
      spawnKingdom: async (list: readonly SpawnAgentSpec[]) => { specs.push(...list); return "ok"; },
    } as unknown as ToolContext;

    const result = await run("send_message", { to: "compagno", message: "nuova istruzione" }, ctx);
    assert.match(result, /ripreso/, "il membro deve essere ripreso con il suo contesto");
    assert.equal(
      specs[0]?.model,
      "fake/m",
      "la ripresa usa il modello originale del membro, non quello corrente del chiamante",
    );
    assert.notEqual(
      specs[0]?.model,
      "diverso/modello-cambiato",
      "la ripresa non eredita il modello del chiamante",
    );
  } finally { __resetTeams(); }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { makeAgentUnitRunner } from "../src/gobidgroup/granular-kingdom.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { AgentEvent, ModelTurn, Provider, SpawnAgentSpec } from "../src/core/types.js";

test("host chat: un piano multi-workstream NON avvia i collaboratori da solo", async () => {
  let turn = 0;
  const seen: string[] = [];
  const provider: Provider = {
    id: "planner",
    models: [],
    async complete(req): Promise<ModelTurn> {
      seen.push(JSON.stringify(req.messages));
      turn += 1;
      if (turn === 1) {
        return {
          text: "",
          stopReason: "tool_use",
          toolCalls: [
            {
              type: "tool_call",
              id: "plan-ui",
              name: "gobidgroup_plan",
              input: { castle: "ui", title: "Interfaccia", tasks: ["Costruisci la UI", "Verifica il rendering"] },
            },
            {
              type: "tool_call",
              id: "plan-api",
              name: "gobidgroup_plan",
              input: { castle: "api", title: "Backend", tasks: ["Implementa API", "Esegui i test"] },
            },
          ],
        };
      }
      return { text: "Completato", toolCalls: [], stopReason: "end" };
    },
  };

  const cwd = mkdtempSync(join(tmpdir(), "talos-auto-kingdom-"));
  const config = { ...buildConfig({
    cwd,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "chat" } as NodeJS.ProcessEnv,
  }), autoDelegatePlans: true };
  const session = Session.create(config.sessionDir, "auto-kingdom");
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);

  const spawned: SpawnAgentSpec[][] = [];
  const confirmations: string[] = [];
  await runTurn({
    provider,
    tools,
    session,
    config,
    confirm: async (action, detail) => {
      confirmations.push(`${action}:${detail}`);
      return true;
    },
    spawnKingdom: async (castles) => {
      spawned.push([...castles]);
      return "2 collaboratori completati";
    },
  }, "Dividi il lavoro fra due agenti", () => {}, new AbortController().signal);

  assert.equal(spawned.length, 0, "il core non deve ingaggiare al posto dell'agente");
  assert.equal(confirmations.length, 0, "niente conferma per una delega che nessuno ha chiesto");
  assert.match(seen[1] || "", /Decidi TU se ti serve una mano/);
  assert.match(seen[1] || "", /team_engage/);
  assert.match(seen[1] || "", /parlando \(team_say\)/);
});

test("host chat: una richiesta esplicita di delega non puo concludere senza avviare un worker", async () => {
  let turn = 0;
  const seen: string[] = [];
  const provider: Provider = {
    id: "delegation-guard",
    models: [],
    async complete(req): Promise<ModelTurn> {
      seen.push(JSON.stringify(req.messages));
      turn += 1;
      if (turn < 3) return { text: `Tentativo diretto ${turn}`, toolCalls: [], stopReason: "end" };
      return { text: "Sintesi supervisionata", toolCalls: [], stopReason: "end" };
    },
  };
  const cwd = mkdtempSync(join(tmpdir(), "talos-delegation-guard-"));
  const config = {
    ...buildConfig({
      cwd,
      env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "chat" } as NodeJS.ProcessEnv,
    }),
    autoDelegatePlans: true,
    workerModelPool: ["other/specialist-model"],
  };
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const spawned: SpawnAgentSpec[][] = [];
  const events: AgentEvent[] = [];

  await runTurn({
    provider,
    tools,
    session: Session.create(config.sessionDir, "delegation-guard"),
    config,
    confirm: async () => true,
    spawnKingdom: async (castles) => {
      spawned.push([...castles]);
      return "worker specialist completato con modifiche verificate";
    },
  }, "Adesso delegando migliora davvero la pagina", (event) => events.push(event), new AbortController().signal);

  assert.equal(spawned.length, 1);
  assert.equal(spawned[0]![0]!.slug, "delegated-verifier");
  assert.match(spawned[0]![0]!.goal, /migliora davvero la pagina/);
  assert.match(seen[1] || "", /TALOS_DELEGATION_GUARD/);
  assert.match(seen[2] || "", /Delega di recupero completata/);
  assert.equal(events.some((event) => event.type === "done"), true);
});

test("CLI: un piano non avvia collaboratori senza un ingaggio esplicito", async () => {
  let turn = 0;
  const provider: Provider = {
    id: "cli-planner",
    models: [],
    async complete(): Promise<ModelTurn> {
      turn += 1;
      if (turn === 1) {
        return {
          text: "",
          stopReason: "tool_use",
          toolCalls: [
            {
              type: "tool_call",
              id: "cli-plan-a",
              name: "gobidgroup_plan",
              input: { castle: "a", title: "A", tasks: ["Task A"] },
            },
            {
              type: "tool_call",
              id: "cli-plan-b",
              name: "gobidgroup_plan",
              input: { castle: "b", title: "B", tasks: ["Task B"] },
            },
          ],
        };
      }
      return { text: "Completato", toolCalls: [], stopReason: "end" };
    },
  };
  const cwd = mkdtempSync(join(tmpdir(), "talos-cli-explicit-kingdom-"));
  const config = buildConfig({
    cwd,
    env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv,
  });
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  let spawnCount = 0;

  await runTurn({
    provider,
    tools,
    session: Session.create(config.sessionDir, "cli-explicit-kingdom"),
    config,
    confirm: async () => true,
    spawnKingdom: async () => {
      spawnCount += 1;
      return "non atteso";
    },
  }, "Prepara due parti del piano", () => {}, new AbortController().signal);

  assert.equal(spawnCount, 0);
});

test("un subagent puo decidere di creare un terzo livello di team", async () => {
  let parentPlanned = false;
  const childMessaged = new Set<string>();
  const provider: Provider = {
    id: "nested-planner",
    models: ["nested-model"],
    async complete(req): Promise<ModelTurn> {
      if (req.sessionId === "kw-root-T01" && !parentPlanned) {
        parentPlanned = true;
        return {
          text: "",
          stopReason: "tool_use",
          toolCalls: [
            {
              type: "tool_call",
              id: "nested-a",
              name: "team_engage",
              input: {
                members: [
                  { slug: "child-a", mandate: "Analizza il modulo A", role: "Expert A" },
                  { slug: "child-b", mandate: "Analizza il modulo B", role: "Expert B" },
                ],
              },
            },
          ],
        };
      }
      if (req.sessionId.includes("root-T01-child-a") && !childMessaged.has(req.sessionId)) {
        childMessaged.add(req.sessionId);
        return {
          text: "",
          stopReason: "tool_use",
          toolCalls: [{
            type: "tool_call",
            id: "message-b",
            name: "team_say",
            input: { to: "root/T01/child-b", text: "Analisi A pronta" },
          }],
        };
      }
      return { text: "done", toolCalls: [], stopReason: "end" };
    },
  };
  const cwd = mkdtempSync(join(tmpdir(), "talos-nested-kingdom-"));
  const config = buildConfig({
    cwd,
    model: "nested-model",
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "chat" } as NodeJS.ProcessEnv,
  });
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const harness = {
    config,
    tools,
    providers: {
      resolve: () => ({ provider, modelId: "nested-model" }),
    },
  } as unknown as Harness;
  const signal = new AbortController().signal;
  const events: AgentEvent[] = [];
  const unit = { id: "T01", goal: "Coordina due esperti" };
  const runner = makeAgentUnitRunner({
    harness,
    kingdomId: "kw",
    castleSlug: "root",
    units: [unit],
    signal,
    confirm: async () => true,
    depth: 2,
    maxDepth: 3,
  });

  await runner(unit, { signal, emit: (event) => events.push(event) });

  const nested = events.filter((event): event is Extract<AgentEvent, { type: "kingdom"; phase: "vassal" }> =>
    event.type === "kingdom" && event.phase === "vassal");
  assert.ok(nested.some((event) => event.slug === "root/T01/child-a" && event.parent === "root/T01"));
  assert.ok(nested.some((event) => event.slug === "root/T01/child-b" && event.parent === "root/T01"));
  assert.ok(nested.every((event) => event.workstreamId === "root" && event.taskRefs?.[0] === "T01"));
  const messages = events.filter((event): event is Extract<AgentEvent, { type: "kingdom"; phase: "message" }> =>
    event.type === "kingdom" && event.phase === "message");
  assert.ok(messages.some((event) =>
    event.from === "root/T01/child-a"
    && event.to === "root/T01/child-b"
    && event.text === "Analisi A pronta"
    && event.workstreamId === "root"
    && event.taskRef === "T01"));
});

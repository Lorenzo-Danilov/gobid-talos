import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("contesto vivo: dopo uno strumento che cambia lo stato, la richiesta vede lo stato nuovo", async () => {
  const config = buildConfig({ cwd: mkdtempSync(join(tmpdir(), "talos-live-")),
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "s-live");
  const notes: string[] = [];
  const tools = new ToolRegistry();
  tools.register({ name: "save_note", description: "Salva una nota.", schema: { type: "object", properties: {} },
    handler: async () => { notes.push("indentazione 2 spazi"); return "salvata"; } });
  const turns: ModelTurn[] = [
    { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "w", name: "save_note", input: {} }] },
    { text: "fatto", toolCalls: [], stopReason: "end" },
  ];
  const requests: CompletionRequest[] = [];
  const provider: Provider = { id: "t", models: ["m"],
    complete: async (req) => { requests.push(req); return turns[Math.min(requests.length - 1, turns.length - 1)]!; } };
  await runTurn({ provider, tools, session, config, confirm: async () => true,
    liveTurnSystem: () => `[TACCUINO] voci: ${notes.length}`,
    ephemeralContext: () => `lavagne: elements=${notes.length * 7}` },
  "salva la regola", () => {}, new AbortController().signal);
  assert.equal(requests.length, 2);
  assert.match(requests[0]!.turnContext ?? "", /\[TACCUINO\] voci: 0/);
  assert.match(requests[0]!.turnContext ?? "", /elements=0/);
  assert.match(requests[1]!.turnContext ?? "", /\[TACCUINO\] voci: 1/, "il blocco dell'host e' riletto");
  assert.match(requests[1]!.turnContext ?? "", /elements=7/, "l'evidenza dell'host e' riletta");
});

test("contesto vivo: un errore dell'host non fa fallire il turno", async () => {
  const config = buildConfig({ cwd: mkdtempSync(join(tmpdir(), "talos-live-err-")),
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "s-live-err");
  const requests: CompletionRequest[] = [];
  const provider: Provider = { id: "t", models: ["m"],
    complete: async (req) => { requests.push(req); return { text: "ok", toolCalls: [], stopReason: "end" }; } };
  await runTurn({ provider, tools: new ToolRegistry(), session, config, confirm: async () => true,
    liveTurnSystem: () => { throw new Error("host"); } }, "ciao", () => {}, new AbortController().signal);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0]!.turnContext ?? "", /host/);
});

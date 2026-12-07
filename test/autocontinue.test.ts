import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { Session } from "../src/core/session.js";
import { buildConfig } from "../src/core/config.js";
import type { AgentEvent, ModelTurn, Provider, Message } from "../src/core/types.js";

function truncatingProvider(truncatedTimes: number): { provider: Provider; seen: () => Message[][] } {
  let i = 0;
  const seen: Message[][] = [];
  const provider: Provider = {
    id: "trunc",
    models: [],
    async complete(req): Promise<ModelTurn> {
      seen.push([...req.messages]);
      const truncated = i < truncatedTimes;
      i += 1;
      return {
        text: truncated ? "parte di risposta" : "risposta finale",
        toolCalls: [],
        stopReason: truncated ? "max_tokens" : "end",
      };
    },
  };
  return { provider, seen: () => seen };
}

function setup(provider: Provider) {
  const dir = mkdtempSync(join(tmpdir(), "talos-ac-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const deps = { provider, tools, session, config, confirm: async () => true };
  return { dir, config, session, deps };
}

test("auto-continuazione: output troncato viene proseguito automaticamente", async () => {
  const { provider, seen } = truncatingProvider(2);
  const { deps } = setup(provider);
  const events: AgentEvent[] = [];
  await runTurn(deps, "Scrivi un file lungo", (e) => events.push(e), new AbortController().signal);

  assert.equal(seen().length, 3);
  assert.ok(seen()[2].length > seen()[0].length);
  assert.ok(events.some((e) => e.type === "done"));
  assert.ok(!events.some((e) => e.type === "error"));
});

test("auto-continuazione: cap rispettato (TALOS_MAX_AUTOCONTINUE)", async () => {
  const prev = process.env["TALOS_MAX_AUTOCONTINUE"];
  process.env["TALOS_MAX_AUTOCONTINUE"] = "2";
  try {
    const { provider, seen } = truncatingProvider(99);
    const { deps } = setup(provider);
    const events: AgentEvent[] = [];
    await runTurn(deps, "Scrivi qualcosa di enorme", (e) => events.push(e), new AbortController().signal);

    assert.equal(seen().length, 3);
    assert.ok(events.some((e) => e.type === "error"));
    assert.ok(!events.some((e) => e.type === "done"));
    const turnEnds = events.filter((e): e is Extract<AgentEvent, { type: "turn_end" }> => e.type === "turn_end");
    assert.equal(turnEnds.at(-1)?.stopReason, "max_tokens");
  } finally {
    if (prev === undefined) delete process.env["TALOS_MAX_AUTOCONTINUE"];
    else process.env["TALOS_MAX_AUTOCONTINUE"] = prev;
  }
});

test("auto-continuazione: disabilitabile con cap=0", async () => {
  const prev = process.env["TALOS_MAX_AUTOCONTINUE"];
  process.env["TALOS_MAX_AUTOCONTINUE"] = "0";
  try {
    const { provider, seen } = truncatingProvider(99);
    const { deps } = setup(provider);
    const events: AgentEvent[] = [];
    await runTurn(deps, "x", (e) => events.push(e), new AbortController().signal);
    assert.equal(seen().length, 1);
    assert.ok(events.some((e) => e.type === "error"));
    assert.ok(!events.some((e) => e.type === "done"));
  } finally {
    if (prev === undefined) delete process.env["TALOS_MAX_AUTOCONTINUE"];
    else process.env["TALOS_MAX_AUTOCONTINUE"] = prev;
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runTurn,
  shouldIncludeContextPack,
} from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { Message, ModelTurn, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { contextFramePath } from "../src/gobidgroup/context-fabric.js";
import { GobidGroupRuntime } from "../src/gobidgroup/runtime.js";

function capturingProvider(): {
  readonly provider: Provider;
  readonly systems: string[];
  readonly turnContexts: string[];
} {
  const systems: string[] = [];
  const turnContexts: string[] = [];
  const provider: Provider = {
    id: "context-profile-test",
    models: [],
    async complete(request): Promise<ModelTurn> {
      systems.push(request.system);
      turnContexts.push(request.turnContext ?? "");
      assert.doesNotMatch(lastUserText(request.messages), /\[CTX:(?:MISSION_ANCHOR|MEMORY_PACKET|TAIL_ANCHOR)\]/);
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };
  return { provider, systems, turnContexts };
}

function lastUserText(messages: readonly Message[]): string {
  const tail: string[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role !== "user") break;
    tail.unshift(message.content
      .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
      .map((part) => part.text)
      .join("\n"));
  }
  return tail.join("\n");
}

function setup(id = "context-session") {
  const cwd = mkdtempSync(join(tmpdir(), "talos-context-profile-"));
  const env: NodeJS.ProcessEnv = {
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_HOST_PROFILE: "chat",
    TALOS_CTX_LEARN: "0",
    TALOS_CONTEXT_PACK_INLINE: "1",
  };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, id);
  const tools = new ToolRegistry();
  const capture = capturingProvider();
  const deps = {
    provider: capture.provider,
    tools,
    session,
    config,
    env,
    confirm: async () => true,
  };
  return { cwd, config, session, deps, systems: capture.systems, turnContexts: capture.turnContexts, env };
}

test("profilo Talos: il primo prompt GobidGroup raggiunge il provider una sola volta", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-context-once-"));
  const env: NodeJS.ProcessEnv = {
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_SHARED_PROJECT_MEMORY: "0",
  };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "talos-once");
  const prompt = "deve supportare anche la multi lingua";
  let payload = "";
  const provider: Provider = {
    id: "talos-context-once",
    models: [],
    async complete(request): Promise<ModelTurn> {
      payload = [request.system, request.turnContext ?? "", lastUserText(request.messages)].join("\n");
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };
  const prepared = new GobidGroupRuntime(cwd, "sticky").prepareUserInput(prompt);
  await runTurn({ provider, tools: new ToolRegistry(), session, config, env, confirm: async () => true },
    prepared.input, () => {}, new AbortController().signal);
  assert.equal(prepared.input, prompt);
  assert.equal(payload.split(prompt).length - 1, 1);
  assert.doesNotMatch(payload, /\[GOBIDGROUP_GOAL\]|INPUT_UTENTE/);
});

test("profilo chat: il prompt di sistema resta identico fra i turni (prefisso cacheabile)", async () => {
  const { deps, systems, turnContexts } = setup("cache-session");
  await runTurn(deps, "Correggi il parser OAuth", () => {}, new AbortController().signal);
  await runTurn(deps, "ora aggiungi un test", () => {}, new AbortController().signal);

  assert.equal(systems.length, 2);
  assert.equal(
    systems[1],
    systems[0],
    "in chat il system non deve cambiare fra i turni, altrimenti la cache di prompt viene invalidata a ogni messaggio",
  );
  assert.notEqual(turnContexts[1], turnContexts[0], "il contesto del turno invece cambia, come deve");
});

test("istruzioni autorevoli dell'host cambiano fuori dal prefisso stabile", async () => {
  const { deps, systems, turnContexts } = setup("host-cache-session");
  await runTurn({ ...deps, config: { ...deps.config, turnSystem: "EDITOR_STATE_A" } }, "Analizza il progetto", () => {}, new AbortController().signal);
  await runTurn({ ...deps, config: { ...deps.config, turnSystem: "EDITOR_STATE_B" } }, "continua", () => {}, new AbortController().signal);
  assert.equal(systems[0], systems[1]);
  assert.doesNotMatch(systems[0]!, /EDITOR_STATE/);
  assert.match(turnContexts[0]!, /EDITOR_STATE_A/);
  assert.match(turnContexts[1]!, /EDITOR_STATE_B/);
  assert.doesNotMatch(turnContexts[1]!, /EDITOR_STATE_A/);
});


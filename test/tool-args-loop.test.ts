import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { Session } from "../src/core/session.js";
import { buildConfig } from "../src/core/config.js";
import type { AgentEvent, ModelTurn, Provider, ToolCallPart } from "../src/core/types.js";

function retryingProvider(call: ToolCallPart, maxRetries: number): {
  provider: Provider;
  calls: () => number;
  lastOutput: () => string;
} {
  let calls = 0;
  let lastOutput = "";
  const provider: Provider = {
    id: "retry",
    models: [],
    async complete(req): Promise<ModelTurn> {
      const last = req.messages.at(-1);
      if (last?.role === "tool") {
        const part = last.content.find((c) => c.type === "tool_result");
        lastOutput = part && part.type === "tool_result" ? part.output : "";
        const rejected = /mancante|vuoto/i.test(lastOutput);
        if (!rejected || calls > maxRetries) {
          return { text: "fatto", toolCalls: [], stopReason: "end" };
        }
      }
      calls += 1;
      return { text: "", toolCalls: [{ ...call, id: `c${calls}` }], stopReason: "tool_use" };
    },
  };
  return { provider, calls: () => calls, lastOutput: () => lastOutput };
}

function setup(provider: Provider) {
  const dir = mkdtempSync(join(tmpdir(), "talos-args-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sargs");
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  return { dir, deps: { provider, tools, session, config, confirm: async () => true } };
}

test("loop: bash con argomenti impacchettati in `args` esegue al primo colpo", async () => {
  const { provider, calls, lastOutput } = retryingProvider(
    { type: "tool_call", id: "c0", name: "bash", input: { args: '{"command": "echo talos-ok"}' } },
    5,
  );
  const { deps } = setup(provider);
  const events: AgentEvent[] = [];
  await runTurn(deps, "esegui il comando", (e) => events.push(e), new AbortController().signal);

  assert.equal(calls(), 1);
  assert.match(lastOutput(), /talos-ok/);
  const toolCalls = events.filter((e) => e.type === "tool_call");
  assert.equal(toolCalls.length, 1);
  assert.ok(events.some((e) => e.type === "done"));
});

test("loop: read_file con argomenti piatti dentro un wrapper legge il file", async () => {
  const { provider, lastOutput } = retryingProvider(
    { type: "tool_call", id: "c0", name: "read_file", input: { parameters: { path: "letto.txt" } } },
    3,
  );
  const { dir, deps } = setup(provider);
  writeFileSync(join(dir, "letto.txt"), "contenuto reale", "utf8");
  await runTurn(deps, "leggi il file", () => {}, new AbortController().signal);
  assert.match(lastOutput(), /contenuto reale/);
});

test("loop: argomento davvero mancante produce un errore diagnostico", async () => {
  const { provider, lastOutput } = retryingProvider(
    { type: "tool_call", id: "c0", name: "bash", input: { comando: "echo x" } },
    1,
  );
  const { deps } = setup(provider);
  await runTurn(deps, "esegui", () => {}, new AbortController().signal);
  assert.match(lastOutput(), /command/);
  assert.match(lastOutput(), /Chiavi ricevute: comando/);
});

test("argomenti troncati: il tool non viene eseguito e il modello sa perche'", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-trunc-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = Session.create(config.sessionDir, "s-trunc");
  const tools = new ToolRegistry();
  let executed = 0;
  tools.register({
    name: "write_file",
    description: "scrive",
    schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    handler: async () => { executed += 1; return "scritto"; },
  });

  let call = 0;
  const provider: Provider = {
    id: "fake",
    models: [],
    async complete(): Promise<ModelTurn> {
      call += 1;
      if (call === 1) {
        return {
          text: "",
          toolCalls: [{ type: "tool_call", id: "c1", name: "write_file", input: {}, inputTruncatedChars: 4096 }],
          stopReason: "max_tokens",
        };
      }
      return { text: "ok, riprovo piu' piccolo", toolCalls: [], stopReason: "end" };
    },
  };

  const events: AgentEvent[] = [];
  await runTurn(
    { provider, tools, session, config, env, confirm: async () => true },
    "scrivi un file lungo",
    (e) => events.push(e),
    new AbortController().signal,
  );

  assert.equal(executed, 0, "una chiamata con argomenti a meta' non deve essere eseguita");
  const result = events.find((e) => e.type === "tool_result");
  assert.ok(result && result.type === "tool_result");
  assert.equal(result.result.isError, true);
  assert.match(result.result.output, /argomenti troncati/);
  assert.match(result.result.output, /4096 caratteri/);
  assert.match(result.result.output, /append=true/);
});

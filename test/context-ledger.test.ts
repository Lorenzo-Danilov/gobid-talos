import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContextLedger } from "../src/core/context-ledger.js";
import { IMAGE_TOKEN_ESTIMATE, estimateMessagesTokens } from "../src/core/compaction.js";
import type { Message, ToolDef } from "../src/core/types.js";

const text = (chars: number): string => "x".repeat(chars);

const tools: readonly ToolDef[] = [
  { name: "read_file", description: "legge un file", inputSchema: { type: "object" } },
  { name: "write_file", description: "scrive un file", inputSchema: { type: "object" } },
];

test("registro: somma le fette e distingue prefisso cacheabile da effimero", () => {
  const ledger = buildContextLedger({
    model: "claude-opus-5",
    system: `${text(400)}\n\n${text(200)}`,
    systemBlocks: [
      { key: "instructions", label: "Istruzioni di base", text: text(400), cacheable: true },
      { key: "profile", label: "Profilo utente", text: text(200), cacheable: true },
    ],
    turnBlocks: [{ key: "pack", label: "Contesto compilato", text: text(800), cacheable: false }],
    tools,
    messages: [{ role: "user", content: [{ type: "text", text: text(1200) }] }],
    now: 1000,
  });

  const sum = ledger.slices.reduce((acc, slice) => acc + slice.tokens, 0);
  assert.equal(ledger.tokens, sum);
  assert.equal(ledger.cacheable + ledger.volatile, ledger.tokens);
  assert.equal(ledger.volatile, 200);
  assert.equal(ledger.window, 1_000_000);
  const ordered = ledger.slices.map((slice) => slice.tokens);
  assert.deepEqual(ordered, [...ordered].sort((a, b) => b - a));
  assert.ok(ledger.slices.some((slice) => slice.key === "tools" && slice.tokens > 0));
});

test("registro: il residuo del system dichiara i blocchi che nessuno rivendica", () => {
  const ledger = buildContextLedger({
    model: "claude-opus-5",
    system: text(4000),
    systemBlocks: [{ key: "instructions", label: "Istruzioni di base", text: text(400) }],
    now: 1,
  });
  const other = ledger.slices.find((slice) => slice.key === "system-other");
  assert.ok(other, "il residuo va dichiarato, non fatto sparire");
  assert.equal((other?.tokens ?? 0) + 100, 1000);
});

test("registro: i risultati degli strumenti si separano dalla conversazione e portano il nome", () => {
  const messages: readonly Message[] = [
    { role: "user", content: [{ type: "text", text: text(40) }] },
    {
      role: "assistant",
      content: [{ type: "tool_call", id: "c1", name: "computer_snapshot", input: { include_image: true } }],
    },
    { role: "tool", content: [{ type: "tool_result", callId: "c1", output: text(8000), isError: false }] },
  ];
  const ledger = buildContextLedger({ model: "claude-opus-5", system: "", messages, now: 1 });

  assert.equal(ledger.history.toolResults, 1);
  assert.equal(ledger.history.toolResultTokens, 2000);
  assert.ok(ledger.history.textTokens < 100);
  const heavy = ledger.heaviest[0];
  assert.equal(heavy?.kind, "tool_result");
  assert.equal(heavy?.label, "computer_snapshot", "un tool result pesante non deve restare anonimo");
});

test("registro: le immagini pesano come immagini, non come la loro didascalia", () => {
  const messages: readonly Message[] = [
    {
      role: "tool",
      content: [{
        type: "tool_result",
        callId: "c1",
        output: "Schermata acquisita",
        isError: false,
        media: [{ type: "image", data: "AAAA", mime: "image/png" }],
      }],
    },
    { role: "user", content: [{ type: "image", data: "BBBB", mime: "image/png" }] },
  ];
  const ledger = buildContextLedger({ model: "claude-opus-5", system: "", messages, now: 1 });
  assert.equal(ledger.history.images, 2);
  assert.equal(ledger.history.imageTokens, 2 * IMAGE_TOKEN_ESTIMATE);
  assert.ok(estimateMessagesTokens(messages) > 2 * IMAGE_TOKEN_ESTIMATE);
});

test("registro: pressione misurata sulla soglia di compattazione, non sulla finestra nuda", () => {
  const ledger = buildContextLedger({
    model: "modello-ignoto",
    contextWindow: 10_000,
    reserveTokens: 2_000,
    system: text(16_000),
    now: 1,
  });
  assert.equal(ledger.window, 10_000);
  assert.equal(ledger.compactAt, 8_000);
  assert.equal(ledger.fraction, 0.4);
  assert.equal(ledger.pressure, 0.5);
});


test("runTurn emette il registro prima della chiamata, con le fette del prompt", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { runTurn } = await import("../src/core/agent.js");
  const { buildConfig } = await import("../src/core/config.js");
  const { Session } = await import("../src/core/session.js");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  type Ev = import("../src/core/types.js").AgentEvent;

  const env = {
    HOME: mkdtempSync(join(tmpdir(), "talos-ledger-home-")),
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_ROOM_COMPACT: "never",
  } as NodeJS.ProcessEnv;
  const cwd = mkdtempSync(join(tmpdir(), "talos-ledger-"));
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "ledger");
  const provider = {
    id: "fake",
    models: [],
    async complete() {
      return { text: "fatto", toolCalls: [], stopReason: "end" as const };
    },
  };
  const tools = new ToolRegistry();
  tools.register({
    name: "read_file",
    description: "legge un file",
    inputSchema: { type: "object" },
    handler: async () => "ok",
  });

  const events: Ev[] = [];
  await runTurn(
    { provider, tools, session, config, env, confirm: async () => true },
    "misura la finestra di contesto",
    (event) => events.push(event),
    new AbortController().signal,
  );

  const index = events.findIndex((event) => event.type === "context_window");
  assert.ok(index >= 0, "il registro va emesso");
  const turnEnd = events.findIndex((event) => event.type === "turn_end");
  assert.ok(index < turnEnd, "prima della risposta, non dopo");

  const ledger = (events[index] as Extract<Ev, { type: "context_window" }>).ledger;
  assert.equal(ledger.turn, 0);
  assert.ok(ledger.tokens > 0);
  assert.equal(ledger.tokens, ledger.slices.reduce((sum, slice) => sum + slice.tokens, 0));
  assert.ok(ledger.slices.some((slice) => slice.key === "instructions" && slice.tokens > 0));
  assert.ok(ledger.slices.some((slice) => slice.key === "tools" && slice.tokens > 0));
  assert.equal(ledger.tools.total, 1);
  assert.equal(ledger.compactAt, ledger.window - ledger.reserve, "il budget automatico usa la capacita' del provider meno la riserva");
  assert.equal(ledger.compactAt + ledger.reserve, ledger.window);
});

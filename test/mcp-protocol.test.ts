import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent, ModelTurn, Provider } from "../src/core/types.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MCP_APP_MIME_TYPE,
  MCP_UI_EXTENSION_ID,
  normalizeMcpToolResult,
  supportsMcpApps,
  textFromMcpToolResult,
  toolDefinitionForCapabilities,
} from "../src/mcp/protocol.js";

const uiCapabilities = {
  extensions: {
    [MCP_UI_EXTENSION_ID]: { mimeTypes: [MCP_APP_MIME_TYPE] },
  },
};

test("ToolRegistry normalizza schema legacy nel contratto MCP inputSchema", () => {
  const tools = new ToolRegistry();
  const schema = { type: "object", properties: { query: { type: "string" } } };
  tools.register({
    name: "search",
    description: "Cerca",
    schema,
    handler: async () => "ok",
  });

  const registered = tools.get("search");
  const definition = tools.defs()[0];
  assert.equal(registered?.inputSchema, schema);
  assert.equal(registered?.schema, schema);
  assert.equal(definition?.inputSchema, schema);
  assert.equal(definition?.schema, schema);
});

test("ToolRegistry conserva metadata, outputSchema e annotation MCP", () => {
  const tools = new ToolRegistry();
  tools.register({
    name: "inspect_target",
    title: "Conferma elemento",
    description: "Mostra il target ambiguo prima dell'interazione",
    inputSchema: { type: "object" },
    outputSchema: { type: "object", properties: { targetId: { type: "string" } } },
    annotations: { readOnlyHint: true },
    _meta: { ui: { resourceUri: "ui://browser/confirm-target.html" } },
    handler: async () => ({
      content: [{ type: "text", text: "Intendevi questo pulsante?" }],
      structuredContent: { targetId: "button-7" },
    }),
  });

  const definition = tools.defs()[0];
  assert.equal(definition?.title, "Conferma elemento");
  assert.equal(definition?.annotations?.readOnlyHint, true);
  assert.equal(definition?._meta?.["ui"] && (definition._meta["ui"] as Record<string, unknown>)["resourceUri"], "ui://browser/confirm-target.html");
});

test("i tool visibility=app non consumano contesto del modello ma restano invocabili", () => {
  const tools = new ToolRegistry();
  tools.register({
    name: "confirm_target",
    description: "Conferma UI",
    inputSchema: { type: "object" },
    _meta: { ui: { visibility: ["app"] } },
    handler: async () => "confermato",
  });
  assert.equal(tools.defs().length, 0);
  assert.ok(tools.get("confirm_target"));
});

test("CallToolResult strutturato mantiene fallback testuale e contenuto ricco", () => {
  const result = normalizeMcpToolResult({
    content: [{ type: "text", text: "Intendevi questo pulsante?" }],
    structuredContent: { targetId: "button-7", confidence: 0.61 },
    _meta: { ui: { focus: "button-7" } },
  });
  assert.equal(textFromMcpToolResult(result), "Intendevi questo pulsante?");
  assert.deepEqual(result.structuredContent, { targetId: "button-7", confidence: 0.61 });
  assert.deepEqual(result._meta, { ui: { focus: "button-7" } });
});

test("MCP Apps viene negoziato e i metadata UI sono nascosti ai client legacy", () => {
  const tool = {
    name: "inspect_target",
    description: "Mostra target",
    inputSchema: { type: "object" },
    _meta: { ui: { resourceUri: "ui://browser/confirm-target.html" }, vendor: "gobidgroup" },
  };
  assert.equal(supportsMcpApps(uiCapabilities), true);
  assert.deepEqual(toolDefinitionForCapabilities(tool, uiCapabilities), tool);
  assert.deepEqual(toolDefinitionForCapabilities(tool, {})._meta, { vendor: "gobidgroup" });
});

test("il loop Talos conserva CallToolResult ricco e passa al modello il fallback testuale", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-result-"));
  const config = buildConfig({
    cwd: root,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_CTX_LEARN: "0" } as NodeJS.ProcessEnv,
  });
  const session = Session.create(config.sessionDir, "s-mcp-result");
  const tools = new ToolRegistry();
  tools.register({
    name: "inspect_target",
    description: "Mostra target",
    inputSchema: { type: "object" },
    _meta: { ui: { resourceUri: "ui://browser/confirm-target.html" } },
    handler: async () => ({
      content: [{ type: "text", text: "Intendevi questo pulsante?" }],
      structuredContent: { targetId: "button-7" },
      _meta: { ui: { resourceUri: "ui://browser/confirm-target.html" }, confidence: 0.61 },
    }),
  });
  let turn = 0;
  let fallback = "";
  const provider: Provider = {
    id: "mcp-test",
    models: ["model"],
    async complete(request): Promise<ModelTurn> {
      turn += 1;
      if (turn === 1) {
        return {
          text: "",
          toolCalls: [{ type: "tool_call", id: "call-1", name: "inspect_target", input: {} }],
          stopReason: "tool_use",
        };
      }
      const result = request.messages.at(-1)?.content.find((part) => part.type === "tool_result");
      fallback = result && result.type === "tool_result" ? result.output : "";
      return { text: "Target mostrato; attendo conferma.", toolCalls: [], stopReason: "end" };
    },
  };
  const events: AgentEvent[] = [];
  await runTurn(
    { provider, tools, session, config, confirm: async () => true },
    "verifica il pulsante",
    (event) => events.push(event),
    new AbortController().signal,
  );

  const event = events.find((item): item is Extract<AgentEvent, { type: "tool_result" }> => item.type === "tool_result");
  assert.equal(event?.result.content?.[0]?.type, "text");
  assert.deepEqual(event?.result.structuredContent, { targetId: "button-7" });
  assert.equal(event?.result._meta?.["confidence"], 0.61);
  assert.equal(fallback, "Intendevi questo pulsante?");
});

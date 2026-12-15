import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { resolveTool } from "../src/tools/resolve.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { AUTHORING_FAMILIES, DEFERRED_AUTHORING_POINTER, authoringFamilies, authoringGuide, authoringSystemBlock } from "../src/tools/family-guides.js";
import type { ToolContext } from "../src/core/types.js";
import { estimateTokens } from "../src/core/token-estimate.js";

function fixture() {
  const tools = new ToolRegistry();
  tools.register(resolveTool);
  tools.register({ name: "skill_create", capabilities: ["skills.author"], description: "Create a skill", schema: { type: "object" }, handler: async () => "ok" });
  tools.register({ name: "mcp_add", capabilities: ["mcp.add"], description: "Add an MCP server", schema: { type: "object" }, handler: async () => "ok" });
  tools.register({ name: "read_file", capabilities: ["files.read"], description: "Read a file", schema: { type: "object" }, handler: async () => "ok" });
  const ctx: ToolContext = { cwd: process.cwd(), tools, signal: new AbortController().signal, confirm: async () => true, sessionId: "guides" };
  return async (input: Record<string, unknown>) => {
    const result = await invokeToolCall({ type: "tool_call", id: "g", name: "resolve", input }, ctx);
    return { result, data: JSON.parse(result.output) };
  };
}

test("il profilo compatto tiene nel prompt solo il rimando breve", () => {
  const compact = authoringSystemBlock(true, false);
  assert.equal(compact, DEFERRED_AUTHORING_POINTER);
  assert.ok(estimateTokens(compact) < 100);
  const full = authoringSystemBlock(false, false);
  assert.match(full, /# Creare una skill/);
  assert.match(full, /# Aggiungere capacità a Talos/);
  assert.doesNotMatch(authoringSystemBlock(false, true), /# Creare una skill/);
  assert.ok(estimateTokens(full) > estimateTokens(compact) * 5);
});

test("le famiglie con guida si ricavano dalle capability", () => {
  assert.deepEqual(authoringFamilies(["files.read", "mcp.add", "skills.author", "mcp.list"]), ["mcp", "skills"]);
  assert.deepEqual([...AUTHORING_FAMILIES].sort(), ["hooks", "mcp", "plugins", "skills"]);
  assert.equal(authoringGuide(["files"]), undefined);
  assert.match(authoringGuide(["skills"])!, /# Creare una skill/);
  assert.doesNotMatch(authoringGuide(["mcp"])!, /# Creare una skill|tool_search/);
  assert.match(authoringGuide(["mcp"])!, /# Aggiungere capacità a Talos/);
});

test("resolve consegna la guida con i contratti delle famiglie di authoring", async () => {
  const run = fixture();
  const skills = await run({ capabilities: ["skills.author"] });
  assert.equal(skills.result.isError, false, skills.result.output);
  assert.match(skills.data.guide, /# Creare una skill/);
  const files = await run({ capabilities: ["files.read"] });
  assert.equal(files.data.guide, undefined);
  assert.equal(files.data.guide_hint, undefined);
  const inventory = await run({ namespace: "mcp" });
  assert.match(inventory.data.guide, /# Aggiungere capacità a Talos/);
});

test("con un budget stretto la guida diventa un rimando e la pagina resta nel budget", async () => {
  const run = fixture();
  const tight = await run({ names: ["mcp_add"], schema_budget: 300 });
  assert.equal(tight.result.isError, false, tight.result.output);
  assert.equal(tight.data.guide, undefined);
  assert.match(tight.data.guide_hint, /schema_budget/);
  assert.ok(estimateTokens(tight.result.output) <= 300);
  assert.equal(tight.data.contracts[0].name, "mcp_add");
  const next = await run({ names: ["mcp_add", "skill_create"], limit: 1, offset: 1 });
  assert.equal(next.data.guide, undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { toolSearchTool, toolInvokeTool } from "../src/tools/builtin.js";
import { teamEngageTool } from "../src/tools/team-tools.js";
import type { Tool, ToolContext } from "../src/core/types.js";

const fakeTool: Tool = {
  name: "web_fetch",
  description: "Scarica una pagina web e ne restituisce il testo",
  schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  handler: async (input) => `fetched ${String(input["url"])}`,
};

function ctxWith(reg: ToolRegistry): ToolContext {
  return { cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true, tools: reg };
}

test("registry: i tool deferred restano fuori da defs() ma nel catalog()", () => {
  const reg = new ToolRegistry();
  reg.register(fakeTool, true);
  reg.register({ ...fakeTool, name: "read_file" }, false);
  const defNames = reg.defs().map((d) => d.name);
  const catNames = reg.catalog().map((d) => d.name);
  assert.ok(defNames.includes("read_file"));
  assert.ok(!defNames.includes("web_fetch"));
  assert.ok(catNames.includes("web_fetch"));
  assert.equal(reg.isDeferred("web_fetch"), true);
  assert.ok(reg.get("web_fetch"));
});

test("registry: la policy di un collaboratore non muta gli strumenti dell'orchestratore", () => {
  const reg = new ToolRegistry();
  reg.register(fakeTool, true);
  reg.register({ ...fakeTool, name: "read_file" }, false);
  reg.register({ ...fakeTool, name: "bash" }, false);
  const scoped = reg.scoped({ allow: ["read_file", "bash"], deny: ["bash"] });
  assert.deepEqual(scoped.names(), ["read_file"]);
  assert.deepEqual(reg.names(), ["web_fetch", "read_file", "bash"]);
});

test("tool_search: trova tool diretti e deferred per keyword con schema", async () => {
  const reg = new ToolRegistry();
  reg.register(fakeTool, true);
  reg.register({ ...fakeTool, name: "show_widget", description: "Mostra un widget visuale persistente" });
  const out = await toolSearchTool.handler({ query: "scaricare pagina web" }, ctxWith(reg));
  assert.match(out, /web_fetch/);
  assert.match(out, /url/);
  const direct = await toolSearchTool.handler({ query: "widget visuale" }, ctxWith(reg));
  assert.match(direct, /show_widget/, "la discovery non deve nascondere i tool gia' diretti");
});

test("tool_invoke: esegue un tool del catalogo", async () => {
  const reg = new ToolRegistry();
  reg.register(fakeTool, true);
  const out = await toolInvokeTool.handler({ name: "web_fetch", args: { url: "https://x" } }, ctxWith(reg));
  assert.equal(typeof out === "string" ? out : out.output, "fetched https://x");
});

test("tool_invoke: rifiuta meta-tool e nomi sconosciuti", async () => {
  const reg = new ToolRegistry();
  const rejected = await toolInvokeTool.handler({ name: "tool_invoke" }, ctxWith(reg));
  const missing = await toolInvokeTool.handler({ name: "inesistente" }, ctxWith(reg));
  assert.equal(typeof rejected !== "string" && rejected.isError, true);
  assert.equal(typeof missing !== "string" && missing.isError, true);
  assert.match(typeof rejected === "string" ? rejected : rejected.output!, /non si puo'/);
  assert.match(typeof missing === "string" ? missing : missing.output!, /sconosciuto/);
});

function kingdomCtx(confirmValue: boolean, calls: { castles?: unknown }): ToolContext {
  return {
    cwd: process.cwd(),
    signal: new AbortController().signal,
    confirm: async () => confirmValue,
    spawnKingdom: async (castles) => { calls.castles = castles; return "REPORT"; },
  };
}

test("team_engage: supporta anche un solo collaboratore", async () => {
  const calls: { castles?: unknown } = {};
  const out = await teamEngageTool.handler({ members: [{ slug: "solo", mandate: "leggi un file" }] }, kingdomCtx(true, calls));
  assert.equal(out, "REPORT");
  assert.equal((calls.castles as unknown[]).length, 1);
});

test("team_engage: conferma sì -> esegue spawnKingdom", async () => {
  const calls: { castles?: unknown } = {};
  const out = await teamEngageTool.handler(
    { members: [{ slug: "a", mandate: "ga" }, { slug: "b", mandate: "gb" }] },
    kingdomCtx(true, calls),
  );
  assert.equal(out, "REPORT");
  assert.equal((calls.castles as unknown[]).length, 2);
});

test("team_engage: conserva gerarchia, modello, effort e policy tool", async () => {
  const calls: { castles?: unknown } = {};
  await teamEngageTool.handler({
    members: [{
      slug: "Frontend Reviewer",
      mandate: "Controlla la UI",
      parent: "lead",
      role: "reviewer",
      model: "chatgpt/gpt-5.6-sol",
      effort: "high",
      after: ["implementer"],
      tools: { allow: ["read_file", "grep"], deny: ["bash"] },
      instructions: "Non modificare file.",
    }, { slug: "implementer", mandate: "Implementa la correzione" }],
  }, kingdomCtx(true, calls));
  assert.deepEqual((calls.castles as unknown[])[0], {
    slug: "frontend-reviewer",
    goal: "Controlla la UI",
    after: ["implementer"],
    parent: "lead",
    role: "reviewer",
    model: "chatgpt/gpt-5.6-sol",
    effort: "high",
    instructions: "Non modificare file.",
    tools: { allow: ["read_file", "grep"], deny: ["bash"] },
  });
});

test("team_engage: conferma no -> non esegue", async () => {
  const calls: { castles?: unknown } = {};
  const out = await teamEngageTool.handler(
    { members: [{ slug: "a", mandate: "ga" }, { slug: "b", mandate: "gb" }] },
    kingdomCtx(false, calls),
  );
  assert.match(out, /rifiutato/);
  assert.equal(calls.castles, undefined);
});

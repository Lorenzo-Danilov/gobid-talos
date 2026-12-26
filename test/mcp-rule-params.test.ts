import { test } from "node:test";
import assert from "node:assert/strict";
import { permissionDecision, type PermissionRules } from "../src/core/permission-rules.js";

const NAME = "mcp__github__create_pull_request";
const decide = (rules: Partial<PermissionRules>, input: Record<string, unknown>, name = NAME) =>
  permissionDecision({ allow: [], ask: [], deny: [], ...rules }, { type: "tool_call", id: "1", name, input }, "/tmp", {});

test("una regola MCP su un parametro blocca o chiede solo per il valore indicato", () => {
  const deny = { deny: [NAME + "(repo:acme-private*)"] }, ask = { ask: [NAME + "(repo : acme/web)"] };
  assert.equal(decide(deny, { repo: "acme-private-api" }), "deny");
  assert.equal(decide(deny, { repo: "acme-public" }), "none");
  assert.equal(decide(ask, { repo: "acme/web" }), "ask");
  assert.equal(decide(ask, { repo: "acme/web2" }), "none");
  assert.equal(decide(deny, { repo: "acme-private-api" }, "mcp__github__list_issues"), "none");
});

test("deny e ask ignorano le maiuscole e guardano dentro elenchi e oggetti", () => {
  const deny = { deny: [NAME + "(repo:secret*)"] };
  assert.equal(decide(deny, { Repo: "SECRET-one" }), "deny");
  assert.equal(decide(deny, { repo: ["open", "secret-two"] }), "deny");
  assert.equal(decide(deny, { repo: ["open"] }), "none");
  assert.equal(decide(deny, { repo: { name: "open" } }), "deny");
  assert.equal(decide({ deny: [NAME + "(draft:true)"] }, { draft: true }), "deny");
  assert.equal(decide({ deny: [NAME + "(number:42)"] }, { number: 42 }), "deny");
});

test("senza il parametro un deny diventa una richiesta e un allow non vale", () => {
  assert.equal(decide({ deny: [NAME + "(repo:x)"] }, {}), "ask");
  assert.equal(decide({ ask: [NAME + "(repo:x)"] }, { repo: null }), "ask");
  assert.equal(decide({ deny: [NAME + "(repo:x)"], allow: [NAME] }, {}), "ask");
  assert.equal(decide({ deny: [NAME + "(testo senza parametro)"] }, { repo: "x" }), "ask");
  assert.equal(decide({ allow: [NAME + "(repo:acme*)"] }, {}), "none");
  assert.equal(decide({ allow: [NAME + "(repo:acme*)"] }, { repo: ["acme"] }), "none");
  assert.equal(decide({ allow: [NAME + "(repo:acme*)"] }, { repo: 7 }), "none");
  assert.equal(decide({ allow: [NAME + "(repo:acme*)"] }, { repo: "acme/web" }), "allow");
  assert.equal(decide({ allow: [NAME + "(repo:acme*)"] }, { Repo: "acme/web" }), "none");
});

test("un deny certo vale piu' di un ask e di un parametro mancante", () => {
  assert.equal(decide({ deny: [NAME + "(repo:x)", NAME + "(owner:bad)"] }, { owner: "bad" }), "deny");
  assert.equal(decide({ deny: [NAME + "(*)"] }, {}), "deny");
});

test("gli strumenti integrati accettano il parametro solo per deny e ask, mai per il campo principale", () => {
  assert.equal(decide({ ask: ["Agent(model:opus)"] }, { model: "opus" }, "agent"), "ask");
  assert.equal(decide({ ask: ["Agent(model:*)"] }, {}, "agent"), "none");
  assert.equal(decide({ allow: ["Agent(model:opus)"] }, { model: "opus" }, "agent"), "none");
  assert.equal(decide({ deny: ["other(path:x)"] }, { path: "x" }, "other"), "none");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { MCP_SIGN_IN_LATER, MCP_SIGN_IN_NOW, offerMcpSignIn } from "../src/mcp/sign-in-offer.js";
import { activeSubagents, maxConcurrentSubagents, subagentLimitError } from "../src/core/subagent-limit.js";

test("mcp sign-in: chiede durante la chiamata e accede solo se l'utente accetta", async () => {
  const signal = new AbortController().signal, questions: string[] = [];
  let logins = 0;
  const authenticate = async () => { logins++; return true; };
  assert.equal(await offerMcpSignIn("linear", { ask: async (question, options) => { questions.push(question); assert.deepEqual(options, [MCP_SIGN_IN_NOW, MCP_SIGN_IN_LATER]); return MCP_SIGN_IN_NOW; }, authenticate, signal }), true);
  assert.match(questions[0]!, /linear/);
  assert.equal(await offerMcpSignIn("linear", { ask: async () => MCP_SIGN_IN_LATER, authenticate, signal }), false);
  assert.equal(await offerMcpSignIn("linear", { ask: async () => null, authenticate, signal }), false);
  assert.equal(await offerMcpSignIn("linear", { authenticate, signal }), false);
  assert.equal(await offerMcpSignIn("linear", { ask: async () => MCP_SIGN_IN_NOW, signal }), false);
  assert.equal(await offerMcpSignIn("linear", { ask: async () => MCP_SIGN_IN_NOW, authenticate: async () => { throw new Error("rifiutato"); }, signal }), false);
  assert.equal(logins, 1);
});

test("subagent-limit: 64 di default, 32 con poca memoria, configurabile e conteggio degli attivi", () => {
  assert.equal(maxConcurrentSubagents({}, 16 * 1024 ** 3), 64);
  assert.equal(maxConcurrentSubagents({}, 4 * 1024 ** 3), 32);
  assert.equal(maxConcurrentSubagents({ TALOS_MAX_CONCURRENT_SUBAGENTS: "8" }, 16 * 1024 ** 3), 8);
  assert.equal(maxConcurrentSubagents({ TALOS_MAX_CONCURRENT_SUBAGENTS: "0" }, 16 * 1024 ** 3), 64);
  assert.equal(maxConcurrentSubagents({ TALOS_MAX_CONCURRENT_SUBAGENTS: "tanti" }, 16 * 1024 ** 3), 64);
  const teams = [{ members: [{ status: "running" }, { status: "completed" }, { status: "queued" }] }, { members: [{ status: "failed" }, {}] }];
  assert.equal(activeSubagents(teams), 2);
  assert.equal(subagentLimitError(2, 3), undefined);
  assert.match(subagentLimitError(3, 3)!, /TALOS_MAX_CONCURRENT_SUBAGENTS/);
});

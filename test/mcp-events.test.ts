import { test } from "node:test";
import assert from "node:assert/strict";
import { McpEvents, mcpServerOffersEvents, parseMcpEventTypes } from "../src/mcp/events.js";
import { runtimeEvents } from "../src/core/runtime-events.js";

const types = { events: [
  { name: "build.finished", description: "Build completata", delivery: ["poll", "push"], inputSchema: { type: "object" } },
  { name: "mail.received", description: "Posta", delivery: ["webhook"], inputSchema: {} },
  { name: "", delivery: ["poll"] },
  { name: "senza.consegna", delivery: [] },
] };

test("mcp-events: capability, catalogo e scarto delle voci malformate", () => {
  assert.equal(mcpServerOffersEvents({ extensions: { "io.modelcontextprotocol/events": { listChanged: true } } }), true);
  assert.equal(mcpServerOffersEvents({ experimental: { "io.modelcontextprotocol/events": {} } }), true);
  assert.equal(mcpServerOffersEvents({ tools: {} }), false);
  assert.deepEqual(parseMcpEventTypes(types).map(type => type.name), ["build.finished", "mail.received"]);
});

test("mcp-events: poll con cursore, eventi pubblicati come notifiche e stop alla disiscrizione", async () => {
  const session = "sessione-eventi-" + Date.now(), calls: Record<string, unknown>[] = [];
  let polls = 0, release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  const rpc = async (method: string, params: unknown) => {
    if (method === "events/list") return types;
    calls.push(params as Record<string, unknown>);
    polls++;
    if (polls === 1) return { events: [{ eventId: "e1", name: "build.finished", timestamp: "2026-12-17T10:00:00Z", data: { branch: "main", ok: true } }], cursor: "c1", hasMore: false, nextPollMs: 1000 };
    if (polls === 2) { release(); return { events: [], cursor: "c2", hasMore: false, nextPollMs: 1000 }; }
    return { events: [], cursor: "c3" };
  };
  const sleeps: number[] = [];
  const events = new McpEvents("ci", rpc, new AbortController().signal, async ms => { sleeps.push(ms); });
  const signal = new AbortController().signal;
  await assert.rejects(events.subscribe("mail.received", {}, session, signal), /poll/);
  await assert.rejects(events.subscribe("inesistente", {}, session, signal), /sconosciuto/);
  const subscription = await events.subscribe("build.finished", { branch: "main" }, session, signal);
  await done;
  assert.equal(calls[0]!["cursor"], null);
  assert.equal(calls[1]!["cursor"], "c1");
  assert.deepEqual(calls[0]!["arguments"], { branch: "main" });
  assert.ok((calls[0]!["_meta"] as Record<string, unknown>)["io.modelcontextprotocol/clientCapabilities"]);
  assert.equal(sleeps[0], 1000);
  const published = runtimeEvents.drain(session).filter(event => event.source === "mcp_event");
  assert.equal(published.length, 1);
  assert.deepEqual((published[0]!.data as Record<string, unknown>)["data"], { branch: "main", ok: true });
  assert.match(String((published[0]!.data as Record<string, unknown>)["note"]), /untrusted/);
  assert.equal(events.listSubscriptions(session).length, 1);
  assert.equal(events.unsubscribe(subscription.id, "altra-sessione"), false);
  assert.equal(events.unsubscribe(subscription.id, session), true);
  assert.equal(events.listSubscriptions(session).length, 0);
});

test("mcp-events: tre errori di fila chiudono la sottoscrizione e lo notificano", async () => {
  const session = "sessione-errori-" + Date.now();
  const rpc = async (method: string) => { if (method === "events/list") return types; throw new Error("server giu'"); };
  const events = new McpEvents("ci", rpc, new AbortController().signal, async () => {});
  await events.subscribe("build.finished", {}, session, new AbortController().signal);
  for (let attempt = 0; attempt < 20 && events.listSubscriptions(session).length; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(events.listSubscriptions(session).length, 0);
  const failed = runtimeEvents.drain(session).find(event => (event.data as Record<string, unknown>)["status"] === "failed");
  assert.match(String((failed?.data as Record<string, unknown>)["error"]), /server giu/);
});

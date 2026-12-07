import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { Session } from "../src/core/session.js";
import { WorkspaceSession } from "../src/core/workspace-sessions.js";
import type { AgentEvent, CompletionRequest, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { workspaceSessionsTool } from "../src/tools/workspace-sessions.js";

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-session-agent-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_SESSION_BUS_DIR: join(cwd, "bus") };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "receiver");
  const sender = new WorkspaceSession({ cwd, env, sessionId: "sender", label: "Revisione API" });
  const receiver = new WorkspaceSession({ cwd, env, sessionId: session.id });
  return { cwd, env, config, session, sender, receiver };
}

test("agent: riceve a confine sicuro, distingue il mittente e puo' rispondere", async () => {
  const f = fixture();
  const tools = new ToolRegistry();
  tools.register(workspaceSessionsTool);
  tools.register({ name: "read", description: "test", schema: { type: "object" }, handler: async () => {
    assert.equal(f.sender.peers()[0]?.state, "busy");
    f.sender.send(f.receiver.id, "Sto modificando src/api.ts; occupati di src/client.ts.");
    return "contenuto letto";
  } });
  const requests: CompletionRequest[] = [];
  const provider: Provider = { id: "test", models: ["test"], complete: async (request) => {
    requests.push(request);
    if (requests.length === 1) return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "read-1", name: "read", input: {} }] };
    if (requests.length === 2) return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "send-1", name: "workspace_sessions", input: {
      action: "send", to: f.sender.id, message: "Ricevuto, lavoro su src/client.ts.",
    } }] };
    return { text: "Verifica conclusa.", stopReason: "end", toolCalls: [] };
  } };
  const events: AgentEvent[] = [];
  try {
    await runTurn({ config: f.config, session: f.session, tools, provider, env: f.env,
      workspaceSession: f.receiver, confirm: async () => true }, "Revisiona client.ts", (e) => events.push(e), new AbortController().signal);
    assert.equal(requests.length, 3);
    assert.match(requests[0]?.turnContext ?? "", /TALOS_WORKSPACE_SESSIONS/);
    const history = requests[1]!.messages;
    const callIndex = history.findIndex((m) => m.content.some((p) => p.type === "tool_call" && p.id === "read-1"));
    const resultIndex = history.findIndex((m) => m.content.some((p) => p.type === "tool_result" && p.callId === "read-1"));
    const messageIndex = history.findIndex((m) => JSON.stringify(m).includes("Sto modificando src/api.ts"));
    assert.ok(callIndex < resultIndex && resultIndex < messageIndex);
    assert.match(JSON.stringify(history[messageIndex]), /non una richiesta dell'utente/);
    assert.equal(events.filter((e) => e.type === "workspace_message").length, 1);
    assert.equal(events.filter((e) => e.type === "user_message").length, 0);
    assert.deepEqual(f.receiver.pending(), []);
    assert.equal(f.sender.pending()[0]?.text, "Ricevuto, lavoro su src/client.ts.");
    assert.equal(f.sender.peers()[0]?.state, "idle");
  } finally { f.sender.close(); f.receiver.close(); }
});

test("agent: un errore di persistenza non conferma il messaggio e ripristina lo stato idle", async () => {
  const f = fixture();
  const sent = f.sender.send(f.receiver.id, "Coordinamento da conservare");
  const append = f.session.append.bind(f.session);
  f.session.append = (message) => {
    if (JSON.stringify(message).includes("Coordinamento da conservare")) throw new Error("disco non disponibile");
    return append(message);
  };
  const provider: Provider = { id: "test", models: [], complete: async () => { throw new Error("provider non deve partire"); } };
  try {
    await assert.rejects(runTurn({ config: f.config, session: f.session, provider, tools: new ToolRegistry(), env: f.env,
      workspaceSession: f.receiver, confirm: async () => true }, "Leggi il workspace", () => {}, new AbortController().signal), /disco non disponibile/);
    assert.equal(f.receiver.pending()[0]?.id, sent.id);
    assert.equal(f.sender.peers()[0]?.state, "idle");
  } finally { f.sender.close(); f.receiver.close(); }
});

test("bootstrap: presenza disponibile, nuova sessione rinnova l'identita', dispose la rimuove", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-session-bootstrap-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_NO_SKILLS: "1", TALOS_CONFIG_DIR: join(cwd, "config"),
    CODEX_HOME: join(cwd, "codex"), CLAUDE_CONFIG_DIR: join(cwd, "claude"), TALOS_SESSION_BUS_DIR: join(cwd, "bus"), OPENAI_API_KEY: "test" };
  const peer = new WorkspaceSession({ cwd, env, sessionId: "peer" });
  const harness = await bootstrap({ cwd, env, model: "openai/test" });
  try {
    const first = harness.workspaceSession!.id;
    assert.equal(peer.peers()[0]?.id, first);
    assert.equal(harness.deps(async () => true).workspaceSession?.id, first);
    assert.deepEqual(harness.tools.defs().map(tool => tool.name),
      process.platform === "win32" ? ["resolve", "execute", "computer_batch"] : ["resolve", "execute"]);
    assert.ok(harness.tools.get("workspace_sessions"));
    harness.newSession();
    assert.notEqual(harness.workspaceSession!.id, first);
    assert.equal(peer.peers().length, 1);
    harness.dispose?.();
    assert.deepEqual(peer.peers(), []);
  } finally { harness.dispose?.(); peer.close(); }
});

test("agent: il limite di consegne evita conversazioni automatiche senza fine", async () => {
  const f = fixture();
  for (let index = 0; index < 20; index++) f.sender.send(f.receiver.id, `aggiornamento ${index}`);
  let requests = 0;
  const provider: Provider = { id: "test", models: [], complete: async () => {
    requests++;
    return { text: "Verifica conclusa.", toolCalls: [], stopReason: "end" };
  } };
  const events: AgentEvent[] = [];
  try {
    await runTurn({ config: f.config, session: f.session, provider, tools: new ToolRegistry(), env: f.env,
      workspaceSession: f.receiver, confirm: async () => true }, "Leggi il workspace", (event) => events.push(event), new AbortController().signal);
    assert.equal(events.filter((event) => event.type === "workspace_message").length, 16);
    assert.equal(f.receiver.pending(16).length, 4);
    assert.ok(requests <= 4);
  } finally { f.sender.close(); f.receiver.close(); }
});

import { test, expect, beforeAll, afterAll, describe } from "bun:test";
import { startBackend, type BackendHandle } from "./helpers/backend.ts";
import { RestClient } from "./helpers/rest-client.ts";
import { connectWs, type WsServerMessage, type AgentEventLike } from "./helpers/ws-client.ts";
import { uniqueEmail, E2E_ENABLED } from "./helpers/util.ts";

let backend: BackendHandle | null = null;

beforeAll(async () => {
  if (!E2E_ENABLED) return;
  backend = await startBackend();
});

afterAll(async () => {
  await backend?.stop();
});

describe("web<->backend E2E", () => {
  test.skipIf(!E2E_ENABLED)("health risponde ok", async () => {
    const rest = new RestClient(backend!.baseUrl);
    const h = await rest.health();
    expect(h).toBeTruthy();
  });

  test.skipIf(!E2E_ENABLED)("auth: register -> me -> login", async () => {
    const rest = new RestClient(backend!.baseUrl);
    const email = uniqueEmail("web");
    const reg = await rest.register(email, "Passw0rd!", "Web Tester");
    expect(reg.token).toBeTruthy();
    expect(reg.user.email).toBe(email);
    expect(reg.expiresAt).toBeGreaterThan(Date.now());

    const me = await rest.me();
    expect(me.email).toBe(email);

    rest.setToken(null);
    const login = await rest.login(email, "Passw0rd!");
    expect(login.token).toBeTruthy();
    expect(login.user.id).toBe(reg.user.id);
  });

  test.skipIf(!E2E_ENABLED)("conversations CRUD", async () => {
    const rest = new RestClient(backend!.baseUrl);
    await rest.register(uniqueEmail("conv"), "Passw0rd!");

    const created = await rest.createConversation("Prima conversazione");
    expect(created.id).toBeTruthy();
    expect(created.title).toBe("Prima conversazione");

    const list = await rest.listConversations();
    expect(list.conversations.some((c) => c.id === created.id)).toBe(true);

    const renamed = await rest.renameConversation(created.id, "Rinominata");
    expect(renamed.title).toBe("Rinominata");

    const got = await rest.getConversation(created.id);
    expect(got.conversation.id).toBe(created.id);
    expect(Array.isArray(got.messages)).toBe(true);

    await rest.deleteConversation(created.id);
    const after = await rest.listConversations();
    expect(after.conversations.some((c) => c.id === created.id)).toBe(false);
  });

  test.skipIf(!E2E_ENABLED)("invio messaggio sincrono ritorna eventi e messaggi", async () => {
    const rest = new RestClient(backend!.baseUrl);
    await rest.register(uniqueEmail("msg"), "Passw0rd!");
    const conv = await rest.createConversation("Sync");

    const res = await rest.sendMessage(conv.id, "Ciao, dimmi 2+2");
    expect(Array.isArray(res.events)).toBe(true);
    expect(res.messages.length).toBeGreaterThanOrEqual(1);
    const last = res.messages[res.messages.length - 1];
    expect(["assistant", "user"]).toContain(last.role);
  });

  test.skipIf(!E2E_ENABLED)("WebSocket streamma AgentEvent fino a done", async () => {
    const rest = new RestClient(backend!.baseUrl);
    await rest.register(uniqueEmail("ws"), "Passw0rd!");
    const conv = await rest.createConversation("Stream");

    const ws = connectWs(backend!.wsUrl, rest.getToken()!, conv.id);
    const ready = await ws.ready;
    expect(ready.conversationId).toBe(conv.id);

    ws.send({ type: "prompt", text: "Scrivi una riga di saluto" });

    const isAgentDone = (m: WsServerMessage) =>
      m.type === "agent" && (m.event as AgentEventLike).type === "done";
    const isError = (m: WsServerMessage) => m.type === "error";

    const msgs = await ws.collectUntil((m) => isAgentDone(m) || isError(m), 30000);
    const agentEvents = msgs.filter((m) => m.type === "agent");
    expect(agentEvents.length).toBeGreaterThan(0);
    expect(msgs.some(isError)).toBe(false);

    const types = agentEvents.map((m) => (m as { event: AgentEventLike }).event.type);
    expect(types).toContain("done");

    ws.close();
  });

  test.skipIf(!E2E_ENABLED)("WebSocket ping/pong", async () => {
    const rest = new RestClient(backend!.baseUrl);
    await rest.register(uniqueEmail("ping"), "Passw0rd!");
    const conv = await rest.createConversation("Ping");
    const ws = connectWs(backend!.wsUrl, rest.getToken()!, conv.id);
    await ws.ready;
    ws.send({ type: "ping" });
    const pong = await ws.next((m) => m.type === "pong", 5000);
    expect(pong.type).toBe("pong");
    ws.close();
  });
});

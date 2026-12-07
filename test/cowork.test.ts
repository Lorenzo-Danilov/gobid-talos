import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoworkStore } from "../src/cowork/store.js";
import { CoworkSyncChannel } from "../src/cowork/sync.js";
import { CoworkManager, localIdentity } from "../src/cowork/manager.js";
import { createCoworkIpc, agentChannel } from "../src/cowork/ipc.js";
import { CoworkError } from "../src/cowork/types.js";
import type { CoworkSession, CoworkWorkspace } from "../src/cowork/types.js";

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}


test("CoworkStore: workspace put/get/list, ultimo snapshot vince", () => {
  const store = new CoworkStore(tmp("cw-store-"));
  const now = Date.now();
  const ws: CoworkWorkspace = {
    id: "ws-1",
    name: "A",
    root: "/tmp/x",
    model: "m",
    members: [],
    createdBy: "me",
    createdAt: now,
    updatedAt: now,
    archived: false,
  };
  store.putWorkspace(ws);
  store.putWorkspace({ ...ws, name: "B", updatedAt: now + 1 });
  assert.equal(store.getWorkspace("ws-1")?.name, "B");
  assert.equal(store.listWorkspaces().length, 1);
});

test("CoworkStore: workspace archiviati esclusi di default", () => {
  const store = new CoworkStore(tmp("cw-arch-"));
  const base: CoworkWorkspace = {
    id: "ws-a", name: "A", root: "/", model: "m", members: [],
    createdBy: "me", createdAt: 1, updatedAt: 1, archived: true,
  };
  store.putWorkspace(base);
  assert.equal(store.listWorkspaces().length, 0);
  assert.equal(store.listWorkspaces(true).length, 1);
});

test("CoworkStore: requireWorkspace lancia se assente", () => {
  const store = new CoworkStore(tmp("cw-req-"));
  assert.throws(() => store.requireWorkspace("nope"), (e: unknown) => e instanceof CoworkError && (e as CoworkError).code === "workspace_not_found");
});

test("CoworkStore: sessioni e messaggi append-only", () => {
  const store = new CoworkStore(tmp("cw-sess-"));
  const s: CoworkSession = {
    id: "s-1", workspaceId: "ws-1", title: "T", model: "m",
    createdBy: "me", createdAt: 1, updatedAt: 1, contributors: ["me"], archived: false,
  };
  store.putSession(s);
  store.appendMessage("ws-1", "s-1", { role: "user", text: "ciao", authorId: "me", ts: 1 });
  store.appendMessage("ws-1", "s-1", { role: "assistant", text: "ehi", ts: 2 });
  assert.equal(store.listSessions("ws-1").length, 1);
  const msgs = store.listMessages("ws-1", "s-1");
  assert.equal(msgs.length, 2);
  assert.equal(msgs[1]?.text, "ehi");
});


test("CoworkSyncChannel: una finestra riceve gli eventi dell'altra, non i propri", async () => {
  const dir = tmp("cw-sync-");
  const file = join(dir, "sync.jsonl");
  const a = new CoworkSyncChannel("ws-1", file, "client-A", 50);
  const b = new CoworkSyncChannel("ws-1", file, "client-B", 50);

  const received: string[] = [];
  b.subscribe((ev) => received.push(`${ev.type}:${ev.origin}`));

  a.publish("session_created", { id: "s-1" });
  a.publish("message_appended", { sessionId: "s-1" });
  b.publish("presence", { x: 1 });

  for (let i = 0; i < 20 && received.length < 2; i += 1) {
    b.poll();
    await new Promise((r) => setTimeout(r, 10));
  }

  assert.ok(received.includes("session_created:client-A"));
  assert.ok(received.includes("message_appended:client-A"));
  assert.ok(!received.some((r) => r.endsWith("client-B")));

  a.close();
  b.close();
});

test("CoworkSyncChannel: seq monotono crescente", () => {
  const dir = tmp("cw-seq-");
  const file = join(dir, "sync.jsonl");
  const a = new CoworkSyncChannel("ws-1", file, "A");
  const e1 = a.publish("presence", {});
  const e2 = a.publish("presence", {});
  const e3 = a.publish("presence", {});
  assert.equal(e1.seq, 1);
  assert.equal(e2.seq, 2);
  assert.equal(e3.seq, 3);
  a.close();
});


function manager(dir = tmp("cw-mgr-")) {
  const id = localIdentity({ memberId: "me", displayName: "Me", clientId: "c-test" });
  return new CoworkManager(id, { baseDir: dir });
}

test("CoworkManager: createWorkspace crea owner e persiste", () => {
  const mgr = manager();
  const ws = mgr.createWorkspace({ name: "Proj", root: "/tmp" });
  assert.equal(ws.name, "Proj");
  assert.equal(ws.members.length, 1);
  assert.equal(ws.members[0]?.role, "owner");
  assert.equal(mgr.listWorkspaces().length, 1);
  mgr.dispose();
});

test("CoworkManager: createSession richiede ruolo editor/owner", () => {
  const mgr = manager();
  const ws = mgr.createWorkspace({ name: "P", root: "/tmp" });
  const s = mgr.createSession(ws.id, { title: "Refactor" });
  assert.equal(s.title, "Refactor");
  assert.equal(s.workspaceId, ws.id);
  assert.ok(s.contributors.includes("me"));
  mgr.dispose();
});

test("CoworkManager: viewer non puo' creare sessioni", () => {
  const mgr = manager();
  const ws = mgr.createWorkspace({ name: "P", root: "/tmp" });
  mgr.joinWorkspace(ws.id, "viewer", { id: "me", displayName: "Me", role: "viewer" });
  assert.throws(() => mgr.createSession(ws.id), (e: unknown) => e instanceof CoworkError && (e as CoworkError).code === "permission_denied");
  mgr.dispose();
});

test("CoworkManager: join idempotente e leave", () => {
  const mgr = manager();
  const ws = mgr.createWorkspace({ name: "P", root: "/tmp" });
  const j1 = mgr.joinWorkspace(ws.id, "editor", { id: "bob", displayName: "Bob", role: "editor" });
  assert.equal(j1.members.length, 2);
  const j2 = mgr.joinWorkspace(ws.id, "editor", { id: "bob", displayName: "Bob", role: "editor" });
  assert.equal(j2.members.length, 2);
  const left = mgr.leaveWorkspace(ws.id, "bob");
  assert.equal(left.members.length, 1);
  mgr.dispose();
});

test("CoworkManager: presence announce + list, esclude offline", () => {
  const mgr = manager();
  const ws = mgr.createWorkspace({ name: "P", root: "/tmp" });
  mgr.announcePresence(ws.id, null, "online");
  assert.equal(mgr.listPresence(ws.id).length, 1);
  mgr.announcePresence(ws.id, null, "offline");
  assert.equal(mgr.listPresence(ws.id).length, 0);
  mgr.dispose();
});


test("createCoworkIpc: handle instrada i metodi al manager", async () => {
  const mgr = manager();
  const pushed: Array<{ ch: string; payload: unknown }> = [];
  const ipc = createCoworkIpc(mgr, (ch, payload) => pushed.push({ ch, payload }));

  const ws = await ipc.handle("workspace.create", { name: "X", root: "/tmp" });
  assert.equal(ws.name, "X");
  const list = await ipc.handle("workspace.list", {});
  assert.equal(list.length, 1);
  const s = await ipc.handle("session.create", { workspaceId: ws.id, title: "S" });
  assert.equal(s.title, "S");
  const sessions = await ipc.handle("session.list", { workspaceId: ws.id });
  assert.equal(sessions.length, 1);

  ipc.dispose();
  mgr.dispose();
});

test("createCoworkIpc: metodo sconosciuto lancia", async () => {
  const mgr = manager();
  const ipc = createCoworkIpc(mgr, () => {});
  await assert.rejects(() => ipc.handle("nope" as never, {} as never));
  ipc.dispose();
  mgr.dispose();
});

test("agentChannel/syncChannel: nomi canale stabili", () => {
  assert.equal(agentChannel("ws-1", "s-2"), "agent:ws-1/s-2");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WorkspaceSession, watchWorkspaceInbox, workspacePeersContext, workspaceSessionKey } from "../src/core/workspace-sessions.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "talos-workspace-sessions-"));
  const cwd = join(root, "project");
  mkdirSync(cwd);
  const env = { TALOS_SESSION_BUS_DIR: join(root, "bus") };
  return { root, cwd, env };
}

test("sessioni: stessa cartella canonica, separate da altri workspace e target", () => {
  const f = fixture();
  const alias = join(f.root, "alias");
  symlinkSync(f.cwd, alias, process.platform === "win32" ? "junction" : "dir");
  assert.equal(workspaceSessionKey(alias), workspaceSessionKey(f.cwd));
  const a = new WorkspaceSession({ ...f, sessionId: "a" });
  const b = new WorkspaceSession({ ...f, cwd: alias, sessionId: "b" });
  const unrelated = new WorkspaceSession({ ...f, cwd: f.root, sessionId: "unrelated" });
  const remote = new WorkspaceSession({ ...f, sessionId: "remote", executionTarget: { kind: "ssh", host: "host-b", platform: "linux" } });
  try {
    assert.deepEqual(a.peers().map((p) => p.id), [b.id]);
    assert.deepEqual(b.peers().map((p) => p.id), [a.id]);
    assert.deepEqual(unrelated.peers(), []);
    assert.deepEqual(remote.peers(), []);
    assert.equal(a.owns(f.cwd, "a"), true);
    assert.equal(a.owns(f.root, "a"), false);
    assert.equal(a.owns(f.cwd, "b"), false);
    assert.throws(() => a.send(unrelated.id, "non deve attraversare il workspace"), /destinatario/);
    assert.throws(() => a.send("../escape", "test"), /destinatario/);
  } finally { for (const c of [a, b, unrelated, remote]) c.close(); }
});

test("sessioni: lease scaduti, record corrotti e sessioni chiuse non sono attive", () => {
  const f = fixture();
  let now = Date.now();
  const a = new WorkspaceSession({ ...f, sessionId: "a", now: () => now });
  const b = new WorkspaceSession({ ...f, sessionId: "b", now: () => now });
  try {
    writeFileSync(join(f.env.TALOS_SESSION_BUS_DIR, workspaceSessionKey(f.cwd), `${crypto.randomUUID()}.json`), "{corrotto");
    assert.equal(a.peers().length, 1);
    now += 31_000;
    assert.deepEqual(a.peers(), []);
    assert.throws(() => a.send(b.id, "stale"), /destinatario/);
    b.update({ state: "busy", task: "Modifico src/router.ts" });
    assert.equal(a.peers()[0]?.state, "busy");
    assert.equal(a.peers()[0]?.task, "Modifico src/router.ts");
    b.close();
    assert.deepEqual(a.peers(), []);
  } finally { a.close(); b.close(); }
});

test("sessioni: il contesto iniettato non cambia a ogni battito, solo quando cambia lo stato", () => {
  const f = fixture();
  let now = Date.now();
  const a = new WorkspaceSession({ ...f, sessionId: "a", now: () => now });
  const b = new WorkspaceSession({ ...f, sessionId: "b", now: () => now });
  try {
    const before = workspacePeersContext(a);
    assert.doesNotMatch(before, /updatedAt/);
    now += 12_000;
    b.update({ state: "idle", task: "" });
    assert.equal(a.peers()[0]?.updatedAt, now);
    assert.equal(workspacePeersContext(a), before);
    b.update({ state: "busy", task: "Modifico src/router.ts" });
    assert.match(workspacePeersContext(a), /Modifico src\/router\.ts/);
  } finally { a.close(); b.close(); }
});

test("sessioni: inbox ordinata, bounded, peek ripetibile e ack selettivo", () => {
  const f = fixture();
  const a = new WorkspaceSession({ ...f, sessionId: "a" });
  const b = new WorkspaceSession({ ...f, sessionId: "b" });
  try {
    const sent = Array.from({ length: 6 }, (_, i) => a.send(b.id, `messaggio ${i}`));
    const first = b.pending();
    assert.deepEqual(first.map((m) => m.id), sent.slice(0, 4).map((m) => m.id));
    assert.deepEqual(b.pending(), first);
    b.acknowledge(first[1]!.id);
    assert.deepEqual(b.pending(16).map((m) => m.id), sent.filter((_, i) => i !== 1).map((m) => m.id));
    b.acknowledge(first[1]!.id);
    assert.throws(() => b.acknowledge("../../escape"), /id messaggio/);
    assert.throws(() => a.send(b.id, " "), /vuoto/);
    assert.throws(() => a.send(b.id, "è".repeat(3_001)), /6000 byte/);
    const escaped = a.send(b.id, `x${String.fromCharCode(0).repeat(5_999)}`);
    assert.equal(b.pending(16).find((message) => message.id === escaped.id)?.text, escaped.text);
  } finally { a.close(); b.close(); }
});

test("sessioni: un processo distinto rileva e contatta la sessione dello stesso workspace", () => {
  const f = fixture();
  const parent = new WorkspaceSession({ ...f, sessionId: "parent" });
  const script = join(f.root, "peer.ts");
  const moduleUrl = pathToFileURL(resolve("src/core/workspace-sessions.ts")).href;
  writeFileSync(script, `
import { WorkspaceSession } from ${JSON.stringify(moduleUrl)};
const channel = new WorkspaceSession({cwd: process.argv[2], env: {TALOS_SESSION_BUS_DIR: process.argv[3]}, sessionId: 'child'});
try {
  const peer = channel.peers().find(p => p.id === process.argv[4]);
  if (!peer) throw new Error('sessione parent non rilevata');
  const sent = channel.send(peer.id, 'Modifico solo src/client.ts');
  process.stdout.write(JSON.stringify({id: channel.id, sent: sent.id}));
} finally { channel.close(); }
`);
  try {
    const child = spawnSync(process.execPath, [script, f.cwd, f.env.TALOS_SESSION_BUS_DIR, parent.id], {
      encoding: "utf8", windowsHide: true, timeout: 10_000,
    });
    assert.equal(child.status, 0, child.stderr);
    const receipt = JSON.parse(child.stdout) as { id: string; sent: string };
    const messages = parent.pending();
    assert.equal(messages[0]?.id, receipt.sent);
    assert.equal(messages[0]?.from, receipt.id);
    assert.equal(messages[0]?.text, "Modifico solo src/client.ts");
    assert.deepEqual(parent.peers(), []);
  } finally { parent.close(); }
});

test("sessioni: una sessione ferma si sveglia sui messaggi, al massimo N volte senza un prompt umano", async () => {
  const f = fixture();
  const a = new WorkspaceSession({ ...f, sessionId: "a", label: "sessione A" });
  const b = new WorkspaceSession({ ...f, sessionId: "b" });
  const wakes: string[] = [];
  const limits: number[] = [];
  let busy = false;
  const watch = watchWorkspaceInbox({ channel: () => b, busy: () => busy, intervalMs: 10, maxWakes: 2,
    wake: (prompt, messages) => { wakes.push(prompt); for (const m of messages) b.acknowledge(m.id); },
    onLimit: (messages) => limits.push(messages.length) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  try {
    busy = true;
    a.send(b.id, "uno");
    await settle();
    assert.equal(wakes.length, 0, "durante un turno il loop consegna da solo");
    busy = false;
    await settle();
    assert.equal(wakes.length, 1);
    assert.match(wakes[0]!, /sessione A/);
    assert.equal(watch.isWake(wakes[0]!), true);
    a.send(b.id, "due"); await settle();
    a.send(b.id, "tre"); await settle();
    assert.equal(wakes.length, 2);
    assert.deepEqual(limits, [1]);
    watch.humanTurn();
    await settle();
    assert.equal(wakes.length, 3);
  } finally { watch.dispose(); a.close(); b.close(); }
});

test("sessioni: pendingAsync legge la stessa casella di pending", async () => {
  const f = fixture();
  const a = new WorkspaceSession({ ...f, sessionId: "a" });
  const b = new WorkspaceSession({ ...f, sessionId: "b" });
  try {
    for (let i = 0; i < 3; i++) a.send(b.id, `messaggio ${i}`);
    writeFileSync(join(b.inboxDir, "non-un-messaggio.json"), "{}");
    assert.deepEqual(await b.pendingAsync(16), b.pending(16));
    assert.equal((await b.pendingAsync(2)).length, 2);
    b.close();
    assert.deepEqual(await b.pendingAsync(), []);
  } finally { a.close(); b.close(); }
});

test("sessioni: il watch della casella sveglia senza aspettare il polling", async (t) => {
  const f = fixture();
  const a = new WorkspaceSession({ ...f, sessionId: "a", label: "sessione A" });
  const b = new WorkspaceSession({ ...f, sessionId: "b" });
  const wakes: string[] = [];
  const watch = watchWorkspaceInbox({ channel: () => b, busy: () => false, intervalMs: 60_000,
    wake: (prompt, messages) => { wakes.push(prompt); for (const m of messages) b.acknowledge(m.id); } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    a.send(b.id, "uno");
    const deadline = Date.now() + 2_000;
    while (!wakes.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    if (!wakes.length) { t.skip("fs.watch non disponibile su questo filesystem"); return; }
    assert.match(wakes[0]!, /sessione A/);
  } finally { watch.dispose(); a.close(); b.close(); }
});

test("sessioni: il heartbeat asincrono non riporta in vita una sessione chiusa", async () => {
  const f = fixture();
  let now = Date.now();
  const a = new WorkspaceSession({ ...f, sessionId: "a", now: () => now });
  const b = new WorkspaceSession({ ...f, sessionId: "b", now: () => now });
  try {
    b.update({ state: "busy" });
    b.update({ state: "idle", task: "fermo" });
    assert.equal(a.peers()[0]?.task, "fermo");
    b.close();
    now += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(a.peers(), []);
  } finally { a.close(); b.close(); }
});

test("sessioni: arrivi visibili durante un turno, senza consumo o risvegli duplicati", async () => {
  const f = fixture(), a = new WorkspaceSession({...f, sessionId: "sender", label: "Altra sessione"}), b = new WorkspaceSession({...f, sessionId: "receiver"});
  let busy = true, wakes = 0;
  const arrivals: string[] = [];
  const watcher = watchWorkspaceInbox({channel: () => b, busy: () => busy, intervalMs: 10,
    onPending: messages => arrivals.push(...messages.map(message => message.id)),
    wake: () => assert.fail("non deve generare prompt utente"),
    wakeNotification: messages => {wakes++; for (const message of messages) b.acknowledge(message.id);},
  });
  const until = async (predicate: () => boolean) => {
    const deadline = Date.now() + 2000;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(predicate());
  };
  try {
    const first = a.send(b.id, "Controllo il file condiviso");
    await until(() => arrivals.length === 1);
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.deepEqual(arrivals, [first.id]);assert.equal(wakes, 0);assert.equal(b.pending()[0]?.id, first.id);
    const second = a.send(b.id, "Secondo aggiornamento");await until(() => arrivals.length === 2);
    assert.deepEqual(arrivals, [first.id, second.id]);assert.equal(wakes, 0);
    busy = false;await until(() => wakes === 1);assert.equal(b.pending().length, 0);
    await new Promise(resolve => setTimeout(resolve, 70));assert.equal(wakes, 1);assert.equal(arrivals.length, 2);
  } finally {watcher.dispose();a.close();b.close();}
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { buildConfig } from "../src/core/config.js";
import { TeamMailbox } from "../src/core/team-mailbox.js";
import { createWorkerSession } from "../src/gobidgroup/worker-session.js";
import { createWorkerInbox, kingdomLive } from "../src/gobidgroup/kingdom-live.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AgentEvent, Message } from "../src/core/types.js";

const msg = (role: "user" | "assistant", text: string): Message => ({ role, content: [{ type: "text", text }] });
const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "talos-cold-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
function build(root: string): { ids: string[]; keep: string } {
  const s = Session.create(root, "cold");
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) {
    ids.push(s.append(msg(i % 2 ? "assistant" : "user", `messaggio ${i} ${"x".repeat(200)} àè€`)).id);
    if (i % 3 === 0) appendFileSync(join(root, "cold.jsonl"), JSON.stringify({ type: "usage", n: i }) + "\n");
  }
  s.checkout(ids[5]!);
  ids.push(s.append(msg("user", "ramo alternativo")).id);
  s.checkout(ids[11]!);
  s.compact("riassunto del prefisso", ids[8]!, 1234);
  return { ids, keep: ids[8]! };
}
const same = (a: string, b: string): void => assert.ok(a === b, "stato della sessione diverso");
const dump = (s: Session) => JSON.stringify({ head: s.head, history: s.history(), chain: s.nodeChain(), tree: s.tree(), count: s.nodeCount, c: s.lastCompaction });

test("sessione fredda: carica, compatta, rilegge un nodo freddo con contenuto identico", t => {
  const root = dir(t);
  const { ids } = build(root);
  const warm = Session.load(root, "cold"), cold = Session.load(root, "cold", { cold: true });
  same(dump(cold), dump(warm));
  const live = Session.load(root, "cold", { cold: true });
  live.append(msg("user", "dopo"));
  live.compact("secondo riassunto", ids[10]!, 99);
  const reloaded = Session.load(root, "cold");
  same(dump(live), dump(reloaded));
  assert.deepEqual(live.branchMessages(ids[11]!, null), reloaded.branchMessages(ids[11]!, null));
  assert.equal(live.commonAncestor(ids[12]!, ids[11]!), reloaded.commonAncestor(ids[12]!, ids[11]!));
});

test("sessione fredda: /rewind, branch e append continuano a funzionare", t => {
  const root = dir(t);
  const { ids } = build(root);
  const cold = Session.load(root, "cold", { cold: true });
  assert.equal(cold.checkout(ids[2]!), true);
  cold.append(msg("user", "nuovo ramo"));
  same(dump(Session.load(root, "cold")), dump(cold));
  assert.deepEqual(cold.history().map(m => m.content[0]).slice(0, 3).map(p => p?.type === "text" ? p.text.slice(0, 11) : ""), ["messaggio 0", "messaggio 1", "messaggio 2"]);
});

test("sessione fredda: l'esportazione/serializzazione di un nodo freddo contiene il messaggio", t => {
  const root = dir(t);
  const { ids } = build(root);
  const cold = Session.load(root, "cold", { cold: true });
  const node = cold.tree().find(n => n.id === ids[1]!)!;
  assert.deepEqual(JSON.parse(JSON.stringify(node)).message, Session.load(root, "cold").tree().find(n => n.id === ids[1]!)!.message);
  assert.equal(JSON.stringify(cold.tree()), JSON.stringify(Session.load(root, "cold").tree()));
});

test("sessione fredda: il file riscritto non fa puntare gli offset a dati sbagliati", t => {
  const root = dir(t);
  const { ids } = build(root);
  const file = join(root, "cold.jsonl");
  const expectedNodes = new Map(Session.load(root, "cold").tree().map(n => [n.id, JSON.stringify(n.message)] as const));
  const expected = [...expectedNodes.values()].map(text => JSON.parse(text) as Message);
  const cold = Session.load(root, "cold", { cold: true });
  const original = readFileSync(file, "utf8");
  const junk = JSON.stringify({ type: "usage", pad: "z".repeat(777) }) + "\n" + JSON.stringify({ id: "intruso", parentId: null, ts: 1, message: msg("user", "NON MIO") }) + "\n";
  writeFileSync(file, junk + original);
  for (const n of cold.tree()) assert.equal(JSON.stringify(n.message), expectedNodes.get(n.id));
  const lines = original.split("\n");
  const cut = lines.findIndex(l => l.includes(`"id":"${ids[3]!}"`));
  lines.splice(cut, 1);
  writeFileSync(file, lines.join("\n"));
  const survivors = Session.load(root, "cold", { cold: true });
  writeFileSync(file, original);
  for (const n of survivors.tree()) assert.equal(JSON.stringify(n.message), expectedNodes.get(n.id));
  const truncated = Session.load(root, "cold", { cold: true });
  writeFileSync(file, original.slice(0, 50));
  let placeholders = 0;
  for (const n of truncated.tree()) {
    const text = JSON.stringify(n.message);
    if (text === expectedNodes.get(n.id)) continue;
    assert.match(text, /non piu' disponibile/, "mai il contenuto di un altro nodo");
    placeholders++;
  }
  assert.ok(placeholders > 0);
});

test("sessione fredda: scritture concorrenti nello stesso file (usage) non spostano i messaggi", t => {
  const root = dir(t);
  const s = Session.create(root, "cold");
  const a = s.append(msg("user", "uno"));
  appendFileSync(join(root, "cold.jsonl"), JSON.stringify({ type: "usage", big: "q".repeat(500) }) + "\n");
  const b = s.append(msg("assistant", "due"));
  s.append(msg("user", "tre"));
  s.compact("r", b.id, 1);
  assert.deepEqual(s.nodeChain().map(n => n.message), Session.load(root, "cold").nodeChain().map(n => n.message));
  assert.equal(s.nodeChain()[0]!.id, a.id);
});

test("Session.release(): libera i messaggi e history/append dopo restano identici", t => {
  const root = dir(t);
  build(root);
  const s = Session.load(root, "cold");
  const before = dump(s);
  const released = s.release();
  assert.ok(released > 0);
  same(dump(s), before);
  s.append(msg("user", "dopo il rilascio"));
  s.release();
  same(dump(s), dump(Session.load(root, "cold")));
});

test("Session.release() senza file (sessione non persistita) non perde messaggi", t => {
  const root = dir(t);
  const s = Session.create(root, "vuota");
  s.append(msg("user", "a"));
  rmSync(join(root, "vuota.jsonl"));
  s.release();
  assert.equal(s.nodeChain().length, 1);
});

test("TeamMailbox: refreshReceipts incrementale legge ogni nodo una sola volta", t => {
  const root = dir(t);
  const s = Session.create(root, "mail");
  for (let i = 0; i < 50; i++) s.append(msg("user", `m${i}`));
  let reads = 0;
  const original = s.nodeChain.bind(s);
  (s as unknown as { nodeChain: Session["nodeChain"] }).nodeChain = (first?: string) => original(first).map(node => new Proxy(node, { get(target, key) { if (key === "message") reads++; return Reflect.get(target, key); } }));
  const mailbox = new TeamMailbox(s, root, {});
  mailbox.pending(); mailbox.pending(); mailbox.pending();
  assert.equal(reads, 50);
  s.append(msg("user", "nuovo"));
  mailbox.pending();
  assert.equal(reads, 51);
});

test("collaboratore idle con retain: la sessione e' liberata e team_say lo riprende con il suo contesto", async t => {
  const root = dir(t);
  const config = buildConfig({ cwd: root, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_CTX_LEARN: "0" } });
  const session = Session.create(config.sessionDir, "worker-cold");
  session.append(msg("user", "COMPITO ORIGINALE"));
  session.append(msg("assistant", "RISPOSTA PRECEDENTE"));
  const seen: string[] = [];
  const events: AgentEvent[] = [];
  const parent = new AbortController();
  const binding = createWorkerInbox();
  const runtime = createWorkerSession({ kingdomId: "cold-k", slug: "w", sessionId: session.id, goal: "g", parentSignal: parent.signal,
    controller: new AbortController(), retain: true, binding,
    deps: { config, env: {}, session, tools: new ToolRegistry(), confirm: async () => true,
      provider: { id: "fake", models: [], async complete(request: { messages: readonly Message[] }) {
        seen.push(JSON.stringify(request.messages));
        return { text: "Ripreso.", toolCalls: [], stopReason: "end" as const };
      } } } as never,
    sink: event => events.push(event) });
  t.after(() => { parent.abort(); kingdomLive.clear("cold-k"); });
  const before = JSON.stringify(session.history());
  runtime.finish();
  assert.equal(kingdomLive.reachable("cold-k", "w"), true, "il worker idle resta raggiungibile");
  assert.equal(JSON.stringify(session.history()), before, "contenuto identico dopo il rilascio");
  const outcome = kingdomLive.deliver("cold-k", "w", "NUOVO MESSAGGIO team_say");
  assert.equal(outcome.ok, true);
  for (let i = 0; i < 200 && !seen.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(seen.length, 1);
  assert.match(seen[0]!, /COMPITO ORIGINALE/);
  assert.match(seen[0]!, /RISPOSTA PRECEDENTE/);
  assert.match(seen[0]!, /NUOVO MESSAGGIO team_say/);
  for (let i = 0; i < 200 && !session.history().some(m => JSON.stringify(m).includes("Ripreso.")); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.match(JSON.stringify(Session.load(config.sessionDir, session.id).history()), /Ripreso\./);
});

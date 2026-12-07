import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PersistentKingdomChannel } from "../../../src/gobidgroup/kingdom-channel.js";
import { saveTeamHandoff, saveTeamHandoffAsync, readTeamHandoff } from "../../../src/gobidgroup/team-handoff.js";

const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "adv-chan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

test("BUG: post dopo una riga parziale (writer morto a meta') perde il NUOVO messaggio e riusa il seq", t => {
  const root = dir(t);
  const ch = new PersistentKingdomChannel(root);
  ch.post("k", "a", null, "uno", 1);
  appendFileSync(join(root, "k.kingdom.bus.jsonl"), '{"seq":2,"from":"a","to":null,"te');
  const m = ch.post("k", "b", null, "tre", 3);
  assert.ok(ch.history("k").some(x => x.seq === m.seq && x.text === "tre"), `il messaggio ${m.seq} restituito da post non e' nella board`);
});

test("BUG: la potatura maxBoard butta messaggi NON ancora letti senza traccia (il cursore non li protegge)", t => {
  const root = dir(t);
  const ch = new PersistentKingdomChannel(root, { maxBoard: 5 });
  for (let i = 1; i <= 8; i++) ch.post("k", "w", "orchestratore", `m${i}`, i);
  const got = ch.inbox("k", "orchestratore").map(m => m.text);
  assert.deepEqual(got, ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"]);
});

test("BUG: post() sincrono lanciato mentre un postAsync dello stesso processo e' in volo si blocca 5 s e poi lancia (lock non rilasciato prima dell'await)", async t => {
  const root = dir(t);
  const ch = new PersistentKingdomChannel(root);
  const pending = ch.postAsync("k", "w", null, "async", 1);
  let error: unknown;
  const started = Date.now();
  try { ch.post("k", "w", null, "sync", 2); } catch (e) { error = e; }
  await pending.catch(() => {});
  assert.equal(error, undefined, `post sync fallito dopo ${Date.now() - started} ms: ${String(error)}`);
  assert.equal(ch.history("k").length, 2);
});

test("postAsync con lock tenuto da un 'altro processo' cede il thread e poi riesce (nessun messaggio perso)", async t => {
  const root = dir(t);
  const ch = new PersistentKingdomChannel(root);
  const lock = join(root, "k.kingdom.bus.jsonl.lock");
  mkdirSync(lock);
  let ticks = 0; const timer = setInterval(() => ticks++, 5);
  setTimeout(() => rmSync(lock, { recursive: true }), 150);
  const m = await ch.postAsync("k", "w", null, "x", 1);
  clearInterval(timer);
  assert.ok(ticks > 10, "il loop deve restare vivo durante l'attesa");
  assert.equal(ch.history("k").length, 1);
  assert.equal(m.seq, 1);
});

test("inbox con lock cursori stale (10 s) e board: il cursore non regredisce dopo una lettura parziale della board", t => {
  const root = dir(t);
  const ch = new PersistentKingdomChannel(root);
  for (let i = 1; i <= 5; i++) ch.post("k", "w", "o", `m${i}`, i);
  assert.equal(ch.inbox("k", "o").length, 5);
  const file = join(root, "k.kingdom.bus.jsonl");
  const full = readFileSync(file, "utf8");
  writeFileSync(file, "");
  ch.inbox("k", "o");
  writeFileSync(file, full);
  ch.post("k", "w", "o", "m6", 6);
  const again = ch.inbox("k", "o").map(m => m.text);
  assert.deepEqual(again, ["m6"]);
});

test("due processi reali: post sync+async insieme, seq unici e nessun messaggio perso", async t => {
  const root = dir(t);
  const worker = `
import { PersistentKingdomChannel } from ${JSON.stringify(join(import.meta.dir, "../../../src/gobidgroup/kingdom-channel.js"))};
const [dir, who] = process.argv.slice(2);
const ch = new PersistentKingdomChannel(dir);
for (let i = 0; i < 100; i++) { if (i % 2) await ch.postAsync("k", who, null, who + i, i); else ch.post("k", who, null, who + i, i); }
`;
  writeFileSync(join(root, "w.ts"), worker);
  const state = join(root, "s"); mkdirSync(state);
  const procs = ["a", "b", "c"].map(w => Bun.spawn(["bun", join(root, "w.ts"), state, w], { stdout: "pipe", stderr: "pipe" }));
  const errs = await Promise.all(procs.map(async p => { await p.exited; return p.exitCode + ":" + await new Response(p.stderr).text() + await new Response(p.stdout).text(); }));
  const board = new PersistentKingdomChannel(state).history("k");
  assert.equal(board.length, 300, errs.join("|").slice(0, 600));
  assert.equal(new Set(board.map(m => m.seq)).size, 300);
});

test("BUG: saveTeamHandoff sync nello stesso tick di un saveTeamHandoffAsync: lock del proprio processo => finto timeout", async t => {
  const root = dir(t);
  const team = { id: "t1", sessionId: "s1", members: [], done: false, failed: false, report: "" };
  const pending = saveTeamHandoffAsync(root, team);
  let error: unknown;
  try { saveTeamHandoff(root, team, { timeoutMs: 300 }); } catch (e) { error = e; }
  await pending;
  assert.equal(error, undefined, String(error));
});

test("saveTeamHandoff async paralleli: revisioni uniche e crescenti", async t => {
  const root = dir(t);
  const team = { id: "t1", sessionId: "s1", members: [], done: false, failed: false, report: "" };
  const revs = await Promise.all(Array.from({ length: 30 }, () => saveTeamHandoffAsync(root, team).then(h => h.revision)));
  assert.equal(new Set(revs).size, 30);
  assert.equal(readTeamHandoff(root, "s1")!.revision, 30);
});

test("BUG: un lock stale (10 s) sulla board non e' recuperato da post se il file .lock e' piu' recente del timeout di 5 s", t => {
  const root = dir(t);
  const ch = new PersistentKingdomChannel(root);
  mkdirSync(join(root, "k.kingdom.bus.jsonl.lock"));
  const fresh = new Date(Date.now() - 1000); utimesSync(join(root, "k.kingdom.bus.jsonl.lock"), fresh, fresh);
  const started = Date.now();
  let ok = true;
  try { ch.post("k", "w", null, "x", 1); } catch { ok = false; }
  assert.ok(ok, `post ha fallito dopo ${Date.now() - started} ms per un lock di un processo morto`);
});

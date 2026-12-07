import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";

const msg = (role: "user" | "assistant", text: string): Message => ({ role, content: [{ type: "text", text }] });
const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "talos-load-async-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
function build(root: string): void {
  const s = Session.create(root, "big");
  const ids: string[] = [];
  for (let i = 0; i < 60; i++) {
    ids.push(s.append(msg(i % 2 ? "assistant" : "user", `messaggio ${i} ${"x".repeat(300)} àè€`)).id);
    if (i % 7 === 0) appendFileSync(join(root, "big.jsonl"), JSON.stringify({ type: "usage", n: i }) + "\n");
  }
  s.setName("nome");
  s.checkout(ids[20]!);
  ids.push(s.append(msg("user", "ramo alternativo")).id);
  s.checkout(ids[59]!);
  appendFileSync(join(root, "big.jsonl"), '{"type":"usage","n":');
}
const snapshot = (s: Session) => ({ head: s.head, name: s.name, history: s.history(), chain: s.nodeChain().map(node => [node.id, node.parentId, node.ts]) });

test("loadAsync gives the same session as load, hot and cold", async t => {
  const root = dir(t);
  build(root);
  for (const cold of [false, true]) {
    const sync = Session.load(root, "big", { cold }), async = await Session.loadAsync(root, "big", { cold, sliceMs: 1 });
    assert.deepEqual(snapshot(async), snapshot(sync), `cold=${cold}`);
  }
  const cold = await Session.loadAsync(root, "big", { cold: true });
  cold.append(msg("user", "dopo il caricamento"));
  assert.equal(Session.load(root, "big").history().at(-1)!.content[0]!.type, "text");
});

test("loadAsync yields to the event loop while parsing a large file", async t => {
  const root = dir(t);
  const s = Session.create(root, "huge");
  for (let i = 0; i < 3000; i++) s.append(msg(i % 2 ? "assistant" : "user", `m${i} ${"y".repeat(2000)}`));
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  await Session.loadAsync(root, "huge", { cold: true, sliceMs: 2 });
  clearInterval(timer);
  assert.ok(ticks >= 3, `the event loop only ran ${ticks} times during the load`);
});

test("loadAsync on a missing file creates an empty session like load, and honours abort", async t => {
  const root = dir(t);
  assert.equal((await Session.loadAsync(root, "nuova")).history().length, 0);
  build(root);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(Session.loadAsync(root, "big", { signal: controller.signal }));
});

test("a corrupt history line still fails loadAsync like load", async t => {
  const root = dir(t);
  const s = Session.create(root, "bad");
  s.append(msg("user", "ok"));
  appendFileSync(join(root, "bad.jsonl"), "{non json\n");
  assert.throws(() => Session.load(root, "bad"));
  await assert.rejects(Session.loadAsync(root, "bad"));
});

function realSession(): string | null {
  const base = join(userInfo().homedir, ".talos", "projects");
  if (!existsSync(base)) return null;
  let best: { file: string; size: number } | null = null;
  for (const project of readdirSync(base)) {
    const sessions = join(base, project, "sessions");
    if (!existsSync(sessions)) continue;
    for (const name of readdirSync(sessions)) {
      if (!/^s-[\w-]+\.jsonl$/.test(name)) continue;
      const file = join(sessions, name), size = statSync(file).size;
      if (size < 80_000_000 && (!best || size > best.size)) best = { file, size };
    }
  }
  return best?.file ?? null;
}

test("loadAsync matches load on a real session copied to tmp (chain, history, cold nodes)", async t => {
  const source = realSession();
  if (!source) { t.skip("nessuna sessione reale disponibile"); return; }
  const root = dir(t);
  copyFileSync(source, join(root, "real.jsonl"));
  for (const cold of [false, true]) {
    const sync = Session.load(root, "real", { cold }), async = await Session.loadAsync(root, "real", { cold });
    assert.deepEqual(snapshot(async), snapshot(sync), `cold=${cold}`);
    assert.equal(async.archived, sync.archived);
  }
  const a = Session.load(root, "real", { cold: true }), b = await Session.loadAsync(root, "real", { cold: true });
  assert.equal(b.cool(), a.cool(), "nessun nodo in piu' da raffreddare: stato freddo identico");
  const ids = a.nodeChain().map(node => node.id);
  for (const id of [ids[0], ids[Math.floor(ids.length / 2)], ids.at(-1)]) {
    if (!id) continue;
    assert.deepEqual(b.nodeChain().find(node => node.id === id)?.message, a.nodeChain().find(node => node.id === id)?.message);
  }
});

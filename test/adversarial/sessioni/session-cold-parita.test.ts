import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../../src/core/session.js";
import type { Message } from "../../../src/core/types.js";

const msg = (role: "user" | "assistant", text: string): Message => ({ role, content: [{ type: "text", text }] });
const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "adv-cold-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
const dump = (s: Session) => JSON.stringify({ head: s.head, name: s.name, arch: s.archived, history: s.history(), chain: s.nodeChain(), tree: s.tree(), count: s.nodeCount, c: s.lastCompaction });
let seed = 12345;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };

function build(root: string): void {
  const s = Session.create(root, "f");
  const ids: string[] = [];
  for (let i = 0; i < 14; i++) {
    ids.push(s.append(msg(i % 2 ? "assistant" : "user", `m${i} \u00e8\u20ac\ud83d\ude00 ${"x".repeat(rnd(300))}`)).id);
    if (i % 4 === 0) appendFileSync(join(root, "f.jsonl"), JSON.stringify({ type: "usage", n: i }) + "\r\n");
    if (i === 6) { s.checkout(ids[3]!); ids.push(s.append(msg("user", "ramo")).id); s.checkout(ids[6]!); }
  }
  s.setName("nome \ud83d\ude00");
  s.compact("riassunto", ids[9]!, 10);
}

test("fuzz: load, loadAsync (fette da 1 ms) e cold danno lo stesso stato oppure lanciano tutti", async t => {
  const root = dir(t);
  build(root);
  const file = join(root, "f.jsonl");
  const base = readFileSync(file);
  for (let round = 0; round < 150; round++) {
    const buf = Buffer.from(base);
    const kind = rnd(5);
    let mutated: Buffer;
    if (kind === 0) mutated = buf.subarray(0, rnd(buf.length));
    else if (kind === 1) { const i = rnd(buf.length); mutated = Buffer.concat([buf.subarray(0, i), buf.subarray(i + 1 + rnd(5))]); }
    else if (kind === 2) { const i = rnd(buf.length); buf[i] = rnd(256); mutated = buf; }
    else if (kind === 3) mutated = Buffer.concat([Buffer.from("\n\r\n \t\n"), buf]);
    else mutated = Buffer.concat([buf, Buffer.from('{"type":"usage","da')]);
    writeFileSync(file, mutated);
    const out: Record<string, string> = {};
    for (const [name, load] of [
      ["sync", () => Session.load(root, "f")],
      ["cold", () => Session.load(root, "f", { cold: true })],
      ["async", () => Session.loadAsync(root, "f", { sliceMs: 1 })],
      ["asyncCold", () => Session.loadAsync(root, "f", { cold: true, sliceMs: 1 })],
    ] as const) {
      try { const s = await load(); out[name] = dump(s); if (name === "cold") { s.release(); assert.equal(dump(s), out[name], `release cambia lo stato (round ${round}, kind ${kind})`); } }
      catch (e) { out[name] = "THROW " + (e as Error).name; }
    }
    assert.equal(out["cold"], out["sync"], `cold != sync (round ${round}, kind ${kind})`);
    assert.equal(out["async"], out["sync"], `async != sync (round ${round}, kind ${kind})`);
    assert.equal(out["asyncCold"], out["sync"], `asyncCold != sync (round ${round}, kind ${kind})`);
  }
});

test("nodo freddo: file sostituito da un altro con le stesse lunghezze di riga ma nodi scambiati: mai il contenuto di un altro nodo", t => {
  const root = dir(t);
  const file = join(root, "f.jsonl");
  const n1 = JSON.stringify({ id: "zz-1", parentId: "zz-0", message: msg("user", "AAAA"), ts: 1 });
  const n2 = JSON.stringify({ id: "zz-2", parentId: "zz-1", message: msg("user", "BBBB"), ts: 2 });
  assert.equal(n1.length, n2.length);
  writeFileSync(file, [n1, n2].join("\n") + "\n");
  const s = Session.load(root, "f", { cold: true }); s.release();
  writeFileSync(file, [n2, n1].join("\n") + "\n");
  for (const n of s.tree()) assert.match(JSON.stringify(n.message), n.id === "zz-1" ? /AAAA/ : /BBBB/);
});

test("release() poi file cancellato: history ritorna il segnaposto, mai un'eccezione, e append non corrompe", t => {
  const root = dir(t);
  build(root);
  const s = Session.load(root, "f", { cold: true });
  s.release();
  rmSync(join(root, "f.jsonl"));
  assert.doesNotThrow(() => s.history());
  assert.doesNotThrow(() => s.append(msg("user", "dopo")));
  assert.doesNotThrow(() => Session.load(root, "f").history());
});

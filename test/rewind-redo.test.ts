import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RewindStore } from "../src/core/rewind.js";

function setup(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "rewind-redo-")), sessions = join(cwd, ".chat");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const store = new RewindStore(cwd, sessions, "prova"), file = (name: string) => join(cwd, name);
  const change = (name: string, text: string | null) => { store.before(name); if (text === null) rmSync(file(name)); else writeFileSync(file(name), text); store.after(name); };
  const read = (name: string) => existsSync(file(name)) ? readFileSync(file(name), "utf8") : null;
  const snapshots = () => readdirSync(join(sessions, ".rewind", "prova")).filter(name => name.endsWith(".bin")).length;
  return { store, change, read, file, snapshots };
}
const leave = { label: "prima", files: true, chat: true };

test("redo brings back changed, new and deleted files, and the points to go back to", t => {
  const { store, change, read, file } = setup(t);
  writeFileSync(file("a"), "uno"); writeFileSync(file("tolto"), "c'era");
  store.begin("n0", "prima"); change("a", "due"); change("nuovo", "nato"); change("tolto", null); store.finish("n1");
  store.begin("n1", "seconda"); change("a", "tre"); store.finish("n2");
  const points = store.list();
  store.leave(points[0]!.id, { ...leave, head: "n2" });
  assert.deepEqual([read("a"), read("nuovo"), read("tolto")], ["uno", null, "c'era"]); assert.equal(store.list().length, 0);
  assert.equal(store.redo().head, "n2");
  assert.deepEqual([read("a"), read("nuovo"), read("tolto")], ["tre", "nato", null]); assert.deepEqual(store.list(), points);
  store.restore(points[1]!.id); assert.equal(read("a"), "due");
  assert.throws(() => store.redo(), /Nessun ritorno/);
});

test("several steps back are redone one at a time", t => {
  const { store, change, read, file } = setup(t);
  writeFileSync(file("a"), "1");
  for (const [head, text] of [["n0", "2"], ["n1", "3"]] as const) { store.begin(head, text); change("a", text); store.finish("dopo-" + head); }
  const [first, second] = store.list();
  store.leave(second!.id, { ...leave, head: "fine" }); store.leave(first!.id, { ...leave, head: "mezzo" });
  assert.equal(read("a"), "1");
  assert.equal(store.redo().head, "mezzo"); assert.equal(read("a"), "2");
  assert.equal(store.redo().head, "fine"); assert.equal(read("a"), "3");
});

test("redo never overwrites a file changed in the meantime", t => {
  const { store, change, read, file } = setup(t);
  writeFileSync(file("a"), "1"); writeFileSync(file("b"), "1"); store.begin(null, "x"); change("a", "2"); change("b", "2");
  store.leave(store.list()[0]!.id, { ...leave, head: "n" }); writeFileSync(file("b"), "mio");
  assert.throws(() => store.redo(), /modificato fuori/); assert.deepEqual([read("a"), read("b")], ["1", "mio"]);
  assert.ok(store.abandoned());
});

test("a refused rewind leaves nothing to redo and a new request forgets the abandoned state", t => {
  const { store, change, file, snapshots } = setup(t);
  writeFileSync(file("a"), "1"); store.begin(null, "x"); change("a", "2");
  const id = store.list()[0]!.id, before = snapshots();
  writeFileSync(file("a"), "mio"); assert.throws(() => store.leave(id, { ...leave, head: "n" }), /modificato fuori/);
  assert.equal(store.abandoned(), undefined); assert.equal(snapshots(), before);
  writeFileSync(file("a"), "2"); store.leave(id, { ...leave, head: "n" }); assert.ok(snapshots() > 0);
  store.begin("n", "nuova"); assert.equal(store.abandoned(), undefined); assert.equal(snapshots(), 0);
});

test("going back only in the chat keeps files and checkpoints", t => {
  const { store, change, read, file } = setup(t);
  writeFileSync(file("a"), "1"); store.begin(null, "x"); change("a", "2");
  store.leave(store.list()[0]!.id, { ...leave, files: false, head: "n" });
  assert.equal(read("a"), "2"); assert.equal(store.list().length, 1);
  const state = store.redo(); assert.equal(state.restoresChat, true); assert.equal(state.files.length, 0); assert.equal(store.list().length, 1);
});

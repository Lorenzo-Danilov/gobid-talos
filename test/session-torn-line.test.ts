import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendSessionRecords, readSessionRecords } from "../src/core/session-log.js";
import { Session } from "../src/core/session.js";

function tornSession(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "talos-torn-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const session = Session.create(root, "a"), file = join(root, "a.jsonl");
  for (const text of ["uno", "due"]) session.append({ role: "user", content: [{ type: "text", text }] });
  truncateSync(file, readFileSync(file).length - 15);
  return { root, file };
}
const texts = (session: Session): string[] => session.history().map(message => message.content.map(part => part.type === "text" ? part.text : "").join(""));

test("a session cut by a crash can be reopened, continued and reopened again", async t => {
  const { root, file } = tornSession(t), fragment = readFileSync(file, "utf8").split("\n").at(-1)!;
  const session = Session.load(root, "a");
  assert.deepEqual(texts(session), ["uno"]);
  session.append({ role: "user", content: [{ type: "text", text: "tre" }] });
  assert.deepEqual(texts(Session.load(root, "a")), ["uno", "tre"]);
  assert.deepEqual(texts(await Session.loadAsync(root, "a")), ["uno", "tre"]);
  assert.ok(readFileSync(file, "utf8").includes(fragment), "the interrupted text stays in the file");
});

test("a usage or memory record written after the cut does not join the broken line", t => {
  const { root, file } = tornSession(t);
  appendSessionRecords(root, "a", [{ type: "memory", data: { id: "E1" } }]);
  assert.deepEqual(texts(Session.load(root, "a")), ["uno"]);
  assert.equal(readSessionRecords(file, "memory").records.length, 1);
});

test("a broken line that is not a cut stays an error", t => {
  const { root, file } = tornSession(t);
  appendFileSync(file, "\n" + JSON.stringify({ type: "usage", data: {} }) + "\n");
  assert.throws(() => Session.load(root, "a"));
});

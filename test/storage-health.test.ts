import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StorageHealth, storageHealth, type StorageTarget } from "../src/core/storage-health.js";
import { Session } from "../src/core/session.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import { PromptQueueFile } from "../src/tui/prompt-queue-store.js";
import { PromptQueue } from "../src/tui/prompt-queue.js";

const target: StorageTarget = { directory: tmpdir(), sessionId: "health-test", kind: "transcript" };
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("write errors retain their code, do not change store semantics and do not spam subscribers", () => {
  const health = new StorageHealth();
  let changes = 0;
  const unsubscribe = health.subscribe(() => { changes++; });
  health.subscribe(() => { throw new Error("renderer failed"); });
  for (const code of ["ENOSPC", "EDQUOT", "EACCES", "EPERM", "EROFS", "EIO", "EMFILE"]) {
    const error = Object.assign(new Error("private path"), { code });
    for (let i = 0; i < 3; i++) assert.throws(() => health.write(target, () => { throw error; }), e => e === error);
    assert.equal(health.snapshot(target.directory)[0]?.code, code);
  }
  assert.equal(changes, 7);
  assert.equal(health.snapshot(join(target.directory, "unrelated")).length, 0);
  unsubscribe();
  health.failure(target, { code: "\x1b[2Jsecret" });
  assert.equal(health.snapshot(target.directory)[0]?.code, "UNKNOWN");
  assert.equal(changes, 7);
});

test("a warning stays during failure, then disappears after recovery without extending on every write", async () => {
  const health = new StorageHealth(50);
  health.failure(target, { code: "ENOSPC" });
  await wait(75);
  assert.equal(health.snapshot(target.directory)[0]?.recovered, false);
  assert.equal(health.write(target, () => 42), 42);
  assert.equal(health.snapshot(target.directory)[0]?.recovered, true);
  await wait(30);
  health.write(target, () => {});
  await wait(30);
  assert.deepEqual(health.snapshot(target.directory), []);
});

test("a new failure cancels dismissal and another session or store cannot hide it", async () => {
  const health = new StorageHealth(30);
  health.failure(target, { code: "ENOSPC" });
  health.write({ ...target, sessionId: "other" }, () => {});
  health.write({ ...target, kind: "usage" }, () => {});
  assert.equal(health.snapshot(target.directory)[0]?.recovered, false);
  health.write(target, () => {});
  health.failure(target, { code: "EIO" });
  await wait(60);
  assert.equal(health.snapshot(target.directory)[0]?.code, "EIO");
  assert.equal(health.snapshot(target.directory)[0]?.recovered, false);
});

test("actual transcript write failures are reported for messages, names and compaction", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-storage-transcript-"));
  const session = Session.create(base, "chat");
  const file = join(base, "chat.jsonl");
  mkdirSync(file);
  assert.throws(() => session.append({ role: "user", content: [{ type: "text", text: "unsaved" }] }));
  assert.throws(() => session.setName("unsaved name"));
  assert.throws(() => session.compact("unsaved summary", "missing", 100));
  assert.equal(session.head, null);
  assert.equal(session.name, null);
  assert.equal(session.lastCompaction, null);
  assert.equal(storageHealth.snapshot(base)[0]?.kind, "transcript");
  assert.equal(storageHealth.snapshot(base)[0]?.recovered, false);
  rmdirSync(file);
  session.append({ role: "user", content: [{ type: "text", text: "saved" }] });
  assert.equal(storageHealth.snapshot(base)[0]?.recovered, true);
  assert.equal(Session.load(base, "chat").history().length, 1);
});

test("usage and queued messages expose real filesystem failures while retaining their existing fallback", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-storage-metadata-"));
  mkdirSync(join(base, "chat.jsonl"));
  writeFileSync(join(base, "queues"), "blocked");
  const record = { id: "one", sessionId: "chat", model: "fake/m", providerId: "fake", at: 1 };
  assert.equal(saveSessionUsage(base, "chat", record), false);
  const queue = new PromptQueue(undefined, undefined, new PromptQueueFile(base, "chat"));
  queue.add("preserve in memory");
  assert.equal(queue.length, 1);
  assert.ok(queue.storageError);
  assert.deepEqual(storageHealth.snapshot(base).map(i => i.kind).sort(), ["queue", "usage"]);
  rmdirSync(join(base, "chat.jsonl"));
  unlinkSync(join(base, "queues"));
  assert.equal(saveSessionUsage(base, "chat", record), true);
  queue.add("saved too");
  assert.equal(queue.storageError, "");
  assert.ok(storageHealth.snapshot(base).every(i => i.recovered));
  assert.equal(new PromptQueueFile(base, "chat").load()?.entries.length, 2);
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PersistentKingdomChannel, resolveKingdomBus } from "../src/gobidgroup/kingdom-channel.js";
import { isLockTimeout, readTeamHandoff, saveTeamHandoff, saveTeamHandoffAsync } from "../src/gobidgroup/team-handoff.js";
import { __resetTeams, registerTeam, updateTeamMember, teamById } from "../src/gobidgroup/team-session.js";
import { withLock } from "../src/gobidgroup/file-lock.js";

const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "talos-lock-async-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
function foreignLock(target: string, ms: number): void {
  mkdirSync(`${target}.lock`, { recursive: true });
  writeFileSync(`${target}.lock/owner`, "other-process");
  spawn("sh", ["-c", `sleep ${ms / 1000}; rm -rf '${target}.lock'`], { stdio: "ignore", detached: true }).unref();
}
async function lagDuring<T>(work: () => Promise<T>): Promise<{ value: T; lagMs: number }> {
  let lag = 0, expected = performance.now() + 10;
  const timer = setInterval(() => { const now = performance.now(); lag = Math.max(lag, now - expected); expected = now + 10; }, 10);
  try { return { value: await work(), lagMs: lag }; } finally { clearInterval(timer); }
}

test("postAsync waits for a lock held by another process without freezing the event loop", async t => {
  const root = dir(t), channel = new PersistentKingdomChannel(root);
  foreignLock(join(root, "k1.kingdom.bus.jsonl"), 300);
  const { value, lagMs } = await lagDuring(() => channel.postAsync("k1", "main", "w", "ciao", 1));
  assert.equal(value.seq, 1);
  assert.ok(lagMs < 120, `event loop stalled ${lagMs.toFixed(0)} ms`);
  assert.deepEqual(channel.history("k1").map(m => m.text), ["ciao"]);
  assert.equal(existsSync(join(root, "k1.kingdom.bus.jsonl.lock")), false, "the lock is released");
});

test("the synchronous post keeps its behaviour (blocking) for non-interactive callers", t => {
  const root = dir(t), channel = new PersistentKingdomChannel(root);
  foreignLock(join(root, "k1.kingdom.bus.jsonl"), 150);
  const start = performance.now();
  channel.post("k1", "main", null, "x", 1);
  assert.ok(performance.now() - start >= 100);
  assert.equal(channel.history("k1").length, 1);
});

test("inboxAsync reads and advances the cursor exactly like inbox, also under a foreign lock", async t => {
  const root = dir(t), a = new PersistentKingdomChannel(root), b = new PersistentKingdomChannel(root);
  a.post("k1", "a", null, "uno", 1);
  a.post("k1", "a", "b", "due", 2);
  foreignLock(join(root, "k1.kingdom.cursors.json"), 200);
  const { value, lagMs } = await lagDuring(() => b.inboxAsync("k1", "b"));
  assert.deepEqual(value.map(m => m.text), ["uno", "due"]);
  assert.ok(lagMs < 100, `event loop stalled ${lagMs.toFixed(0)} ms`);
  assert.deepEqual(await b.inboxAsync("k1", "b"), [], "the cursor advanced");
  assert.deepEqual(b.inbox("k1", "b"), []);
});

test("concurrent async posts from this process and a foreign lock keep unique, increasing seq", async t => {
  const root = dir(t), channel = new PersistentKingdomChannel(root);
  foreignLock(join(root, "k1.kingdom.bus.jsonl"), 150);
  const posts = await Promise.all(Array.from({ length: 12 }, (_, i) => channel.postAsync("k1", "w" + (i % 3), null, "m" + i, i)));
  assert.deepEqual(posts.map(m => m.seq).sort((x, y) => x - y), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(new Set(channel.history("k1").map(m => m.seq)).size, 12);
});

test("two real processes posting through the async path never lose or duplicate a message", async t => {
  const root = dir(t);
  const script = join(root, "child.mts");
  writeFileSync(script, `import { PersistentKingdomChannel } from ${JSON.stringify(new URL("../src/gobidgroup/kingdom-channel.ts", import.meta.url).href)};
    const c = new PersistentKingdomChannel(process.argv[2]!);
    for (let i = 0; i < 25; i++) await c.postAsync("k1", process.argv[3]!, null, process.argv[3] + i, i);`);
  const run = (who: string) => new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, [script, root, who], { stdio: "inherit" });
    child.on("error", reject); child.on("close", code => resolve(code ?? -1));
  });
  const mine = new PersistentKingdomChannel(root);
  const [codeA, codeB] = await Promise.all([run("A"), run("B"), (async () => { for (let i = 0; i < 25; i++) { await mine.postAsync("k1", "M", null, "M" + i, i); await new Promise(r => setTimeout(r, 1)); } })()]);
  assert.equal(codeA, 0); assert.equal(codeB, 0);
  const board = mine.history("k1");
  assert.equal(board.length, 75);
  assert.equal(new Set(board.map(m => m.seq)).size, 75, "no duplicated seq");
  assert.equal(Math.max(...board.map(m => m.seq)), 75);
});

test("the in-memory bus exposes the same async surface", async () => {
  const bus = resolveKingdomBus({ TALOS_KINGDOM_IPC: "0" }, "/nonexistent");
  const m = await bus.postAsync("mem-k", "a", "b", "ciao", 1);
  assert.equal(m.text, "ciao");
  assert.deepEqual((await bus.inboxAsync("mem-k", "b")).map(x => x.text), ["ciao"]);
  bus.clear("mem-k");
});

test("saveTeamHandoffAsync serializes with a foreign lock without blocking; the sync version times out on request", async t => {
  const root = dir(t);
  const team = { id: "t1", sessionId: "s1", members: [], done: false, failed: false, report: "" };
  mkdirSync(join(root, "team-handoffs"), { recursive: true });
  const lockTarget = (await import("node:crypto")).createHash("sha256").update("s1").digest("hex");
  const target = join(root, "team-handoffs", lockTarget + ".json");
  foreignLock(target, 250);
  assert.throws(() => saveTeamHandoff(root, team, { timeoutMs: 0 }), error => isLockTimeout(error));
  const { value, lagMs } = await lagDuring(() => saveTeamHandoffAsync(root, team));
  assert.equal(value.revision, 1);
  assert.ok(lagMs < 120, `event loop stalled ${lagMs.toFixed(0)} ms`);
  assert.equal(readTeamHandoff(root, "s1")?.revision, 1);
  assert.equal(saveTeamHandoff(root, team).revision, 2);
});

test("team checkpoint does not block on a foreign lock and ends up persisted with the latest state", async t => {
  const root = dir(t);
  __resetTeams();
  t.after(() => __resetTeams());
  const target = join(root, "team-handoffs", (await import("node:crypto")).createHash("sha256").update("s2").digest("hex") + ".json");
  mkdirSync(join(root, "team-handoffs"), { recursive: true });
  foreignLock(target, 250);
  const start = performance.now();
  registerTeam({ id: "t2", sessionId: "s2", sessionDir: root, at: Date.now(), work: Promise.resolve("fine"),
    members: [{ slug: "w", role: "r", status: "running" }] } as never);
  updateTeamMember("t2", "w", { status: "completed", summary: "ok" });
  const blocked = performance.now() - start;
  assert.ok(blocked < 120, `registerTeam/updateTeamMember blocked ${blocked.toFixed(0)} ms`);
  for (let i = 0; i < 80 && !(readTeamHandoff(root, "s2", "t2")?.members[0]?.status === "completed"); i++) await new Promise(r => setTimeout(r, 25));
  const saved = readTeamHandoff(root, "s2", "t2");
  assert.equal(saved?.members[0]?.status, "completed", "the checkpoint written after the lock is the latest state");
  assert.ok(teamById("s2", "t2"));
  void readFileSync; void withLock;
});

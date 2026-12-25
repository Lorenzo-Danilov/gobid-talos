import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { Session } from "../src/core/session.js";
import { moveChat, moveChoices, type MoveChoice } from "../src/tui/move-command.js";
import { commandTarget } from "../src/tui/chat-commands.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";

async function fixture(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "talos-move-chat-"))), root = join(base, "progetto"), extra = join(base, "altra");
  mkdirSync(join(root, "sub"), { recursive: true }); mkdirSync(extra);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "develop"); git("config", "user.email", "prova@example.com"); git("config", "user.name", "Prova");
  writeFileSync(join(root, "a.txt"), "base\n"); writeFileSync(join(root, "sub/b.txt"), "b\n"); git("add", "-A"); git("commit", "-qm", "base");
  writeFileSync(join(root, "a.txt"), "modificato\n"); writeFileSync(join(root, "nuovo.txt"), "nuovo\n");
  const env = { ...process.env, HOME: base, TALOS_CONFIG_DIR: join(base, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0",
    TALOS_COMPUTER_USE: "0", TALOS_MODELS_DEV: "0", TALOS_CTX_LEARN: "0", TALOS_WORKSPACE_ROOTS: "[]", TALOS_EXTRA_ROOTS: "", TALOS_SESSION_DIR: "", TALOS_MEMORY_DIR: "" };
  const harness = await bootstrap({ cwd: root, env, fsRoots: [extra, join(root, "sub")] });
  t.after(() => { harness.dispose?.(); rmSync(base, { recursive: true, force: true }); });
  harness.session.append({ role: "user", content: [{ type: "text", text: "ricordami" }] });
  harness.session.setName("Rifai il menu");
  const run = (choice: MoveChoice | undefined, factory?: typeof bootstrap) => moveChat("", { harness, signal: new AbortController().signal, choose: async () => choice, confirm: async () => true, ...(factory ? { factory } : {}) });
  return { base, root, extra, git, harness, run };
}

test("the chat continues in the new folder with its history, folders and permission mode", async t => {
  const f = await fixture(t);
  f.harness.config = { ...f.harness.config, permMode: "plan" };
  const next = await f.run("move"); t.after(() => next?.dispose?.());
  assert.ok(next);
  assert.equal(next.config.cwd, join(f.base, "progetto-worktrees", "rifai-il-menu"));
  assert.equal(next.session.id, f.harness.session.id); assert.equal(next.session.name, "Rifai il menu");
  assert.notEqual(next.config.sessionDir, f.harness.config.sessionDir);
  assert.match(JSON.stringify(next.session.history()[0]), /ricordami/);
  assert.match(JSON.stringify(next.session.history().at(-1)), /new git worktree/); assert.equal(next.session.history().at(-1)!.visibility, "hidden");
  assert.deepEqual([...next.fsRoots].sort(), [f.extra]);
  assert.equal(next.config.permMode, "plan");
  assert.equal(f.git("status", "--porcelain"), ""); assert.equal(readFileSync(join(next.config.cwd, "nuovo.txt"), "utf8"), "nuovo\n");
  assert.ok(Session.load(f.harness.config.sessionDir, f.harness.session.id).archived);
});

test("bypass is not carried to the new folder and a copy leaves files and chat here", async t => {
  const f = await fixture(t), status = f.git("status", "--porcelain");
  f.harness.config = { ...f.harness.config, permMode: "bypassPermissions" };
  const next = await f.run("copy"); t.after(() => next?.dispose?.());
  assert.notEqual(next!.config.permMode, "bypassPermissions");
  assert.equal(f.git("status", "--porcelain"), status);
  assert.equal(f.harness.session.archived, false);
});

test("cancelling creates nothing and a failure while reopening leaves everything as it was", async t => {
  const f = await fixture(t), status = f.git("status", "--porcelain"), history = f.harness.session.history().length;
  assert.equal(await f.run(undefined), undefined);
  assert.equal(existsSync(join(f.base, "progetto-worktrees")), false);
  await assert.rejects(f.run("move", async () => { throw new Error("avvio fallito"); }), /com'era: avvio fallito/);
  assert.equal(f.git("status", "--porcelain"), status);
  assert.equal(existsSync(join(f.base, "progetto-worktrees")), false);
  assert.equal(f.git("branch", "--format=%(refname:short)").trim(), "develop");
  assert.equal(f.harness.session.history().length, history); assert.equal(f.harness.session.archived, false);
  const next = await f.run("move"); t.after(() => next?.dispose?.());
  assert.equal(next!.session.id, f.harness.session.id, "the first attempt left no chat behind");
});

test("once the source is cleared nothing can throw the moved work away", async t => {
  const f = await fixture(t), status = f.git("status", "--porcelain");
  await assert.rejects(f.run("move", async options => {
    const next = await bootstrap(options);
    next.session.append = () => { throw new Error("disco pieno"); };
    return next;
  }), /disco pieno/);
  assert.equal(f.git("status", "--porcelain"), status, "a failed note stops the move before the files leave");
  f.harness.session.setArchived = () => { throw new Error("disco pieno"); };
  const next = await f.run("move"); t.after(() => next?.dispose?.());
  assert.equal(f.git("status", "--porcelain"), "");
  assert.equal(readFileSync(join(next!.config.cwd, "a.txt"), "utf8"), "modificato\n");
  assert.equal(readFileSync(join(next!.config.cwd, "nuovo.txt"), "utf8"), "nuovo\n");
});

test("the question offers move or copy only when there is something to bring", () => {
  const plan = (count: number) => ({ root: "/p", cwd: "/p", dir: "/p-worktrees/x", branch: "talos/x", changes: { head: "h", records: "", stages: "", nested: [], paths: Array.from({ length: count }, (_, i) => ({ path: String(i), signature: "", committed: true, indexed: true })) } });
  assert.deepEqual(moveChoices(plan(2)).options.map(option => option.value), ["move", "copy", undefined]);
  assert.deepEqual(moveChoices(plan(0)).options.map(option => option.value), ["move", undefined]);
  assert.match(moveChoices(plan(2)).hint, /p-worktrees\/x.*talos\/x/);
  assert.equal(commandTarget("move"), "main"); assert.equal(liveCommandAllowed("/move x"), false);
});

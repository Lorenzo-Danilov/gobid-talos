import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { createHookWorktree, removeHookWorktree } from "../src/gobidgroup/worktree-hooks.js";
import { runGit } from "../src/gobidgroup/worktree.js";
import { runPluginHook } from "../src/plugins/hooks.js";

async function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-wt-hooks-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const args of [["init"], ["config", "user.email", "test@example.test"], ["config", "user.name", "Test"], ["config", "commit.gpgsign", "false"]]) assert.equal((await runGit(root, args)).code, 0);
  writeFileSync(join(root, "base.txt"), "base");
  await runGit(root, ["add", "."]); assert.equal((await runGit(root, ["commit", "-m", "base"])).code, 0);
  const host = new ExtensionHost(new ToolRegistry(), root);
  return { root, host, signal: new AbortController().signal, base: "HEAD", branch: "worker/test", dir: join(root, "worker"), confirm: async () => true };
}

test("worktree lifecycle owns new Git worktrees and preserves dirty or failed removals", async t => {
  const opts = await fixture(t), events: string[] = [];
  opts.host.publicApi().on("lifecycle", event => { events.push(event.event); });
  const created = await createHookWorktree(opts); assert.equal(created.code, 0, created.stderr);
  writeFileSync(join(created.dir, "uncommitted"), "keep");
  assert.equal((await removeHookWorktree(opts.root, created.dir, opts.host, opts.signal)).code, 1);
  assert.ok(existsSync(join(created.dir, "uncommitted")));
  rmSync(join(created.dir, "uncommitted"));
  opts.host.publicApi().on("lifecycle", event => event.event === "WorktreeRemove" ? { block: true, reason: "keep for recovery" } : undefined);
  assert.equal((await removeHookWorktree(opts.root, created.dir, opts.host, opts.signal)).code, 1);
  assert.ok(existsSync(created.dir)); assert.deepEqual(events, ["WorktreeCreate", "WorktreeRemove"]);
});

test("hook-created alternative worktrees are validated and require approval before adoption", async t => {
  const opts = await fixture(t), alternative = join(opts.root, "alternative");
  opts.host.publicApi().on("lifecycle", async event => {
    if (event.event !== "WorktreeCreate") return;
    assert.equal((await runGit(opts.root, ["worktree", "add", "-b", opts.branch, alternative, "HEAD"])).code, 0);
    return { worktreePath: alternative };
  });
  let confirmations = 0;
  const created = await createHookWorktree({ ...opts, confirm: async () => { confirmations++; return true; } });
  assert.equal(created.code, 0, created.stderr); assert.equal(created.dir, alternative); assert.equal(confirmations, 1);
  assert.equal((await removeHookWorktree(opts.root, alternative, opts.host, opts.signal)).code, 0);
  assert.equal(existsSync(alternative), false);
  assert.equal((await removeHookWorktree(opts.root, opts.root, opts.host, opts.signal)).code, 1);
  assert.ok(existsSync(join(opts.root, "base.txt")));
});

test("WorktreeCreate command output accepts a plain path and failures block fallback", async t => {
  const opts = await fixture(t);
  const result = await runPluginHook({ event: "WorktreeCreate", matcher: "", command: process.execPath, args: ["-e", "console.log('/tmp/example-worktree')"], timeout: 5 }, {},
    { root: opts.root, data: opts.root, cwd: opts.root, env: process.env, options: {}, signal: opts.signal });
  assert.equal(result?.worktreePath, "/tmp/example-worktree");
  opts.host.publicApi().on("lifecycle", event => event.event === "WorktreeCreate" ? { block: true, reason: "no" } : undefined);
  assert.equal((await createHookWorktree(opts)).code, 1); assert.equal(existsSync(opts.dir), false);
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { CliArgumentError, parseCliArgs } from "../src/core/cli-args.js";
import { readTrustStore } from "../src/core/trust.js";
import { openInWorktree } from "../src/tui/launch-worktree.js";

async function fixture(t: TestContext, repository = true) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "talos-launch-worktree-"))), root = join(base, "app");
  mkdirSync(join(root, ".talos/skills/demo"), { recursive: true });
  writeFileSync(join(root, ".talos/skills/demo/SKILL.md"), "---\nname: demo\ndescription: x\n---\nx\n");
  writeFileSync(join(root, "a.txt"), "base\n");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  if (repository) { git("init", "-q", "-b", "main"); git("config", "user.email", "test@example.com"); git("config", "user.name", "Test"); git("add", "-A"); git("commit", "-qm", "base"); }
  writeFileSync(join(root, "a.txt"), "edited\n");
  const env = { ...process.env, HOME: base, TALOS_CONFIG_DIR: join(base, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_COMPUTER_USE: "0", TALOS_MODELS_DEV: "0", TALOS_CTX_LEARN: "0",
    TALOS_WORKSPACE_ROOTS: "[]", TALOS_EXTRA_ROOTS: "", TALOS_SESSION_DIR: "", TALOS_MEMORY_DIR: "", TALOS_DEFAULT_TRUST: "" } as NodeJS.ProcessEnv;
  const start = async (trusted?: boolean) => {
    const harness = await bootstrap({ cwd: root, env, ...(trusted === undefined ? {} : { trustPrompt: async () => trusted }) });
    t.after(() => harness.dispose?.());
    return harness;
  };
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { base, root, env, git, start };
}

test("a new chat opens in its own copy with the edits, on a new branch, and leaves the project alone", async t => {
  const f = await fixture(t), harness = await openInWorktree(await f.start(true), { name: "Login page", sessionName: "Login" });
  t.after(() => harness.dispose?.());
  assert.equal(harness.config.cwd, join(f.base, "app-worktrees", "login-page"));
  assert.equal(readFileSync(join(harness.config.cwd, "a.txt"), "utf8"), "edited\n"); assert.equal(readFileSync(join(f.root, "a.txt"), "utf8"), "edited\n");
  assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: harness.config.cwd, encoding: "utf8" }).trim(), "talos/login-page");
  assert.equal(f.git("branch", "--show-current").trim(), "main");
  assert.equal(harness.projectTrusted, true); assert.equal(harness.session.name, "Login");
});

test("the copy of a project that is not trusted is not trusted, and nobody is recorded as having refused", async t => {
  const f = await fixture(t), harness = await openInWorktree(await f.start(), { name: "" });
  t.after(() => harness.dispose?.());
  assert.equal(harness.projectTrusted, false);
  assert.deepEqual(readTrustStore(f.env), {});
});

test("an existing chat goes on in the copy and stays available in the project", async t => {
  const f = await fixture(t), source = await f.start(true);
  source.session.append({ role: "user", content: [{ type: "text", text: "remember me" }] });
  const harness = await openInWorktree(source, { name: "copy" });
  t.after(() => harness.dispose?.());
  assert.match(JSON.stringify(harness.session.history()), /remember me/);
  assert.equal(source.session.archived, false);
});

test("outside a git project it stops and says why", async t => {
  const f = await fixture(t, false);
  await assert.rejects(openInWorktree(await f.start(true), { name: "x" }), (error: unknown) => error instanceof CliArgumentError && /git/.test(error.message));
  assert.equal(existsSync(join(f.base, "app-worktrees")), false);
});

test("--worktree takes an optional name and refuses the modes where it has no meaning", () => {
  assert.equal(parseCliArgs(["-w"]).worktree, ""); assert.equal(parseCliArgs(["--worktree", "login", "-p", "hi"]).worktree, "login");
  for (const wrong of [["-w", "--rpc"], ["-w", "--resume"], ["-w", "--acp"]]) assert.throws(() => parseCliArgs(wrong), CliArgumentError);
});

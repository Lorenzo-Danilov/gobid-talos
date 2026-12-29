import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { installTalosUpdate } from "../src/core/self-update.js";
import { runUpdateCommand, type UpdateCommand, type UpdateRunner } from "../src/core/update-process.js";

const update = { currentVersion: "0.1.0", version: "0.2.0", tag: "v0.2.0" };
const official = "https://github.com/VascendTechnologies/vascend-talos.git";
const git = (cwd: string, ...args: string[]): string => execFileSync("git", [
  "-c", "user.name=Talos Update Test", "-c", "user.email=talos-update@example.invalid",
  "-c", "commit.gpgsign=false", ...args,
], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function fixture(t: TestContext, version = "0.2.0") {
  const base = mkdtempSync(join(tmpdir(), "talos update test "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const source = join(base, "remote");
  const root = join(base, "installed checkout");
  mkdirSync(source);
  git(source, "init", "--initial-branch=Production");
  const pkg = (v: string) => JSON.stringify({ name: "gobidgroup-talos", version: v });
  writeFileSync(join(source, "package.json"), pkg("0.1.0"));
  git(source, "add", "package.json");
  git(source, "commit", "-m", "initial");
  git(base, "clone", "--quiet", source, root);
  writeFileSync(join(source, "package.json"), pkg(version));
  git(source, "add", "package.json");
  git(source, "commit", "-m", "release");
  git(source, "tag", "v0.2.0");
  const commands: UpdateCommand[] = [];
  const run: UpdateRunner = async command => {
    commands.push(command);
    assert.equal(command.cwd, root, "must operate in the install root, not the active user project");
    if (command.command === "test-bun") return "";
    if (command.args.join(" ") === "remote get-url origin") return official;
    return runUpdateCommand(command);
  };
  return { root, source, run, commands, options: { root, run, env: process.env, bun: "test-bun" } };
}

test("a clean linked checkout updates to the exact release commit and rebuilds in the install directory", async t => {
  const f = fixture(t);
  writeFileSync(join(f.source, "unreleased.txt"), "not in release");
  git(f.source, "add", "unreleased.txt");
  git(f.source, "commit", "-m", "unreleased");
  assert.deepEqual(await installTalosUpdate(update, f.options), { ok: true });
  assert.equal(git(f.root, "rev-parse", "HEAD"), git(f.source, "rev-parse", "v0.2.0"));
  assert.equal(JSON.parse(readFileSync(join(f.root, "package.json"), "utf8")).version, "0.2.0");
  assert.deepEqual(f.commands.filter(c => c.command === "test-bun").map(c => c.args), [
    ["install", "--frozen-lockfile"], ["run", "install:cli"],
  ]);
});

test("modified or untracked files block the update before any fetch and remain untouched", async t => {
  for (const file of ["package.json", "user-work.txt"]) {
    const f = fixture(t);
    writeFileSync(join(f.root, file), "local work");
    const head = git(f.root, "rev-parse", "HEAD");
    assert.deepEqual(await installTalosUpdate(update, f.options), { ok: false, reason: "modified", changed: false });
    assert.equal(readFileSync(join(f.root, file), "utf8"), "local work");
    assert.equal(git(f.root, "rev-parse", "HEAD"), head);
    assert.equal(f.commands.some(c => c.args[0] === "fetch"), false);
  }
});

test("local commits are never overwritten or merged when they diverge from the release", async t => {
  const f = fixture(t);
  writeFileSync(join(f.root, "local.txt"), "local commit");
  git(f.root, "add", "local.txt");
  git(f.root, "commit", "-m", "local work");
  const head = git(f.root, "rev-parse", "HEAD");
  assert.deepEqual(await installTalosUpdate(update, f.options), { ok: false, reason: "diverged", changed: false });
  assert.equal(git(f.root, "rev-parse", "HEAD"), head);
  assert.equal(f.commands.some(c => c.args[0] === "merge" || c.command === "test-bun"), false);
});

test("a tag whose package version disagrees cannot change the installed checkout", async t => {
  const f = fixture(t, "0.1.9");
  const head = git(f.root, "rev-parse", "HEAD");
  assert.deepEqual(await installTalosUpdate(update, f.options), { ok: false, reason: "version", changed: false });
  assert.equal(git(f.root, "rev-parse", "HEAD"), head);
});

test("a tag that is not on the Production branch cannot change the installed checkout", async t => {
  const f = fixture(t);
  git(f.source, "tag", "-d", "v0.2.0");
  git(f.source, "checkout", "--quiet", "-b", "feature", "HEAD~1");
  writeFileSync(join(f.source, "package.json"), JSON.stringify({ name: "gobidgroup-talos", version: "0.2.0" }));
  writeFileSync(join(f.source, "feature.txt"), "unreleased");
  git(f.source, "add", ".");
  git(f.source, "commit", "-m", "feature");
  git(f.source, "tag", "v0.2.0");
  git(f.source, "checkout", "--quiet", "Production");
  const head = git(f.root, "rev-parse", "HEAD");
  assert.deepEqual(await installTalosUpdate(update, f.options), { ok: false, reason: "version", changed: false });
  assert.equal(git(f.root, "rev-parse", "HEAD"), head);
  assert.equal(f.commands.some(c => c.args[0] === "merge" && c.args[1] === "--ff-only"), false);
});

test("unsupported installs and origins never execute install commands", async t => {
  const f = fixture(t);
  const unlinked = join(f.root, "no git");
  mkdirSync(unlinked);
  assert.deepEqual(await installTalosUpdate(update, { ...f.options, root: unlinked }), {
    ok: false, reason: "unsupported", changed: false,
  });
  let calls = 0;
  assert.deepEqual(await installTalosUpdate(update, { ...f.options, run: async () => {
    calls++; return "https://github.com/another/project.git";
  } }), { ok: false, reason: "unsupported", changed: false });
  assert.equal(calls, 1);
});

test("invalid tag input is rejected before invoking git or a shell", async () => {
  for (const tag of ["v0.2.0; echo injected", "--upload-pack=evil", "v0.2.0\n", "v0.2.0-beta.1"]) {
    assert.deepEqual(await installTalosUpdate({ ...update, tag }, { env: {}, run: async () => {
      throw new Error("must not execute");
    } }), { ok: false, reason: "version", changed: false });
  }
});

test("failed builds report changed sources and stop the install sequence", async t => {
  const f = fixture(t);
  let attempts = 0;
  const result = await installTalosUpdate(update, { ...f.options, run: async command => {
    if (command.command === "test-bun") { attempts++; throw new Error("install failed"); }
    return f.run(command);
  } });
  assert.deepEqual(result, { ok: false, reason: "build", changed: true });
  assert.equal(attempts, 1);
});

test("command execution preserves literal arguments and enforces timeouts", async () => {
  const command = { command: process.execPath, cwd: process.cwd(), env: process.env };
  const output = await runUpdateCommand({ ...command,
    args: ["-e", "process.stdout.write(process.argv[1])", "path with spaces; $(no-shell)"] });
  assert.equal(output, "path with spaces; $(no-shell)");
  await assert.rejects(runUpdateCommand({ ...command,
    args: ["-e", "setInterval(() => {}, 1000)"], timeoutMs: 50 }));
});

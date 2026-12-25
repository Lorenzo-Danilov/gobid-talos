import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { planWorktreeMove, prepareWorktreeMove } from "../src/gobidgroup/worktree-move.js";
import { readWorkingChanges } from "../src/gobidgroup/working-changes.js";

const signal = new AbortController().signal;

function fixture(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "talos-move-test-"))), root = join(base, "progetto");
  assert.ok(root.startsWith(realpathSync.native(tmpdir())));
  t.after(() => { execFileSync("chmod", ["-R", "u+rwX", base]); rmSync(base, { recursive: true, force: true }); });
  mkdirSync(root);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const put = (path: string, data: string | Buffer, mode?: number) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
    if (mode !== undefined) chmodSync(join(root, path), mode);
  };
  git("init", "-q", "-b", "develop");
  git("config", "user.email", "prova@example.com"); git("config", "user.name", "Prova");
  put(".gitignore", "ignorato\n"); put("a.txt", "uno\ndue\n"); put("b.txt", "vecchio nome\ncon righe\n"); put("via.txt", "da togliere\n");
  put("privato.txt", "base\n"); put("binario.bin", Buffer.from([0, 1, 2, 255])); put("sub/c.txt", "c\n"); put("scambio", "file\n"); put("albero/x.txt", "x\n");
  git("add", "-A"); git("commit", "-q", "-m", "base");
  return { base, root, git, put, host: new ExtensionHost(new ToolRegistry(), root) };
}

function dirty({ root, git, put }: ReturnType<typeof fixture>): void {
  put("a.txt", "uno\ndue\nin staging\n"); git("add", "a.txt"); put("a.txt", "uno\ndue\nin staging\ne dopo\n");
  git("mv", "b.txt", "nuovo nome.txt"); unlinkSync(join(root, "via.txt"));
  put("binario.bin", Buffer.from([0, 200, 201, 0, 255, 10, 13]));
  put("nuovi/è strano\n.bin", Buffer.from([0xff, 0xfe, 0, 7])); put("esegui.sh", "#!/bin/sh\n", 0o755);
  put("privato.txt", "segreto\n", 0o600); put("riservata/chiave", "k\n", 0o600); chmodSync(join(root, "riservata"), 0o700);
  symlinkSync("a.txt", join(root, "collegamento")); put("ignorato", "resta\n");
  unlinkSync(join(root, "scambio")); put("scambio/dentro.txt", "ora cartella\n");
  unlinkSync(join(root, "albero/x.txt")); rmSync(join(root, "albero"), { recursive: true }); put("albero", "ora file\n");
  put("aggiunto.txt", "poi"); git("add", "-N", "aggiunto.txt");
}

const branches = (git: (...args: string[]) => string) => git("branch", "--format=%(refname:short)").trim().split("\n");
const sourceClean = (git: (...args: string[]) => string) => assert.equal(git("status", "--porcelain", "-uall"), "");

test("moving keeps staged, unstaged, new, binary, renamed and deleted files and cleans the source", async t => {
  const f = fixture(t); dirty(f);
  const before = await readWorkingChanges(f.root), staged = f.git("diff", "--cached", "--binary"), unstaged = f.git("diff", "--binary");
  const plan = await planWorktreeMove(join(f.root, "sub"), "Prova Uno", signal);
  assert.equal(plan.dir, join(f.base, "progetto-worktrees", "prova-uno"));
  const move = await prepareWorktreeMove(plan, { host: f.host, confirm: async () => true, signal });
  assert.deepEqual(await readWorkingChanges(f.root), before, "the source is untouched until the copy is verified");
  await move.clearSource();
  assert.equal(move.cwd, join(plan.dir, "sub"));
  const there = (...args: string[]) => execFileSync("git", args, { cwd: move.dir, encoding: "utf8" });
  assert.equal(there("diff", "--cached", "--binary"), staged);
  assert.equal(there("diff", "--binary"), unstaged);
  assert.match(there("status", "--short"), /^R {2}b\.txt -> "?nuovo nome\.txt/m);
  assert.deepEqual(readFileSync(join(move.dir, "nuovi/è strano\n.bin")), Buffer.from([0xff, 0xfe, 0, 7]));
  assert.equal(statSync(join(move.dir, "privato.txt")).mode & 0o777, 0o600);
  assert.equal(statSync(join(move.dir, "riservata")).mode & 0o777, 0o700);
  assert.equal(statSync(join(move.dir, "esegui.sh")).mode & 0o777, 0o755);
  assert.equal(readlinkSync(join(move.dir, "collegamento")), "a.txt");
  assert.equal(readFileSync(join(move.dir, "scambio/dentro.txt"), "utf8"), "ora cartella\n");
  assert.equal(readFileSync(join(move.dir, "albero"), "utf8"), "ora file\n");
  sourceClean(f.git);
  assert.equal(readFileSync(join(f.root, "scambio"), "utf8"), "file\n");
  assert.equal(readFileSync(join(f.root, "albero/x.txt"), "utf8"), "x\n");
  assert.equal(readFileSync(join(f.root, "ignorato"), "utf8"), "resta\n");
  assert.equal(statSync(join(f.root, "privato.txt")).mode & 0o777, 0o600, "a private file does not become readable");
  assert.deepEqual(readdirSync(f.root).filter(name => name.startsWith(".talos-move")), []);
  assert.deepEqual(["nuovi", "riservata", "collegamento"].filter(name => existsSync(join(f.root, name))), []);
});

test("copying leaves the source as it was", async t => {
  const f = fixture(t); dirty(f);
  const before = await readWorkingChanges(f.root);
  const move = await prepareWorktreeMove(await planWorktreeMove(f.root, "copia", signal), { host: f.host, confirm: async () => true, signal });
  assert.deepEqual(await readWorkingChanges(f.root), before);
  assert.deepEqual((await readWorkingChanges(move.dir)).paths, before.paths);
  assert.equal((await planWorktreeMove(f.root, "copia", signal)).branch, "talos/copia-2");
});

test("a copy that does not match is thrown away and the source stays as it was", async t => {
  const f = fixture(t); dirty(f);
  const hook = join(f.root, ".git/hooks/post-checkout");
  mkdirSync(dirname(hook), { recursive: true }); writeFileSync(hook, "#!/bin/sh\necho sporco >> sub/c.txt\n"); chmodSync(hook, 0o755);
  const before = await readWorkingChanges(f.root), plan = await planWorktreeMove(f.root, "guasta", signal);
  await assert.rejects(prepareWorktreeMove(plan, { host: f.host, confirm: async () => true, signal }), /non è uguale/);
  assert.deepEqual(await readWorkingChanges(f.root), before);
  assert.equal(existsSync(dirname(plan.dir)), false);
  assert.deepEqual(branches(f.git), ["develop"]);
});

test("an error halfway through cleaning puts every file back", async t => {
  const f = fixture(t); dirty(f);
  const before = await readWorkingChanges(f.root);
  const move = await prepareWorktreeMove(await planWorktreeMove(f.root, "a-meta", signal), { host: f.host, confirm: async () => true, signal });
  writeFileSync(join(f.root, ".git/index.lock"), "");
  await assert.rejects(move.clearSource(), /index\.lock/);
  unlinkSync(join(f.root, ".git/index.lock"));
  assert.deepEqual(await readWorkingChanges(f.root), before);
  const filter = join(f.base, "filtro.sh"); writeFileSync(filter, "#!/bin/sh\nexit 1\n"); chmodSync(filter, 0o755);
  f.git("config", "filter.rotto.smudge", filter); f.git("config", "filter.rotto.required", "true");
  writeFileSync(join(f.root, ".git/info/attributes"), "via.txt filter=rotto\n");
  await assert.rejects(move.clearSource(), /checkout-index/);
  rmSync(join(f.root, ".git/info/attributes"));
  assert.deepEqual(await readWorkingChanges(f.root), before, "even after git had started writing");
  assert.ok(lstatSync(join(f.root, "scambio")).isDirectory() && lstatSync(join(f.root, "albero")).isFile());
  assert.deepEqual(readdirSync(f.root).filter(name => name.startsWith(".talos-move")), []);
  await move.discard();
  assert.equal(existsSync(move.dir), false); assert.deepEqual(branches(f.git), ["develop"]);
});

test("files changed after the copy are never removed", async t => {
  const f = fixture(t); dirty(f);
  const move = await prepareWorktreeMove(await planWorktreeMove(f.root, "corsa", signal), { host: f.host, confirm: async () => true, signal });
  f.put("a.txt", "scritto da un altro programma\n");
  await assert.rejects(move.clearSource(), /cambiati/);
  assert.equal(readFileSync(join(f.root, "a.txt"), "utf8"), "scritto da un altro programma\n");
  assert.ok(existsSync(join(f.root, "nuovi")));
});

test("an ignored file standing where a committed one was is never deleted", async t => {
  for (const ignoredParent of [false, true]) {
    const f = fixture(t);
    if (ignoredParent) { rmSync(join(f.root, "albero"), { recursive: true }); f.put(".gitignore", "ignorato\nalbero\n"); f.put("albero", "prezioso\n"); }
    else { unlinkSync(join(f.root, "scambio")); f.put("scambio/ignorato", "prezioso\n"); f.put("scambio/nuovo", "n\n"); }
    const before = await readWorkingChanges(f.root), precious = join(f.root, ignoredParent ? "albero" : "scambio/ignorato");
    const move = await prepareWorktreeMove(await planWorktreeMove(f.root, "ignorati", signal), { host: f.host, confirm: async () => true, signal });
    await assert.rejects(move.clearSource(), /ignorato da git/);
    assert.equal(readFileSync(precious, "utf8"), "prezioso\n");
    assert.deepEqual(await readWorkingChanges(f.root), before);
  }
});

test("a chat can move from a linked worktree without touching the main one", async t => {
  const f = fixture(t), linked = join(f.base, "secondo");
  f.put("a.txt", "lavoro nel principale\n"); const mainStatus = f.git("status", "--porcelain");
  f.git("worktree", "add", "-q", "-b", "secondo", linked);
  const there = (...args: string[]) => execFileSync("git", args, { cwd: linked, encoding: "utf8" });
  writeFileSync(join(linked, "a.txt"), "in staging\n"); there("add", "a.txt"); writeFileSync(join(linked, "nuovo"), "n\n");
  const status = there("status", "--porcelain");
  const move = await prepareWorktreeMove(await planWorktreeMove(linked, "terzo", signal), { host: f.host, confirm: async () => true, signal });
  await move.clearSource();
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: move.dir, encoding: "utf8" }), status);
  assert.equal(there("status", "--porcelain"), ""); assert.equal(f.git("status", "--porcelain"), mainStatus);
});

test("unfinished merges, missing commits and folders outside git are refused before touching anything", async t => {
  const f = fixture(t);
  f.git("switch", "-q", "-c", "altro"); f.put("a.txt", "altro\n"); f.git("commit", "-qam", "altro");
  f.git("switch", "-q", "develop"); f.put("a.txt", "qui\n"); f.git("commit", "-qam", "qui");
  assert.throws(() => f.git("merge", "altro"));
  await assert.rejects(planWorktreeMove(f.root, "x", signal), /a metà/);
  const plain = join(f.base, "vuota"); mkdirSync(plain);
  await assert.rejects(planWorktreeMove(plain, "x", signal), /non è un progetto git/);
  execFileSync("git", ["init", "-q"], { cwd: plain });
  await assert.rejects(planWorktreeMove(plain, "x", signal), /almeno un commit/);
  assert.equal(existsSync(join(f.base, "progetto-worktrees")), false);
});

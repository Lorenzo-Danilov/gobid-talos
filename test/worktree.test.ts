import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runGit, isGitRepo, repoRoot, currentBranch, resolveBaseBranch,
  sanitizeRef, vassalBranchName, addWorktree, commitAll, mergeBack,
  removeWorktree, deleteBranch, worktreeMode, verifyBaseBranch,
} from "../src/gobidgroup/worktree.js";
import { finalizeVassalWorktree } from "../src/gobidgroup/kingdom.js";

test("worktreeMode: default OFF, si accende via env", () => {
  assert.equal(worktreeMode({} as NodeJS.ProcessEnv), false);
  assert.equal(worktreeMode({ TALOS_KINGDOM_WORKTREE: "1" } as NodeJS.ProcessEnv), true);
  assert.equal(worktreeMode({ TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv), false);
});

test("sanitizeRef + vassalBranchName: ref git sicuri", () => {
  assert.equal(sanitizeRef("Fix Stretch Layout!"), "fix-stretch-layout");
  assert.match(vassalBranchName("kw-abc", "scroll spy"), /^talos\/kw-abc\/scroll-spy$/);
});

async function initRepo(): Promise<string> {
  const repo = mkdtempSync(join(tmpdir(), "talos-repo-"));
  await runGit(repo, ["init"]);
  await runGit(repo, ["config", "user.email", "t@t.dev"]);
  await runGit(repo, ["config", "user.name", "Test"]);
  await runGit(repo, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(repo, "base.txt"), "base\n");
  await runGit(repo, ["add", "-A"]);
  await runGit(repo, ["commit", "-m", "init"]);
  return repo;
}

test("worktree: ciclo isolato completo — add, commit nel worktree, merge nel base", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  assert.equal(await isGitRepo(repo), true);
  const base = await currentBranch(repo);
  assert.ok(base, "il repo deve avere un ramo");

  assert.equal(await resolveBaseBranch(repo, {} as NodeJS.ProcessEnv, "feature-x"), "feature-x");
  assert.equal(await resolveBaseBranch(repo, { TALOS_KINGDOM_BASE_BRANCH: "env-b" } as NodeJS.ProcessEnv), "env-b");
  assert.equal(await resolveBaseBranch(repo, {} as NodeJS.ProcessEnv), base);

  const root = await repoRoot(repo);
  assert.ok(root);

  const branch = vassalBranchName("kw-test", "castello-a");
  const dir = join(tmpdir(), `talos-wt-test-${sanitizeRef(base!)}-a`);
  rmSync(dir, { recursive: true, force: true });

  const add = await addWorktree(root!, dir, branch, base!);
  assert.equal(add.code, 0, `worktree add fallito: ${add.stderr}`);
  assert.equal(existsSync(join(dir, "base.txt")), true, "il worktree parte dal base");

  writeFileSync(join(dir, "vassallo.txt"), "lavoro del vassallo\n");
  const cm = await commitAll(dir, "lavoro vassallo");
  assert.equal(cm.committed, true, cm.note);

  assert.equal(existsSync(join(repo, "vassallo.txt")), false);

  const checked = await verifyBaseBranch(root!, base!);
  assert.equal(checked.ok, true, checked.note);
  const mg = await mergeBack(root!, base!, branch, "merge castello-a");
  assert.equal(mg.ok, true, mg.note);
  assert.equal(mg.integrated, true);
  assert.equal(existsSync(join(repo, "vassallo.txt")), true, "dopo il merge il file e' nel base");

  const removed = await removeWorktree(root!, dir);
  assert.equal(removed.code, 0, removed.stderr || removed.stdout);
  const deleted = await deleteBranch(root!, branch);
  assert.equal(deleted.code, 0, deleted.stderr || deleted.stdout);
  assert.equal(existsSync(dir), false, "il worktree e' rimosso");

  rmSync(repo, { recursive: true, force: true });
});

test("worktree: commitAll senza modifiche non crea commit", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const cm = await commitAll(repo, "niente");
  assert.equal(cm.ok, true);
  assert.equal(cm.committed, false);
  assert.equal(cm.clean, true);
  rmSync(repo, { recursive: true, force: true });
});

function worktreeFixture(): { holder: string; dir: string } {
  const holder = mkdtempSync(join(tmpdir(), "talos-wt-case-"));
  return { holder, dir: join(holder, "worktree") };
}

async function forceCleanup(repo: string, dir: string, branch: string, holder: string): Promise<void> {
  await runGit(repo, ["worktree", "remove", "--force", dir]);
  await runGit(repo, ["branch", "-D", branch]);
  rmSync(holder, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
}

test("addWorktree non distrugge un worktree o ramo preesistente", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const base = await currentBranch(repo);
  assert.ok(base);
  const branch = vassalBranchName("kw-safe-add", "castle");
  const { holder, dir } = worktreeFixture();

  try {
    const first = await addWorktree(repo, dir, branch, base!);
    assert.equal(first.code, 0, first.stderr);
    writeFileSync(join(dir, "non-perdere.txt"), "contenuto non committato\n");

    const second = await addWorktree(repo, dir, branch, base!);
    assert.notEqual(second.code, 0, "il secondo setup deve fermarsi senza reset");
    assert.equal(existsSync(join(dir, "non-perdere.txt")), true);
    const status = await runGit(dir, ["status", "--porcelain"]);
    assert.match(status.stdout, /non-perdere\.txt/);
  } finally {
    await forceCleanup(repo, dir, branch, holder);
  }
});

test("mergeBack rifiuta un base diverso dal branch checkout", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const original = await currentBranch(repo);
  assert.ok(original);
  const base = "integration-target";
  assert.equal((await runGit(repo, ["branch", base])).code, 0);
  const branch = vassalBranchName("kw-base", "castle");
  const { holder, dir } = worktreeFixture();

  try {
    assert.equal((await addWorktree(repo, dir, branch, base)).code, 0);
    writeFileSync(join(dir, "solo-integration.txt"), "isolato\n");
    const committed = await commitAll(dir, "lavoro isolato");
    assert.equal(committed.ok, true, committed.note);

    const blocked = await mergeBack(repo, base, branch, "merge nel target");
    assert.equal(blocked.ok, false);
    assert.match(blocked.note, /ramo base atteso/);
    assert.equal(await currentBranch(repo), original);
    assert.notEqual((await runGit(repo, ["cat-file", "-e", `${original}:solo-integration.txt`])).code, 0);

    assert.equal((await runGit(repo, ["switch", base])).code, 0);
    const merged = await mergeBack(repo, base, branch, "merge nel target");
    assert.equal(merged.ok, true, merged.note);
    assert.equal(merged.integrated, true);
    assert.equal(existsSync(join(repo, "solo-integration.txt")), true);

    assert.equal((await removeWorktree(repo, dir)).code, 0);
    assert.equal((await deleteBranch(repo, branch)).code, 0);
  } finally {
    await forceCleanup(repo, dir, branch, holder);
  }
});

test("finalizzazione conserva worktree e ramo quando il commit fallisce", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const base = await currentBranch(repo);
  assert.ok(base);
  const branch = vassalBranchName("kw-commit-fail", "castle");
  const { holder, dir } = worktreeFixture();

  try {
    assert.equal((await addWorktree(repo, dir, branch, base!)).code, 0);
    writeFileSync(join(dir, "parziale.txt"), "da recuperare\n");

    const hooks = join(repo, ".git", "hooks");
    const hook = join(hooks, "pre-commit");
    writeFileSync(hook, "#!/bin/sh\necho commit bloccato >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    assert.equal((await runGit(repo, ["config", "core.hooksPath", hooks.replace(/\\/g, "/")])).code, 0);

    const result = await finalizeVassalWorktree({
      root: repo,
      base: base!,
      branch,
      dir,
      report: { slug: "castle", ok: true, summary: "parziale", rooms: 1 },
    });

    assert.equal(result.ok, false);
    assert.equal(result.recovery?.reason, "commit-failed");
    assert.equal(result.recovery?.commitRequired, true);
    assert.equal(result.recovery?.mergeRequired, true);
    assert.equal(existsSync(dir), true, "il worktree deve restare disponibile");
    assert.equal(existsSync(join(dir, "parziale.txt")), true);
    assert.equal((await runGit(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).code, 0);
    assert.match((await runGit(dir, ["status", "--porcelain"])).stdout, /parziale\.txt/);
    assert.notEqual((await runGit(repo, ["cat-file", "-e", `${base}:parziale.txt`])).code, 0, "nessun merge deve partire");
  } finally {
    await forceCleanup(repo, dir, branch, holder);
  }
});

test("finalizzazione conserva e committa il lavoro parziale di un vassallo fallito", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const base = await currentBranch(repo);
  assert.ok(base);
  const branch = vassalBranchName("kw-vassal-fail", "castle");
  const { holder, dir } = worktreeFixture();

  try {
    assert.equal((await addWorktree(repo, dir, branch, base!)).code, 0);
    writeFileSync(join(dir, "parziale-vassallo.txt"), "lavoro utile\n");

    const result = await finalizeVassalWorktree({
      root: repo,
      base: base!,
      branch,
      dir,
      report: { slug: "castle", ok: false, summary: "", rooms: 0, error: "provider interrotto" },
    });

    assert.equal(result.ok, false);
    assert.equal(result.recovery?.reason, "vassal-failed");
    assert.equal(result.recovery?.commitRequired, false);
    assert.equal(result.recovery?.mergeRequired, true);
    assert.equal(existsSync(dir), true);
    const saved = await runGit(repo, ["show", `${branch}:parziale-vassallo.txt`]);
    assert.equal(saved.code, 0, saved.stderr);
    assert.match(saved.stdout, /lavoro utile/);
    assert.notEqual((await runGit(repo, ["cat-file", "-e", `${base}:parziale-vassallo.txt`])).code, 0);
  } finally {
    await forceCleanup(repo, dir, branch, holder);
  }
});

test("finalizzazione felice pulisce solo dopo merge verificato", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const base = await currentBranch(repo);
  assert.ok(base);
  const branch = vassalBranchName("kw-success", "castle");
  const { holder, dir } = worktreeFixture();

  try {
    assert.equal((await addWorktree(repo, dir, branch, base!)).code, 0);
    writeFileSync(join(dir, "consegnato.txt"), "completo\n");

    const result = await finalizeVassalWorktree({
      root: repo,
      base: base!,
      branch,
      dir,
      report: { slug: "castle", ok: true, summary: "fatto", rooms: 1 },
    });

    assert.equal(result.ok, true, result.error);
    assert.equal(result.merge?.ok, true, result.merge?.note);
    assert.equal(result.merge?.integrated, true);
    assert.equal(result.recovery, undefined);
    assert.equal(existsSync(join(repo, "consegnato.txt")), true);
    assert.equal(existsSync(dir), false, "cleanup dopo il merge");
    assert.notEqual((await runGit(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).code, 0);
  } finally {
    await forceCleanup(repo, dir, branch, holder);
  }
});

test("finalizzazione abortisce un conflitto e conserva worktree e ramo", { timeout: 20_000 }, async () => {
  const repo = await initRepo();
  const base = await currentBranch(repo);
  assert.ok(base);
  const branch = vassalBranchName("kw-conflict", "castle");
  const { holder, dir } = worktreeFixture();

  try {
    assert.equal((await addWorktree(repo, dir, branch, base!)).code, 0);

    writeFileSync(join(repo, "base.txt"), "versione base\n");
    await runGit(repo, ["add", "-A"]);
    assert.equal((await runGit(repo, ["commit", "-m", "cambio base"])).code, 0);
    writeFileSync(join(dir, "base.txt"), "versione vassallo\n");

    const result = await finalizeVassalWorktree({
      root: repo,
      base: base!,
      branch,
      dir,
      report: { slug: "castle", ok: true, summary: "fatto", rooms: 1 },
    });

    assert.equal(result.ok, false);
    assert.equal(result.recovery?.reason, "merge-failed");
    assert.equal(result.merge?.conflict, true);
    assert.equal(existsSync(dir), true);
    assert.equal(readFileSync(join(dir, "base.txt"), "utf8").replace(/\r\n/g, "\n"), "versione vassallo\n");
    assert.equal(readFileSync(join(repo, "base.txt"), "utf8").replace(/\r\n/g, "\n"), "versione base\n");
    assert.equal((await runGit(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).code, 0);
    assert.notEqual((await runGit(repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).code, 0, "merge parziale abortito");
  } finally {
    await forceCleanup(repo, dir, branch, holder);
  }
});

test("worktree integration snapshots changed parent files before the merge for rewind", { timeout: 20000 }, async () => {
  const { RewindStore } = await import("../src/core/rewind.js");
  const repo = await initRepo(), base = (await currentBranch(repo))!, branch = vassalBranchName("rewind-integration", "editor"), dir = join(tmpdir(), "talos-wt-rewind-" + Date.now());
  const sessionDir = mkdtempSync(join(tmpdir(), "rewind-session-")), store = new RewindStore(repo, sessionDir, "parent"); store.begin(null, "Merge worker");
  try {
    assert.equal((await addWorktree(repo, dir, branch, base)).code, 0); writeFileSync(join(dir, "base.txt"), "worker\n");
    const result = await finalizeVassalWorktree({ root: repo, base, branch, dir, report: { slug: "editor", ok: true, summary: "done", rooms: 1 }, rewindParents: [store.reference()] });
    assert.equal(result.merge?.ok, true); assert.equal(readFileSync(join(repo, "base.txt"), "utf8"), "worker\n");
    store.restore(store.reference().checkpointId); assert.equal(readFileSync(join(repo, "base.txt"), "utf8"), "base\n");
  } finally { await runGit(repo, ["worktree", "remove", "--force", dir]); rmSync(repo, { recursive: true, force: true }); }
});

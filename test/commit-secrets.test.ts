import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitStagingCommand, stagedSecretFiles, commitSecretNote, secretPaths, commitSecretCheckEnabled } from "../src/tools/commit-secrets.js";

const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), "commit-secrets-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(join(dir, "a.txt"), "uno\n"); git("add", "."); git("commit", "-qm", "init");
  return { dir, git };
};

test("riconosce git add e git commit nel comando", () => {
  assert.equal(gitStagingCommand("git add ."), "add");
  assert.equal(gitStagingCommand("git add -A && git commit -m x"), "commit");
  assert.equal(gitStagingCommand("git -C repo commit -am x"), "commit");
  assert.equal(gitStagingCommand("git status && git diff"), undefined);
  assert.equal(commitSecretCheckEnabled({ TALOS_COMMIT_SECRET_CHECK: "0" }), false);
});

test("segnala i file di segreti in stage e nell'ultimo commit, ignora i template", async () => {
  const { dir, git } = repo();
  writeFileSync(join(dir, ".env"), "TOKEN=x\n");
  writeFileSync(join(dir, ".env.example"), "TOKEN=\n");
  writeFileSync(join(dir, "server.key"), "k\n");
  writeFileSync(join(dir, "b.txt"), "due\n");
  git("add", ".");
  assert.deepEqual((await stagedSecretFiles(dir, "add")).sort(), [".env", "server.key"]);
  git("commit", "-qm", "oops");
  assert.deepEqual((await stagedSecretFiles(dir, "commit")).sort(), [".env", "server.key"]);
  assert.match(commitSecretNote("commit", [".env"]), /Non fare push/);
  assert.match(commitSecretNote("add", [".env"]), /git restore --staged/);
  assert.equal(commitSecretNote("add", []), "");
  assert.deepEqual(secretPaths(["src/a.ts", "config/.env.local", "id_ed25519"]), ["config/.env.local", "id_ed25519"]);
});

test("un commit senza segreti non produce note", async () => {
  const { dir, git } = repo();
  writeFileSync(join(dir, "c.txt"), "tre\n"); git("add", "."); git("commit", "-qm", "ok");
  assert.deepEqual(await stagedSecretFiles(dir, "commit"), []);
});

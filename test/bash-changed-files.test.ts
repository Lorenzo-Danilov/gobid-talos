import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snapshotChangedFiles, diffChangedFiles, changedFilesNote, changedFilesEnabled } from "../src/tools/changed-files.js";

const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), "changed-files-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(join(dir, "a.txt"), "uno\n"); writeFileSync(join(dir, "b.txt"), "due\n");
  git("add", "."); git("commit", "-qm", "init");
  return dir;
};

test("elenca i file cambiati, creati e tornati puliti fra due fotografie", async () => {
  const dir = repo();
  writeFileSync(join(dir, "b.txt"), "modificato prima\n");
  const before = await snapshotChangedFiles(dir);
  assert.ok(before);
  writeFileSync(join(dir, "a.txt"), "cambiato\n");
  writeFileSync(join(dir, "nuovo.txt"), "x\n");
  writeFileSync(join(dir, "b.txt"), "due\n");
  const after = await snapshotChangedFiles(dir);
  assert.deepEqual(diffChangedFiles(before!, after!), ["a.txt", "b.txt", "nuovo.txt"]);
  assert.match(changedFilesNote(["a.txt"]), /file cambiati.*a\.txt/);
  assert.equal(changedFilesNote([]), "");
});

test("un comando che non tocca file non produce note; fuori da git nessuna fotografia", async () => {
  const dir = repo();
  const before = await snapshotChangedFiles(dir);
  const after = await snapshotChangedFiles(dir);
  assert.deepEqual(diffChangedFiles(before!, after!), []);
  assert.equal(await snapshotChangedFiles(mkdtempSync(join(tmpdir(), "no-git-"))), undefined);
  assert.equal(changedFilesEnabled({ TALOS_BASH_CHANGED_FILES: "0" }), false);
  assert.equal(changedFilesEnabled({}), true);
});

test("oltre 20 file la nota li riassume", () => {
  const many = Array.from({ length: 25 }, (_, i) => `f${i}.txt`);
  assert.match(changedFilesNote(many), /e altri 5\]$/);
});

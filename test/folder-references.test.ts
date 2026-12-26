import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { environmentBlock } from "../src/core/environment-block.js";
import { folderReferences, saveFolderReference } from "../src/core/folder-references.js";

test("a named folder reaches the model only while it is open in its own project", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "folder-references-"))), project = join(root, "project"), other = join(root, "other"), docs = join(root, "docs");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of [project, other, docs]) mkdirSync(folder);
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: join(root, "config") };
  saveFolderReference(project, env, docs, { name: "manual", description: "how the site\nworks" });
  const references = folderReferences(project, env, [docs]);
  assert.deepEqual(references, [{ path: docs, name: "manual", description: "how the site works" }]);
  const block = environmentBlock({ cwd: project, roots: [docs], references, localShell: "sh" });
  assert.ok(block.includes(`  - manual: ${docs} (how the site works)`));
  assert.doesNotMatch(environmentBlock({ cwd: project, roots: [docs], references: [], localShell: "sh" }), /Reference folders/);
  assert.deepEqual(folderReferences(project, env, []), []);
  assert.deepEqual(folderReferences(other, env, [docs]), []);
  assert.deepEqual(folderReferences(project, { ...env, TALOS_NO_GLOBAL_CONFIG: "1" }, [docs]), []);
  saveFolderReference(project, env, docs, undefined);
  assert.deepEqual(folderReferences(project, env, [docs]), []);
});

test("names that could pass for instructions and damaged files are ignored", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "folder-references-"))), env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: root };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["", "a: b", "# title", "x".repeat(41)]) assert.throws(() => saveFolderReference(root, env, root, { name, description: "" }), /non validi/, name);
  assert.throws(() => saveFolderReference(root, env, root, { name: "ok", description: "x".repeat(301) }), /non validi/);
  writeFileSync(join(root, "folder-references.json"), "{");
  assert.deepEqual(folderReferences(root, env, [root]), []);
});

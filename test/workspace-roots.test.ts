import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveWorkspaceRoots,
  WorkspaceRootError,
  workspaceSystemBlock,
} from "../src/core/workspace-roots.js";

test("workspace roots: unisce env e --add-dir, risolve rispetto alla cwd e deduplica", (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-roots-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "app");
  const api = join(root, "api");
  const shared = join(root, "shared");
  mkdirSync(app);
  mkdirSync(api);
  mkdirSync(shared);

  const roots = resolveWorkspaceRoots({
    cwd: app,
    explicit: ["../shared", api, app],
    env: { TALOS_WORKSPACE_ROOTS: JSON.stringify([api]) },
  });

  assert.deepEqual(roots, [realpathSync.native(api), realpathSync.native(shared)]);
  assert.match(workspaceSystemBlock(app, roots), /stesso progetto/);
  assert.ok(workspaceSystemBlock(app, roots).includes(roots[1]!));
});

test("workspace roots: rifiuta root inesistenti e JSON ambiguo", (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-roots-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(
    () => resolveWorkspaceRoots({ cwd: root, explicit: ["missing"] }),
    WorkspaceRootError,
  );
  assert.throws(
    () => resolveWorkspaceRoots({ cwd: root, env: { TALOS_WORKSPACE_ROOTS: "a;b" } }),
    /JSON non valido/,
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";

test("workspace root changes require consent, emit real additions only and retain confinement after removal", async t => {
  const root = mkdtempSync(join(tmpdir(), "workspace-runtime-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const extra = join(root, "extra"), second = join(root, "second"), cwd = join(root, "project"); mkdirSync(extra); mkdirSync(second); mkdirSync(cwd);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0", TALOS_COMPUTER_USE: "0", TALOS_MODELS_DEV: "0", OPENROUTER_API_KEY: "fixture", TALOS_WORKSPACE_ROOTS: "[]", TALOS_EXTRA_ROOTS: "" };
  const h = await bootstrap({ cwd, env }); t.after(() => h.dispose?.());
  const events: string[] = []; h.host.publicApi().on("lifecycle", e => { if (e.event === "DirectoryAdded") events.push(String(e.data.directory)); });
  const signal = new AbortController().signal;
  await assert.rejects(h.updateWorkspaceRoots([extra], async () => false, signal), /non autorizzate/);
  assert.deepEqual(h.fsRoots, []); assert.deepEqual(events, []);
  await h.updateWorkspaceRoots([extra, extra], async () => true, signal);
  assert.deepEqual(h.fsRoots, [extra]); assert.deepEqual(events, [extra]); assert.match(h.config.system, /Workspace multi-root/);
  await h.updateWorkspaceRoots([extra], async () => assert.fail("unchanged roots must not ask"), signal);
  await h.updateWorkspaceRoots([], async () => true, signal);
  assert.deepEqual(h.fsRoots, []); assert.doesNotMatch(h.config.system, /Workspace multi-root/);
  assert.deepEqual(h.deps(async () => false).fsRoots, []);
  const alias = join(root, "alias"); symlinkSync(extra, alias);
  await assert.rejects(h.updateWorkspaceRoots([alias], async () => { unlinkSync(alias); symlinkSync(second, alias); return true; }, signal), /cambiate/);
  assert.deepEqual(h.fsRoots, []); assert.deepEqual(events, [extra]);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(h.updateWorkspaceRoots([extra], async () => true, cancelled.signal));
});

test("opening a workspace builds isolated resources and preserves the old harness on refusal", async t => {
  const root = mkdtempSync(join(tmpdir(), "workspace-switch-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project"); mkdirSync(project);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0", TALOS_COMPUTER_USE: "0", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_ROOTS: "[]", TALOS_EXTRA_ROOTS: "" };
  const h = await bootstrap({ cwd: root, env }); t.after(() => h.dispose?.()); const signal = new AbortController().signal;
  await assert.rejects(h.openWorkspace(project, async () => false, signal), /non autorizzato/);
  assert.equal(h.config.cwd, root);
  const next = await h.openWorkspace(project, async () => true, signal); t.after(() => next.dispose?.());
  assert.equal(next.config.cwd, project); assert.notEqual(next.session.id, h.session.id);
  assert.notEqual(next.host, h.host); assert.notEqual(next.mcp, h.mcp); assert.notEqual(next.tools, h.tools);
  assert.deepEqual(next.fsRoots, []); assert.equal(h.config.cwd, root);
  assert.equal(await next.openWorkspace(project, async () => assert.fail("same workspace"), signal), next);
});

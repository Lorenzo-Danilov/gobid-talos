import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { runTurn } from "../src/core/agent.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { Session } from "../src/core/session.js";
import { prepareSessionStorage } from "../src/core/session-storage.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import type { Provider } from "../src/core/types.js";

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "talos-storage-"));
  const cwd = join(root, "workspace");
  const home = join(root, "home");
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny",
    TALOS_NO_SKILLS: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0",
  };
  return { root, cwd, env, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test("session storage: stable paths outside the workspace, isolated even for matching repository names", () => {
  const box = sandbox();
  try {
    const first = buildConfig(box);
    const second = buildConfig({ ...box, cwd: join(box.root, "other", "workspace") });
    assert.equal(dirname(dirname(first.sessionDir)), join(box.env.TALOS_CONFIG_DIR!, "projects"));
    assert.notEqual(first.sessionDir, second.sessionDir);
    assert.equal(buildConfig({ ...box, cwd: join(box.cwd, ".") }).sessionDir, first.sessionDir);
    if (process.platform === "win32") {
      assert.equal(buildConfig({ ...box, cwd: box.cwd.toUpperCase() }).sessionDir, first.sessionDir);
    }
    const alias = join(box.root, "alias");
    symlinkSync(box.cwd, alias, process.platform === "win32" ? "junction" : "dir");
    assert.equal(buildConfig({ ...box, cwd: alias }).sessionDir, first.sessionDir);
    assert.deepEqual(readdirSync(box.cwd), []);
    assert.equal(existsSync(first.sessionDir), false, "config inspection must not create storage");
  } finally { box.clean(); }
});

test("session storage: a full turn and archived output leave Git and the workspace clean", async () => {
  const box = sandbox();
  const init = spawnSync("git", ["init", "--quiet", box.cwd], { encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  try {
    const harness = await bootstrap(box);
    try {
      const provider: Provider = {
        id: "storage-test", models: ["model"],
        complete: async () => ({ text: "ok", toolCalls: [], stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 1 } }),
      };
      harness.providers.register(provider);
      harness.setModel("storage-test/model");
      await runTurn(harness.deps(async () => true), "ciao", () => {}, new AbortController().signal);
      const output = ToolOutputStore.open(harness.config.sessionDir, harness.session.id);
      const entry = output.put("call", "read_file", "archived output");
      assert.ok(entry);
      assert.equal(output.text(entry.id), "archived output");
      const log = readFileSync(join(harness.config.sessionDir, `${harness.session.id}.jsonl`), "utf8");
      assert.match(log, /^\{"type":"timing"/m);
      assert.match(log, /^\{"type":"usage"/m);
      assert.ok(!existsSync(join(harness.config.sessionDir, "timing")));
      assert.ok(!existsSync(join(harness.config.sessionDir, "usage")));
      assert.deepEqual(readdirSync(box.cwd), [".git"]);
      const status = spawnSync("git", ["-C", box.cwd, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" });
      assert.equal(status.status, 0, status.stderr);
      assert.equal(status.stdout, "");
    } finally { harness.dispose?.(); }
  } finally { box.clean(); }
});

function legacySession(cwd: string) {
  const dir = join(cwd, ".talos", "sessions");
  const session = Session.create(dir, "s-legacy");
  session.setName("previous chat");
  session.append({ role: "user", content: [{ type: "text", text: "previous request" }] });
  const output = ToolOutputStore.open(dir, session.id).put("read", "read_file", "previous tool output")!;
  return { dir, session, output };
}

test("session storage: --continue imports history and tool outputs once without deleting originals", async () => {
  const box = sandbox();
  try {
    const legacy = legacySession(box.cwd);
    const before = readFileSync(join(legacy.dir, "s-legacy.jsonl"), "utf8");
    const harness = await bootstrap({ ...box, continueLast: true });
    try {
      assert.equal(harness.session.id, legacy.session.id);
      assert.equal(harness.session.name, "previous chat");
      assert.deepEqual(harness.session.history(), legacy.session.history());
      assert.equal(ToolOutputStore.open(harness.config.sessionDir, legacy.session.id).text(legacy.output.id), "previous tool output");
      harness.session.append({ role: "assistant", content: [{ type: "text", text: "new response" }] });
      prepareSessionStorage(harness.config, box.env);
      assert.equal(Session.load(harness.config.sessionDir, legacy.session.id).history().length, 2);
      assert.equal(readFileSync(join(legacy.dir, "s-legacy.jsonl"), "utf8"), before);
    } finally { harness.dispose?.(); }
  } finally { box.clean(); }
});

test("session storage: explicit paths preserve precedence and do not import legacy data", () => {
  const box = sandbox();
  try {
    legacySession(box.cwd);
    writeFileSync(join(box.cwd, "talos.config.json"), JSON.stringify({ sessionDir: ".custom-sessions" }));
    const fromFile = buildConfig(box);
    assert.equal(fromFile.sessionDir, join(box.cwd, ".custom-sessions"));
    prepareSessionStorage(fromFile, box.env);
    assert.equal(existsSync(fromFile.sessionDir), false);
    const env = { ...box.env, TALOS_SESSION_DIR: join(box.root, "explicit") };
    const fromEnv = buildConfig({ ...box, env });
    assert.equal(fromEnv.sessionDir, env.TALOS_SESSION_DIR);
    prepareSessionStorage(fromEnv, env);
    assert.equal(existsSync(fromEnv.sessionDir), false);
    assert.equal(existsSync(defaultSessionDir(box.cwd, box.env)), false);
  } finally { box.clean(); }
});

test("session storage: import merges missing files, preserves new data and skips links and transient locks", () => {
  const box = sandbox();
  try {
    const legacy = legacySession(box.cwd);
    mkdirSync(join(legacy.dir, "index.lock"));
    writeFileSync(join(legacy.dir, "stale.tmp"), "temporary");
    const outside = join(box.root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "private.json"), "not a session");
    symlinkSync(outside, join(legacy.dir, "linked"), process.platform === "win32" ? "junction" : "dir");
    const config = buildConfig(box);
    mkdirSync(config.sessionDir, { recursive: true });
    writeFileSync(join(config.sessionDir, "s-legacy.jsonl"), "existing new data");
    prepareSessionStorage(config, box.env);
    assert.equal(readFileSync(join(config.sessionDir, "s-legacy.jsonl"), "utf8"), "existing new data");
    assert.equal(ToolOutputStore.open(config.sessionDir, legacy.session.id).text(legacy.output.id), "previous tool output");
    for (const name of ["linked", "index.lock", "stale.tmp"]) assert.equal(existsSync(join(config.sessionDir, name)), false);
  } finally { box.clean(); }
});

test("session storage: home fallback and config directory override are respected", () => {
  const box = sandbox();
  try {
    const env = { HOME: box.env.HOME, USERPROFILE: box.env.USERPROFILE, TALOS_NO_GLOBAL_CONFIG: "1" };
    assert.equal(buildConfig({ ...box, env }).sessionDir, buildConfig(box).sessionDir);
    const custom = buildConfig({ ...box, env: { ...env, TALOS_CONFIG_DIR: join(box.root, "custom") } });
    assert.equal(dirname(dirname(custom.sessionDir)), resolve(box.root, "custom", "projects"));
  } finally { box.clean(); }
});

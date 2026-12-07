import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteError, avviaRemoto, claudeWorkspaceTrusted, fermaRemoto, providerRemote, sessioneRemota } from "../src/remote/index.js";

function claudeConfig(dir: string, trusted: readonly string[]): NodeJS.ProcessEnv {
  const projects = Object.fromEntries(trusted.map(path => [path, { hasTrustDialogAccepted: true }]));
  writeFileSync(join(dir, ".claude.json"), JSON.stringify({ projects }));
  return { ...process.env, CLAUDE_CONFIG_DIR: dir };
}

test("remote control is offered only by the Claude Code provider", () => {
  assert.equal(providerRemote("chatgpt", "/p/app", {}), null);
  assert.equal(providerRemote(undefined, "/p/app", {}), null);
  const remote = providerRemote("claude-code", "/p/app", {})!;
  assert.equal(remote.command, "claude");
  assert.deepEqual(remote.args, ["remote-control", "--name", "Talos · app"]);
  assert.equal(providerRemote("claude-code", "/p/app", { TALOS_CLAUDE_BIN: "/opt/claude" })!.command, "/opt/claude");
});

test("remote control runs the provider command, reports its link and stops it", { skip: process.platform === "win32" }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-remote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "claude");
  writeFileSync(bin, "#!/bin/sh\necho \"args: $*\"\nprintf '\\033[1mOpen https://claude.ai/code/session_x\\033[0m\\n'\nexec sleep 30\n");
  chmodSync(bin, 0o755);
  const lines: string[] = [];
  const remote = providerRemote("claude-code", dir, { TALOS_CLAUDE_BIN: bin })!;
  const session = await avviaRemoto(remote, dir, claudeConfig(dir, [dir]), line => lines.push(line));
  for (let i = 0; i < 50 && !session.url(); i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(session.url(), "https://claude.ai/code/session_x");
  assert.ok(lines.some(line => line.startsWith("args: remote-control --name Talos")));
  assert.ok(lines.every(line => !line.includes("\x1b")));
  assert.equal(sessioneRemota(), session);
  assert.equal(await fermaRemoto(), true);
  assert.equal(sessioneRemota(), null);
  assert.equal(await fermaRemoto(), false);
});

test("a missing claude command is reported as not installed", async () => {
  const remote = providerRemote("claude-code", tmpdir(), { TALOS_CLAUDE_BIN: join(tmpdir(), "talos-no-such-claude") })!;
  await assert.rejects(avviaRemoto(remote, tmpdir(), { ...process.env, CLAUDE_CONFIG_DIR: join(tmpdir(), "talos-no-claude-config") }), (e: unknown) => e instanceof RemoteError && e.code === "non_installato");
  assert.equal(sessioneRemota(), null);
});

test("an untrusted folder is refused before claude starts, and a trusted parent is not enough", async t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-remote-trust-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(dir, "app");
  const env = claudeConfig(dir, [dir]);
  assert.equal(claudeWorkspaceTrusted(dir, env), true);
  assert.equal(claudeWorkspaceTrusted(project, env), false);
  assert.equal(claudeWorkspaceTrusted(project, { CLAUDE_CONFIG_DIR: join(dir, "missing") }), undefined);
  const remote = providerRemote("claude-code", project, { TALOS_CLAUDE_BIN: join(dir, "never-run") })!;
  await assert.rejects(avviaRemoto(remote, project, env), (e: unknown) => e instanceof RemoteError && e.code === "non_attendibile");
  assert.equal(sessioneRemota(), null);
});

test("a trust refusal printed by claude is reported as such", { skip: process.platform === "win32" }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-remote-refuse-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "claude");
  writeFileSync(bin, "#!/bin/sh\necho 'Error: Workspace not trusted. Please run claude first.' >&2\nsleep 0.2\nexit 1\n");
  chmodSync(bin, 0o755);
  const lines: string[] = [];
  let untrusted = false;
  const remote = providerRemote("claude-code", dir, { TALOS_CLAUDE_BIN: bin })!;
  await avviaRemoto(remote, dir, { ...process.env, CLAUDE_CONFIG_DIR: join(dir, "missing") }, line => lines.push(line), () => {}, () => { untrusted = true; });
  for (let i = 0; i < 50 && !untrusted; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(untrusted, true);
  assert.deepEqual(lines, []);
});

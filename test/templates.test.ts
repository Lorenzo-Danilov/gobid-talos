import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const template = readFileSync(new URL("../templates/gitlab-ci.yml", import.meta.url), "utf8");
const script = /    - \|\n((?: {6}.*\n)+)/.exec(template)![1]!.replace(/^ {6}/gm, "");

test("the GitLab job passes the request as written, applies the limits and fails when Talos fails", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(join(tmpdir(), "talos-gitlab-")), program = join(root, "talos");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(program, '#!/bin/sh\nprintf "%s\\n" "$@"\nexit "${FAKE_STATUS:-0}"\n');
  chmodSync(program, 0o755);
  const run = (env: Record<string, string>) => spawnSync("sh", ["-e", "-c", script], { cwd: root, encoding: "utf8", env: { PATH: root + delimiter + process.env["PATH"], TALOS_JOB_MODEL: "anthropic/prova", TALOS_JOB_PROMPT: 'Leggi "$(touch rotto)" e basta', TALOS_PERM_MODE: "normal", ...env } });
  const plain = run({});
  assert.deepEqual([plain.status, plain.stdout.trim().split("\n")], [0, ["-p", "--model", "anthropic/prova", "--", 'Leggi "$(touch rotto)" e basta']]);
  const limited = run({ TALOS_JOB_TURNS: "5", TALOS_JOB_COST: "2", TALOS_PERM_MODE: "bypassPermissions", FAKE_STATUS: "3" });
  assert.equal(limited.status, 3);
  assert.match(limited.stdout, /--max-turns\n5\n--max-cost\n2\n--yolo/);
});

test("the dev container keeps the settings of Talos and does not ask for secrets", () => {
  const container = JSON.parse(readFileSync(new URL("../templates/devcontainer/devcontainer.json", import.meta.url), "utf8"));
  assert.match(container.mounts[0], /target=\/home\/node\/\.talos,type=volume/);
  assert.match(container.onCreateCommand, /gobidgroup-talos/);
  assert.equal(container.containerEnv, undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxBackend } from "../src/core/sandbox.js";
import { waitTool } from "../src/tools/builtin.js";

function box(sandbox: "0" | "1") {
  const cwd = mkdtempSync(join(tmpdir(), "wait-until-")), outside = mkdtempSync(join(tmpdir(), "wait-outside-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: sandbox, TALOS_SANDBOX_NETWORK: "0" };
  const run = (until: string) => waitTool.handler({ until, attempts: 1, interval: 1 }, { cwd, env, signal: new AbortController().signal, confirm: async () => true } as never);
  return { cwd, outside, run };
}

test("the check of wait respects the sandbox when it is active", { skip: process.platform !== "linux" || !sandboxBackend() }, async () => {
  const { cwd, outside, run } = box("1");
  assert.match(String(await run("printf ok > inside")), /pronto al tentativo/);
  assert.equal(existsSync(join(cwd, "inside")), true);
  await run(`printf no > '${join(outside, "file")}'`);
  assert.equal(existsSync(join(outside, "file")), false);
});

test("the check of wait still reports success and failure without a sandbox", async () => {
  const { run } = box("0");
  assert.match(String(await run("exit 0")), /pronto al tentativo/);
  assert.match(String(await run("exit 3")), /non pronto/);
});

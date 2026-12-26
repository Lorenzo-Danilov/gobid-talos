import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCliArgs } from "../src/core/cli-args.js";
import { buildConfig, TALOS_SYSTEM } from "../src/core/config.js";
import { launchEnvironment } from "../src/tui/cli-launch.js";
import { resumeCommand } from "../src/core/program-resume.js";

function launch(argv: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  const warnings: string[] = [];
  return { result: launchEnvironment(parseCliArgs(argv), { env, cwd, warn: text => { warnings.push(text); } }), warnings };
}

const folder = () => mkdtempSync(join(tmpdir(), "talos-launch-"));
const systemOf = (cwd: string, env: NodeJS.ProcessEnv) => buildConfig({ cwd, env: { HOME: cwd, TALOS_NO_GLOBAL_CONFIG: "1", ...env } }).system;

test("--system-prompt replaces the base instructions and keeps those of the project", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "AGENTS.md"), "PROJECT RULES");
  const system = systemOf(cwd, launch(["-p", "--system-prompt", "Only answer in rhymes", "ciao"], cwd).result!);
  assert.match(system, /^Only answer in rhymes/);
  assert.match(system, /PROJECT RULES/);
  assert.ok(!system.includes(TALOS_SYSTEM));
});

test("--append-system-prompt-file adds to the base instructions and to those already set", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "extra.md"), "FROM FILE\n");
  const { result } = launch(["--append-system-prompt-file", "extra.md"], cwd, { TALOS_SYSTEM_APPEND: "ALREADY SET" });
  const system = systemOf(cwd, result!);
  assert.ok(system.startsWith(TALOS_SYSTEM));
  assert.match(system, /ALREADY SET\n\nFROM FILE$/);
});

test("unusable instructions stop the start with an explanation", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "empty.md"), "  \n"); writeFileSync(join(cwd, "big.md"), "x".repeat(100_001));
  for (const argv of [["--system-prompt-file", "missing.md"], ["--system-prompt-file", "."], ["--system-prompt-file", "empty.md"], ["--append-system-prompt-file", "big.md"],
    ["--system-prompt", "a", "--system-prompt-file", "empty.md"]]) {
    const { result, warnings } = launch(argv, cwd);
    assert.equal(result, undefined, argv.join(" ")); assert.equal(warnings.length, 1);
  }
  assert.deepEqual(launch([], cwd).result, {});
});

test("a chat started with its own instructions is not offered for a plain resume", () => {
  const cwd = folder(), base = { sessionId: "s1", cwd, launchCwd: cwd, roots: [], userEnv: {} };
  assert.ok(resumeCommand({ ...base, env: {} }));
  assert.equal(resumeCommand({ ...base, env: { TALOS_SYSTEM_PROMPT: "x" } }), undefined);
  assert.equal(resumeCommand({ ...base, env: { TALOS_SYSTEM_APPEND: "x" } }), undefined);
});

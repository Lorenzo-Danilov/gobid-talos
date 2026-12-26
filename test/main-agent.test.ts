import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { CliArgumentError, parseCliArgs } from "../src/core/cli-args.js";
import { chosenMainAgent } from "../src/core/main-agent.js";
import { resumeCommand } from "../src/core/program-resume.js";

function machine() {
  const root = mkdtempSync(join(tmpdir(), "talos-main-agent-")), cwd = join(root, "repo"), config = join(root, "config");
  const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const agent = (path: string, name: string, body: string, extra = "") => put(path, `---\nname: ${name}\ndescription: x\n${extra}---\n${body}\n`);
  mkdirSync(cwd);
  agent(join(config, "agents/reviewer.md"), "reviewer", "ONLY REVIEW", "tools: Read, Grep\nmodel: openai/gpt-test\npermissionMode: auto\n");
  agent(join(cwd, ".talos/agents/reviewer.md"), "reviewer", "FROM PROJECT");
  agent(join(cwd, ".talos/agents/local.md"), "local", "LOCAL AGENT");
  const env = { HOME: root, TALOS_CONFIG_DIR: config, TALOS_WORKSPACE_SESSIONS: "0", TALOS_MODELS_DEV: "0", OPENAI_API_KEY: "fake", TALOS_MODEL: "openai/gpt-other", TALOS_OFFLINE: "1" } as NodeJS.ProcessEnv;
  return { cwd, config, env, put };
}

test("the saved agent gives the chat its instructions, tools and model, and never its permissions", async () => {
  const { cwd, config, env, put } = machine();
  put(join(config, "config.json"), JSON.stringify({ agent: "reviewer" }));
  const harness = await bootstrap({ cwd, env });
  try {
    const deps = harness.deps(async () => false);
    assert.match(deps.config.system, /\[MAIN_AGENT\]\nONLY REVIEW/);
    assert.ok(deps.tools.names().includes("read_file")); assert.ok(!deps.tools.names().includes("write_file"));
    assert.equal(deps.config.model, "gpt-test"); assert.notEqual(harness.config.permMode, "auto");
    harness.setModel("openai/gpt-other");
    assert.equal(harness.deps(async () => false).config.model, "gpt-other");
  } finally { harness.dispose?.(); }
  const explicit = await bootstrap({ cwd, env, model: "openai/gpt-other" });
  try { assert.equal(explicit.deps(async () => false).config.model, "gpt-other"); } finally { explicit.dispose?.(); }
});

test("a project never chooses the main agent: its agents need --agent and trust", () => {
  const { cwd, config, env, put } = machine();
  assert.equal(chosenMainAgent(cwd, env, true), undefined);
  put(join(cwd, ".talos/config.json"), JSON.stringify({ agent: "local" }));
  assert.equal(chosenMainAgent(cwd, env, true), undefined);
  put(join(config, "config.json"), JSON.stringify({ agent: "reviewer" }));
  assert.equal(chosenMainAgent(cwd, env, true)?.instructions, "ONLY REVIEW");
  assert.equal(chosenMainAgent(cwd, { ...env, TALOS_AGENT: "local" }, true)?.instructions, "LOCAL AGENT");
  assert.throws(() => chosenMainAgent(cwd, { ...env, TALOS_AGENT: "local" }, false), CliArgumentError);
  assert.throws(() => chosenMainAgent(cwd, { ...env, TALOS_AGENT: "fork" }, true), CliArgumentError);
  put(join(config, "config.json"), JSON.stringify({ agent: "deleted" }));
  assert.equal(chosenMainAgent(cwd, env, true), undefined);
});

test("--agent is kept when the chat is reopened", () => {
  assert.equal(parseCliArgs(["--agent", "reviewer"]).agent, "reviewer");
  const command = resumeCommand({ sessionId: "s1", cwd: "/repo", launchCwd: "/repo", roots: [], userEnv: {}, env: { TALOS_AGENT: "reviewer" } });
  assert.deepEqual(command?.slice(-2), ["--agent", "reviewer"]);
});

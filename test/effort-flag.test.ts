import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { PassThrough } from "node:stream";
import { acpHarnessOpener } from "../src/acp/harness-opener.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { saveCustomProvider } from "../src/core/custom-providers.js";
import { CliArgumentError, cliHelp, parseCliArgs } from "../src/core/cli-args.js";
import { checkEffortChoice, refusedEffort } from "../src/providers/effort-choice.js";
import type { CatalogModel } from "../src/providers/model-catalog.js";
import { effortRefusalText } from "../src/tui/cli-effort.js";

const catalogModel = (values: readonly string[]): CatalogModel => ({ provider: "openai", id: "gpt-x", name: "GPT X", reasoning: true,
  reasoningOptions: [{ type: "effort", values }], inputModalities: [], outputModalities: [], cost: {} });

function fixture(t: { after(run: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "effort-flag-")), cwd = join(root, "project");
  mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny",
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_COMPUTER_USE: "0", TALOS_MODELS_DEV: "0", OPENAI_API_KEY: "fixture" };
  return { cwd, env };
}

test("--effort is read in every mode and unknown levels are refused with the list of levels", () => {
  assert.equal(parseCliArgs(["--effort", "high"]).effort, "high");
  assert.equal(parseCliArgs(["-p", "--effort", "LOW", "ciao"]).effort, "low");
  assert.equal(parseCliArgs(["--acp", "--effort", "max"]).effort, "max");
  assert.throws(() => parseCliArgs(["--effort", "tanto"]), (error: unknown) => error instanceof CliArgumentError && /tanto.*low, medium, high/.test(error.message));
  assert.throws(() => parseCliArgs(["--effort"]), CliArgumentError);
  assert.match(cliHelp(), /--effort <livello>/);
});

test("a level the model does not declare is refused and the allowed ones are named", () => {
  assert.equal(refusedEffort("openai/gpt-x", "high", catalogModel(["low", "high"])), null);
  const refusal = refusedEffort("openai/gpt-x", "max", catalogModel(["low", "high"]));
  assert.deepEqual(refusal, { model: "openai/gpt-x", effort: "max", allowed: ["low", "high"] });
  assert.match(effortRefusalText(refusal!), /gpt-x.*max.*low, high/);
  assert.match(effortRefusalText({ model: "ollama/a", effort: "low", allowed: [] }), /--effort/);
});

test("the chosen level reaches the session and is checked against the active model", async t => {
  const { cwd, env } = fixture(t);
  const harness = await bootstrap({ cwd, env: { ...env, TALOS_EFFORT: "high" }, model: "openai/gpt-5.5" });
  t.after(() => harness.dispose?.());
  assert.equal(harness.config.effort, "high");
  assert.equal(await checkEffortChoice(harness, "high", async () => undefined), null);
  assert.deepEqual((await checkEffortChoice(harness, "max", async () => undefined))?.allowed, ["low", "medium", "high", "xhigh"]);
  assert.equal(await checkEffortChoice(harness, "max", async () => catalogModel(["low", "max"])), null);
});

test("ACP refuses to open a chat with a level the model does not accept", async t => {
  const { cwd, env } = fixture(t);
  const io = () => ({ input: new PassThrough(), write: () => {} });
  const open = (effort: string) => acpHarnessOpener({ env: { ...env, TALOS_EFFORT: effort }, yolo: false, model: "openai/gpt-5.5", effort })({ cwd }, io());
  await assert.rejects(open("max"), /gpt-5\.5.*max.*xhigh/);
  const session = await open("high");
  assert.ok(session.sessionId);
  session.close();
});

test("a one-off request stops before contacting the model when the level is not accepted", t => {
  const { cwd, env } = fixture(t);
  const done = spawnSync(process.execPath, [resolve(import.meta.dirname, "../src/index.ts"), "-p", "--effort", "max", "-m", "openai/gpt-5.5", "ciao"],
    { cwd, env: { ...env, TALOS_LANGUAGE: "it", TALOS_NO_UPDATE_CHECK: "1" }, encoding: "utf8", timeout: 30_000 });
  assert.equal(done.status, 2); assert.equal(done.stdout, "");
  assert.match(done.stderr, /gpt-5\.5.*max.*low, medium, high, xhigh/);
});

test("services that take the level without declaring it are not refused, the ones that ignore it are", async t => {
  const { cwd, env } = fixture(t), unknown = async (): Promise<undefined> => undefined;
  const custom = { TALOS_NO_GLOBAL_CONFIG: "0", TALOS_BEDROCK: "1", CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "eu-west-1", AWS_ACCESS_KEY_ID: "fixture", AWS_SECRET_ACCESS_KEY: "fixture", OPENROUTER_API_KEY: "fixture", MISTRAL_API_KEY: "fixture" };
  saveCustomProvider({ ...env, ...custom }, { id: "custom-rete", label: "Rete", baseUrl: "https://openrouter.ai/api/v1", apiKey: "fixture", models: ["vendor/nuovo"] });
  const check = async (model: string, effort: string) => {
    const harness = await bootstrap({ cwd, env: { ...env, ...custom }, model });
    try { assert.equal(harness.config.model, model); return await checkEffortChoice(harness, effort, unknown); } finally { harness.dispose?.(); }
  };
  assert.equal(await check("openrouter/vendor/nuovo", "high"), null);
  assert.equal(await check("custom-rete/vendor/nuovo", "high"), null);
  assert.equal(await check("amazon-bedrock/eu.anthropic.claude-opus-4-6-v1", "high"), null);
  assert.deepEqual((await check("amazon-bedrock/eu.anthropic.claude-opus-4-6-v1", "xhigh"))?.model, "amazon-bedrock/eu.anthropic.claude-opus-4-6-v1");
  assert.deepEqual((await check("mistral/mistral-large-latest", "high"))?.allowed, []);
});

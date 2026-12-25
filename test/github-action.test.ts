import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCliArgs } from "../src/core/cli-args.js";

const root = join(import.meta.dirname, ".."), script = join(root, "scripts/github-action.mjs");
const { talosCall, talosVersion } = await import(script) as {
  talosCall(env: NodeJS.ProcessEnv): { args: string[]; env: NodeJS.ProcessEnv }; talosVersion(env: NodeJS.ProcessEnv): string };
const INPUTS = { ACTION_PROMPT: "--yolo $(id) \"fix\"\nsecond line", ACTION_MODEL: "anthropic/claude" };

test("the inputs become options Talos understands and the prompt never becomes one", () => {
  const call = talosCall({ ...INPUTS, ACTION_MAX_TURNS: "5", ACTION_MAX_COST: "1.5", GITHUB_ENV: "/x", GITHUB_OUTPUT: "/y", KEEP: "1" }), parsed = parseCliArgs(call.args);
  assert.equal(parsed.mode, "print"); assert.equal(parsed.prompt, INPUTS.ACTION_PROMPT); assert.equal(parsed.model, "anthropic/claude"); assert.equal(parsed.yolo, false);
  assert.ok(call.args.join(" ").includes("--max-turns 5 --max-cost 1.5")); assert.ok(!call.args.includes("--max-tokens"));
  assert.deepEqual(call.env, { KEEP: "1", TALOS_PERM_MODE: "normal" });
  assert.equal(parseCliArgs(talosCall({ ...INPUTS, ACTION_PERMISSION_MODE: "bypassPermissions" }).args).yolo, true);
});

test("wrong inputs stop before anything is installed", () => {
  assert.throws(() => talosCall({ ...INPUTS, ACTION_PROMPT: " " }), /prompt/); assert.throws(() => talosCall({ ...INPUTS, ACTION_MODEL: "" }), /model/);
  assert.throws(() => talosCall({ ...INPUTS, ACTION_PERMISSION_MODE: "root" }), /permission-mode/);
  assert.throws(() => talosVersion({ ACTION_VERSION: "1.0.0 && id" }), /version/); assert.throws(() => talosVersion({ ACTION_VERSION: "--global" }), /version/);
  assert.equal(talosVersion({}), JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
});

test("the answer becomes the output, the log cannot give orders to the runner and failures are kept", t => {
  const folder = mkdtempSync(join(tmpdir(), "github-action-")), output = join(folder, "output"), summary = join(folder, "summary"), entry = join(folder, "talos.mjs");
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(entry, "console.log('::add-mask::x'); console.log(process.argv.at(-1)); process.exit(3);");
  const done = spawnSync(process.execPath, [script, entry], { env: { PATH: process.env["PATH"], ...INPUTS, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary }, encoding: "utf8" });
  assert.equal(done.status, 3);
  const token = /^::stop-commands::(\S+)\n/.exec(done.stdout)?.[1]; assert.ok(token); assert.ok(done.stdout.trimEnd().endsWith(`::${token}::`));
  assert.match(readFileSync(output, "utf8"), /^result<<(\S+)\n::add-mask::x\n[^]*second line\n\1\n$/); assert.match(readFileSync(summary, "utf8"), /second line/);
});

test("every input of the action reaches the script", () => {
  const action = readFileSync(join(root, "action.yml"), "utf8"), code = readFileSync(script, "utf8");
  const passed = [...action.matchAll(/^ {8}(ACTION_\w+): \$\{\{ inputs\.([\w-]+) \}\}$/gm)];
  for (const [, name] of passed) assert.ok(code.includes(`"${name}"`), name);
  const inputs = [...action.slice(action.indexOf("inputs:"), action.indexOf("outputs:")).matchAll(/^ {2}([\w-]+):$/gm)].map(match => match[1]);
  assert.deepEqual(inputs.filter(name => name !== "working-directory").sort(), passed.map(match => match[2]).sort());
  assert.doesNotMatch(action.slice(action.indexOf("run: ")), /\$\{\{/);
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { instructionsPrompt } from "../src/core/instructions-prompts.js";
import { bypassAccepts, guardPermissionMode } from "../src/core/permission-policy.js";
import { RewindStore } from "../src/core/rewind.js";
import { Session } from "../src/core/session.js";
import type { Provider } from "../src/core/types.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";

function project(t: TestContext, existing?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "instructions-"))), home = realpathSync(mkdtempSync(join(tmpdir(), "instructions-home-"))), file = join(root, "AGENTS.md");
  t.after(() => { for (const path of [root, home]) rmSync(path, { recursive: true, force: true }); });
  if (existing !== undefined) writeFileSync(file, existing);
  const asked: { action: string; detail: string }[] = [], sessionDir = join(home, "sessions");
  const propose = async (content: string, options: { accept?: () => boolean; permissions?: object } = {}) => {
    if (options.permissions) writeFileSync(join(home, "permissions.json"), JSON.stringify(options.permissions));
    const env = { HOME: home, TALOS_CONFIG_DIR: home, TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv, tools = new ToolRegistry(), session = Session.create(sessionDir, "s");
    for (const tool of builtinTools) tools.register(tool);
    let calls = 0;
    const provider: Provider = { id: "p", models: ["m"], complete: async () => ++calls === 1
      ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "c", name: "project_instructions", input: { path: "AGENTS.md", content, reason: "Learned today" } }] } : { text: "ok", toolCalls: [], stopReason: "end" } };
    await runTurn({ provider, tools, session, config: { ...buildConfig({ cwd: root, env }), sessionDir }, env,
      confirm: async (action, detail) => { asked.push({ action, detail }); return options.accept?.() ?? true; } }, "learn", () => {}, new AbortController().signal);
    const result = session.history().flatMap(message => message.content).filter(part => part.type === "tool_result").at(-1);
    assert.ok(result?.type === "tool_result");
    return result;
  };
  return { root, file, sessionDir, asked, propose, text: () => existsSync(file) ? readFileSync(file, "utf8") : null };
}

test("one confirmation shows the whole proposal, then the file is written and can be undone", async t => {
  const { propose, text, asked, root, sessionDir } = project(t, "# Rules\n\n- Keep me\n- Use npm\n");
  const result = await propose("# Rules\n\n- Keep me\n- Use bun\n");
  assert.equal(result.isError, false, result.output);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.action, "permission_rule_ask");
  assert.match(asked[0]!.detail, /Learned today\n\n- - Use npm\n\+ - Use bun$/);
  assert.equal(text(), "# Rules\n\n- Keep me\n- Use bun\n");
  const store = new RewindStore(root, sessionDir, "s");
  store.restore(store.list().at(-1)!.id);
  assert.match(text()!, /Use npm/);
});

test("a refusal, a ban or a change during the question leave the file alone", async t => {
  const refused = project(t);
  assert.equal((await refused.propose("# New\n", { accept: () => false })).isError, true);
  assert.equal(refused.text(), null);
  const banned = project(t, "old\n");
  assert.equal((await banned.propose("new\n", { permissions: { deny: ["Write(AGENTS.md)"] } })).isError, true);
  assert.equal(banned.text(), "old\n");
  const raced = project(t, "old\n");
  assert.match((await raced.propose("new\n", { accept: () => { writeFileSync(raced.file, "mine\n"); return true; } })).output, /cambiato/);
  assert.equal(raced.text(), "mine\n");
});

test("a permission rule cannot skip the question and no mode answers it alone", async t => {
  const { propose, asked } = project(t);
  await propose("# New\n", { permissions: { allow: ["project_instructions", "Write"] } });
  assert.deepEqual(asked.map(item => item.action), ["permission_rule_ask"]);
  for (const level of ["safe", "risk"] as const) assert.equal(bypassAccepts(level, "permission_rule_ask"), false);
  assert.throws(() => guardPermissionMode("plan", { type: "tool_call", id: "1", name: "project_instructions", input: {} }), /Plan/);
});

test("secrets, hidden characters, links and identical text are not proposed", async t => {
  const { propose, asked } = project(t, "same\n");
  assert.equal((await propose("same")).isError, false);
  assert.match((await propose("key AKIA" + "A".repeat(16))).output, /chiave/);
  assert.match((await propose("a" + String.fromCodePoint(0x202e) + "b")).output, /invisibili/);
  const linked = project(t), other = join(linked.root, "other.md");
  writeFileSync(other, "x"); symlinkSync(other, linked.file);
  assert.match((await linked.propose("new")).output, /file normale/);
  assert.equal(asked.length + linked.asked.length, 0);
});

test("the two commands ask for different work and share the rule about confirmation", () => {
  assert.match(instructionsPrompt("init", ""), /Study this project/);
  assert.match(instructionsPrompt("learn", "only tests"), /this conversation[\s\S]*The user also asks:\nonly tests$/);
  for (const command of ["init", "learn"] as const) assert.match(instructionsPrompt(command, ""), /project_instructions tool[\s\S]*Never write AGENTS\.md with other tools/);
});

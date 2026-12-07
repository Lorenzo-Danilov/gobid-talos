import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InstructionRuntime } from "../src/core/instructions.js";
import { RewindStore } from "../src/core/rewind.js";
import { Session } from "../src/core/session.js";

test("instructions expand bounded imports and activate only rules matching the accessed file", () => {
  const root = mkdtempSync(join(tmpdir(), "instructions-")); mkdirSync(join(root, "src")); mkdirSync(join(root, ".claude/rules"), { recursive: true });
  writeFileSync(join(root, "AGENTS.md"), "Use @guide.md\n`@ignored.md`"); writeFileSync(join(root, "guide.md"), "CHECK TESTS");
  writeFileSync(join(root, "src/AGENTS.md"), "NESTED RULE");
  writeFileSync(join(root, ".claude/rules/api.md"), '---\npaths: ["src/**/*.{ts,tsx}"]\n---\nVALIDATE API');
  writeFileSync(join(root, "src/a.ts"), "code"); writeFileSync(join(root, "src/a.css"), "css");
  const runtime = new InstructionRuntime(root);
  assert.match(runtime.expand(join(root, "AGENTS.md")), /CHECK TESTS/);
  assert.match(runtime.forFile("src/a.css"), /NESTED RULE/);
  assert.doesNotMatch(runtime.forFile("src/a.css"), /VALIDATE API/);
  assert.match(runtime.forFile("src/a.ts"), /VALIDATE API/);
  assert.equal(runtime.forFile("src/a.ts"), "");
  writeFileSync(join(root, "guide.md"), "@AGENTS.md"); assert.ok(runtime.expand(join(root, "AGENTS.md")).length < 10000); assert.ok(runtime.warnings.size > 0);
});

test("rewind restores binary files and removes newly created files across multiple turns", () => {
  const root = mkdtempSync(join(tmpdir(), "rewind-")), sessions = join(root, "sessions"), file = join(root, "a.bin"), created = join(root, "created.txt");
  writeFileSync(file, Buffer.from([0, 1, 255])); const store = new RewindStore(root, sessions, "demo");
  store.begin(null, "first"); const id = store.list()[0]!.id; store.before(file); writeFileSync(file, "changed"); store.after(file);
  store.before(created); writeFileSync(created, "new"); store.after(created);
  store.begin(null, "second"); store.before(file); writeFileSync(file, "changed again"); store.after(file);
  const resumed = new RewindStore(root, sessions, "demo"); assert.equal(resumed.plan(id).length, 2); resumed.restore(id);
  assert.deepEqual(readFileSync(file), Buffer.from([0, 1, 255])); assert.equal(existsSync(created), false);
});

test("rewind refuses external edits before changing any file and restores an empty conversation persistently", () => {
  const root = mkdtempSync(join(tmpdir(), "rewind-conflict-")), sessions = join(root, "sessions"), file = join(root, "a.txt"), other = join(root, "b.txt");
  writeFileSync(file, "before"); writeFileSync(other, "before"); const store = new RewindStore(root, sessions, "demo");
  store.begin(null, "first"); const id = store.list()[0]!.id;
  for (const path of [file, other]) { store.before(path); writeFileSync(path, "talos"); store.after(path); }
  writeFileSync(other, "human"); assert.throws(() => store.restore(id), /Nessun file/); assert.equal(readFileSync(file, "utf8"), "talos");
  const session = Session.create(sessions, "conversation"); session.append({ role: "user", content: [{ type: "text", text: "hello" }] });
  assert.equal(session.checkout(null), true); assert.equal(Session.load(sessions, "conversation").history().length, 0);
});

test("personal path rules apply to the current project and are loaded again in a later turn", async () => {
  const { runTurn } = await import("../src/core/agent.js"), { buildConfig } = await import("../src/core/config.js"), { Session } = await import("../src/core/session.js"), { ToolRegistry } = await import("../src/tools/registry.js"), { builtinTools } = await import("../src/tools/builtin.js");
  const root = mkdtempSync(join(tmpdir(), "personal-instructions-")), cwd = join(root, "project"), home = join(root, "home");
  mkdirSync(join(cwd, "src"), { recursive: true }); mkdirSync(join(home, ".claude/rules"), { recursive: true }); writeFileSync(join(cwd, "src/a.ts"), "export {};");
  writeFileSync(join(home, ".claude/rules/typescript.md"), '---\npaths: ["src/**/*.ts"]\n---\nPERSONAL_TYPESCRIPT_RULE');
  const env = { ...process.env, HOME: home, TALOS_CONFIG_DIR: join(root, "config"), TALOS_SESSION_DIR: join(root, "sessions"), TALOS_NO_GLOBAL_CONFIG: "0" }, config = buildConfig({ cwd, env }), session = Session.create(config.sessionDir), tools = new ToolRegistry();
  tools.register(builtinTools.find(tool => tool.name === "read_file")!); const contexts: string[] = []; let step = 0;
  const provider = { id: "fixture", models: [], complete: async (request: { turnContext?: string }) => {
    if (step++ % 2 === 0) return { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "read-" + step, name: "read_file", input: { path: "src/a.ts" } }] };
    contexts.push(request.turnContext ?? ""); return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const deps = { provider, config, session, tools, env, projectTrusted: true, confirm: async () => true };
  await runTurn(deps, "Read src/a.ts", () => {}, new AbortController().signal); await runTurn(deps, "Read it again", () => {}, new AbortController().signal);
  assert.equal(contexts.length, 2); for (const context of contexts) assert.match(context, /PERSONAL_TYPESCRIPT_RULE/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { commandShape, errorShape, ImprovementSignals, improvementSignalsFor } from "../src/core/improvement-signals.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, ModelTurn, Tool, ToolCallPart, ToolResultPart } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

let ids = 0;
const shell = (command: string, name = "bash"): ToolCallPart => ({ type: "tool_call", id: `c${++ids}`, name, input: { command } });
const answer = (call: ToolCallPart, output = "ok", isError = false): ToolResultPart => ({ type: "tool_result", callId: call.id, output, ...(isError ? { isError } : {}) });
const run = (signals: ImprovementSignals, command: string, output?: string, isError?: boolean) => {
  const call = shell(command);
  signals.observe(call, answer(call, output, isError));
  return signals.take();
};

test("the same handmade command with other arguments is proposed once, at the third time", () => {
  const signals = new ImprovementSignals();
  const told = ["a.csv", "b.csv", "c.csv", "d.csv", "e.csv"].map(name => run(signals, `node convert.js data/${name} && mv data/${name} done/${name}`));
  assert.deepEqual(told.map(Boolean), [false, false, true, false, false]);
  assert.match(told[2]!, /TALOS_IMPROVE[\s\S]*skill_create[\s\S]*Dillo all'utente/);
});

test("long inline scripts count when they use the same modules, not whenever an interpreter appears", () => {
  const signals = new ImprovementSignals();
  const script = (seed: string) => `python3 - <<'EOF'\nimport json\n${`print("${seed}")\n`.repeat(20)}EOF`;
  assert.deepEqual(["uno", "due", "tre"].map(seed => Boolean(run(signals, script(seed)))), [false, false, true]);
  const other = new ImprovementSignals();
  for (const tail of ["import csv", "import re", "import sys", "print(1)"]) assert.equal(run(other, `make ${tail.length}; ls ${"x".repeat(tail.length)} && python3 -c '${tail}\n${"y = 1\n".repeat(50)}' | tee ${tail.length}${tail.length % 2 ? " out" : ""}`), undefined, tail);
  const short = commandShape(`${"echo pronto; ".repeat(20)}python3 -c 'import json'`);
  assert.doesNotMatch(short!.shape, /^script/);
});

test("a repeated sequence is recognised also when it starts from another step", () => {
  const signals = new ImprovementSignals();
  const steps = ["npm run build", "npm publish --dry-run", "docker build ."];
  const told = Array.from({ length: 9 }, (_, index) => run(signals, steps[index % 3]!));
  assert.equal(told.filter(Boolean).length, 1);
  assert.match(told[8]!, /sequenza/);
});

test("reading, plain git and refused actions never propose anything", () => {
  const signals = new ImprovementSignals();
  for (let index = 0; index < 6; index++) {
    for (const command of ["rg foo src | head -5", "cat a.txt", "git add -A && git commit -m x", "ls"]) assert.equal(run(signals, command), undefined, command);
    assert.equal(run(signals, "rm x", "Azione non autorizzata", true), undefined);
  }
  assert.equal(commandShape("cd /tmp/x && ls -la"), undefined);
});

test("the same error with other paths is proposed once, and a wrapper does not count it twice", () => {
  const signals = new ImprovementSignals();
  assert.equal(errorShape("bash", "Error: Cannot find module '/a/b.js'"), errorShape("bash", "Error: Cannot find module '/c/d.js'"));
  const told = ["a", "b", "c", "d"].map(name => {
    const wrapper: ToolCallPart = { type: "tool_call", id: `w${++ids}`, name: "execute", input: { mode: "call", tool: "bash" } };
    const text = `Error: Cannot find module '/srv/${name}.js'`;
    const first = run(signals, `node ${name}.js`, text, true);
    signals.observe(wrapper, answer(wrapper, text, true));
    return Boolean(first || signals.take());
  });
  assert.deepEqual(told, [false, false, true, false]);
});

test("a session receives at most three proposals", () => {
  const signals = new ImprovementSignals();
  const told = ["alpha", "beta", "gamma", "delta", "omega"].flatMap(name => Array.from({ length: 3 }, () => run(signals, `${name} build && ${name} send`)));
  assert.equal(told.filter(Boolean).length, 3);
  const session = {};
  assert.equal(improvementSignalsFor(session), improvementSignalsFor(session));
});

async function converse(patch: Partial<AgentDeps>, extra: Record<string, string> = {}): Promise<readonly string[]> {
  const root = mkdtempSync(join(tmpdir(), "improve-"));
  try {
    const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0", ...extra };
    const config = { ...buildConfig({ cwd: root, env }), model: "fixture/model", sessionDir: join(root, "sessions") }, tools = new ToolRegistry();
    const fake = (name: string): Tool => ({ name, description: name, schema: { type: "object", properties: { command: { type: "string" } } }, handler: async () => "ok" });
    tools.register(fake("bash")); tools.register(fake("skill_create"));
    const requests: string[] = [];
    const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest): Promise<ModelTurn> => {
      requests.push(JSON.stringify([request.turnContext, request.messages]));
      const step = requests.length;
      return step > 4 ? { text: "fatto", stopReason: "end", toolCalls: [] }
        : { text: "", stopReason: "tool_use", toolCalls: [shell(`node convert.js ${step}.csv && mv ${step}.csv done/`)] };
    } };
    await runTurn({ provider, config, session: Session.create(config.sessionDir), tools, env, confirm: async () => true, ...patch } as AgentDeps, "converti", () => {}, new AbortController().signal);
    return requests;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("the model receives the proposal in the request after the third repetition", { timeout: 60_000 }, async () => {
  const requests = await converse({});
  assert.deepEqual(requests.slice(0, 4).map(request => request.includes("TALOS_IMPROVE")), [false, false, false, true]);
});

test("collaborators and the off switch never receive it", { timeout: 60_000 }, async () => {
  for (const requests of [await converse({ kingdom: { id: "k", self: "worker" } } as Partial<AgentDeps>), await converse({}, { TALOS_PROACTIVE_TOOLS: "off" })]) {
    assert.ok(requests.length >= 4);
    assert.ok(requests.every(request => !request.includes("TALOS_IMPROVE")));
  }
});

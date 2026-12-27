import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import type { EventHandler, Extension } from "../src/extensions/types.js";
import { IntegrationStore } from "../src/integrations/store.js";
import { startRpc } from "../src/rpc/server.js";
import { RpcToolGuard } from "../src/rpc/tool-guard.js";

type Line = { id: string | null; event: Record<string, unknown> };

async function session(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-rpc-integrations-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0", TALOS_COMPLETENESS: "0" };
  const harness = await bootstrap({ cwd, env }), input = new PassThrough(), lines: Line[] = [];
  const target = join(cwd, "scritto.txt");
  let broken = false;
  const provider = { id: "fixture", models: [], complete: async (request: { messages: { role: string; content: unknown }[] }) => {
    if (broken) throw new Error("modello spento");
    const asked = JSON.stringify(request.messages).includes("scrivi il file"), done = request.messages.some(message => message.role === "tool");
    return asked && !done ? { text: "", toolCalls: [{ type: "tool_call", id: "w1", name: "write_file", input: { path: target, content: "ciao" } }], stopReason: "tool_use" }
      : { text: "fatto", toolCalls: [], stopReason: "end", usage: { inputTokens: 12, outputTokens: 3, costUsd: 0.25 } };
  } };
  let guard: ((request: Record<string, unknown>) => Record<string, unknown>) | undefined;
  startRpc({ ...harness.deps(async () => true), provider } as unknown as ReturnType<typeof harness.deps>, { autoApprove: true, extensionHost: harness.host, io: { input, write: line => {
    const parsed = JSON.parse(line) as Line;
    lines.push(parsed);
    if (parsed.event["type"] === "tool_guard_request" && guard) input.write(JSON.stringify({ id: "g" + lines.length, type: "tool_guard_answer", requestId: parsed.event["requestId"], ...guard(parsed.event) }) + "\n");
  } } });
  t.after(() => { input.end(); harness.dispose?.(); rmSync(cwd, { recursive: true, force: true }); });
  let count = 0;
  const send = async (request: Record<string, unknown>): Promise<Record<string, unknown>[]> => {
    const id = `r${count += 1}`;
    input.write(JSON.stringify({ id, ...request }) + "\n");
    for (let turn = 0; turn < 1500; turn++) {
      const mine = lines.filter(line => line.id === id).map(line => line.event);
      if (["done", "error"].includes(String(mine.at(-1)?.["type"]))) return mine;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("timeout");
  };
  return { send, target, store: new IntegrationStore(harness.env), guard: (answer: typeof guard) => { guard = answer; }, breakModel: () => { broken = true; } };
}

test("a prompt tied to a step leaves its result, chat and usage in the run", async t => {
  const { send, store, breakModel } = await session(t);
  await send({ type: "integration", action: "register", map: { id: "prova", name: "Prova", nodes: [{ id: "scrivi", kind: "talos" }] } });
  const started = await send({ type: "integration", action: "run_start", integration: "prova" }), run = (started[0]!["run"] as { id: string }).id, step = { integration: "prova", run, node: "scrivi" };
  assert.equal((await send({ type: "prompt", text: "rispondi", step })).at(-1)!["type"], "done");
  const [first] = store.run("prova", run).steps;
  assert.equal(first!.state, "completed");
  assert.ok(first!.sessionId);
  assert.ok(first!.usage!.inputTokens >= 12);
  const unknown = await send({ type: "prompt", text: "rispondi", step: { ...step, node: "manca" } });
  assert.equal(unknown[0]!["code"], "RPC_INTEGRATION");
  breakModel();
  assert.equal((await send({ type: "prompt", text: "rispondi", step })).at(-1)!["type"], "error");
  const last = store.run("prova", run).steps.at(-1)!;
  assert.equal(last.state, "failed");
  assert.match(last.error!, /modello spento/);
});

test("the program that uses Talos can stop a tool, even with automatic approval", async t => {
  const { send, target, guard } = await session(t), seen: unknown[] = [];
  guard(request => { seen.push(request["toolName"]); return { allow: false, reason: "file riservato" }; });
  assert.equal((await send({ type: "tool_guard", enabled: true }))[0]!["enabled"], true);
  const refused = await send({ type: "prompt", text: "scrivi il file" });
  assert.ok(seen.includes("write_file"));
  assert.match(JSON.stringify(refused), /file riservato/);
  assert.equal(existsSync(target), false);
});

test("the tool check lets an approved call go on to the normal permissions", async t => {
  const { send, target, guard } = await session(t);
  guard(() => ({ allow: true }));
  await send({ type: "tool_guard", enabled: true });
  await send({ type: "prompt", text: "scrivi il file" });
  assert.equal(existsSync(target), true);
  assert.equal((await send({ type: "tool_guard_answer", requestId: "tool-99", allow: true }))[0]!["code"], "RPC_UNKNOWN_TOOL_GUARD");
});

test("a program that does not answer or leaves never lets the tool run", async () => {
  let handler: EventHandler<"tool_call"> | undefined;
  const host = { setBundle: async (_id: string, extension: Extension | null) => { await extension?.({ on: (_event: string, added: EventHandler<"tool_call">) => { handler = added; } } as never); } };
  const slow = new RpcToolGuard(host, () => {}, 20);
  await slow.enable(true);
  assert.deepEqual(await handler!({ toolName: "bash", input: {} }, {} as never), { block: true, reason: "Il flusso che usa Talos non ha risposto in tempo" });
  const left = new RpcToolGuard(host, () => {});
  await left.enable(true);
  const pending = handler!({ toolName: "bash", input: {} }, {} as never);
  left.cancelAll();
  assert.equal((await pending as { block?: boolean }).block, true);
  await assert.rejects(new RpcToolGuard(undefined, () => {}).enable(true), /non disponibile/);
});

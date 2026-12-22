import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { TurnContextAnchors } from "../src/core/turn-context-anchors.js";
import type { CompletionRequest, Message, ModelTurn } from "../src/core/types.js";
import { claudePrompt } from "../src/providers/anthropic.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";

const read = (id: string, path: string) => ({ type: "tool_call" as const, id, name: "read_file", input: { path } });
const useTools = (...toolCalls: ReturnType<typeof read>[]): ModelTurn => ({ text: "", stopReason: "tool_use", toolCalls });
const say = (text: string): ModelTurn => ({ text, stopReason: "end", toolCalls: [] });

async function converse(providerId: string, replies: readonly ModelTurn[]): Promise<{ requests: { blocks: string[]; all: string }[]; tools: string[] }> {
  const root = mkdtempSync(join(tmpdir(), "reminders-")), cwd = join(root, "project");
  try {
    mkdirSync(join(cwd, "sub"), { recursive: true });
    writeFileSync(join(cwd, "sub/AGENTS.md"), "NESTED_RULE");
    writeFileSync(join(cwd, "sub/a.txt"), "a");
    writeFileSync(join(cwd, "sub/b.txt"), "b");
    const env = { ...process.env, HOME: join(root, "home"), TALOS_CONFIG_DIR: join(root, "config"), TALOS_SESSION_DIR: join(root, "sessions"), TALOS_NO_GLOBAL_CONFIG: "1" };
    const config = { ...buildConfig({ cwd, env }), model: "claude-opus-5-6" }, session = Session.create(config.sessionDir), tools = new ToolRegistry();
    tools.register(builtinTools.find(tool => tool.name === "read_file")!);
    const requests: { blocks: string[]; all: string }[] = [], executed: string[] = [];
    const provider = { id: providerId, models: [], complete: async (request: CompletionRequest) => {
      const prompt = claudePrompt(request);
      const plain = (value: unknown): string => JSON.stringify(value, (key, item) => key === "cache_control" ? undefined : item);
      requests.push({ blocks: (prompt.messages as { role: string; content: unknown[] }[]).flatMap(message => message.content.map(block => message.role + plain(block))), all: plain(prompt) });
      return replies[requests.length - 1] ?? say("fine");
    } };
    await runTurn({ provider, config, session, tools, env, projectTrusted: true, confirm: async () => true }, "Leggi i file",
      event => { if (event.type === "tool_call") executed.push(event.call.name); }, new AbortController().signal);
    return { requests, tools: executed };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

for (const provider of ["anthropic", "openrouter"]) {
  test(`${provider}: le istruzioni di una cartella restano in vista per tutto il turno, anche se uno strumento fallisce`, async () => {
    for (const first of [[read("a", "sub/a.txt")], [read("a", "sub/a.txt"), read("x", "sub/missing.txt")]]) {
      const { requests } = await converse(provider, [useTools(...first), useTools(read("b", "sub/b.txt")), say("fatto")]);
      assert.equal(requests.length, 3);
      assert.doesNotMatch(requests[0]!.all, /NESTED_RULE/);
      for (const request of requests.slice(1)) assert.equal(request.all.split("NESTED_RULE").length - 1, 1);
      if (first.length > 1) assert.match(requests[1]!.all, /TALOS_ERROR_REVIEW/);
    }
  });
}

test("con Anthropic i promemoria non vengono tolti: ogni richiesta estende la precedente", async () => {
  const { requests } = await converse("anthropic", [
    useTools(read("a", "sub/a.txt"), read("x", "sub/missing.txt")), useTools(read("y", "sub/missing.txt")),
    say(""), useTools(read("b", "sub/b.txt")), say("fatto"),
  ]);
  assert.equal(requests.length, 5);
  for (const [index, request] of requests.entries()) {
    const previous = requests[index - 1]?.blocks ?? [];
    assert.deepEqual(request.blocks.slice(0, previous.length), previous, `richiesta ${index + 1}`);
  }
  assert.match(requests.at(-1)!.all, /TALOS_ERROR_REVIEW[^]*TALOS_FINAL_GUARD/);
});

test("un promemoria dopo una risposta diventa un messaggio a parte e resta al suo posto", () => {
  const anchors = new TurnContextAnchors();
  const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
  const reply = (text: string): Message => ({ role: "assistant", content: [{ type: "text", text }] });
  const first = anchors.place([user("a"), reply("b")], ["CTX"], "RIPRENDI")!;
  assert.deepEqual(first.map(message => message.role), ["user", "assistant", "user"]);
  assert.match(JSON.stringify(first[2]), /CTX[^]*RIPRENDI/);
  const second = anchors.place([user("a"), reply("b"), reply("c")], ["CTX"], "RIPRENDI")!;
  assert.deepEqual(second.slice(0, 3), first);
  assert.match(JSON.stringify(second[4]), /RIPRENDI/, "serve di nuovo: l'ultimo messaggio e' una risposta");
});

test("un esempio di chiamata nella risposta non viene eseguito, una chiamata vera scritta come testo si'", async () => {
  const markup = '<invoke name="read_file"><parameter name="path">sub/a.txt</parameter></invoke>';
  assert.deepEqual((await converse("anthropic", [say("Si scrive cosi':\n```xml\n" + markup + "\n```")])).tools, []);
  assert.deepEqual((await converse("anthropic", [say("Leggo.\n" + markup)])).tools, ["read_file"]);
});

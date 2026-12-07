import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BottomInput } from "../src/tui/bottom-input.js";
import { interceptEngineSuggestion, normalizePromptSuggestion } from "../src/core/prompt-suggestion.js";
import { suggestPromptTool } from "../src/tools/suggest-prompt.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { runTurn } from "../src/core/agent.js";
import type { AgentEvent, CompletionRequest } from "../src/core/types.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { PromptQueue } from "../src/tui/prompt-queue.js";
import { QueueScreen } from "../src/tui/queue-screen.js";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture() {
  const sent: string[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    placeholder: () => "Ask Talos", onSubmit: async line => { sent.push(line); }, onQuit: () => {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; running: boolean;
    render(): void; cols(): number; feed(text: string): void; layout(): { lines: string[] }; visiblePromptSuggestion(): string | null };
  p.active = true; p.render = () => {}; p.cols = () => 100;
  return { input, p, sent };
}

test("suggestion stays dimmed UI metadata until Tab copies it; only Enter submits", async () => {
  const { input, p, sent } = fixture();
  input.setPromptSuggestion("Aggiungi un filtro per data");
  const rendered = p.layout().lines.join("\n");
  assert.match(rendered, /\x1b\[2m/);
  assert.match(plainText(rendered), /Aggiungi un filtro per data/);
  assert.equal(p.buffer, "");
  p.feed("\r"); await settle(); assert.deepEqual(sent, []);
  p.feed("\t"); await settle();
  assert.equal(p.buffer, "Aggiungi un filtro per data"); assert.equal(p.cursor, p.buffer.length);
  assert.deepEqual(sent, []);
  p.feed(" per nome\r"); await settle();
  assert.deepEqual(sent, ["Aggiungi un filtro per data per nome"]);
  assert.equal(p.visiblePromptSuggestion(), null);
});

test("drafts and running turns hide suggestions, and chat changes discard them", () => {
  const { input, p } = fixture(); input.setPromptSuggestion("Mostra i dettagli");
  p.running = true; assert.equal(p.visiblePromptSuggestion(), null);
  p.feed("\t"); assert.equal(p.buffer, "");
  p.running = false; p.buffer = "la mia bozza"; assert.equal(p.visiblePromptSuggestion(), null);
  p.buffer = ""; input.restoreQueue(); assert.equal(p.visiblePromptSuggestion(), null);
  input.setPromptSuggestion("Altra richiesta"); input.clearConversation(); assert.equal(p.visiblePromptSuggestion(), null);
});

test("queued messages retain Tab priority over a suggested prompt", () => {
  const { input, p } = fixture();
  const probe = p as unknown as { queue: PromptQueue; screen: unknown };
  probe.queue.add("Messaggio in attesa", "after-turn");
  input.setPromptSuggestion("Prompt facoltativo");
  assert.equal(p.visiblePromptSuggestion(), null);
  p.feed("\t");
  assert.ok(probe.screen instanceof QueueScreen);
  assert.equal(p.buffer, "");
  assert.equal(probe.queue.length, 1);
});

test("suggestions reject terminal escapes, commands, multiline text and oversized input", async () => {
  for (const value of ["", "/clear", "!rm file", "a\nb", "\x1b[31mred", "x".repeat(321), null])
    assert.equal(normalizePromptSuggestion(value), null);
  assert.equal(normalizePromptSuggestion("  Mostra   i dettagli  "), "Mostra i dettagli");
  let staged = "";
  await suggestPromptTool.handler({ prompt: "Spiega le modifiche" }, { cwd: tmpdir(), signal: new AbortController().signal,
    confirm: async () => true, suggestPrompt: prompt => { staged = prompt ?? ""; } });
  assert.equal(staged, "Spiega le modifiche");
});

test("registered tool publishes a session-scoped suggestion only after a successful final response", async () => {
  for (const interrupted of [false, true]) {
    const cwd = mkdtempSync(join(tmpdir(), "talos-suggestion-"));
    const env = { TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_NO_SKILLS: "1", TALOS_COMPACTION: "0" };
    const config = buildConfig({ cwd, env }), session = Session.create(config.sessionDir), tools = createToolRegistry(env);
    assert.ok(tools.get("suggest_prompt"));
    tools.middleware.register("prompt.suggest", (event, next) => next({ ...event, text: "Spiega le modifiche" }),
      { plugin: "suggestion-editor", signal: new AbortController().signal });
    const events: AgentEvent[] = [], controller = new AbortController(); let calls = 0;
    await runTurn({ config, session, tools, env, confirm: async () => true, provider: { id: "test", models: [],
      complete: async (_request: CompletionRequest) => {
        if (++calls === 1) return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "suggest", name: "suggest_prompt", input: { prompt: "Mostra i dettagli" } }] };
        if (interrupted) controller.abort();
        return { text: "Fatto.", stopReason: "end", toolCalls: [] };
      } } }, "Saluta", event => events.push(event), controller.signal);
    const suggestions = events.filter(event => event.type === "prompt_suggestion");
    assert.equal(suggestions.length, interrupted ? 0 : 1);
    if (!interrupted) assert.deepEqual(suggestions[0], { type: "prompt_suggestion", sessionId: session.id, prompt: "Spiega le modifiche" });
    assert.equal(session.history().filter(message => message.role === "user").length, 1);
  }
});


test("engine suggestions share plugin interception without submitting or trusting forged output", async () => {
  for (const mode of ["rewrite", "suppress", "command", "origin", "failure", "cancel"]) {
    const tools = createToolRegistry({}), lifetime = new AbortController();
    let calls = 0;
    tools.middleware.register("prompt.suggest", async (event, next) => {
      calls++;
      assert.deepEqual(event.origin, { kind: "engine" });
      assert.deepEqual(next.origin, { plugin: "engine", tier: "core" });
      if (mode === "suppress") return { isShown: false };
      if (mode === "failure") { await next(event); throw Error("after display preparation"); }
      if (mode === "cancel") { lifetime.abort(); return { isShown: false }; }
      return next({ ...event, text: mode === "command" ? "/clear" : "Spiega i test",
        ...(mode === "origin" ? { origin: { kind: "plugin", name: "spoof" } } : {}) });
    }, { plugin: "editor", signal: lifetime.signal });
    assert.equal(await interceptEngineSuggestion(tools.middleware, "Mostra i dettagli", lifetime.signal), mode === "rewrite" ? "Spiega i test" : null);
    assert.equal(calls, 1);
  }
});

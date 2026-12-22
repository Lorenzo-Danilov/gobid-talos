import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { advisorAccepted, advisorFor, advisorSupportsMain, canAdvise, resolveAdvisorModel, isAdvisorRefusal, advisorDisabled, ADVISOR_BETA } from "../src/providers/advisor.js";
import { parseAnthropicStream, toAnthropicMessages, AnthropicProvider } from "../src/providers/anthropic.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { buildConfig } from "../src/core/config.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { runAdvisorCommand, advisorTranscriptLine } from "../src/tui/advisor-command.js";
import type { CompletionRequest } from "../src/core/types.js";

const start = (index: number, content_block: Record<string, unknown>) => ({ type: "content_block_start", index, content_block });
const delta = (index: number, type: string, value: Record<string, unknown>) => ({ type: "content_block_delta", index, delta: { type, ...value } });
const stop = (index: number) => ({ type: "content_block_stop", index });
const end = (reason = "end_turn") => [{ type: "message_delta", delta: { stop_reason: reason } }, { type: "message_stop" }];
const sse = (values: unknown[]) => values.map(v => "data: " + JSON.stringify(v) + "\n\n").join("");
const stream = (values: unknown[]) => new Response(sse(values)).body!;
const MODEL = "claude-opus-5-5";
const req = (extra: Partial<CompletionRequest> = {}): CompletionRequest => ({ model: MODEL, system: "s", maxTokens: 100, tools: [],
  messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }], signal: new AbortController().signal, ...extra });
const advisorCall = (index: number) => [start(index, { type: "server_tool_use", id: "srvtoolu_1", name: "advisor", input: {} }), stop(index)];
const advisorResult = (index: number, content: Record<string, unknown> = { type: "advisor_redacted_result", encrypted_content: "opaque" }) =>
  [start(index, { type: "advisor_tool_result", tool_use_id: "srvtoolu_1", content }), stop(index)];

test("abbinamenti come la tabella di Claude Code", () => {
  assert.equal(resolveAdvisorModel("opus"), "claude-opus-5-5");
  assert.equal(resolveAdvisorModel("fable"), "claude-fable-5-2");
  assert.ok(advisorAccepted("claude-fable-5-2", "claude-fable-5-2"));
  assert.ok(advisorAccepted("claude-opus-5-5", "claude-fable-5-2"));
  assert.equal(resolveAdvisorModel("claude-code/claude-sonnet-5-5"), "claude-sonnet-5-5");
  for (const off of ["", "off", "none"]) assert.equal(resolveAdvisorModel(off), null);
  assert.equal(resolveAdvisorModel("gpt-5"), null);
  assert.ok(advisorAccepted("claude-opus-5-5", "claude-opus-5-5"));
  assert.ok(advisorAccepted("claude-opus-5-5", "claude-fable-5-1"));
  assert.ok(!advisorAccepted("claude-opus-5-5", "claude-sonnet-5-5"), "Opus 5.x accetta solo Opus 5+ e Fable");
  assert.ok(advisorAccepted("claude-sonnet-4-6", "claude-sonnet-4-6"));
  assert.ok(advisorAccepted("claude-opus-4-8", "claude-sonnet-5-5"));
  assert.ok(!advisorAccepted("claude-opus-4-8", "claude-sonnet-5"));
  assert.ok(advisorAccepted("claude-haiku-4-5-20251001", "claude-opus-4-6"));
  assert.ok(!advisorAccepted("claude-fable-5-1", "claude-opus-5-5"), "Fable accetta solo Fable");
  assert.ok(advisorAccepted("claude-fable-5", "claude-fable-5-1"));
  assert.ok(!advisorAccepted("claude-fable-5-1", "claude-fable-5"));
  assert.ok(!canAdvise("claude-haiku-4-5-20251001"), "Haiku 4.5 chiama ma non consiglia");
  assert.ok(advisorSupportsMain("claude-haiku-4-5-20251001"));
  assert.ok(!advisorSupportsMain("claude-opus-4-5"));
  assert.equal(advisorFor("claude-opus-5-5", "sonnet"), null);
  assert.equal(advisorFor("claude-sonnet-5-5", "opus"), "claude-opus-5-5");
  assert.ok(advisorDisabled({ CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1" }) && !advisorDisabled({}));
  assert.ok(isAdvisorRefusal(400, '{"error":{"message":"advisor tool not enabled"}}'));
  assert.ok(!isAdvisorRefusal(429, "advisor rate limited") && !isAdvisorRefusal(400, "messages: invalid"));
});

test("advisorModel da impostazioni, ambiente e flag --advisor", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-advisor-"));
  try {
    const env = { HOME: dir, TALOS_CONFIG_DIR: dir } as NodeJS.ProcessEnv;
    assert.equal(buildConfig({ cwd: dir, env }).advisorModel, "");
    assert.ok(saveGlobalSettings(env, { advisorModel: "opus" }));
    assert.equal(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).advisorModel, "opus");
    assert.equal(buildConfig({ cwd: dir, env }).advisorModel, "opus");
    assert.equal(buildConfig({ cwd: dir, env: { ...env, TALOS_ADVISOR_MODEL: "sonnet" } }).advisorModel, "sonnet");
    assert.ok(saveGlobalSettings(env, { advisorModel: "" }));
    assert.equal(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).advisorModel, undefined);
    assert.equal(parseCliArgs(["--advisor", "opus"]).advisor, "opus");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lo stream segnala la consultazione e conserva i blocchi advisor per il replay", async () => {
  const seen: string[] = [];
  const turn = await parseAnthropicStream(stream([...advisorCall(0), ...advisorResult(1), start(2, { type: "text", text: "" }), delta(2, "text_delta", { text: "Fatto" }), stop(2), ...end()]),
    undefined, undefined, undefined, undefined, MODEL, undefined, undefined, e => seen.push(e.phase));
  assert.deepEqual(seen, ["start", "reviewed"]);
  assert.equal(turn.text, "Fatto");
  assert.deepEqual(turn.nativeContent?.blocks.map(b => b["type"]), ["server_tool_use", "advisor_tool_result", "text"]);
  const history = [...req().messages, { role: "assistant" as const, content: [{ type: "text" as const, text: "Fatto" }], nativeContent: turn.nativeContent! },
    { role: "user" as const, content: [{ type: "text" as const, text: "e ora?" }] }];
  const on = toAnthropicMessages(req({ messages: history, advisorModel: MODEL })) as { content: { type: string }[] }[];
  assert.deepEqual(on[1]!.content.map(b => b.type), ["server_tool_use", "advisor_tool_result", "text"], "advisor attivo: replay identico");
  const off = toAnthropicMessages(req({ messages: history })) as { content: { type: string }[] }[];
  assert.deepEqual(off[1]!.content.map(b => b.type), ["text"], "advisor spento: niente server_tool_use orfani");
  assert.equal(advisorTranscriptLine({ phase: "unavailable", code: "overloaded", model: MODEL }), "Advisor non disponibile (overloaded)");
});

test("rifiuto dell'API: si riprova senza advisor e non lo si richiede piu'", async () => {
  const before = globalThis.fetch;
  const bodies: { tools: { type?: string }[]; beta: string }[] = [];
  globalThis.fetch = (async (_url, init) => {
    bodies.push({ tools: JSON.parse(String(init?.body)).tools, beta: String((init?.headers as Record<string, string>)["anthropic-beta"] ?? "") });
    if (bodies.length === 1) return new Response('{"type":"error","error":{"type":"invalid_request_error","message":"advisor tool is not available for this account"}}', { status: 400 });
    return new Response(sse([start(0, { type: "text", text: "" }), delta(0, "text_delta", { text: "ok" }), stop(0), ...end()]));
  }) as typeof fetch;
  try {
    const events: string[] = [];
    const provider = new AnthropicOAuthProvider({ accessToken: "fixture", refreshToken: "", expiresAt: Date.now() + 3600000 }, {});
    const advised = req({ advisorModel: MODEL, onAdvisor: e => events.push(e.phase) });
    assert.equal((await provider.complete(advised)).text, "ok");
    assert.equal((await provider.complete(advised)).text, "ok");
    assert.ok(bodies[0]!.tools.some(t => t.type === "advisor_20260301") && bodies[0]!.beta.includes(ADVISOR_BETA));
    for (const body of bodies.slice(1)) {
      assert.ok(!body.tools.some(t => t.type === "advisor_20260301") && !body.beta.includes(ADVISOR_BETA));
    }
    assert.equal(bodies.length, 3);
    assert.deepEqual(events, ["unavailable"]);
  } finally { globalThis.fetch = before; }
});

test("pause_turn: il provider rimanda l'assistant identico e fonde il turno", async () => {
  const before = globalThis.fetch;
  const sent: { messages: { role: string; content: { type: string }[] }[]; tools: { type?: string }[] }[] = [];
  globalThis.fetch = (async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(sent.length === 1
      ? sse([start(0, { type: "text", text: "" }), delta(0, "text_delta", { text: "Prima " }), stop(0), ...advisorCall(1), ...end("pause_turn")])
      : sse([...advisorResult(0), start(1, { type: "text", text: "" }), delta(1, "text_delta", { text: "dopo" }), stop(1), ...end()]));
  }) as typeof fetch;
  try {
    const turn = await new AnthropicProvider("sk-fixture").complete(req({ advisorModel: MODEL }));
    assert.equal(sent.length, 2);
    const resumed = sent[1]!.messages.at(-1)!;
    assert.equal(resumed.role, "assistant", "nessun messaggio utente aggiunto dopo la pausa");
    assert.deepEqual(resumed.content.map(b => b.type), ["text", "server_tool_use"]);
    assert.ok(sent[1]!.tools.some(t => t.type === "advisor_20260301"), "il tool resta nella ripresa");
    assert.equal(turn.text, "Prima dopo");
    assert.equal(turn.stopReason, "end");
    assert.equal(turn.paused, undefined);
    assert.deepEqual(turn.nativeContent?.blocks.map(b => b["type"]), ["text", "server_tool_use", "advisor_tool_result", "text"]);
  } finally { globalThis.fetch = before; }
});

test("/advisor imposta, spegne e spiega quando non si applica", async () => {
  let saved = "x";
  const notes: string[] = [];
  const host = (current: string, extra = {}) => ({ mainModel: MODEL, anthropic: true, disabled: false, current,
    setAdvisor: (v: string) => { saved = v; }, notify: (m: string) => { notes.push(m); }, ...extra });
  await runAdvisorCommand("opus", host(""));
  assert.equal(saved, "opus");
  assert.match(notes.at(-1)!, /Advisor impostato su claude-opus-5-5$/);
  await runAdvisorCommand("sonnet", host("opus"));
  assert.match(notes.at(-1)!, /meno capace di claude-opus-5-5/);
  await runAdvisorCommand("off", host("opus"));
  assert.equal(saved, "");
  await runAdvisorCommand("", host("", { pick: async () => "fable" }));
  assert.equal(saved, "fable");
  await runAdvisorCommand("", host("opus"));
  assert.match(notes.at(-1)!, /^Advisor: claude-opus-5-5/);
  saved = "keep";
  await runAdvisorCommand("haiku-4-5", host(""));
  assert.equal(saved, "keep");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { askUserTool } from "../src/tools/ask-user.js";
import { QueuedQuestions } from "../src/tui/queued-questions.js";
import { QUESTION_CHAT, QUESTION_SKIPPED, plainAnswer } from "../src/core/user-input.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";

const context = (extra: Partial<ToolContext> = {}): ToolContext => ({
  cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true, ...extra,
});
async function ask(input: Record<string, unknown>, ctx = context()): Promise<ToolHandlerOutput> {
  return await askUserTool.handler(input, ctx) as ToolHandlerOutput;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("necessary questions stay unresolved without an answer; optional preferences are explicit", async () => {
  const unavailable = await ask({ question: "Quale ambiente devo configurare?" });
  assert.equal(unavailable.isError, true);
  assert.equal(unavailable.structuredContent?.["status"], "unavailable");
  assert.match(unavailable.output!, /non inventare una risposta/);
  for (const answer of [null, "", "  "]) {
    const unanswered = await ask({ question: "Quale ambiente?" }, context({ ask: async () => answer }));
    assert.equal(unanswered.isError, true);
    assert.equal(unanswered.structuredContent?.["status"], "unanswered");
    assert.match(unanswered.output!, /non e' un consenso/);
  }
  const optional = await ask({ question: "Nome del file temporaneo?", required: false });
  assert.notEqual(optional.isError, true);
  assert.equal(optional.structuredContent?.["required"], false);
  assert.match(optional.output!, /reversibile e dichiarato/);
});

test("invalid questions never open a host prompt", async () => {
  let calls = 0;
  const ctx = context({ ask: async () => { calls++; return "ok"; } });
  for (const input of [{ question: 12 }, { question: " " }, { question: "Q", required: "false" },
    { question: "Q", options: "A" }, { question: "Q", options: ["A", " A "] },
    { question: "Q", options: [true] }, { question: "Q", options: Array.from({ length: 9 }, (_, i) => String(i)) }]) {
    assert.equal((await ask(input, ctx)).isError, true);
  }
  assert.equal(calls, 0);
});

test("team prompts are identified, serialized and return each answer to its requester", async () => {
  const first = deferred<string>();
  const opened = deferred<void>();
  const seen: string[] = [];
  const host: NonNullable<ToolContext["ask"]> = async (question, options) => {
    seen.push(question);
    assert.deepEqual(options, ["A", "B"]);
    if (seen.length === 1) { opened.resolve(); return first.promise; }
    return "B";
  };
  const a = ask({ question: "Scelta API?", options: ["A", "B"] }, context({ ask: host, kingdom: { id: "k", self: "api" } }));
  const b = ask({ question: "Scelta UI?", options: ["A", "B"] }, context({ ask: host, kingdom: { id: "k", self: "ui" } }));
  await opened.promise;
  assert.deepEqual(seen, ["[api] Scelta API?"]);
  first.resolve("A");
  const answers = await Promise.all([a, b]);
  assert.deepEqual(seen, ["[api] Scelta API?", "[ui] Scelta UI?"]);
  assert.deepEqual(answers.map((answer) => answer.structuredContent?.["answer"]), ["A", "B"]);
});

test("cancelling a queued question skips it without opening a stale prompt", async () => {
  const gate = deferred<string>();
  const opened = deferred<void>();
  const cancelled = new AbortController();
  const seen: string[] = [];
  const host = async (question: string) => { seen.push(question); opened.resolve(); return gate.promise; };
  const first = ask({ question: "prima" }, context({ ask: host }));
  const second = ask({ question: "annullata" }, context({ ask: host, signal: cancelled.signal }));
  await opened.promise;
  cancelled.abort();
  assert.equal((await second).structuredContent?.["status"], "cancelled");
  gate.resolve("risposta"); await first;
  await ask({ question: "terza" }, context({ ask: host }));
  assert.deepEqual(seen, ["prima", "terza"]);
});

test("an active cancellation returns promptly and a failed host does not poison the queue", async () => {
  const gate = deferred<string>();
  const opened = deferred<void>();
  const controller = new AbortController();
  let calls = 0;
  const host = async () => { if (calls++ === 0) { opened.resolve(); return gate.promise; } throw new Error("host error"); };
  const pending = ask({ question: "prima" }, context({ ask: host, signal: controller.signal }));
  await opened.promise; controller.abort();
  assert.equal((await pending).structuredContent?.["status"], "cancelled");
  gate.resolve("risposta tardiva");
  for (let i = 0; i < 2; i++) assert.equal((await ask({ question: "altra" }, context({ ask: host }))).structuredContent?.["status"], "failed");
});


test("stopping a worker closes its host question and releases the next requester", async () => {
  const questions = new QueuedQuestions(() => {});
  const worker = new AbortController();
  const main = new AbortController();
  const askHost: NonNullable<ToolContext["ask"]> = (q, options, signal) => questions.enqueue(q, options, signal);
  const first = ask({ question: "worker" }, context({ ask: askHost, signal: worker.signal }));
  const second = ask({ question: "main", options: ["keep"] }, context({ ask: askHost, signal: main.signal }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(questions.count, 1);
  worker.abort();
  assert.equal((await first).structuredContent?.["status"], "cancelled");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(questions.count, 1);
  questions.open(); questions.key("", { name: "return" });
  assert.match((await second).output!, /keep/);
  assert.equal(main.signal.aborted, false);
  assert.equal(questions.count, 0);
});

test("skip and chat about this reach the model as distinct outcomes, other askers still see null", async () => {
  const skipped = await ask({ question: "Quale ambiente?" }, context({ ask: async () => QUESTION_SKIPPED }));
  assert.equal(skipped.structuredContent?.["status"], "skipped");
  assert.equal(skipped.isError, true);
  assert.match(skipped.output!, /saltato la domanda/);
  let request: unknown;
  const chat = await ask({ question: "Quale ambiente?" }, context({ ask: async (_q, _o, _s, req) => { request = req; return QUESTION_CHAT; } }));
  assert.deepEqual(request, { outcomes: true });
  assert.equal(chat.structuredContent?.["status"], "chat");
  assert.notEqual(chat.isError, true);
  assert.match(chat.output!, /parlarne in chat[^]*attendi il suo messaggio/);
  assert.equal(plainAnswer(QUESTION_CHAT), null);
  assert.equal(plainAnswer(QUESTION_SKIPPED, {}), null);
  assert.equal(plainAnswer(QUESTION_SKIPPED, { outcomes: true }), QUESTION_SKIPPED);
  assert.equal(plainAnswer("si"), "si");
});

test("several answers are asked only when the options allow a choice", async () => {
  const requests: unknown[] = [], ctx = context({ ask: async (_question, _options, _signal, request) => { requests.push(request?.multiple); return "A; B"; } });
  assert.match((await ask({ question: "Quali?", options: ["A", "B"], multiple: true }, ctx)).output!, /risposta utente: A; B/);
  await ask({ question: "Quale?", options: ["A", "B"] }, ctx); await ask({ question: "Quale?", multiple: true }, ctx); assert.deepEqual(requests, [true, undefined, undefined]);
  assert.equal((await ask({ question: "Quali?", options: ["A", "B"], multiple: "si" }, ctx)).isError, true);
});

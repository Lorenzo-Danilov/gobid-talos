import { test } from "node:test";
import assert from "node:assert/strict";
import { askSideQuestion, sideQuestionContext } from "../src/core/side-question.js";
import type { Message, Provider } from "../src/core/types.js";

const history: Message[] = [
  { role: "user", content: [{ type: "text", text: "sistema il login" }] },
  { role: "assistant", content: [{ type: "tool_call", id: "c", name: "read_file", input: {} }] },
  { role: "tool", content: [{ type: "tool_result", callId: "c", output: "contenuto del file" }] },
];

test("la domanda a lato vede un estratto della conversazione, senza strumenti, e non la modifica", async () => {
  let request: Parameters<Provider["complete"]>[0] | undefined;
  const provider: Provider = { id: "p", models: ["m"], async complete(req) { request = req; return { text: " risposta breve ", toolCalls: [], stopReason: "end" }; } };
  const before = JSON.stringify(history);
  const answer = await askSideQuestion(provider, { model: "m", question: "che file stai leggendo?", history, signal: new AbortController().signal, sessionId: "s1" });
  assert.equal(answer, "risposta breve");
  assert.deepEqual(request!.tools, []);
  assert.equal(request!.usagePurpose, "auxiliary");
  assert.equal(request!.sessionId, "btw-s1");
  const prompt = (request!.messages[0]!.content[0] as { text: string }).text;
  assert.match(prompt, /sistema il login/);
  assert.match(prompt, /strumento read_file/);
  assert.match(prompt, /Domanda a lato: che file stai leggendo\?/);
  assert.equal(JSON.stringify(history), before);
});

test("l'estratto rispetta il tetto di caratteri tenendo la parte piu' recente", () => {
  const long: Message[] = Array.from({ length: 50 }, (_, i) => ({ role: "user", content: [{ type: "text", text: `messaggio ${i} ` + "x".repeat(200) }] }));
  const context = sideQuestionContext(long, 1000);
  assert.ok(context.length <= 1100);
  assert.match(context, /messaggio 49/);
  assert.doesNotMatch(context, /messaggio 0 /);
});

test("un errore del provider diventa un errore della domanda", async () => {
  const provider: Provider = { id: "p", models: ["m"], async complete() { return { text: "limite", toolCalls: [], stopReason: "error" }; } };
  await assert.rejects(askSideQuestion(provider, { model: "m", question: "q", history: [], signal: new AbortController().signal }), /limite/);
});

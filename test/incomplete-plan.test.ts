import { test } from "node:test";
import assert from "node:assert/strict";
import { incompletePlanPrompt, incompletePlanQuestion, incompletePlanTasks } from "../src/tui/incomplete-plan.js";
import { QUESTION_CHAT, QUESTION_SKIPPED } from "../src/core/user-input.js";

const message = "Task incompleto: restano rilascio-0-1-21/T04 (running). Il turno e' stato fermato senza dichiarare un falso completamento; riprendilo nella stessa sessione.";

test("the incomplete-plan stop becomes a question with confirm and continue choices", () => {
  const tasks = incompletePlanTasks(message);
  assert.deepEqual(tasks, ["rilascio-0-1-21/T04 (running)"]);
  assert.deepEqual(incompletePlanTasks("altro errore"), []);
  const question = incompletePlanQuestion(tasks);
  assert.match(question.title, /rilascio-0-1-21\/T04/);
  assert.doesNotMatch(question.title, /running/);
  assert.equal(question.options.length, 2);
  assert.match(incompletePlanPrompt(question.options[0]!, tasks)!, /rilascio-0-1-21\/T04.*(prove|evidence)/);
  assert.match(incompletePlanPrompt(question.options[1]!, tasks)!, /rilascio-0-1-21\/T04/);
  assert.equal(incompletePlanPrompt("  pubblica anche la nota  ", tasks), "pubblica anche la nota");
  for (const answer of [null, QUESTION_SKIPPED, QUESTION_CHAT, "  "]) assert.equal(incompletePlanPrompt(answer, tasks), null);
  const many = incompletePlanQuestion(["a/T01 (pending)", "a/T02 (running)"]);
  assert.match(many.title, /a\/T01, a\/T02/);
});

test("the chat asks the question and sends the chosen prompt to the model", async () => {
  const { makeSink } = await import("../src/tui/repl.js");
  const asked: { title: string; options?: readonly string[] }[] = [], sent: string[] = [], written: string[] = [];
  const ctl = { write: (text: string) => { written.push(text); }, setStatus: () => {}, setTokens: () => {}, logLength: () => written.length, refresh: () => {},
    setCompacting: () => {}, setStatusTool: () => {}, setRoomStatus: () => {}, setSessionNaming: () => {}, setLogLine: () => {}, getLogLine: () => "",
    acceptQueuedMessage: () => undefined, pauseQueuedMessages: () => {}, review: undefined,
    queueQuestion: async (title: string, options?: readonly string[]) => { asked.push({ title, options }); return options![0]!; },
    submitExternal: (line: string) => { sent.push(line); return true; } };
  const theme = new Proxy({}, { get: () => (s: string) => s }) as never;
  makeSink(theme, () => 80, process.cwd(), {}, ctl as never)({ type: "error", message });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(asked.length, 1);
  assert.match(asked[0]!.title, /T04/);
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /T04/);
  assert.doesNotMatch(written.join(""), /Errore:|Error:/);
});

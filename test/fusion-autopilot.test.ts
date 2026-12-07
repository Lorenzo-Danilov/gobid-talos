import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseStep, parseFieldAnswer, parsePageSummary, runAutopilot } from "../src/fusion/autopilot.js";
import { parseJevResponse, type JevClient, type JevOutcome, type JevQuestion } from "../src/fusion/jev.js";

const SUMMARY = (query = "") => `Page Title: Amazon.it
URL: https://www.amazon.it/
Snapshot:
- generic [ref=e1]:
  - link "Amazon.it" [ref=e2] [cursor=pointer]:
    - /url: /ref=nav_logo
  - searchbox "Cerca Amazon.it" [ref=e5]${query ? `: ${query}` : ""}
  - button "Vai" [ref=e6] [cursor=pointer]
  - button "Disabled one" [disabled] [ref=e7]
  - checkbox "Prime" [checked] [ref=e8]
  - heading "Offerte del giorno" [level=2] [ref=e9]
  - text: Spedizione gratuita
  - link "Apple AirTag" [ref=e10]:
    - /url: /dp/B0
`;

test("page summaries become an indexed table of enabled controls plus visible text", () => {
  const page = parsePageSummary(SUMMARY("laptop"));
  assert.equal(page.title, "Amazon.it");
  assert.equal(page.url, "https://www.amazon.it/");
  assert.deepEqual(page.elements.map(element => [element.index, element.ref, element.role, element.name]), [
    ["1", "e5", "searchbox", "Cerca Amazon.it"], ["2", "e8", "checkbox", "Prime"], ["3", "e6", "button", "Vai"],
    ["4", "e2", "link", "Amazon.it"], ["5", "e10", "link", "Apple AirTag"]]);
  assert.equal(page.elements[0]!.value, "laptop");
  assert.equal(page.elements[1]!.state, "checked");
  assert.match(page.text, /Offerte del giorno/);
  assert.match(page.text, /Spedizione gratuita/);
});

function scripted(pick: (id: string, labels: string[], call: number) => string): JevClient & { calls: number } {
  const client = {
    calls: 0,
    transport: { kind: "openrouter" as const, url: "x", model: "jev", authorization: "" },
    async ask(_state: unknown, questions: Readonly<Record<string, JevQuestion>>): Promise<JevOutcome> {
      const call = client.calls++;
      const answers: Record<string, unknown> = {};
      for (const [id, question] of Object.entries(questions)) {
        if (question.type !== "choice") continue;
        const labels = Object.keys(question.criteria);
        const chosen = pick(id, labels, call);
        const top = labels.length === 1 ? 1 : 0.9;
        answers[id] = { type: "choice", choice: chosen, confidence: 0.9,
          probabilities: Object.fromEntries(labels.map(label => [label, label === chosen ? top : 0.1 / (labels.length - 1)])) };
      }
      const parsed = parseJevResponse({ model: "jev-1.13.0", answers }, questions);
      return parsed ? { ok: true, result: { ...parsed, latencyMs: 3 } } : { ok: false, reason: "invalid" };
    },
  };
  return client;
}

test("one Jev request picks the operation and its target from the matching head", async () => {
  const page = parsePageSummary(SUMMARY());
  const jev = scripted((id, labels) => id === "operation" ? "TYPE_TEXT" : id === "type_target" ? labels[0]! : labels[labels.length - 1]!);
  const step = await chooseStep(jev, "search laptops", page, []);
  assert.equal(jev.calls, 1);
  assert.ok(!("error" in step));
  assert.equal(step.operation, "TYPE_TEXT");
  assert.equal(step.element?.ref, "e5");
  assert.equal(page.elements.find(element => element.ref === "e5")?.index, "1");
});

test("autopilot loop types with the Fusion model, clicks, and stops on DONE", async () => {
  let query = "";
  const invoked: string[] = [];
  const jev = scripted((id, labels, call) => {
    if (id === "operation") return ["TYPE_TEXT", "CLICK", "DONE"][call] ?? "DONE";
    if (id === "type_target") return labels.find(label => label === "2") ?? labels[0]!;
    return labels.find(label => label === "3") ?? labels[0]!;
  });
  const result = await runAutopilot({
    goal: "search laptops on amazon", pageId: "p1", maxSteps: 10, jev,
    writeField: async ({ field }) => field.role === "searchbox" ? { text: "laptop", submit: false } : null,
    invoke: async (name, input) => {
      invoked.push(`${name}:${String(input["ref"] ?? input["key"] ?? "")}`);
      if (name === "browser_type") query = String(input["text"]);
      return { output: name === "browser_read" ? SUMMARY(query) : "ok", isError: false };
    },
  });
  assert.equal(result.status, "done");
  assert.deepEqual(invoked, ["browser_read:", "browser_type:e5", "browser_read:", "browser_click:e6", "browser_read:"]);
  assert.equal(result.timings.length, 2);
  assert.match(result.history[0]!, /TYPE_TEXT .* = "laptop"/);
  assert.match(result.history[1]!, /CLICK \[3\] button "Vai"/);
});

test("autopilot hands back control when the goal gives no field value or Jev is unavailable", async () => {
  const typeFirst = scripted((id, labels) => id === "operation" ? "TYPE_TEXT" : labels.includes("2") ? "2" : labels[0]!);
  const noValue = await runAutopilot({ goal: "log in", pageId: "p", maxSteps: 5, jev: typeFirst, writeField: async () => null,
    invoke: async () => ({ output: SUMMARY(), isError: false }) });
  assert.equal(noValue.status, "blocked");
  assert.match(noValue.history[0]!, /skipped: the goal gives no value/);
  const down: JevClient = { transport: null, ask: async () => ({ ok: false, reason: "transport" }) };
  const offline = await runAutopilot({ goal: "x", pageId: "p", maxSteps: 5, jev: down, writeField: async () => null,
    invoke: async () => ({ output: SUMMARY(), isError: false }) });
  assert.match(offline.reason, /Jev unavailable/);
  assert.deepEqual(parseFieldAnswer('Sure: {"text": "laptop", "submit": true}'), { text: "laptop", submit: true });
  assert.equal(parseFieldAnswer('{"text": null}'), null);
});

test("an action with no visible effect is reported, not offered again, and three in a row stop the run", async () => {
  const offered: string[][] = [];
  const jev = scripted((id, labels) => {
    if (id === "operation") return "CLICK";
    if (id === "click_target") { offered.push(labels); return labels[0]!; }
    return labels[0]!;
  });
  const result = await runAutopilot({ goal: "open filters", pageId: "p", maxSteps: 10, jev, writeField: async () => null,
    invoke: async () => ({ output: SUMMARY(), isError: false }) });
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /changed nothing/);
  assert.match(result.history[0]!, /no visible change/);
  assert.notEqual(offered[1]![0], offered[0]![0]);
  assert.equal(offered[1]!.length, offered[0]!.length - 1);
});

test("waiting without any change is reported and WAIT is withdrawn until the page changes", async () => {
  const offered: string[][] = [];
  const jev = scripted((id, labels) => {
    if (id === "operation") { offered.push(labels); return labels.includes("WAIT") ? "WAIT" : "DONE"; }
    return labels[0]!;
  });
  const result = await runAutopilot({ goal: "see results", pageId: "p", maxSteps: 10, jev, writeField: async () => null,
    invoke: async () => ({ output: SUMMARY(), isError: false }) });
  assert.equal(result.status, "done");
  assert.match(result.history[0]!, /WAIT \(no visible change\)/);
  assert.equal(offered[1]!.includes("WAIT"), false);
});

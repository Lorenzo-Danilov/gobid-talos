import { test } from "node:test";
import assert from "node:assert/strict";
import { actionSpace, chooseFast, runFastAutopilot, type FastObservation } from "../src/fusion/autopilot-fast.js";
import { parseJevResponse, type JevClient, type JevOutcome, type JevQuestion } from "../src/fusion/jev.js";

const observation = (query = "", sorted = false): FastObservation => ({
  url: sorted ? "https://www.amazon.it/s?k=cuffie&s=price-asc-rank" : "https://www.amazon.it/",
  title: "Amazon.it", text: sorted ? "Price: Low to high results" : "Amazon home",
  actions: [
    { id: "e1", kind: "fill", node: 1, role: "searchbox", label: "Search Amazon.it", value: query },
    { id: "e2", kind: "click", node: 1, role: "searchbox", label: "Open Search Amazon.it", value: query },
    { id: "e3", kind: "click", node: 2, role: "button", label: "Go" },
    { id: "e4", kind: "select", node: 3, role: "combobox", label: "Sort by", value: "price-asc-rank", option: "Price: Low to high", current_value: "Featured" },
    { id: "e5", kind: "select", node: 3, role: "combobox", label: "Sort by", value: "review-rank", option: "Avg. Customer Review", current_value: "Featured" },
    { id: "scroll_down", kind: "scroll", label: "Scroll down" },
    { id: "wait", kind: "wait", label: "Wait for the page to update" },
  ],
});

test("the action space groups actions by element with one target head per operation", () => {
  const space = actionSpace(observation().actions);
  assert.equal(space.elements.length, 3);
  assert.deepEqual(space.elements[0]!["operations"], ["TYPE_TEXT", "CLICK"]);
  assert.deepEqual(Object.keys(space.targets["SELECT"]!), ["3:1", "3:2"]);
  assert.deepEqual(Object.keys(space.controls), ["SCROLL_DOWN", "WAIT"]);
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
      return parsed ? { ok: true, result: { ...parsed, latencyMs: 2 } } : { ok: false, reason: "invalid" };
    },
  };
  return client;
}

test("one request picks SELECT and its option target", async () => {
  const jev = scripted((id, labels) => id === "operation" ? "SELECT" : id === "select_target" ? "3:1" : labels[0]!);
  const choice = await chooseFast(jev, "sort by price", observation(), [], new Set());
  assert.ok(!("error" in choice));
  assert.equal(choice.operation, "SELECT");
  assert.equal(choice.action?.id, "e4");
  assert.equal(jev.calls, 1);
});

test("fast loop types with the Fusion model, sorts, and finishes with timings", async () => {
  let state = observation();
  const acted: string[] = [];
  const jev = scripted((id, labels, call) => {
    if (id === "operation") return ["TYPE_TEXT", "SELECT", "DONE"][call] ?? "DONE";
    if (id === "select_target") return "3:1";
    return labels[0]!;
  });
  const result = await runFastAutopilot({ goal: "search cuffie and sort by Price: Low to high", pageId: "p", maxSteps: 8, jev,
    writeField: async () => ({ text: "cuffie", submit: true }),
    invoke: async (name, input) => {
      if (name === "browser_fast_observe") return { output: JSON.stringify(state), isError: false };
      acted.push(`${name}:${String(input["actionId"] ?? input["key"])}`);
      if (name === "browser_type") state = observation("cuffie");
      if (input["actionId"] === "e4") state = observation("cuffie", true);
      return { output: "{}", isError: false };
    } });
  assert.equal(result.status, "done");
  assert.deepEqual(acted, ["browser_fast_act:e1", "browser_type:Enter", "browser_fast_act:e4"]);
  assert.match(result.history[0]!, /TYPE_TEXT \[1\] searchbox "Search Amazon.it" = "cuffie" \+ Enter/);
  assert.match(result.history[1]!, /SELECT \[3:1\] combobox "Sort by -> Price: Low to high"/);
  assert.equal(result.timings.length, 2);
});

test("a dropdown that ignores a selection is withdrawn whole so Jev uses the visible menu", async () => {
  const offered: string[][] = [];
  const jev = scripted((id, labels) => {
    if (id === "operation") { offered.push(labels); return labels.includes("SELECT") ? "SELECT" : "DONE"; }
    return labels[0]!;
  });
  const result = await runFastAutopilot({ goal: "sort by price", pageId: "p", maxSteps: 5, jev, writeField: async () => null,
    invoke: async name => ({ output: name === "browser_fast_observe" ? JSON.stringify(observation()) : "{}", isError: false }) });
  assert.equal(result.status, "done");
  assert.match(result.history[0]!, /use the visible menu/);
  assert.equal(offered[1]!.includes("SELECT"), false);
});

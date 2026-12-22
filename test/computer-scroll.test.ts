import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
type Request = { amount: number; axis: string; notches: number };
const scroll = require("../src/vendor/computer-use/computer-scroll.js") as {
  scrollRequest(raw: unknown): Request;
  scrollMotion(result: unknown, request: Request): { measured: boolean; moved?: boolean; atEdge?: boolean; before?: number; after?: number };
};
const scripts = require("../src/vendor/computer-use/computer-scripts.js") as { scrollScript(input: Record<string, unknown>): string };
type Tool = { name: string; handler: (input: Record<string, unknown>, ctx: unknown) => Promise<unknown> };
const host = require("../src/vendor/computer-use/computer-tools.js") as {
  computerUseTools(options: Record<string, unknown>): readonly Tool[];
};

test("scroll requests accept direction and wheel notches, and keep raw wheel units", () => {
  assert.deepEqual(scroll.scrollRequest({}), { amount: -600, axis: "vertical", notches: 5 });
  assert.deepEqual(scroll.scrollRequest({ direction: "down", amount: 3 }), { amount: -360, axis: "vertical", notches: 3 });
  assert.deepEqual(scroll.scrollRequest({ direction: "up", amount: 2 }), { amount: 240, axis: "vertical", notches: 2 });
  assert.deepEqual(scroll.scrollRequest({ direction: "down", amount: -4 }), { amount: -480, axis: "vertical", notches: 4 });
  assert.deepEqual(scroll.scrollRequest({ amount: 3 }), { amount: 360, axis: "vertical", notches: 3 });
  assert.deepEqual(scroll.scrollRequest({ amount: -600 }), { amount: -600, axis: "vertical", notches: 5 });
  assert.deepEqual(scroll.scrollRequest({ direction: "right" }), { amount: -600, axis: "horizontal", notches: 5 });
  assert.equal(scroll.scrollRequest({ amount: -999999 }).notches, 100);
  assert.deepEqual(scroll.scrollRequest({ direction: "down", amount: 100 }), { amount: -12000, axis: "vertical", notches: 100 });
  assert.deepEqual(scroll.scrollRequest({ amount: 240 }), { amount: 240, axis: "vertical", notches: 2 });
});

test("scroll motion tells a moved page from one already at the end or not measurable", () => {
  const down = scroll.scrollRequest({ direction: "down" });
  const out = (value: unknown) => ({ ok: true, output: JSON.stringify(value) });
  assert.deepEqual(scroll.scrollMotion(out({ x: 1, y: 2, before: { v: 10, h: 0 }, after: { v: 34.5, h: 0 } }), down),
    { measured: true, moved: true, atEdge: false, before: 10, after: 34.5, point: { x: 1, y: 2 } });
  assert.equal(scroll.scrollMotion(out({ before: { v: 100, h: 0 }, after: { v: 100, h: 0 } }), down).atEdge, true);
  const stuck = scroll.scrollMotion(out({ before: { v: 40, h: 0 }, after: { v: 40, h: 0 } }), down);
  assert.equal(stuck.moved, false);
  assert.equal(stuck.atEdge, false);
  assert.equal(scroll.scrollMotion(out({ before: null, after: null }), down).measured, false);
  assert.equal(scroll.scrollMotion({ ok: true, output: "" }, down).measured, false);
});

test("the scroll script centres on the window without a point, clamps inside it and sends one notch at a time", () => {
  const centred = scripts.scrollScript({ windowId: "1443700", amount: -360 });
  assert.match(centred, /\$hasPoint = \$false/);
  assert.match(centred, /GetWindowRect\(\[IntPtr\]\(\[Int64\]'1443700'\)/);
  assert.match(centred, /\$i -lt 3;/);
  assert.match(centred, /mouse_event\(2048,0,0,-120,/);
  assert.match(centred, /VerticalScrollPercent/);
  assert.match(centred, /\$poll -lt 8/);
  const pointed = scripts.scrollScript({ windowId: "7", x: -200, y: -1500, amount: 240, axis: "horizontal" });
  assert.match(pointed, /\$px = -200; \$py = -1500; \$hasPoint = \$true/);
  assert.match(pointed, /mouse_event\(4096,0,0,120,/);
  assert.match(pointed, /\[Math\]::Max\(\$left/);
});

test("computer_scroll and batch scroll work without a target on the attached window and report the measured position", async () => {
  const sent: Record<string, unknown>[] = [];
  let position = 10;
  const window = { windowId: "42", processId: 1, process: "chrome", title: "Pagina", visible: true, minimized: false,
    bounds: { x: 0, y: 0, width: 1200, height: 900 } };
  const tools = host.computerUseTools({ captureDesktop: async () => ({}), listWindows: async () => [window], desktopInfo: async () => ({}),
    inspectUI: async () => [], uiAction: async () => ({ ok: true }),
    performAction: async (action: string, input: Record<string, unknown>) => {
      if (action !== "scroll") return { ok: true };
      sent.push(input);
      const before = position;
      position = Math.min(100, position + 30);
      return { ok: true, output: JSON.stringify({ x: 600, y: 540, before: { v: before, h: 0 }, after: { v: position, h: 0 } }) };
    } });
  const tool = (name: string) => tools.find((item) => item.name === name)!;
  const ctx = { signal: new AbortController().signal, confirm: async () => true };
  const unattached = JSON.parse(String(await tool("computer_scroll").handler({ direction: "down" }, ctx)));
  assert.equal(unattached.ok, false);
  assert.equal(sent.length, 0);
  const attached = JSON.parse(String(await tool("computer_attach").handler({ window_id: "42" }, ctx)));
  assert.equal(attached.ok, true);
  const moved = JSON.parse(String(await tool("computer_scroll").handler({ direction: "down", amount: 3 }, ctx)));
  assert.equal(moved.ok, true);
  assert.equal(moved.moved, true);
  assert.equal(moved.positionAfter, 40);
  assert.deepEqual(sent[0], { amount: -360, windowId: "42" });
  const batch = JSON.parse(String(await tool("computer_batch").handler({ steps: [{ action: "scroll", direction: "down" }, { action: "scroll", amount: -5 }] }, ctx)));
  assert.equal(batch.completedCount, 2);
  assert.equal(batch.steps[0].moved, true);
  assert.equal(sent[2]!.amount, -600);
  const edge = JSON.parse(String(await tool("computer_scroll").handler({ direction: "down" }, ctx)));
  assert.equal(edge.atEdge, true);
  assert.match(edge.summary, /alla fine/);
});

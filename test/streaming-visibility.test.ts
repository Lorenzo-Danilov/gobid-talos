import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { makeSink } from "../src/tui/repl.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GenerationProgressTracker } from "../src/tui/generation-progress.js";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { AgentEvent } from "../src/core/types.js";

interface Probe { active: boolean; running: boolean; log: string[]; streamingRows: string[]; cols(): number; rows(): number; render(force?: boolean): void; }
function fixture(t: TestContext) {
  const review = new ReviewStore();
  const ui = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => { await new Promise(() => {}); }, onQuit: () => {} });
  const p = ui as unknown as Probe;
  p.cols = () => 100; p.rows = () => 30;
  const write = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  const overrides: [object, PropertyKey, unknown][] = [[BottomInput, "supported", () => true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  void ui.start();
  t.after(() => {
    ui.requestQuit(); review.sessions.conversations.reset();
    overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); });
    stdout.write = write;
  });
  return { ui, p, review, sink: makeSink(makeTheme(DEFAULT_UI), () => 100, process.cwd(), {}, ui) };
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("streamed assistant text is visible in the live area before it is committed, then moves to the log once", async t => {
  const { ui, p, sink } = fixture(t);
  p.running = true;
  sink({ type: "turn_start", turn: 1 } as AgentEvent);
  for (let i = 0; i < 200; i++) sink({ type: "text", delta: `word${i} ` });
  assert.equal(p.streamingRows.length, 0, "the preview is coalesced, not rendered per delta");
  await wait(200);
  assert.match(plainText(p.streamingRows.join("\n")), /word199/);
  assert.equal(p.log.length, 0, "nothing is committed to the transcript while the text is still arriving");
  ui.setStatus("Writing response");
  sink({ type: "tool_call", call: { id: "c1", name: "read_file", input: { path: "a.ts" } } } as AgentEvent);
  assert.equal(p.streamingRows.length, 0, "committing the text clears the preview");
  const committed = plainText(p.log.join("\n"));
  assert.equal((committed.match(/word199/g) ?? []).length, 1, "the text appears exactly once");
});

test("repeating the same status for every delta does not repaint", async t => {
  const { ui, p } = fixture(t);
  ui.setStatus("responding");
  let renders = 0;
  const render = p.render.bind(p);
  p.render = (force?: boolean) => { renders++; render(force); };
  for (let i = 0; i < 500; i++) { ui.setStatus("responding"); ui.setStatusTool(null); }
  assert.equal(renders, 0);
  ui.setStatus("another label");
  ui.setStatus("third label");
  await wait(60);
  assert.equal(renders, 1, "label changes inside one frame repaint once");
  assert.match(plainText(p.paintedRows.join("\n")), /third label/);
  ui.setStatus(null);
});

test("worker events repaint a main view at a relaxed rate, and a main event still gets its fast frame", async t => {
  const { ui, p, review } = fixture(t);
  review.sessions.record({ type: "kingdom", phase: "session", kingdomId: "team", sessionId: "w1", slug: "w1", state: "spawned", at: Date.now(), goal: "T" } as never);
  await wait(60);
  let renders = 0;
  const render = p.render.bind(p);
  p.render = (force?: boolean) => { renders++; render(force); };
  const start = Date.now();
  while (Date.now() - start < 600) { review.recordActor("w1", { type: "text", delta: "x " } as AgentEvent); await new Promise(resolve => setImmediate(resolve)); }
  assert.ok(renders <= 6, `worker deltas repainted ${renders} times in 600 ms`);
  const before = renders;
  review.recordActor("w1", { type: "text", delta: "y" } as AgentEvent);
  ui.setGenerationProgress({ tokens: 1, estimated: true, active: true, phase: "text" });
  await wait(60);
  assert.ok(renders > before, "a main-view change is not held back by the relaxed worker frame");
});

test("workers not on screen only count argument characters; the main tracker still parses file targets", () => {
  const delta = '{"mode":"program","code":"' + 'x'.repeat(30_000);
  const light = new GenerationProgressTracker({ parseArguments: false });
  const full = new GenerationProgressTracker();
  const a = light.observe({ type: "tool_delta", index: 0, name: "write_file", delta: '{"path":"src/a.ts","content":"' + 'x'.repeat(8000) } as AgentEvent);
  const b = full.observe({ type: "tool_delta", index: 0, name: "write_file", delta: '{"path":"src/a.ts","content":"' + 'x'.repeat(8000) } as AgentEvent);
  assert.match(a!.activity!, /src\/a\.ts/); assert.equal(b?.files?.[0]?.path, "src/a.ts");
  assert.ok(a!.tokens >= 2000 && a!.estimated && a!.phase === "tool");
  const done = light.observe({ type: "turn_end", stopReason: "end", usage: { inputTokens: 1, outputTokens: 42 } } as AgentEvent);
  assert.equal(done?.tokens, 42);
  assert.equal(done?.estimated, false);
  void delta;
  const sessions = new AgentSessions();
  sessions.record({ type: "kingdom", phase: "session", kingdomId: "k", sessionId: "s1", slug: "s1", state: "spawned", at: 1, goal: "g" } as never);
  sessions.record({ type: "tool_delta", index: 0, name: "write_file", delta: '{"path":"src/w.ts","content":"abc' } as AgentEvent, 2, "s1");
  assert.match(sessions.get("s1")?.activity ?? "", /src\/w\.ts/);
  assert.ok((sessions.get("s1")?.generation?.tokens ?? 0) > 0);
  assert.equal(sessions.get("s1")?.generation?.phase, "tool");
});

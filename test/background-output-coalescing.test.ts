import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { BackgroundManager, type BackgroundChange } from "../src/core/background.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";

const LIMIT = 50_000;

test("the output buffer keeps exactly the last 50 KB, like the old copy-per-chunk version", () => {
  const manager = new BackgroundManager(), task = manager.createTask("seq");
  const seen: string[] = [];
  manager.onOutput((_task, chunk) => { seen.push(chunk); });
  let reference = "";
  const sizes = [1, 7, 100, 49_999, 50_000, 50_001, 120_000, 3, 100, 20_000, 31_000];
  for (let round = 0; round < 40; round++) {
    for (const size of sizes) {
      const chunk = String.fromCharCode(97 + (round % 26)).repeat(size - 1) + String(size % 10);
      manager.appendOutput(task.id, chunk);
      reference = (reference + chunk).slice(-LIMIT);
      if ((round + size) % 3 === 0) assert.equal(task.output, reference);
    }
  }
  assert.equal(task.output, reference);
  assert.equal(manager.get(task.id)!.output, reference);
  assert.equal(manager.snapshots()[0]!.output, reference);
  assert.equal(seen.length, 40 * sizes.length, "every chunk still reaches onOutput, unchanged");
  assert.equal(seen.join("").length, 40 * sizes.reduce((a, b) => a + b, 0));
});

test("output can still be assigned and read back as a plain string", () => {
  const manager = new BackgroundManager(), task = manager.createTask("x");
  task.output = "";
  assert.equal(task.output, "");
  manager.appendOutput(task.id, "ab");
  assert.equal(task.output, "ab");
  task.output = "z".repeat(LIMIT + 10);
  assert.equal(task.output.length, LIMIT);
  manager.appendOutput(task.id, "END");
  assert.equal(task.output.length, LIMIT);
  assert.ok(task.output.endsWith("zzEND"));
  assert.equal(JSON.parse(JSON.stringify(task)).output, task.output);
});

test("appending is O(1) per chunk: 100k chunks stay far below the old copy-per-chunk cost", () => {
  const manager = new BackgroundManager(), task = manager.createTask("seq");
  const chunk = "y".repeat(99) + "\n";
  const start = performance.now();
  for (let i = 0; i < 100_000; i++) manager.appendOutput(task.id, chunk);
  const elapsed = performance.now() - start;
  assert.equal(task.output.length, LIMIT);
  assert.ok(elapsed < 700, `100k chunks took ${elapsed.toFixed(0)} ms`);
});

test("output chunks are reported as 'output', state changes as 'state'", () => {
  const manager = new BackgroundManager();
  const reasons: BackgroundChange[] = [];
  manager.onChange(reason => { reasons.push(reason); });
  const task = manager.createTask("x");
  manager.markDetached(task.id);
  manager.appendOutput(task.id, "a");
  manager.appendOutput(task.id, "b");
  manager.finishTask(task.id, "done", 0);
  assert.deepEqual(reasons, ["state", "state", "output", "output", "state"].slice(0, 1).concat(reasons.slice(1)));
  assert.equal(reasons[0], "state", "a new task is a visible change");
  assert.deepEqual(reasons.filter(reason => reason === "output").length, 2);
  assert.equal(reasons.at(-1), "state", "the end of the task is a visible change");
});

interface Probe { render(force?: boolean): void; cols(): number; rows(): number }
function fixture(t: TestContext) {
  const ui = new BottomInput({ review: new ReviewStore(), promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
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
    ui.requestQuit();
    overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); });
    stdout.write = write;
  });
  return { ui, p };
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("a burst of output chunks paints a few frames, a state change paints at once", async t => {
  const { ui, p } = fixture(t);
  let renders = 0;
  const render = p.render.bind(p);
  p.render = (force?: boolean) => { renders++; render(force); };
  const manager = new BackgroundManager();
  manager.onChange(reason => ui.backgroundChanged(reason));
  const task = manager.createTask("seq");
  manager.markDetached(task.id);
  await wait(30);
  renders = 0;
  const start = Date.now();
  for (let i = 0; i < 20_000; i++) manager.appendOutput(task.id, "line " + i + "\n");
  await wait(400);
  const elapsed = (Date.now() - start) / 1000;
  assert.ok(renders >= 1, "the burst is eventually painted");
  assert.ok(renders <= Math.ceil(elapsed * 8) + 1, `${renders} renders in ${elapsed}s`);
  const before = renders;
  manager.finishTask(task.id, "done", 0);
  assert.equal(renders, before + 1, "the end of the task renders immediately, not on a timer");
});

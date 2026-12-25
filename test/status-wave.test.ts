import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { taskSteps } from "../src/tui/chapter-ink.js";
import { COMPACT_WAVE_WIDTH, WAVE_WIDTH, statusWave, stepTrack, waveCells, waveMood, type StepState, type WaveMood } from "../src/tui/status-wave.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const MOODS: readonly WaveMood[] = ["think", "write", "work"];
const ink = { done: (text: string) => `d${text}`, failed: (text: string) => `f${text}`, todo: (text: string) => `t${text}`, label: (text: string) => text, glow: (_light: number, text: string) => `r${text}` };

test("the wave always moves, keeps its width and glows on the crest", () => {
  for (const mood of MOODS) {
    const seen = new Set<string>();
    for (let frame = 0; frame < 60; frame++) {
      const wave = statusWave(frame, WAVE_WIDTH, mood);
      assert.equal(terminalWidth(wave), WAVE_WIDTH);
      assert.equal(terminalWidth(statusWave(frame, COMPACT_WAVE_WIDTH, mood)), COMPACT_WAVE_WIDTH);
      for (const { glyph, light } of waveCells(frame, WAVE_WIDTH, mood)) {
        assert.match(glyph, /^[\u2801-\u28ff]$/);
        assert.ok(light > 0.29 && light <= 1);
      }
      seen.add(wave);
    }
    assert.ok(seen.size > 6, mood);
  }
  assert.notEqual(statusWave(9, WAVE_WIDTH, "think"), statusWave(9, WAVE_WIDTH, "write"));
});

test("the wave follows what the agent is doing", () => {
  const progress = { tokens: 1, estimated: false, active: true };
  assert.equal(waveMood({ ...progress, phase: "reasoning" }, false), "think");
  assert.equal(waveMood(null, true), "think");
  assert.equal(waveMood({ ...progress, phase: "text" }, false), "write");
  assert.equal(waveMood({ ...progress, phase: "tool" }, false), "work");
  assert.equal(waveMood({ ...progress, phase: "text", active: false }, false), "work");
  assert.equal(waveMood(undefined, false), "work");
});

test("the list progress has one mark per task, up to eight", () => {
  assert.equal(stepTrack(["done", "failed", "running", "todo"], 0, ink), "d━f━r━t━ 1/4");
  assert.equal(stepTrack(["running"], 0, ink), "");
  const many = Array.from({ length: 20 }, (_, index): StepState => index < 10 ? "done" : index === 10 ? "running" : "todo");
  assert.equal(stepTrack(many, 0, ink), "d━d━d━d━r━t━t━t━ 10/20");
  const task = (id: string, status: string) => ({ id, title: id, status }) as never;
  assert.deepEqual(taskSteps([{ title: "a", tasks: [task("T01", "pending")] }, { title: "b", tasks: [task("T01", "completed"), task("T02", "running"), task("T03", "suspended")] }]), ["done", "running", "todo"]);
  assert.deepEqual(taskSteps([]), []);
});

test("the status row shows the wave and the list progress inside the composer width", () => {
  for (const width of [60, 120]) {
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "",
      statusSpinner: (frame, columns, mood) => statusWave(frame, columns < 100 ? COMPACT_WAVE_WIDTH : WAVE_WIDTH, mood),
      statusTrack: frame => stepTrack(["done", "running", "todo"], frame, { ...ink, done: text => text, todo: text => text, glow: (_light, text) => text }),
      onSubmit: async () => {}, onQuit() {} });
    const probe = input as unknown as { displayCols(): number; rows(): number; frame: number; layout(): { lines: string[] } };
    probe.displayCols = () => width; probe.rows = () => 30; probe.frame = 3;
    input.setStatus("Working");
    try {
      const row = plainText(probe.layout().lines.find(line => plainText(line).includes("Working"))!);
      const cells = width < 100 ? COMPACT_WAVE_WIDTH : WAVE_WIDTH;
      assert.equal(row.slice(0, 2 + cells), "  " + statusWave(3, cells, "work"), `${width} colonne`);
      assert.equal(row.includes("━━━ 1/3"), width === 120);
      assert.ok(!/[•■(]/.test(row));
      assert.ok(terminalWidth(row) <= width - 2);
    } finally { input.setStatus(null); }
  }
});

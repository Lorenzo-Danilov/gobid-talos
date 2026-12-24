import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEvent } from "../src/core/types.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { ReasoningRows } from "../src/tui/reasoning-rows.js";
import { reasoningRows } from "../src/tui/reasoning-transcript.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { isBlankText, plainText } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;

function randomizer(seed: number): (limit: number) => number {
  let state = seed;
  return limit => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state % limit; };
}

test("rows built while reasoning streams match a full layout at every step", () => {
  const pieces = ["modulo ", "verifica", " ", "\n", "\n\n", "\n\n\n\n", " \n \n", "perche' è così ", "日本語 ", "👩‍💻 ", "\t", "\r\n", "\x1b[31mrosso\x1b[0m ", "parolalunghissimasenzaspazi".repeat(3)];
  for (let seed = 1; seed <= 40; seed++) {
    const next = randomizer(seed), columns = 24 + next(60), rows = new ReasoningRows((text, part) => reasoningRows(text, theme, columns, part));
    const usable = seed % 4 ? pieces.filter(piece => !/[\r\x1b]/.test(piece)) : pieces;
    let text = "", previous: readonly string[] = [];
    for (let step = 0; step < 60; step++) {
      text += usable[next(usable.length)]!;
      if (!text.trim()) continue;
      const update = rows.update(text, String(columns));
      assert.deepEqual(update.rows, reasoningRows(text, theme, columns), `seed ${seed}, step ${step}`);
      assert.deepEqual(update.rows.slice(0, update.unchanged), previous.slice(0, update.unchanged));
      previous = update.rows;
    }
  }
});

test("blank rows are recognised without changing the meaning of blank", () => {
  for (const text of ["", "  ", "\t", "\x1b[0m", " \x1b[48;2;1;2;3m  \x1b[0m ", "\u00a0", "\x07", "\x1b]8;;x\x1b\\\x1b]8;;\x1b\\", "\x1b]8;;x\x1b\\a", "\x1b[2Ka", "\x1b[31ma", " b", "\x9b1m", "\x7f", "\x00c"])
    assert.equal(isBlankText(text), !plainText(text).trim(), JSON.stringify(text));
});

for (const verbosity of ["low", "medium", "high"] as const) test(`streaming reasoning leaves the rest of a ${verbosity} chat untouched and shows the same rows`, () => {
  let operations = 0;
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {},
    verbosity: () => verbosity, operationRow: (_state: unknown, label: string) => { operations++; return label; } } as ConstructorParameters<typeof BottomInput>[0]);
  const inner = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; renderedLogRevision: number; renderedEntries: readonly unknown[];
    cols(): number; rows(): number; render(): void; renderedLog(): readonly string[]; paint(rows: readonly string[]): void };
  inner.active = true; inner.alternateScreen = true; inner.cols = () => 100; inner.rows = () => 40; inner.paint = rows => { inner.paintedRows = rows; };
  const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  const now = Date.now;
  let clock = now();
  try {
    Date.now = () => clock;
    for (let index = 0; index < 8; index++) {
      send({ type: "text", delta: `Passo ${index}\n` });
      send({ type: "tool_call", call: { type: "tool_call", id: `c${index}`, name: "bash", input: { command: `rg foo ${index}` } } });
      send({ type: "tool_result", result: { type: "tool_result", callId: `c${index}`, output: "uno\ndue\ntre" } });
    }
    send({ type: "reasoning", delta: "Parto da qui. " });
    inner.render();
    operations = 0;
    const seen: { rows: readonly string[]; entries: readonly unknown[] }[] = [];
    for (let index = 0; index < 30; index++) {
      clock += 101;
      send({ type: "reasoning", delta: `Valuto l'ipotesi ${index} con calma.${index % 3 ? " " : "\n\n"}` });
      inner.render();
      seen.push({ rows: [...inner.renderedLog()], entries: [...inner.renderedEntries] });
      if (index % 10 === 9) {
        assert.equal(operations, 0, "past commands are not laid out again");
        inner.renderedLogRevision = -1;
        assert.deepEqual(seen.at(-1)!.rows, [...inner.renderedLog()]);
        assert.deepEqual(seen.at(-1)!.entries, [...inner.renderedEntries]);
        operations = 0;
      }
    }
    send({ type: "text", delta: "Ecco la risposta." });
    send({ type: "done" });
    inner.render();
    const settled = [...inner.renderedLog()];
    inner.renderedLogRevision = -1;
    assert.deepEqual(settled, [...inner.renderedLog()]);
    assert.match(settled.map(plainText).join("\n"), /Ecco la risposta/);
  } finally { Date.now = now; input.setStatus(null); inner.active = false; }
});

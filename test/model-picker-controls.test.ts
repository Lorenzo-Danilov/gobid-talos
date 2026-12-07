import { test } from "node:test";
import assert from "node:assert/strict";
import { renderModelPicker, type ModelPickerHit } from "../src/tui/model-picker.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { applyModelChoice, preferredModelAccess } from "../src/tui/model-selection.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import type { selectOption } from "../src/tui/selector.js";
const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

test("provider setup can live entirely in the provider list without a duplicate connect button", () => {
  const hits: ModelPickerHit<number>[] = [];
  const rows = renderModelPicker({ title: "Models", options: [], index: 0, pageSize: 8, columns: 100, rows: 30, theme,
    modelControls: { providers: [{ label: "Altri provider", option: { value: -1, label: "Other providers", detail: "" } }],
      efforts: () => [], effort: () => "", onEffort() {} } }, hits);
  assert.doesNotMatch(plainText(rows[0]!), /Connect|Collega|\[/);
  assert.match(plainText(rows.join("\n")), /Altri provider/);
  assert.ok(!hits.some(hit => hit.row === 0));
  assert.doesNotMatch(plainText(rows.at(-1)!), /Ctrl\+P/);
});

test("models expose connected providers, connect action and exact effort targets after resizing", () => {
  const options = Array.from({ length: 30 }, (_, value) => ({ value, label: `Model ${value}`, detail: "", group: "OpenAI" }));
  for (const columns of [24, 48, 90, 160]) {
    const hits: ModelPickerHit<number>[] = [];
    const layout = { headerRows: 4 };
    const rows = renderModelPicker({ title: "Models", options, index: 20, pageSize: 8, columns, rows: 30, theme,
      modelControls: { providers: [{ label: "ChatGPT OAuth", option: { value: -1, label: "manage", detail: "" } }],
        connect: { value: -2, label: "connect", detail: "" }, efforts: () => ["", "low", "medium", "high", "max"],
        effort: () => "high", onEffort: () => {} } }, hits, layout);
    assert.equal(rows.length, 29);
    assert.ok(rows.every(row => terminalWidth(row) < columns));
    assert.match(plainText(rows.join("\n")), /ChatGPT OAuth/);
    const connect = hits.find(hit => hit.option?.value === -2)!;
    assert.equal(connect.row, 0);
    const high = hits.find(hit => hit.effort === "high")!;
    assert.ok(high, `missing high at ${columns}`);
    assert.match(plainText(rows[high.row]!), / high /);
    assert.ok(high.start >= 1 && high.end < columns);
    const selected = hits.find(hit => hit.index === 20)!;
    assert.match(plainText(rows[selected.row]!), /Model 20/);
    if (columns >= 160) assert.equal(selected.row, high.row);
  }
});

test("model and inline effort save together without opening another selector", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-inline-model-"));
  const harness = { env: { TALOS_CONFIG_DIR: root, TALOS_MODELS_DEV: "0" }, config: { model: "chatgpt/gpt-6-sol", effort: "low" },
    providers: { resolve: () => ({ provider: { id: "chatgpt" }, modelId: "gpt-6-sol" }) },
    setModel(model: string) { this.config = { ...this.config, model }; } } as unknown as Harness;
  const noPicker = (async () => { throw new Error("redundant effort prompt"); }) as typeof selectOption;
  const ctl = { refresh() {} } as InputControl;
  assert.equal(await applyModelChoice("chatgpt/gpt-6-sol", harness, ctl, theme, () => 120, noPicker, "high"), true);
  assert.equal(harness.config.effort, "high");
});


test("configured OAuth needs no confirmation and an explicitly chosen API stays selected", () => {
  const options = ["chatgpt/gpt-6-sol", "openai/gpt-6-sol"].map(value => ({ value, label: value, detail: "" }));
  assert.equal(preferredModelAccess(options, "anthropic/other")?.value, "chatgpt/gpt-6-sol");
  assert.equal(preferredModelAccess(options, "openai/previous")?.value, "openai/gpt-6-sol");
  assert.equal(preferredModelAccess([options[0]!], "anthropic/other")?.value, "chatgpt/gpt-6-sol");
  assert.equal(preferredModelAccess([], "any/model"), null);
});

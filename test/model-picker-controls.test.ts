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

test("favorites and recent are pinned above one flat table that names the provider on every row", () => {
  const options = [
    { value: 1, label: "gpt-6-luna", detail: "", group: "OpenAI", section: "Favorites" },
    { value: 2, label: "claude-sonnet-5-5", detail: "", group: "Anthropic", section: "Recent" },
    { value: 3, label: "claude-opus-5-5", detail: "", group: "Anthropic" },
    { value: 4, label: "claude-fable-5-2", detail: "", group: "Anthropic" },
    { value: 5, label: "qwen3-coder", detail: "", group: "LM Studio" },
  ];
  const hits: ModelPickerHit<number>[] = [];
  const rows = renderModelPicker({ title: "Models", options, index: 2, currentKey: "3", pageSize: 10, columns: 100, rows: 30, theme,
    modelControls: { connect: { value: -2, label: "connect", detail: "" }, isFavorite: option => option.value === 1, onFavorite() {},
      efforts: () => ["", "low", "high"], effort: () => "low", onEffort() {} } }, hits);
  const text = rows.map(plainText);
  const at = (pattern: RegExp) => text.findIndex(row => pattern.test(row));
  assert.ok(at(/^ Favorites\s*$/) < at(/gpt-6-luna/) && at(/gpt-6-luna/) < at(/^ Recent\s*$/) && at(/^ Recent\s*$/) < at(/claude-sonnet-5-5/));
  assert.ok(at(/claude-sonnet-5-5/) < at(/^ (All models|Tutti i modelli)\s*$/) && at(/^ (All models|Tutti i modelli)\s*$/) < at(/claude-opus-5-5/));
  assert.ok(!text.some(row => /^ (Anthropic|OpenAI|LM Studio)\s*$/.test(row)));
  assert.match(text[at(/gpt-6-luna/)]!, /gpt-6-luna ★.*OpenAI/);
  assert.match(text[at(/claude-fable-5-2/)]!, /Anthropic/);
  assert.match(text[at(/qwen3-coder/)]!, /LM Studio/);
  assert.match(text[at(/claude-opus-5-5/)]!, /›● claude-opus-5-5.*Effort.*default.*low.*high/);
  assert.equal(text.filter(row => /Effort/.test(row)).length, 1);
  assert.match(text.at(-1)!, /←→ effort.*Ctrl\+F.*Ctrl\+A/);
  assert.equal(hits.find(hit => hit.index === 2)!.row, at(/claude-opus-5-5/));
  assert.equal(hits.find(hit => hit.effort === "high")!.row, at(/claude-opus-5-5/));
  assert.doesNotMatch(text.join("\n"), /Provider\s+·/);
});

test("wide terminals describe the selected model in a right sidebar instead of a bottom panel", () => {
  const options = Array.from({ length: 40 }, (_, value) => ({ value, label: `Model ${value}`, group: "Anthropic",
    detail: "OAuth subscription · Fast model for everyday coding, agents and knowledge work · output 128,000",
    modelInfo: { context: 1_000_000, reasoning: true, cost: { input: 2, cache_read: 0.1, output: 10 } } }));
  const render = (columns: number, hits: ModelPickerHit<number>[] = []) => renderModelPicker({ title: "Models", options, index: 5, current: 5, pageSize: 10, columns, rows: 30, theme,
    modelControls: { efforts: () => ["", "low", "high"], effort: () => "low", onEffort() {} } }, hits).map(plainText);
  const hits: ModelPickerHit<number>[] = [];
  const wide = render(170, hits);
  const bar = wide[3]!.indexOf("│");
  assert.ok(bar > 100);
  assert.ok(wide.slice(3, -1).every(row => row.indexOf("│") === bar));
  const side = wide.slice(3, -1).map(row => row.slice(bar + 1).trim());
  assert.equal(side[0], "Model 5");
  assert.match(side[1]!, /Anthropic · (Current|Attuale)/);
  assert.ok(side.includes("OAuth subscription"));
  assert.ok(side.some(text => /^Input\s+\$2 \/ 1M$/.test(text)) && side.some(text => /^Output\s+\$10 \/ 1M$/.test(text)));
  assert.match(wide.find(row => /Model 5 /.test(row))!, /Effort.*default.*low.*high.*│/);
  assert.ok(wide.slice(3, -1).filter(row => /Model \d+/.test(row.slice(0, bar))).length >= 24, "the list uses the rows freed by the bottom panel");
  assert.ok(hits.every(hit => hit.end < bar + 1));
  const narrow = render(100);
  assert.ok(!narrow.some(row => row.includes("│")));
  assert.ok(narrow.some(row => /\$2 \/ 1M\s+\$0\.1 \/ 1M\s+\$10 \/ 1M/.test(row)));
});

test("without favorites or recent models the table has no section headers", () => {
  const options = [{ value: 1, label: "one", detail: "", group: "Anthropic" }, { value: 2, label: "two", detail: "", group: "OpenAI" }];
  const text = renderModelPicker({ title: "Models", options, index: 0, pageSize: 10, columns: 100, rows: 30, theme, modelControls: {} }).map(plainText);
  assert.match(text[3]!, /›  one/);
  assert.match(text[4]!, /two/);
  assert.doesNotMatch(text.join("\n"), /All models|Tutti i modelli/);
});

test("searching shows a flat list with the provider on every row", () => {
  const options = [
    { value: 1, label: "claude-opus-5-5", detail: "", group: "Anthropic" },
    { value: 2, label: "claude-opus-4-8", detail: "", group: "OpenRouter" },
  ];
  const rows = renderModelPicker({ title: "Models", options, index: 0, query: "opus", pageSize: 10, columns: 100, rows: 30, theme,
    modelControls: {} }).map(plainText);
  assert.ok(rows.some(row => /claude-opus-5-5.*Anthropic/.test(row)));
  assert.ok(rows.some(row => /claude-opus-4-8.*OpenRouter/.test(row)));
  assert.ok(!rows.some(row => /^ (Anthropic|OpenRouter)\s*$/.test(row)));
});

test("the picker fits every width and height, keeps the selection visible and never exceeds the viewport", () => {
  const options = Array.from({ length: 60 }, (_, value) => ({ value, label: `Model ${value}`, detail: "auth", group: `Provider ${Math.floor(value / 10)}`,
    section: value < 3 ? "Favorites" : undefined,
    modelInfo: { context: 200_000, reasoning: true, cost: { input: 1, output: 2 } } }));
  for (const columns of [24, 48, 90, 160]) for (const height of [6, 12, 20, 40]) for (const index of [0, 25, 59]) {
    const hits: ModelPickerHit<number>[] = [];
    const rows = renderModelPicker({ title: "Models", options, index, pageSize: 8, columns, rows: height, theme,
      modelControls: { connect: { value: -2, label: "connect", detail: "" }, onFavorite() {},
        efforts: () => ["", "low", "medium", "high", "max"], effort: () => "high", onEffort() {} } }, hits);
    const high = hits.find(hit => hit.effort === "high");
    if (height >= 9) {
      assert.ok(high, `missing effort at ${columns}x${height}`);
      assert.match(plainText(rows[high.row]!), / high /);
      assert.ok(high.start >= 1 && high.end < columns);
    }
    assert.equal(rows.length, height - 1);
    assert.ok(rows.every(row => terminalWidth(row) < columns), `width ${columns}x${height}`);
    const selected = hits.find(hit => hit.index === index);
    assert.ok(selected, `selection ${index} hidden at ${columns}x${height}`);
    assert.match(plainText(rows[selected.row]!), new RegExp(`Model ${index}\\b`));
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

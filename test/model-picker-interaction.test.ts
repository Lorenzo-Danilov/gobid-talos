import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption, type SelectOption } from "../src/tui/selector.js";
import { renderModelPicker, type ModelPickerHit } from "../src/tui/model-picker.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

test("model keyboard and mouse choose effort inline, favorite and connect without leaking listeners, and survive resize", async () => {
  let columns = 140, rows = 24, effort = "low", frames: string[] = [];
  const favorites = new Set<number>();
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true],
    [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin], [stdout, "rows", rows], [stdout, "write", () => true]];
  const descriptors = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  const baseline = stdin.listenerCount("data");
  const options: SelectOption<number>[] = Array.from({ length: 30 }, (_, value) => ({ value, label: `Model ${value}`, detail: "", group: value < 15 ? "Anthropic" : "OpenAI" }));
  const controls = { connect: { value: -2, label: "connect", detail: "" }, efforts: () => ["", "low", "medium", "high"],
    effort: () => effort, onEffort: (_option: SelectOption<number>, value: string) => { effort = value; },
    isFavorite: (option: SelectOption<number>) => favorites.has(option.value),
    onFavorite: (option: SelectOption<number>) => { favorites.has(option.value) ? favorites.delete(option.value) : favorites.add(option.value); } };
  const controller = new AbortController();
  const open = () => selectOption({ title: "Models", options, modelList: true, fullHeight: true, current: 15,
    modelControls: controls, theme, signal: controller.signal, terminalColumns: () => columns,
    ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines) { frames = lines ?? []; } } });
  try {
    let settled = false;
    const pending = open();
    void pending.then(() => { settled = true; });
    const click = (target: ModelPickerHit<number>) => stdin.emit("data", Buffer.from(`\x1b[<0;${target.start};${target.row + 1}M`));
    const hits = () => {
      const targets: ModelPickerHit<number>[] = [];
      renderModelPicker({ title: "Models", options, index: 15, current: 15, pageSize: Math.max(1, rows - 13),
        columns, rows, theme, modelControls: controls }, targets);
      return targets;
    };
    stdin.emit("data", Buffer.from("\x06"));
    assert.deepEqual([...favorites], [15]);
    assert.equal(settled, false);
    click(hits().find(hit => hit.effort === "high")!);
    await Promise.resolve();
    assert.equal(effort, "high");
    stdin.emit("data", Buffer.from("\x1b[D"));
    assert.equal(effort, "medium");
    stdin.emit("data", Buffer.from("\t"));
    assert.equal(settled, false, "effort changes and tab must not choose a model");
    columns = 48; rows = 30;
    Object.defineProperty(stdout, "rows", { configurable: true, value: rows });
    stdout.emit("resize");
    assert.ok(frames.every(row => plainText(row).length < columns));
    stdin.emit("data", Buffer.from(`\x1b[<0;8;${rows - 1}M`));
    await Promise.resolve();
    assert.equal(settled, false, "footer click must never confirm a model");
    click(hits().find(hit => hit.index === 15)!);
    assert.equal((await pending)?.value, 15);
    assert.equal(effort, "medium");
    assert.equal(stdin.listenerCount("data"), baseline);
    for (const action of ["connect", "cancel"] as const) {
      const next = open();
      stdin.emit("data", Buffer.from(action === "connect" ? "\x01" : "\x03"));
      assert.equal((await next)?.value ?? null, action === "connect" ? -2 : null);
      assert.equal(stdin.listenerCount("data"), baseline);
    }
  } finally {
    controller.abort();
    for (const [i, [target, key]] of overrides.entries()) {
      const descriptor = descriptors[i];
      if (descriptor) Object.defineProperty(target, key, descriptor); else Reflect.deleteProperty(target, key);
    }
  }
});

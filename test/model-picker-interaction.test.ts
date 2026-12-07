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

test("model mouse and keyboard controls choose effort without committing, survive resize, and ignore the footer", async () => {
  let columns = 140, rows = 24, effort = "low", frames: string[] = [];
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true],
    [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin], [stdout, "rows", rows], [stdout, "write", () => true]];
  const descriptors = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  const baseline = stdin.listenerCount("data");
  const options: SelectOption<number>[] = Array.from({ length: 30 }, (_, value) => ({ value, label: `Model ${value}`, detail: "" }));
  const controls = { providers: [{ label: "ChatGPT OAuth", option: { value: -1, label: "manage", detail: "" } }],
    connect: { value: -2, label: "connect", detail: "" }, efforts: () => ["", "low", "medium", "high"],
    effort: () => effort, onEffort: (_option: SelectOption<number>, value: string) => { effort = value; } };
  const controller = new AbortController();
  try {
    let settled = false;
    const pending = selectOption({ title: "Models", options, modelList: true, fullHeight: true, current: 15,
      modelControls: controls, theme, signal: controller.signal, terminalColumns: () => columns,
      ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines) { frames = lines ?? []; } } });
    void pending.then(() => { settled = true; });
    const click = (target: ModelPickerHit<number>) => stdin.emit("data", Buffer.from(`\x1b[<0;${target.start};${target.row + 1}M`));
    const hits = () => {
      const targets: ModelPickerHit<number>[] = [];
      renderModelPicker({ title: "Models", options, index: 15, current: 15, pageSize: Math.max(1, rows - 13),
        columns, rows, theme, modelControls: controls }, targets);
      return targets;
    };
    click(hits().find(hit => hit.effort === "high")!);
    await Promise.resolve();
    assert.equal(effort, "high"); assert.equal(settled, false);
    stdin.emit("data", Buffer.from("\x1b[D"));
    assert.equal(effort, "medium");
    columns = 48; rows = 30;
    Object.defineProperty(stdout, "rows", { configurable: true, value: rows });
    stdout.emit("resize");
    assert.ok(frames.every(row => plainText(row).length < columns));
    stdin.emit("data", Buffer.from(`\x1b[<0;8;${rows - 1}M`));
    await Promise.resolve();
    assert.equal(settled, false, "footer click must never confirm a model");
    click(hits().find(hit => hit.effort === "low")!);
    assert.equal(effort, "low", "compact effort arrows must work with the mouse");
    stdin.emit("data", Buffer.from("\r"));
    assert.equal((await pending)?.value, 15);
    assert.equal(effort, "low");
    assert.equal(stdin.listenerCount("data"), baseline);
    for (const action of ["provider", "connect", "cancel"] as const) {
      const next = selectOption({ title: "Models", options, modelList: true, fullHeight: true, current: 15,
        modelControls: controls, theme, signal: controller.signal, terminalColumns: () => columns,
        ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines) { frames = lines ?? []; } } });
      if (action === "provider") click(hits().find(hit => hit.option?.value === -1)!);
      else stdin.emit("data", Buffer.from(action === "connect" ? "\x10" : "\x03"));
      assert.equal((await next)?.value ?? null, action === "provider" ? -1 : action === "connect" ? -2 : null);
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

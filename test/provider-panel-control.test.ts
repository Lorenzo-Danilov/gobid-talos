import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { providerPanelControl } from "../src/tui/provider-panel-control.js";
import type { InputControl } from "../src/tui/repl.js";
import type { PanelInputOptions } from "../src/tui/input-panel.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

test("provider progress and credential input stay in full panels without writing to chat", async t => {
  const saved = ["isTTY", "rows"].map(key => Object.getOwnPropertyDescriptor(stdout, key));
  Object.defineProperty(stdout, "isTTY", { configurable: true, value: true });
  Object.defineProperty(stdout, "rows", { configurable: true, value: 30 });
  t.after(() => ["isTTY", "rows"].forEach((key, index) => saved[index] ? Object.defineProperty(stdout, key, saved[index]!) : Reflect.deleteProperty(stdout, key)));
  let frame: string[] | null = null, inputOptions: PanelInputOptions | undefined;
  const control = { write() { assert.fail("provider setup must not enter chat history"); }, setOverlay(lines: string[] | null) { frame = lines; },
    promptInput: async (_label: string, options?: PanelInputOptions) => { inputOptions = options; return "fixture"; } } as unknown as InputControl;
  const panel = providerPanelControl(control, makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => 100);
  panel.write("Checking the provider…"); assert.equal((frame as string[] | null)?.length, 29);
  panel.setOverlay(["Provider", "Actions"]); assert.equal((frame as string[] | null)?.length, 29);
  assert.equal(await panel.promptInput("API key", { secret: true }), "fixture");
  assert.ok(inputOptions?.panelTitle); assert.equal(inputOptions?.secret, true);
  assert.equal(providerPanelControl(panel, makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => 100), panel);
});

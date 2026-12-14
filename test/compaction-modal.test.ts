import { test } from "node:test";
import assert from "node:assert/strict";
import { CompactionModalScreen, compactionChoices } from "../src/tui/compaction-modal.js";
import type { ContextSettingsSummary } from "../src/tui/context-commands.js";
import { plainText } from "../src/tui/terminal-text.js";

const summary = (patch: Partial<ContextSettingsSummary> = {}): ContextSettingsSummary => ({
  window: 1_000_000, windowOverride: false, usable: 967_000, enabled: true, requested: 0, autoCompactAt: 870_000, checkpointAt: 700_000, clamped: false, ...patch,
} as ContextSettingsSummary);

test("choices follow the usable window and mark the current setting", () => {
  const choices = compactionChoices(summary());
  assert.deepEqual(choices.map(choice => choice.command), ["/autocompact auto", "/autocompact 500000", "/autocompact 400000", "/autocompact 300000",
    "/autocompact 200000", "/autocompact 150000", "/autocompact 100000", "/autocompact off"]);
  assert.equal(choices.find(choice => choice.current)?.command, "/autocompact auto");
  assert.equal(compactionChoices(summary({ requested: 300_000, autoCompactAt: 300_000 })).find(choice => choice.current)?.command, "/autocompact 300000");
  assert.equal(compactionChoices(summary({ requested: 250_000 })).find(choice => choice.current)?.command, "/autocompact 250000");
  assert.equal(compactionChoices(summary({ enabled: false, autoCompactAt: null })).find(choice => choice.current)?.command, "/autocompact off");
});

test("keyboard and mouse apply a threshold through /autocompact, the advanced button opens /context", () => {
  const ran: string[] = [];
  let closed = 0;
  const screen = new CompactionModalScreen({ summary: () => summary(), run: command => ran.push(command), close: () => { closed++; } });
  screen.key("", { name: "down" } as never);
  screen.key("", { name: "down" } as never);
  assert.equal(screen.key("", { name: "return" } as never), "close");
  assert.deepEqual(ran, ["/autocompact 400000"]);
  const text = screen.render(90, 40).map(row => plainText(row));
  const row = text.findIndex(line => line.includes("300k"));
  screen.pointer(text[row]!.indexOf("300k") + 1, row + 1, true);
  assert.deepEqual(ran, ["/autocompact 400000", "/autocompact 300000"]);
  const advanced = text.findIndex(line => /Impostazioni avanzate|Advanced settings/.test(line));
  screen.pointer(text[advanced]!.search(/Impostazioni avanzate|Advanced settings/) + 2, advanced + 1, true);
  assert.deepEqual(ran.at(-1), "/context");
  assert.equal(closed, 2);
  assert.equal(screen.key("", { name: "escape" } as never), "close");
});

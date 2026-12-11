import { test } from "node:test";
import assert from "node:assert/strict";
import { ModStatusLines } from "../src/tui/mod-status-lines.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

test("each mod keeps one status line under the prompt and clears it with empty text", () => {
  let refreshes = 0;
  const status = new ModStatusLines(() => { refreshes++; });
  status.set("ci", "build \x1b[31mgreen\x1b[0m\nnow");
  status.set("tokens", "42% context");
  status.set("ci", "build green now");
  assert.deepEqual(status.lines(80, theme).map(plainText), ["build green now", "42% context"]);
  status.set("ci", "");
  assert.deepEqual(status.lines(80, theme).map(plainText), ["42% context"]);
  assert.equal(refreshes, 3);
});

test("status lines fit the width and the number of mods is bounded", () => {
  const status = new ModStatusLines(() => {}, 2);
  status.set("a", "x".repeat(200)); status.set("b", "y"); status.set("c", "z");
  const lines = status.lines(20, theme);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(terminalWidth(line) <= 19);
});

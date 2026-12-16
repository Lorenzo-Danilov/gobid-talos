import { test } from "node:test";
import assert from "node:assert/strict";
import { ReviewStore } from "../src/tui/review-store.js";
import { ReviewScreen } from "../src/tui/review-screen.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { panelPalette } from "../src/tui/panel-kit.js";

function fixture() {
  const store = new ReviewStore();
  store.begin("Richiesta lunga ".repeat(20));
  for (let i = 0; i < 4; i++) {
    store.record({ type: "tool_call", call: { type: "tool_call", id: String(i), name: "bash", input: { command: `command-${i}` } } });
    store.record({ type: "tool_result", result: { type: "tool_result", callId: String(i), isError: i === 3, output: `result-${i}` } });
  }
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  return new ReviewScreen(store, () => theme, () => ({ cwd: "/project", model: "model", permissions: "normal", sessionId: "session" }));
}

test("review has divided header and footer, themed section buttons and striped rows", () => {
  const screen = fixture();
  let rows = screen.render(110, 30);
  assert.equal(rows.length, 30);
  assert.match(plainText(rows[1]!), /─/); assert.match(plainText(rows[3]!), /─/);
  assert.match(plainText(rows.at(-3)!), /─/);
  assert.ok(rows[2]!.includes(`48;2;${panelPalette(GOBIDGROUP_DARK).primary.join(";")}m`), "the active section uses the theme primary colour");
  screen.key("2", {}); rows = screen.render(110, 30);
  assert.ok(rows.some(row => row.includes(`48;2;${panelPalette(GOBIDGROUP_DARK).card.join(";")}m`)), "striped rows use the theme card colour");
  assert.ok(rows.some(row => row.includes(`48;2;${panelPalette(GOBIDGROUP_DARK).base.join(";")}m`)), "and alternate with the theme background");
  assert.ok(rows.every(row => terminalWidth(row) < 110));
});

test("review mouse buttons navigate sections, operations and detail tabs without executing tools", () => {
  const screen = fixture();
  let rows = screen.render(110, 30);
  const section = plainText(rows[2]!).indexOf("[5 Problemi]") + 2;
  assert.ok(section > 1);
  assert.equal(screen.pointer(section, 3, false), true);
  assert.equal(screen.pointer(section, 3, true), true);
  rows = screen.render(110, 30);
  const entryRow = rows.findIndex(row => plainText(row).includes("command-3"));
  assert.ok(entryRow > 3);
  screen.pointer(8, entryRow + 1, true);
  rows = screen.render(110, 30);
  assert.match(plainText(rows.join("\n")), /result-3/);
  const detailRow = rows.findIndex(row => plainText(row).includes("[Parametri]"));
  const detailX = plainText(rows[detailRow]!).indexOf("[Parametri]") + 2;
  screen.pointer(detailX, detailRow + 1, true);
  assert.match(plainText(screen.render(110, 30).join("\n")), /command-3/);
  assert.equal(screen.key("", { ctrl: true, name: "r" }), "close");
});

test("review summary action is clickable and short viewports never expose hidden row targets", () => {
  const screen = fixture();
  let rows = screen.render(110, 30);
  const action = rows.findIndex(row => plainText(row).includes("[ Esamina i problemi ]"));
  assert.ok(action >= 4);
  screen.pointer(5, action + 1, true);
  assert.match(plainText(screen.render(110, 30).join("\n")), /command-3/);
  rows = screen.render(20, 5);
  assert.equal(rows.length, 5);
  screen.pointer(5, 5, false);
  assert.equal(screen.pointer(5, 5, true), false);
});

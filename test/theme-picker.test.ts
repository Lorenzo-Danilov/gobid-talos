import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_THEMES, GOBIDGROUP_DARK, GOBIDGROUP_WHITE } from "../src/tui/theme.js";
import { ThemePickerScreen, themeGroupLabel } from "../src/tui/theme-picker-screen.js";
import { showThemeMenu, themePickerEntries } from "../src/tui/theme-menu.js";
import { themePreviewRows } from "../src/tui/theme-preview.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { setLanguage } from "../src/tui/i18n.js";
import type { InputControl } from "../src/tui/repl.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";

setLanguage("it");
const entries = themePickerEntries(BUILTIN_THEMES, GOBIDGROUP_WHITE);
const picker = (current = "gobidgroup-dark") => {
  const results: (string | null)[] = [];
  let closed = 0;
  const screen = new ThemePickerScreen({ entries, current, done: key => results.push(key), close: () => { closed++; screen.dispose(); } });
  return { screen, results, closed: () => closed };
};
const text = (screen: ThemePickerScreen, width = 150, height = 40) => screen.render(width, height).map(row => plainText(row));

test("the list is grouped once each: automatic, dark, light", () => {
  const rows = text(picker().screen);
  const groups = rows.map(row => row.trim().split(/\s+/)[0]).filter(word => ["AUTOMATICO", "SCURI", "CHIARI"].includes(word!));
  assert.deepEqual(groups, ["AUTOMATICO", "SCURI", "CHIARI"]);
  assert.equal(themeGroupLabel(entries[0]!), "Automatico");
});

test("every row fills the width and the whole screen takes the colours of the highlighted theme", () => {
  const { screen } = picker();
  const rows = screen.render(150, 40);
  assert.equal(rows.length, 40);
  assert.ok(rows.every(row => terminalWidth(row) === 149), "rows never overflow the frame");
  assert.ok(rows[0]!.includes("48;2;24;24;24m"), "Dark paints its gray background");
  screen.key("", { name: "down" });
  assert.equal(screen.highlighted?.key, "gobidgroup-lime");
  assert.ok(!screen.render(150, 40)[0]!.includes("48;2;24;24;24m"), "moving changes the skin of the screen");
});

test("the preview shows chat, diff, code, states, composer and the themed sidebar", () => {
  const rows = themePreviewRows(GOBIDGROUP_DARK, "Dark", 100, 30).map(row => plainText(row));
  assert.ok(rows.every(row => terminalWidth(row) === 100));
  const all = rows.join("\n");
  for (const part of ["Rendi la sidebar coerente col tema", "- const sky = LIME;", "+ const sky = themeSky(spec);", "export function paint",
    "12 test superati", "Scrivi qui", "GOBIDGROUP TALOS"]) assert.ok(all.includes(part), part);
});

test("typing filters, escape clears the filter first and then cancels", () => {
  const { screen, results } = picker();
  for (const char of "acq") screen.key(char, {});
  assert.equal(screen.highlighted?.key, "gobidgroup-acqua");
  assert.ok(text(screen).some(row => row.includes("⌕ acq")));
  assert.ok(!text(screen).some(row => row.includes("Copper")), "other themes are hidden");
  assert.equal(screen.key("", { name: "escape" }), undefined);
  assert.ok(text(screen).some(row => row.includes("Copper")));
  assert.equal(screen.key("", { name: "escape" }), "close");
  screen.dispose();
  assert.deepEqual(results, [null]);
});

test("enter applies the highlighted theme once", () => {
  const { screen, results } = picker();
  screen.key("", { name: "up" });
  assert.equal(screen.highlighted?.key, "auto");
  assert.equal(screen.key("", { name: "return" }), "close");
  screen.dispose(); screen.dispose();
  assert.deepEqual(results, ["auto"]);
});

test("a click highlights a theme, a second click or the Apply button applies it", () => {
  const { screen, results, closed } = picker();
  const rows = text(screen);
  const y = rows.findIndex(row => row.includes(" Copper")), x = rows[y]!.indexOf("Copper");
  assert.ok(screen.pointer(x + 1, y + 1, true));
  assert.equal(screen.highlighted?.key, "gobidgroup-copper");
  assert.deepEqual(results, []);
  const footer = text(screen).findIndex(row => row.includes("Applica"));
  const apply = text(screen)[footer]!.indexOf("Applica");
  screen.pointer(apply + 1, footer + 1, true);
  assert.deepEqual(results, ["gobidgroup-copper"]);
  assert.equal(closed(), 1);
});

test("/theme opens the picker as a screen and resolves with the choice", async () => {
  let shown: TerminalScreen | null = null;
  const ctl = { showScreen(screen: TerminalScreen) { shown = screen; }, dismissScreen(screen: TerminalScreen) { if (shown === screen) { shown = null; screen.dispose?.(); } },
    write() { assert.fail("the picker must not write into the conversation"); } } as unknown as InputControl;
  const pending = showThemeMenu({ available: BUILTIN_THEMES, current: "gobidgroup-dark", ui: DEFAULT_UI, ctl, terminalColumns: () => 150, signal: new AbortController().signal });
  const screen = shown as unknown as ThemePickerScreen;
  assert.ok(screen instanceof ThemePickerScreen);
  screen.key("", { name: "down" });
  assert.equal(screen.key("", { name: "return" }), "close");
  ctl.dismissScreen!(screen);
  assert.equal(await pending, "gobidgroup-lime");
  const aborted = new AbortController();
  const cancelled = showThemeMenu({ available: BUILTIN_THEMES, current: "gobidgroup-dark", ui: DEFAULT_UI, ctl, terminalColumns: () => 150, signal: aborted.signal });
  aborted.abort();
  assert.equal(await cancelled, null);
  assert.equal(shown, null);
});

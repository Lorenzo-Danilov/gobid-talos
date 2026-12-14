import { test } from "node:test";
import assert from "node:assert/strict";
import { contextInks, paintContext } from "../src/tui/context-palette.js";
import { GOBIDGROUP_DARK, type ThemeSpec } from "../src/tui/theme.js";
import { makeTheme } from "../src/tui/branding.js";
import { sessionSidebarRows } from "../src/tui/session-sidebar.js";

const light: ThemeSpec = { ...GOBIDGROUP_DARK, mode: "light", colors: { ...GOBIDGROUP_DARK.colors, background: "#ffffff", text: "#101010" } };

test("context category colours follow the theme and stay distinct", () => {
  const dark = contextInks(GOBIDGROUP_DARK), bright = contextInks(light);
  for (const key of ["messages", "tools", "mcp", "system", "archived", "buffer"]) {
    assert.match(dark[key]!, /^\x1b\[38;2;\d+;\d+;\d+m$/);
    assert.notEqual(dark[key], bright[key]);
  }
  assert.equal(new Set(Object.values(dark)).size, 6);
  assert.equal(paintContext(dark, "unknown", "x"), `${dark["system"]}x\x1b[39m`);
});

test("the sidebar context bar uses the theme inks", () => {
  const theme = makeTheme({} as never, light);
  const rows = sessionSidebarRows({ title: "t", mcp: [], groups: [], contextDetails: true,
    context: { tokens: 5000, percent: 5, window: 100000, parts: [{ key: "messages", tokens: 5000 }] } }, 40, theme).join("\n");
  assert.ok(rows.includes(contextInks(light)["messages"]!));
  assert.ok(!rows.includes("\x1b[38;2;92;150;235m"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveModUiElements, jsx } from "../src/plugins/mod-ui-tree.js";
import { renderModPaneBody } from "../src/tui/mod-pane-render.js";
import { progressFraction, renderModProgress } from "../src/tui/mod-pane-progress.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const identity = { fill: (text: string) => text, rest: (text: string) => text, label: (text: string) => text };

test("Progress is part of the terminal pane table like in Claude Code", async () => {
  const { Progress } = await resolveModUiElements({ surface: "terminal", component: "Pane" });
  assert.equal(typeof Progress, "function");
  assert.equal(jsx("Progress", { label: "Build" }).type, "Progress");
});

test("progress fraction follows value and max, clamps the ends and rejects missing figures", () => {
  assert.equal(progressFraction(0.25, undefined), 0.25);
  assert.equal(progressFraction(412, 900), 412 / 900);
  assert.equal(progressFraction(5, 2), 1);
  assert.equal(progressFraction(-3, 10), 0);
  assert.equal(progressFraction(undefined, 10), undefined);
  assert.equal(progressFraction(Number.NaN, 10), undefined);
  assert.equal(progressFraction(3, 0), undefined);
  assert.equal(progressFraction(3, Number.POSITIVE_INFINITY), undefined);
});

test("a known fraction draws a bar with the percent or the person's figure", () => {
  assert.equal(renderModProgress({ label: "Upload", value: 1, max: 2 }, 20, identity), "Upload █████░░░░ 50%");
  assert.equal(renderModProgress({ label: "Files", value: 412, max: 900, valueText: "412 of 900" }, 30, identity), "Files " + "█".repeat(6) + "░".repeat(7) + " 412 of 900");
});

test("an unknown end draws a spinner with the label", () => {
  assert.equal(renderModProgress({ label: "Indexing" }, 40, identity, 0), "⠋ Indexing");
  assert.equal(renderModProgress({ label: "Indexing", value: 2, max: 0, valueText: "2 files" }, 40, identity, 80), "⠙ Indexing 2 files");
});

test("Progress needs a label and takes no children", () => {
  assert.throws(() => renderModProgress({ label: "  " }, 20, identity), /label/);
  assert.throws(() => renderModProgress({ value: 1 }, 20, identity), /label/);
  assert.throws(() => renderModProgress({ label: "x", children: "y" }, 20, identity), /figli/);
});

test("Progress in a pane never overflows narrow or wide terminals", async () => {
  const { Box, Progress } = await resolveModUiElements({ surface: "terminal", component: "Pane" });
  const tree = Box!({ children: [Progress!({ label: "Context window", value: 0.7, color: "#adbb53" }), Progress!({ label: "Waiting" })] });
  for (const width of [6, 12, 40, 120]) {
    const body = renderModPaneBody(tree, width, theme);
    assert.equal(body.lines.length, 2);
    for (const line of body.lines) assert.ok(terminalWidth(line) <= width, `${width}: ${plainText(line)}`);
  }
  assert.match(plainText(renderModPaneBody(tree, 60, theme).lines[0]!), /^Context window █+░+ 70%$/);
});

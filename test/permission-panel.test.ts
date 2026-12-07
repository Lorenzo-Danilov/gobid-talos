import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPermissionPanel } from "../src/tui/permission-panel.js";
import { highlightCommand } from "../src/tui/command-transcript.js";
import { makeTheme, type TuiTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { contextMenuOptions } from "../src/tui/context-settings-menu.js";

const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
test("permission panel preserves the command, numbered options and exact click rows after reflow", () => {
  for (const columns of [24, 48, 120, 180]) for (const rows of [12, 24, 40]) {
    const view = renderPermissionPanel({ title: "Allow: bash", command: "pwd; git status --short\n" + "git diff --stat\n".repeat(20),
      options: [{ label: "Yes, run it", detail: "" }, { label: "No, cancel", detail: "" }], index: 1, columns, rows, theme });
    const text = plainText(view.lines.join("\n"));
    assert.match(text, /Allow: bash/); assert.doesNotMatch(text, /╭|╰/);
    assert.match(text, /1\. Yes/); assert.match(text, /2\. No/);
    assert.match(view.lines.join("\n"), /\x1b\[48;/);
    assert.match(plainText(view.lines[view.optionRows[0]!]!), /Yes, run it/);
    assert.match(plainText(view.lines[view.optionRows[1]!]!), /No, cancel/);
    assert.ok(view.lines.length < rows); assert.ok(view.lines.every(row => terminalWidth(row) < columns));
  }
});

test("heredoc preview recognizes the executable, delimiter and redirection without changing text", () => {
  const tags: string[] = [], values: string[] = [], arrows: string[] = [];
  const t = new Proxy({}, { get: (_target, name) => (text: string) => {
    if (name === "danTag" || name === "command") tags.push(text); if (name === "danValue") values.push(text); if (name === "danArrow") arrows.push(text);
    return text;
  } }) as TuiTheme;
  const code = "python3 - <<'PY'";
  assert.equal(highlightCommand(code, t), code);
  assert.ok(tags.includes("python3")); assert.ok(values.includes("'PY'")); assert.ok(arrows.includes("<<"));
});

test("context settings present editable controls and put diagnostics behind Details", () => {
  const options = contextMenuOptions({ active: 3250, archived: 0, profile: "classic", pins: ["README.md"], settings: {
    window: 1_050_000, windowOverride: false, usable: 922_000, enabled: true, requested: 0, autoCompactAt: 829_800, checkpointAt: 829_800, clamped: false,
  } });
  assert.deepEqual(options.map(option => option.value), ["window", "autocompact", "vibe", "pins", "compact", "details"]);
  assert.match(options[0]!.detail, /1[.,]050[.,]000/); assert.match(options[1]!.detail, /829.8k/);
  assert.doesNotMatch(options.slice(0, -1).map(option => option.detail).join("\n"), /epoch|proof chains|route:/);
});


test("permission mode choices remain visible and clickable in a short terminal", () => {
  const options = ["Yes, run it", "Accept edits for me", "Auto", "No, cancel"].map(label => ({ label, detail: "" }));
  for (const rows of [12, 16, 30]) {
    const view = renderPermissionPanel({ title: "Allow: write_file · normal", command: "file.ts\n".repeat(30),
      options, index: 2, columns: 80, rows, theme });
    assert.equal(view.optionRows.length, 4);
    for (let i = 0; i < options.length; i++) assert.ok(plainText(view.lines[view.optionRows[i]!]!).includes(options[i]!.label));
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { activityRows, type ActivityGroup } from "../src/tui/activity-screen.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const fill = "\x1b[48;2;29;40;52m", highlight = "\x1b[48;2;40;51;64m";
const plan: readonly ActivityGroup[] = [{ slug: "ui", title: "Sidebar moderna", tasks: [
  { id: "T1", title: "Analisi", status: "completed" },
  { id: "T2", title: "Ridisegnare la colonna delle attivita in stile pannello", status: "running" },
  { id: "T3", title: "Test", status: "pending" },
  { id: "T4", title: "Typecheck", status: "failed" },
] }];

test("the task sidebar is a filled panel with a header counter, status glyphs and a highlighted running task", () => {
  for (const width of [24, 36, 45]) {
    const rows = activityRows(plan, width, theme, { fill, highlight });
    assert.ok(rows.every(row => terminalWidth(row) === width), `rows fill the column at ${width}`);
    assert.ok(rows.every(row => row.startsWith(fill)));
    const text = rows.map(row => plainText(row).trimEnd());
    assert.match(text[0]!, /\s1\/4$/);
    assert.match(text[1]!, /━+─+ 25%$/);
    assert.ok(text.some(row => /^ ✓ Analisi$/.test(row)));
    assert.ok(text.some(row => /^ ○ Test$/.test(row)));
    assert.ok(text.some(row => /^ ✕ Typecheck$/.test(row)));
    const running = rows.filter(row => row.includes(highlight));
    assert.ok(running.length >= 1 && plainText(running[0]!).startsWith(" ● Ridisegnare"));
    assert.ok(running.slice(1).every(row => /^ {3}\S/.test(plainText(row))), "wrapped running title is indented");
    assert.match(text.at(-1)!, /Ctrl\+G/);
    assert.doesNotMatch(text.join("\n"), /…|\[|╭|╰/);
  }
});

test("several lists collapse into linked sections with their own progress", () => {
  const groups: readonly ActivityGroup[] = [...plan, { slug: "docs", title: "Documentazione", tasks: [{ id: "T1", title: "README", status: "pending" }] }];
  const rows = activityRows(groups, 40, theme, { fill });
  const text = rows.map(row => plainText(row).trimEnd());
  assert.match(text[0]!, /\s1\/5$/);
  const docs = text.findIndex(row => row.startsWith("▸ Documentazione"));
  assert.match(text[docs]!, /0\/1$/);
  assert.match(text[docs + 1]!, /^ {2}─+ 0%$/);
  assert.ok(rows.some(row => row.includes("talos-tasks:open:group%3Adocs")));
  assert.ok(!text.some(row => row.includes("README")), "collapsed lists keep the column short");
});

test("an empty plan still renders a readable panel", () => {
  const text = activityRows([{ title: "Vuoto", tasks: [] }], 30, theme).map(row => plainText(row).trimEnd());
  assert.match(text[0]!, /0\/0$/);
  assert.ok(text.some(row => /pianificat|planned/.test(row)));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stdin, stdout } from "node:process";
import { Session, listSessions } from "../src/core/session.js";
import { renderSessionPicker, sessionPickerLayout, type SessionPickerHit } from "../src/tui/session-picker.js";
import { selectOption, type SelectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { panelPalette } from "../src/tui/panel-kit.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const options = Array.from({ length: 30 }, (_, value) => ({ key: String(value), value, label: `Session ${value}`, detail: `Preview-${value}`, age: "2h ago" }));
const controls = { buttons: [{ label: "Cwd" }, { label: "Active", option: { value: -1, label: "filter", detail: "" } },
  { label: "Updated", option: { value: -2, label: "sort", detail: "" } }],
  archive: (option: SelectOption<number>) => ({ value: -100 - option.value, label: "archive", detail: "" }),
  preview: (option: SelectOption<number>) => Array.from({ length: 80 }, (_, index) => `Preview-body-${index} for ${option.value}`) };

test("resume uses a separate filter bar, alternate rows and a white selection within small viewports", () => {
  for (const columns of [24, 48, 100, 180]) for (const rows of [10, 14, 24, 50]) for (const comfy of [false, true]) {
    const frame = renderSessionPicker({ title: "Resume", options, index: 20, rows, columns, pageSize: 100, sessionComfy: comfy,
      sessionControls: controls, query: "", theme });
    assert.equal(frame.length, rows - 1);
    assert.ok(frame.every(line => terminalWidth(line) < columns));
    assert.ok(frame.join("").includes(`48;2;${panelPalette(GOBIDGROUP_DARK).focus.join(";")}m`), "the selection uses the theme focus colour");
    if (columns >= 100) assert.match(plainText(frame.join("\n")), /2h ago\s+Session 20/);
    const layout = sessionPickerLayout(rows, 100, comfy);
    assert.match(plainText(frame[layout.headerRows - 1]!), /─/);
    assert.match(plainText(frame[rows - 1 - layout.footerRows]!), /─/);
    if (layout.headerRows === 6) assert.match(plainText(frame[1]!), /─/);
    assert.ok(layout.pageSize * layout.rowHeight + layout.headerRows + layout.footerRows <= rows - 1);
  }
});
test("archiving preserves messages and branches, and can be reversed after restart", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-archive-"));
  const session = Session.create(root);
  const node = session.append({ role: "user", content: [{ type: "text", text: "Original request" }] });
  session.setName("Named session"); session.setArchived(true);
  session.setName("Renamed archive");
  assert.equal(listSessions(root).length, 0);
  const all = listSessions(root, { includeArchived: true });
  assert.equal(all.length, 1); assert.equal(all[0]?.archived, true);
  const restored = Session.load(root, session.id);
  assert.equal(restored.name, "Renamed archive"); assert.equal(restored.head, node.id);
  assert.equal(restored.history().length, 1); assert.equal(restored.archived, true);
  restored.setArchived(false);
  assert.equal(listSessions(root).length, 1);
  assert.equal(Session.load(root, session.id).archived, false);
});
test("resume filter chips, comfy rows and archive shortcuts route to the intended session", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 32], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); }));
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, write() {}, setOverlay(lines: string[] | null) { frame = lines ?? []; } };
  const open = () => selectOption({ title: "Resume", options, currentKey: "0", sessionList: true, sessionControls: controls,
    fullHeight: true, filterable: true, theme, ctl, terminalColumns: () => 120 });
  let pending = open();
  stdin.emit("data", "\t\r"); assert.equal((await pending)?.value, -1);
  pending = open(); stdin.emit("data", "\x01"); assert.equal((await pending)?.value, -100);
  pending = open(); stdin.emit("data", "\x0f");
  const y = sessionPickerLayout(32, 100, true).headerRows + 2;
  stdin.emit("data", `\x1b[<0;30;${y}M`);
  assert.equal((await pending)?.value, 0);
  pending = open();
  let previewSettled = false; void pending.then(() => { previewSettled = true; });
  stdin.emit("data", "\x14");
  assert.equal(frame.length, 31); assert.match(plainText(frame.join("\n")), /Preview-body-0/);
  stdin.emit("data", "\x1b[<0;10;8M");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(previewSettled, false, "clicking preview text must not accidentally resume a session");
  stdin.emit("data", "\x03"); await pending;
  pending = open();
  const hits: SessionPickerHit[] = [];
  renderSessionPicker({ title: "Resume", options, index: 0, pageSize: 22, rows: 32, columns: 120, sessionControls: controls, theme }, hits);
  const sort = hits.find(hit => hit.button === 2)!;
  stdin.emit("data", `\x1b[<0;${sort.start};${sort.row + 1}M`);
  assert.equal((await pending)?.value, -2);
});

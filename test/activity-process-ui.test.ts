import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ActivityScreen, activityRows, type ActivityGroup } from "../src/tui/activity-screen.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { wrapStyledLine } from "../src/tui/sidebar-layout.js";
import { BackgroundManager } from "../src/core/background.js";
import type { TuiTheme } from "../src/tui/branding.js";
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const initial: readonly ActivityGroup[] = [{ title: "Project work", tasks: [{ id: "T1", title: "FIRST-TASK", status: "running" }] }];

test("wide sidebar is live and resizes to a clean Ctrl+G panel without appending chat copies", () => {
  let groups = initial, width = 180;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: w => activityRows(groups, w, theme),
    onShowPlan: () => input.showScreen(new ActivityScreen(() => groups, () => theme)),
    onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; paintedRows: readonly string[];
    log: string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.cols = () => width; p.rows = () => 30;
  p.paint = rows => { p.paintedRows = rows; };
  p.buffer = "PRIVATE-DRAFT"; p.cursor = 4;
  input.write("A very long sentence ".repeat(20) + "END-OF-TEXT\n");
  assert.ok(input.conversationWidth() < width);
  assert.match(plainText(p.paintedRows.join("\n")), /FIRST-TASK/);
  assert.match(plainText(p.paintedRows.join("\n")), /END-OF-TEXT/);
  assert.ok(p.paintedRows.every(row => terminalWidth(row) < width));
  groups = [{ title: "Project work", tasks: [{ id: "T1", title: "UPDATED-TASK", status: "completed" }] }];
  input.refresh(); assert.match(plainText(p.paintedRows.join("\n")), /UPDATED-TASK/);
  width = 80; input.refresh();
  assert.equal(input.conversationWidth(), 80);
  assert.doesNotMatch(plainText(p.paintedRows.join("\n")), /UPDATED-TASK/);
  const before = [...p.log];
  for (let i = 0; i < 3; i++) {
    p.feed("\x07"); assert.match(plainText(p.paintedRows.join("\n")), /UPDATED-TASK/);
    p.feed("\x07");
  }
  assert.deepEqual(p.log, before); assert.equal(p.buffer, "PRIVATE-DRAFT"); assert.equal(p.cursor, 4);
  p.active = false;
});
test("the task column on a light theme stays inside the frame with a uniform background and indented titles", () => {
  const fill = "\x1b[48;2;19;27;36m";
  const groups: readonly ActivityGroup[] = [
    { title: "Avvio rapido", tasks: [{ id: "T1", title: "uno", status: "completed" }] },
    { title: "Margini restanti: catalogo e scansione delle estensioni utente", tasks: [{ id: "T1", title: "due", status: "running" }] },
  ];
  for (const width of [141, 170, 200]) {
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
      taskSidebar: w => activityRows(groups, w, theme, { fill }), taskSidebarFill: () => fill, onSubmit: async () => {}, onQuit() {} });
    const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
    p.active = true; p.cols = () => width; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
    input.refresh();
    const body = p.paintedRows.filter(row => row.includes("│"));
    for (const row of body) {
      assert.ok(terminalWidth(row) <= width - 1, `row fits at ${width}`);
      assert.doesNotMatch(plainText(row), /…/);
      const side = row.slice(row.indexOf("│") + 1);
      assert.doesNotMatch(side, /\x1b\[0m(?!\x1b\[48;2;19;27;36m|\x1b\]8;;|$)/, `background restored after every reset at ${width}`);
    }
    const columns = body.map(row => plainText(row).split("│")[1] ?? "");
    assert.ok(columns.some(text => /^ \S.*\s\d+\/\d+$/.test(text.trimEnd()) && !text.includes("[")), "panel header carries the counter on the right");
    const heading = columns.findIndex(text => text.includes("▸ Margini"));
    assert.ok(heading > 0);
    assert.match(columns[heading + 1]!, /^ {3}\S/, "wrapped title is indented under the text");
    p.active = false;
  }
});
test("foreground and background buttons have hover, click actions and never become user messages", () => {
  let foreground = true, moved = 0, opened = 0;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    runningHint: () => foreground ? "Ctrl+B" : null,
    onBackground: () => { foreground = false; moved++; input.refresh(); },
    backgroundButtons: () => foreground ? [] : [{ id: "bg1", label: "bg1 · running · server" }],
    createProcessScreen: id => { assert.equal(id, undefined); opened++; return { render: () => ["PROCESS-DETAILS"], key: () => "close", scroll() {} }; },
    onSubmit: async () => { throw new Error("must not submit"); }, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; paintedRows: readonly string[]; log: string[];
    cols(): number; rows(): number; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.cols = () => 100; p.rows = () => 28; p.paint = rows => { p.paintedRows = rows; }; p.buffer = "draft";
  input.refresh();
  const click = (pattern: RegExp, hover = false) => {
    const y = p.paintedRows.findIndex(row => pattern.test(plainText(row))) + 1; assert.ok(y > 0);
    p.feed(`\x1b[<${hover ? 35 : 0};5;${y}M`);
  };
  assert.doesNotMatch(plainText(p.paintedRows.join("\n")), /1 shell/);
  p.feed("\x02"); assert.equal(moved, 1);
  click(/1 shell/, true); assert.match(p.paintedRows.join(""), /\x1b\[4m\x1b\[1m\x1b\[[\d;]+m\[ 1 shell \]/);
  click(/1 shell/); assert.equal(opened, 1); assert.match(p.paintedRows.join(""), /PROCESS-DETAILS/);
  p.feed("q"); assert.equal(p.buffer, "draft"); assert.equal(p.log.length, 0);
  p.active = false;
});
test("sidebar reflow preserves link targets, Unicode and text across wrapped lines", () => {
  const text = "日本語 " + "\x1b]8;;https://gobidgroup.com\x1b\\" + "link text ".repeat(8) + "\x1b]8;;\x1b\\";
  const rows = wrapStyledLine(text, 18);
  assert.equal(rows.map(plainText).join(""), plainText(text));
  assert.ok(rows.every(row => terminalWidth(row) <= 18));
  assert.ok(rows.slice(1).some(row => row.includes("https://gobidgroup.com")));
});

test("compact shell button counts only live background tasks in this chat and opens from keyboard", () => {
  const manager = new BackgroundManager();
  const tasks = ["server-a", "server-b", "completed"].map(command => manager.createTask(command, { sessionId: "main" }));
  for (const task of tasks) manager.markDetached(task.id);
  manager.finishTask(tasks[2]!.id, "done", 0);
  const sibling = manager.createTask("other-chat", { sessionId: "other" }); manager.markDetached(sibling.id);
  manager.createTask("foreground", { sessionId: "main" });
  let opened = 0, width = 100;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    backgroundButtons: () => manager.snapshots("main").filter(task => task.placement === "background").map(task => ({ id: task.id, label: task.command, status: task.status })),
    createProcessScreen: id => { assert.equal(id, undefined); opened++; return { render: () => ["LIVE-SHELL-MONITOR"], key: () => "close", scroll() {} }; },
    onSubmit: async () => { assert.fail("monitor actions must not become user messages"); }, onQuit() {} });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; paintedRows: readonly string[]; log: string[];
    cols(): number; rows(): number; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.cols = () => width; p.rows = () => 28; p.paint = rows => { p.paintedRows = rows; };
  for (width of [28, 60, 100]) {
    input.refresh(); const rows = p.paintedRows.filter(row => /2 shells?/.test(plainText(row)));
    assert.equal(rows.length, 1); assert.ok(terminalWidth(rows[0]!) < width);
    assert.doesNotMatch(plainText(p.paintedRows.join("\n")), /server-a|server-b|other-chat/);
  }
  width = 100; p.buffer = "keep this draft"; p.cursor = p.buffer.length; input.refresh();
  p.feed("\x1bb"); assert.equal(opened, 1); assert.match(plainText(p.paintedRows.join("\n")), /LIVE-SHELL-MONITOR/);
  p.feed("q"); assert.equal(p.buffer, "keep this draft");
  p.buffer = ""; p.cursor = 0; input.refresh(); p.feed("\x1b[B"); assert.equal(opened, 2); p.feed("q");
  manager.finishTask(tasks[0]!.id, "done", 0); input.refresh(); assert.match(plainText(p.paintedRows.join("\n")), /1 shell/);
  manager.finishTask(tasks[1]!.id, "done", 0); input.refresh(); assert.doesNotMatch(plainText(p.paintedRows.join("\n")), /\d+ shells?/);
  assert.equal(p.log.length, 0); p.active = false;
});

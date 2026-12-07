import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { PromptViewport } from "../src/tui/prompt-viewport.js";
import { detailsFace } from "../src/tui/link-button.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme, promptAttachmentRow, renderUserMessage } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { ScrollbackLine } from "../src/tui/native-scrollback.js";
import type { LinkButton } from "../src/tui/link-button.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const entries = (text: string): ScrollbackLine[] => text.split("\n").map((text, id) => ({ id: id + 1, text }));
const visibleText = (view: ReturnType<PromptViewport["view"]>) => plainText(view.entries.map(entry => entry?.text ?? "").join("\n"));

test("latest prompt stays at the top for short and overflowing answers while history remains reachable", () => {
  const viewport = new PromptViewport();
  const short = entries("old history\nold answer\n" + renderUserMessage("latest request", theme, 80) + "short answer");
  const view = viewport.view(short, 20, 0);
  assert.match(plainText(view.entries[0]!.text), /› latest request/);
  assert.equal(view.entries[1], undefined, "the request and answer have a blank separator");
  assert.match(visibleText(view), /short answer/);
  assert.doesNotMatch(visibleText(view), /old history/);
  assert.match(visibleText(viewport.view(short, 20, view.maxOffset)), /old history/);
  const long = [...short, ...Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, text: `answer ${i}` }))];
  const bottom = viewport.view(long, 12, 0);
  assert.match(plainText(bottom.entries[0]!.text), /› latest request/);
  assert.match(visibleText(bottom), /answer 99/);
  assert.ok(bottom.entries.length <= 12);
  const jumped = viewport.view(long, 12, bottom.promptOffset);
  assert.equal(jumped.entries[0]?.id, bottom.promptId);
  assert.match(visibleText(jumped), /short answer/);
  assert.doesNotMatch(visibleText(jumped), /answer 99/);
});

test("a long request is folded to two rows at the bottom and can be expanded", () => {
  const viewport = new PromptViewport();
  const data = entries(renderUserMessage("request ".repeat(100), theme, 40) + "\nlast answer");
  const folded = viewport.view(data, 24, 0);
  assert.equal(folded.pinnedRows, 2);
  const toggle = folded.entries[2]!;
  assert.match(plainText(toggle.text), /espandi richiesta|expand request/);
  assert.match(toggle.text, new RegExp("talos-prompt-toggle:" + folded.promptId));
  assert.match(visibleText(folded), /last answer/);
  const open = viewport.view(data, 24, 0, undefined, true);
  assert.ok(open.pinnedRows > 2);
  assert.match(visibleText(open), /Comprimi richiesta|Collapse request/);
  const short = viewport.view(entries(renderUserMessage("short", theme, 40) + "\nanswer"), 24, 0);
  assert.doesNotMatch(visibleText(short), /espandi|expand/);
});

test("queued and long requests never duplicate rows and keep room for the answer on resize", () => {
  const viewport = new PromptViewport();
  const data = entries(renderUserMessage("request ".repeat(100), theme, 30, "Dalla coda · consegnato") + "\nlast answer");
  for (const height of [3, 8, 24]) {
    const view = viewport.view(data, height, 0);
    assert.ok(view.entries.length <= height);
    assert.equal(new Set(view.entries.filter(Boolean).map(entry => entry!.id)).size, view.entries.filter(Boolean).length);
    assert.match(visibleText(view), /› request/);
    if (height > 3) assert.match(visibleText(view), /last answer/);
  }
});

test("streaming preserves a history anchor even when the latest request moves the bottom origin", () => {
  const viewport = new PromptViewport();
  const data = entries("history 0\nhistory 1\nhistory 2\n" + renderUserMessage("current", theme, 80) + "answer");
  const scrolled = viewport.view(data, 30, 2);
  const anchor = scrolled.entries[0]!;
  const appended = [...data, { id: 500, text: "new output" }];
  const next = viewport.view(appended, 30, scrolled.offset + 1, anchor);
  assert.equal(next.entries[0]?.id, anchor.id);
  const plain = entries("plain output\nno user request");
  assert.equal(viewport.view(plain, 20, 0).pinnedRows, 0);
});

test("pinned request has a hover button that jumps locally to the original message", t => {
  const original = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  let external = 0;
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, openLink: async () => { external++; return false; } });
  const probe = ui as unknown as { active: boolean; cols(): number; rows(): number; scrollOffset: number;
    paintedRows: readonly string[]; liveStartRow: number; linkButtons: readonly LinkButton[]; feed(text: string): void };
  probe.active = true; probe.cols = () => 80; probe.rows = () => 24;
  t.after(() => { ui.requestQuit(); stdout.write = original; });
  ui.write("old history\n");
  ui.write(renderUserMessage("request to find", theme, 80));
  ui.write(Array.from({ length: 100 }, (_, i) => `response ${i}`).join("\n"));
  const button = probe.linkButtons.find(button => button.href.startsWith("talos-prompt:"))!;
  assert.ok(button);
  assert.equal(plainText(probe.paintedRows[probe.liveStartRow - 2]!).trim(), "", "the composer has an outer blank separator");
  probe.feed(`\x1b[<35;${button.start + 2};${button.row}M`);
  assert.match(probe.paintedRows[button.row - 1]!, /48;2;255;255;255/);
  probe.feed(`\x1b[<0;${button.start + 2};${button.row}M`);
  assert.ok(probe.scrollOffset > 0);
  assert.match(plainText(probe.paintedRows.join("\n")), /request to find/);
  assert.match(plainText(probe.paintedRows.join("\n")), /response 0/);
  assert.equal(external, 0);
});

test("image and reference rows share the attachment symbol and stay attached to the pinned request", () => {
  const viewport = new PromptViewport();
  const references = promptAttachmentRow(theme, "8 references") + " [ + Show details ]";
  const data = entries(renderUserMessage("see [Image #1]", theme, 80) + references + "\n\n • Explored · 2 operations");
  const view = viewport.view(data, 20, 0);
  assert.match(plainText(view.entries[0]!.text), /› see/);
  assert.match(plainText(view.entries[1]!.text), /^ {3}└ \[Image #1\]/);
  assert.match(plainText(view.entries[2]!.text), /^ {3}└ 8 references \[ \+ Show details \]/);
  assert.equal(view.entries[3], undefined);
  assert.match(plainText(view.entries[4]!.text), /Explored/);
  assert.ok(viewport.view(data, 2, 0).entries.length <= 2);
  const styled = entries(renderUserMessage("pusha", theme, 80) + promptAttachmentRow(theme, "8 references") + " " + detailsFace("+ Show details") + "\n\nanswer");
  const sticky = new PromptViewport().view(styled, 20, 0);
  assert.equal(sticky.pinnedRows, 1, "the references row is not part of the highlighted sticky request");
  assert.match(plainText(sticky.entries[1]!.text), /└ 8 references/);
  const plain = viewport.view(entries(renderUserMessage("pusha", theme, 80) + "\n • Explored"), 20, 0);
  assert.equal(plain.entries[1], undefined);
});

test("folded references render their details button on the same row and expand on click", t => {
  const original = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; cols(): number; rows(): number; paintedRows: readonly string[]; render(): void };
  probe.active = true; probe.cols = () => 80; probe.rows = () => 24;
  t.after(() => { ui.requestQuit(); stdout.write = original; });
  ui.write(renderUserMessage("see [Image #1]", theme, 80));
  const start = ui.logLength();
  ui.write("   project  first memory\n   feedback  second memory\n");
  const fold = ui.fold(start, ui.logLength(), promptAttachmentRow(theme, "2 references"));
  probe.render();
  const rows = probe.paintedRows.map(plainText);
  const image = rows.findIndex(row => /└ \[Image #1\]/.test(row));
  assert.ok(image >= 0, rows.join("\n"));
  assert.match(rows[image + 1]!, /^ {3}└ 2 references \[ ?\+ Show details ?\]/);
  assert.doesNotMatch(rows.join("\n"), /first memory/);
  ui.toggleFold(fold); probe.render();
  const open = probe.paintedRows.map(plainText);
  assert.ok(open.some(row => /^ {3}└ 2 references \[ ?− Hide details ?\]/.test(row)), open.join("\n"));
  assert.match(open.join("\n"), /first memory/);
});

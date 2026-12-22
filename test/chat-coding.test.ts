import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme, renderAssistantSegment } from "../src/tui/branding.js";
import { chatAccents } from "../src/tui/chat-accents.js";
import { codeBlocks, copiedCode, copyCodeHref, requestedCode } from "../src/tui/code-copy.js";
import { composerHints } from "../src/tui/composer-hints.js";
import { hideDetailsLabel, isMoreLinesLabel, moreLinesLabel, showDetailsLabel } from "../src/tui/details-label.js";
import { changedRanges, diffLanguage, pairedChanges } from "../src/tui/diff-code.js";
import { renderDiffParts } from "../src/tui/diff.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { CHAT_TRANSLATIONS } from "../src/tui/i18n-chat-catalog.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { luminance } from "../src/tui/pet-landscape.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { TextSelection } from "../src/tui/text-selection.js";
import { BUILTIN_THEMES, GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { REVIEW_CHANGES_HREF, TurnSummary } from "../src/tui/turn-summary.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const rgb = (text: string, kind: 38 | 48) => new RegExp(`\\x1b\\[${kind};2;(\\d+);(\\d+);(\\d+)m`).exec(text)!.slice(1).map(Number) as [number, number, number];

test("diff language comes from the file name and prose is never highlighted", () => {
  assert.equal(diffLanguage("src/a/File.TS"), "ts");
  assert.equal(diffLanguage("C:\\work\\main.py"), "py");
  assert.equal(diffLanguage("docker/Dockerfile"), "dockerfile");
  for (const path of ["README.md", "notes.txt", "LICENSE", ".gitignore"]) assert.equal(diffLanguage(path), undefined);
});

test("changed ranges cover whole words and skip unrelated lines", () => {
  const [before, after] = ["const total = price * 2;", "const total = prices * 2;"];
  const ranges = changedRanges(before, after)!;
  assert.equal(before.slice(ranges[0].start, ranges[0].end), "price");
  assert.equal(after.slice(ranges[1].start, ranges[1].end), "prices");
  assert.equal(changedRanges("return a;", "while (true) {}"), undefined);
  assert.equal(pairedChanges([{ kind: "del", line: before }, { kind: "add", line: after }]).size, 2);
  assert.equal(pairedChanges([{ kind: "del", line: before }, { kind: "add", line: after }, { kind: "add", line: "x" }]).size, 0);
});

test("highlighted diffs keep the exact text at every width, wrapped or cut", () => {
  const before = "function a() {\n\treturn \"日本語 valore lungo\"; // nota\n}";
  const after = "function a() {\n\treturn \"日本語 valori lunghi\"; // nota\n}";
  for (const spec of BUILTIN_THEMES) for (const columns of [20, 34, 80]) for (const wrapLines of [true, false]) {
    const render = (path: string) => renderDiffParts(before, after, makeTheme(DEFAULT_UI, spec), { path, columns, wrapLines })!.body;
    const rows = render("a.ts").trimEnd().split("\n");
    assert.equal(plainText(rows.join("\n")), plainText(render("a.txt").trimEnd()));
    assert.ok(rows.every(row => terminalWidth(row) === columns), `${spec.name} ${columns}`);
  }
});

test("changed words stay readable on their marker in every theme", () => {
  for (const spec of BUILTIN_THEMES) for (const kind of ["add", "del"] as const) {
    const levels = [luminance(rgb(makeTheme(DEFAULT_UI, spec).silver("x"), 38)), luminance(rgb(chatAccents(spec).diffMark(kind, "x"), 48))].sort((a, b) => b - a);
    assert.ok((levels[0]! + 0.05) / (levels[1]! + 0.05) >= 4.5, `${spec.name} ${kind}`);
  }
});

test("a finished code block has a copy button with the original code", () => {
  const code = "\tconst a = 1;\n\nconst longer = \"" + "x".repeat(120) + "\";";
  const rows = renderAssistantSegment("```ts\n" + code + "\n```", theme, 60).split("\n");
  const { rows: painted, links } = renderLinkButtons(rows);
  const link = links.find(button => button.href.startsWith("talos-copy:"))!;
  assert.equal(copiedCode(link.href), code);
  assert.ok(painted.every(row => terminalWidth(row) < 60));
  assert.equal(renderLinkButtons(renderAssistantSegment("```ts\nconst a", theme, 60).split("\n")).links.length, 0);
});

test("old code blocks leave the clipboard registry instead of growing forever", () => {
  const first = copyCodeHref("primo");
  for (let index = 0; index < 300; index++) copyCodeHref("blocco " + index);
  assert.equal(copiedCode(first), undefined);
  assert.equal(copiedCode(copyCodeHref("ultimo")), "ultimo");
});

test("/copy code picks the last block or the requested one", () => {
  const answer = "a\n```sh\nnpm test\n```\nb\n```\ndue\nrighe\n```";
  assert.deepEqual(codeBlocks(answer), ["npm test", "due\nrighe"]);
  assert.deepEqual(requestedCode("code", answer), { found: true, code: "due\nrighe" });
  assert.deepEqual(requestedCode("code 1", answer), { found: true, code: "npm test" });
  assert.deepEqual(requestedCode("code 3", answer), { found: false, count: 2 });
  assert.deepEqual(requestedCode("code", null), { found: false, count: 0 });
  assert.equal(requestedCode("code review", answer), undefined);
});

test("answers share the margin of the other rows and copies leave it out", () => {
  const rows = plainText(renderAssistantSegment("Uno\n\n```ts\nif (a) {\n  b();\n}\n```", theme, 40)).split("\n").filter(row => row.trim());
  assert.ok(rows.every(row => row.startsWith(" ")));
  const selection = new TextSelection();
  selection.begin(1, 1, [" if (a) {", "   b();", " }"]);
  selection.move(20, 3);
  assert.equal(selection.text(), "if (a) {\n  b();\n}");
  selection.begin(1, 1, ["senza margine", " con"]);
  selection.move(20, 2);
  assert.equal(selection.text(), "senza margine\n con");
});

test("shortcut hints drop whole entries when the row is narrow", () => {
  for (const width of [4, 20, 40, 100]) assert.ok(terminalWidth(composerHints(theme, width)) <= width);
  assert.match(plainText(composerHints(theme, 100)), /^ {2}\/ \S+ · @ \S+ · ! \S+ · Shift\+Tab \S+ · Ctrl\+O \S+$/);
});

test("the turn summary counts each file once and opens the changes", () => {
  let now = 1000;
  const summary = new TurnSummary(() => now);
  summary.start();
  assert.equal(summary.render(theme, 80), "");
  summary.change("a.ts", 3, 1); summary.change("a.ts", 2, 0); summary.change("b.ts", 1, 4);
  summary.command();
  now = 76_000;
  const row = summary.render(theme, 100);
  assert.match(plainText(row), /^ ✓ 2 file.* {2}\+6 −5 · 1 com\S+ · 1m 15s {2}\[ .+ \]$/);
  assert.equal(renderLinkButtons([row]).links[0]!.href, REVIEW_CHANGES_HREF);
  assert.ok(terminalWidth(summary.render(theme, 24)) <= 24);
  summary.reset();
  assert.equal(summary.render(theme, 80), "");
});

test("detail buttons follow the interface language and are recognized in all of them", () => {
  const previous = getLanguage();
  try {
    const labels = (["it", "en", "es", "de"] as const).map(language => { setLanguage(language); return [showDetailsLabel(), hideDetailsLabel(), moreLinesLabel(1), moreLinesLabel(12)]; });
    assert.equal(new Set(labels.map(label => label.join())).size, 4);
    assert.ok(labels.every(([show, hide, one, many]) => isMoreLinesLabel(one!) && isMoreLinesLabel(many!) && !isMoreLinesLabel(show!) && !isMoreLinesLabel(hide!)));
  } finally { setLanguage(previous); }
});

test("new chat texts keep their placeholders in Spanish and German", () => {
  const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
  for (const [english, ...others] of CHAT_TRANSLATIONS) for (const text of others) assert.deepEqual(placeholders(text), placeholders(english), english);
});

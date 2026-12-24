import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BottomInput } from "../src/tui/bottom-input.js";
import { expandFileMentions } from "../src/tui/file-mentions.js";
import { FileSuggestions, listProjectPaths, matchPaths, mentionToken } from "../src/tui/file-suggestions.js";
import { suggestionRows } from "../src/tui/suggestion-list.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "talos-files-"));
  for (const folder of ["src/tui", "docs", "node_modules/x", "segreti"]) mkdirSync(join(root, folder), { recursive: true });
  for (const [path, body] of [[".gitignore", "segreti/\n*.log\n"], ["README.md", "leggimi"], ["src/tui/theme.ts", "tema"], ["src/tui/theme-menu.ts", "menu"], ["src/main.ts", "main"],
    ["docs/note di lavoro.md", "appunti"], ["node_modules/x/theme.ts", "no"], ["segreti/theme.ts", "no"], ["uscita.log", "no"], ["logo.png", "no"]]) writeFileSync(join(root, path!), body!);
  return root;
}

async function composer(root: string) {
  const submitted: string[] = [];
  let ready!: () => void;
  const loaded = new Promise<void>(resolve => { ready = resolve; });
  const files = new FileSuggestions({ roots: () => [root], changed: () => { ui.refresh(); ready(); } });
  const ui: BottomInput = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    fileSuggestions: (buffer, cursor) => files.suggestions(buffer, cursor), queueStyle: { heading: s => s, muted: s => s, selected: s => s },
    onSubmit: async line => { submitted.push(line); }, onQuit() {} });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; buffer: string; paintedRows: readonly string[];
    cols(): number; rows(): number; paint(rows: readonly string[]): void; feed(s: string, flush?: boolean): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  p.feed("guarda @");
  await loaded;
  return { p, submitted, view: () => p.paintedRows.map(plainText).join("\n"), close: () => { ui.setStatus(null); p.active = false; } };
}

test("typing @ lists the project and Enter tags the file without sending the message", async () => {
  const f = await composer(project());
  try {
    assert.match(f.view(), /› docs\/ +cartella|› docs\/ +folder/);
    assert.match(f.view(), /README\.md/);
    f.p.feed("theme");
    assert.match(f.view(), /› theme\.ts +src\/tui\//);
    assert.doesNotMatch(f.view(), /segreti|node_modules/);
    f.p.feed("\x1b[B"); f.p.feed("\r");
    assert.equal(f.p.buffer, "guarda @src/tui/theme-menu.ts ");
    assert.deepEqual(f.submitted, []);
    f.p.feed("e dimmi"); f.p.feed("\r");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.submitted, ["guarda @src/tui/theme-menu.ts e dimmi"]);
  } finally { f.close(); }
});

test("a folder opens its content, Escape hides the list and a complete path is sent as is", async () => {
  const f = await composer(project());
  try {
    f.p.feed("src"); f.p.feed("\t");
    assert.equal(f.p.buffer, "guarda @src/");
    assert.match(f.view(), /› tui\/ +src\/[\s\S]*main\.ts/);
    f.p.feed("\x1b", true);
    assert.doesNotMatch(f.view(), /main\.ts/);
    f.p.feed("main.ts");
    assert.doesNotMatch(f.view(), /› main\.ts/);
    f.p.feed("\r");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.submitted, ["guarda @src/main.ts"]);
  } finally { f.close(); }
});

test("names with spaces are quoted and the quoted form attaches the file", async () => {
  const root = project(), f = await composer(root);
  try {
    f.p.feed("lavoro"); f.p.feed("\r");
    assert.equal(f.p.buffer, 'guarda @"docs/note di lavoro.md" ');
    assert.match(expandFileMentions(f.p.buffer, root), /<file path="docs\/note di lavoro\.md">\n1\tappunti/);
  } finally { f.close(); }
});

test("only a real mention opens the list and the best name comes first", async () => {
  assert.deepEqual(mentionToken("vedi @src/a", 11), { query: "src/a", start: 5 });
  assert.deepEqual(mentionToken('vedi @"note di', 14), { query: "note di", start: 5 });
  for (const text of ["mario@example", "@src/a.ts fatto", "ciao"]) assert.equal(mentionToken(text, text.length), undefined, text);
  const paths = await listProjectPaths(project());
  assert.deepEqual(paths.map(entry => entry.path).sort(), [".gitignore", "README.md", "docs", "docs/note di lavoro.md", "src", "src/main.ts", "src/tui", "src/tui/theme-menu.ts", "src/tui/theme.ts"]);
  assert.equal(matchPaths(paths, "readme")[0]?.path, "README.md");
  assert.equal(matchPaths(paths, "thmn")[0]?.path, "src/tui/theme-menu.ts");
  assert.deepEqual(matchPaths(paths, "zzz"), []);
});

test("the list keeps the rows around the selected one in view", () => {
  const choices = Array.from({ length: 20 }, (_, index) => ({ name: "file-" + index, description: "cartella/" }));
  const rows = suggestionRows(choices, 10, 60, 7);
  assert.deepEqual(rows.map(row => row.index), [7, 8, 9, 10, 11, 12, 13]);
  assert.equal(rows.find(row => row.active)?.index, 10);
  assert.deepEqual(suggestionRows(choices, 0, 60, 3).map(row => row.index), [0, 1, 2]);
  assert.deepEqual(suggestionRows(choices, 19, 60, 3).map(row => row.index), [17, 18, 19]);
  for (const columns of [12, 24, 80]) for (const row of suggestionRows(choices, 5, columns, 7)) assert.ok(terminalWidth(row.text) <= columns - 3);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText } from "../src/tui/terminal-text.js";

function fixture() {
  const submitted: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "OLD HINT", completion: () => null,
    commandSuggestions: buffer => [{ name: "resume", description: "Resume a saved chat" }, { name: "review", description: "Review changes" }]
      .filter(option => option.name.startsWith(buffer.slice(1))),
    queueStyle: { heading: s => s, muted: s => s, selected: s => `\x1b[48;2;93;167;246m${s}\x1b[0m` },
    onSubmit: async line => { submitted.push(line); }, onQuit() {} });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; buffer: string; paintedRows: readonly string[]; paintedColumns: number; paintedHeight: number;
    cols(): number; rows(): number; paint(rows: readonly string[], w: number, h: number): void; feed(s: string, flush?: boolean): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 24;
  p.paint = (rows, w, h) => { p.paintedRows = rows; p.paintedColumns = w; p.paintedHeight = h; };
  return { ui, p, submitted };
}

test("slash suggestions appear above input, arrows select, and Tab completes without submitting", () => {
  const f = fixture();
  try {
    f.p.feed("/re");
    const rows = f.p.paintedRows.map(plainText);
    const suggestion = rows.findIndex(row => /›.*\/resume.*Resume a saved chat/.test(row));
    const input = rows.findIndex(row => /> \/re\s*$/.test(row));
    assert.ok(suggestion >= 0 && suggestion < input);
    assert.match(f.p.paintedRows[suggestion]!, /\x1b\[48;/);
    assert.doesNotMatch(rows.join("\n"), /OLD HINT/);
    f.p.feed("\x1b[B");
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /›.*\/review/);
    f.p.feed("\t");
    assert.equal(f.p.buffer, "/review"); assert.deepEqual(f.submitted, []);
  } finally { f.ui.setStatus(null); f.p.active = false; }
});

test("clicking a slash suggestion submits the complete command and Escape only hides the list", async () => {
  const f = fixture();
  try {
    f.p.feed("/res"); f.p.feed("\x1b", true);
    assert.equal(f.p.buffer, "/res");
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /Resume a saved chat/);
    f.p.feed("u");
    const row = f.p.paintedRows.findIndex(line => /Resume a saved chat/.test(plainText(line)));
    assert.ok(row >= 0);
    f.p.feed(`\x1b[<0;8;${row + 1}M\x1b[<0;8;${row + 1}m`);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.submitted, ["/resume"]);
  } finally { f.ui.setStatus(null); f.p.active = false; }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { ScrollbackArchive } from "../src/tui/scrollback-archive.js";
import { NativeScrollback } from "../src/tui/native-scrollback.js";

test("scrollback spills to disk without losing Unicode, ANSI, folded IDs or order", () => {
  const archive = new ScrollbackArchive(1000);
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: i + 1, through: i + 2,
    text: `${i}:\x1b[32m${"日本語 e\u0301\n".repeat(i % 10 === 0 ? 10000 : 30)}\x1b[0m` }));
  try {
    for (const row of rows) {
      archive.push(row);
      assert.ok(archive.retainedChars <= 1000);
    }
    assert.deepEqual([...archive], rows);
    assert.deepEqual([...archive], rows, "resize can read the same archive repeatedly");
    archive.clear();
    assert.deepEqual([...archive], []);
    archive.push({ id: 1, text: "New conversation" });
    assert.deepEqual([...archive], [{ id: 1, text: "New conversation" }]);
  } finally { archive.clear(); }
});

test("large native history replays in bounded chunks after resize", () => {
  const renderer = new NativeScrollback();
  const input = { lines: ["PROMPT"], cursorRow: 0, cursorCol: 1 };
  const rows = Array.from({ length: 12000 }, (_, i) => ({ id: i + 1, text: `ROW-${i}-` + "x".repeat(120) }));
  try {
    renderer.render(rows, input, 80, 24, false, [], () => {});
    let chunks = 0;
    let replay = "";
    const tail = renderer.render(rows, input, 90, 24, false, [], chunk => {
      assert.ok(chunk.length < 66 * 1024, "no complete-session string allocated for stdout");
      chunks++;
      replay += chunk;
    });
    replay += tail;
    assert.ok(chunks > 1);
    assert.deepEqual(replay.match(/ROW-\d+-/g), rows.map((_, i) => `ROW-${i}-`));
  } finally { renderer.dispose(); }
});

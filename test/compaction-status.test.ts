import { test } from "node:test";
import assert from "node:assert/strict";
import { renderCompactionStatus, shimmerText } from "../src/tui/compaction-status.js";

const plain = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, "");

test("compaction status: shimmer changes color without moving the title", () => {
  const first = shimmerText("Compacting context", 0);
  const later = shimmerText("Compacting context", 8);
  assert.equal(plain(first), "Compacting context");
  assert.equal(plain(later), "Compacting context");
  assert.notEqual(first, later);
});

test("compaction status: framed block separates progress from the transcript", () => {
  const lines = renderCompactionStatus({ frame: 4, elapsedSeconds: 136, columns: 80 });
  const visible = lines.map(plain);
  assert.equal(lines.length, 3);
  assert.match(visible[0]!, /╭─ .*(?:Compacting context|Compattazione del contesto).*2m 16s/);
  assert.match(visible[1]!, /│  (?:Making room to continue|Creo spazio per continuare)/);
  assert.match(visible[2]!, /╰─ (?:Esc to interrupt|Esc interrompe)/);
  assert.ok(visible.every(line => line.length <= 79));
});

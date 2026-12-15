import { test } from "node:test";
import assert from "node:assert/strict";
import { clipDots, clipEnd, clipHard, collapseSpaces, collapsedLine, quoteSafe, quotedLine, sanitizedLine, sanitizedQuote } from "../src/core/text.js";
import { sanitizeText } from "../src/core/text-sanitize.js";

const samples = ["", "  a  b \n c ", 'dice "ciao"  ', "x".repeat(40), "parola   finale    ".repeat(5), "\x1b[31mrosso\x1b[0m\tok", "città è 日本"];
const maxes = [1, 2, 5, 10, 17, 40, 200];

const previous = {
  oneLine: (value: string) => String(value ?? "").replace(/\s+/g, " ").trim(),
  sanitized: (value: string) => sanitizeText(value).replace(/\s+/g, " ").trim(),
  quoted: (value: string, max: number) => {
    const s = (value ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "'");
    return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
  },
  workQueue: (value: string, max: number) => {
    const clean = String(value ?? "").replace(/\s+/g, " ").trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  },
  escape: (value: string) => value.replace(/\s+/g, " ").trim().replace(/"/g, "'"),
  clipMemory: (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text,
  clipModel: (value: string, max: number) => value.length <= max ? value : value.slice(0, max - 1) + "…",
  clipCheckpoint: (text: string, max: number) => text.length <= max ? text : `${text.slice(0, max - 3)}...`,
};

test("text helpers return exactly what the replaced local copies returned", () => {
  for (const value of samples) {
    assert.equal(collapseSpaces(value), previous.oneLine(value));
    assert.equal(sanitizedLine(value), previous.sanitized(value));
    assert.equal(quoteSafe(value), previous.escape(value));
    assert.equal(sanitizedQuote(value), previous.sanitized(value).replace(/"/g, "'"));
    for (const max of maxes) {
      assert.equal(quotedLine(value, max), previous.quoted(value, max));
      assert.equal(collapsedLine(value, max), previous.workQueue(value, max));
      assert.equal(clipEnd(value, max), previous.clipMemory(value, max));
      assert.equal(clipHard(value, max), previous.clipModel(value, max));
      if (max >= 3) assert.equal(clipDots(value, max), previous.clipCheckpoint(value, max));
    }
  }
});

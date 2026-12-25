import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { appendDelete, appendUpsert, loadOpLog } from "../src/backend/op-log.js";
import { durationLabel } from "../src/core/duration.js";
import { envText, scopedEnvName } from "../src/core/env-paths.js";
import { countFilesDeep, readAt, unlinkQuiet } from "../src/core/fs-checks.js";
import { globalConfigPath } from "../src/core/global-config-file.js";
import { cleanRelPath, relForward, sharedPathDepth } from "../src/core/path-inside.js";
import { baseName, lastPathPart, quoteForPowerShell, quoteForShell } from "../src/core/text.js";
import { isFiniteNumber, stringOrEmpty } from "../src/core/values.js";
import { splitTerms } from "../src/gobidgroup/ascii-terms.js";
import { searchEvents } from "../src/gobidgroup/event-search.js";
import { MemoryEventSink } from "../src/gobidgroup/memory-event-sink.js";
import { prematureTurn } from "../src/providers/premature-turn.js";
import { LiveCard, fitLiveRows, type LiveRowsTarget } from "../src/tui/live-card.js";
import { showMessage, type MenuFrame } from "../src/tui/menu-dialogs.js";
import { insideBox, regionAt, scrolledOffset } from "../src/tui/modal-region.js";
import { bgRgb, isMonochrome, luminance, sameRgb } from "../src/tui/rgb.js";
import { compactTokenCount, roundTokenCount } from "../src/tui/token-format.js";

const folder = (): string => mkdtempSync(join(tmpdir(), "talos-helpers-3-"));

test("colour helpers", () => {
  assert.equal(bgRgb([1, 2, 3]), "\x1b[48;2;1;2;3m");
  assert.equal(sameRgb([1, 2, 3], [1, 2, 3]), true);
  assert.equal(sameRgb([1, 2, 3], [1, 2, 4]), false);
  assert.equal(isMonochrome([20, 30, 40]), true);
  assert.equal(isMonochrome([20, 30, 44]), false);
  assert.equal(luminance([0, 0, 0]), 0);
  assert.ok(Math.abs(luminance([255, 255, 255]) - 1) < 1e-9);
});

test("token counts keep the short and the rounded form", () => {
  assert.deepEqual([0, 999, 1000, 9_949, 12_400, 1_000_000, 12_000_000].map(compactTokenCount), ["0", "999", "1.0k", "9.9k", "12k", "1.0M", "12M"]);
  assert.deepEqual([999, 1000, 12_400, 1_000_000, 1_250_000].map(roundTokenCount), ["999", "1k", "12k", "1M", "1.3M"]);
});

test("quoted text reaches the shell unchanged", { skip: process.platform === "win32" }, () => {
  for (const value of ["plain", "it's $HOME `x`", "a\nb", "''"]) assert.equal(execFileSync("sh", ["-c", "printf %s " + quoteForShell(value)], { encoding: "utf8" }), value);
  assert.equal(quoteForPowerShell("it's"), "'it''s'");
});

test("value, path and environment helpers", () => {
  assert.deepEqual([1, Number.NaN, "1", null].map(isFiniteNumber), [true, false, false, false]);
  assert.deepEqual(["a", 1, null].map(stringOrEmpty), ["a", "", ""]);
  assert.equal(lastPathPart("/"), "");
  assert.equal(baseName("/"), "/");
  assert.equal(relForward("/r", "/r/a/b.ts"), "a/b.ts");
  assert.equal(relForward("/r", "/r"), "/r");
  assert.equal(cleanRelPath(".\\a\\b.ts"), "a/b.ts");
  assert.equal(sharedPathDepth("a/b/c.ts", "a/b/d.ts"), 2);
  assert.equal(scopedEnvName("ant-ling", "BASE_URL"), "TALOS_ANT_LING_BASE_URL");
  assert.equal(envText({ A: " x " }, "A"), "x");
  assert.equal(envText({}, "A"), "");
  assert.equal(globalConfigPath({ TALOS_NO_GLOBAL_CONFIG: "1" }), null);
  assert.deepEqual([undefined, 1500, 61_000].map(durationLabel), ["", "1.5 s", "1 min 1 s"]);
});

test("file helpers count without following links and read from a position", () => {
  const dir = folder(), file = join(dir, "a.txt");
  mkdirSync(join(dir, "sub"));
  writeFileSync(file, "0123456789"); writeFileSync(join(dir, "sub", "b"), "");
  symlinkSync(join(dir, "sub"), join(dir, "link"));
  assert.equal(countFilesDeep(dir), 3);
  assert.equal(countFilesDeep(join(dir, "missing")), 0);
  const fd = openSync(file, "r"), buffer = Buffer.alloc(6);
  try {
    assert.equal(readAt(fd, buffer, 2), 6);
    assert.equal(buffer.toString(), "234567");
    assert.equal(readAt(fd, buffer, 8), 2);
  } finally { closeSync(fd); }
  unlinkQuiet(file); unlinkQuiet(file);
  assert.equal(countFilesDeep(dir), 2);
});

test("the operation log keeps the last version and skips broken lines", () => {
  const file = join(folder(), "items.jsonl");
  assert.equal(loadOpLog(file).size, 0);
  appendUpsert(file, { id: "a", name: "uno" } as { id: string });
  appendUpsert(file, { id: "b", name: "due" } as { id: string });
  appendFileSync(file, "{rotto\n\n");
  appendUpsert(file, { id: "a", name: "tre" } as { id: string });
  appendDelete(file, "b");
  assert.deepEqual([...loadOpLog(file).values()], [{ id: "a", name: "tre" }]);
  assert.equal(readFileSync(file, "utf8").split("\n")[0], '{"id":"a","name":"uno","op":"upsert"}');
});

test("event search ranks rare words first and falls back to the latest events", () => {
  const events = ["cache cache lru", "cache redis", "login"], words = (text: string): string[] => text.split(" ");
  assert.deepEqual(searchEvents(events, ["cache", "redis"], words, 5).map(hit => hit.event), ["cache redis", "cache cache lru"]);
  assert.deepEqual(searchEvents(events, [], words, 2), [{ event: "login", score: 0 }, { event: "cache redis", score: 0 }]);
  assert.deepEqual(searchEvents(events, ["assente"], words, 5), []);
  assert.deepEqual(splitTerms(["src/App-Main.ts", undefined, "a"], /[a-z0-9_./-]{2,}/g, /[-._/]+/), ["src/app-main.ts", "src", "app", "main", "ts"]);
  const sink = new MemoryEventSink<{ type: "x" | "y"; n: number }>();
  sink.emit({ type: "x", n: 1 }); sink.emit({ type: "y", n: 2 });
  assert.deepEqual(sink.ofType("y"), [{ type: "y", n: 2 }]);
  assert.equal(sink.all().length, 2);
});

test("an interrupted answer never carries tool calls", () => {
  const sender = { subject: "il provider", name: "provider" };
  assert.equal(prematureTurn(sender, "", new Error("reset")).text, "Errore di rete: connection closed prima che il provider completasse la risposta (reset).");
  const partial = prematureTurn(sender, "abc");
  assert.match(partial.text, /^Risposta provider incompleta: EOF prematuro dopo 3 caratteri/);
  assert.deepEqual([partial.toolCalls, partial.stopReason], [[], "error"]);
});

test("modal helpers find the region under the pointer and clamp the scroll", () => {
  const box = { left: 2, top: 1, width: 4, height: 2 }, region = { key: "a", row: 1, start: 2, end: 3 };
  assert.equal(regionAt([region], 3, 2), region);
  assert.equal(regionAt([region], 5, 2), undefined);
  assert.deepEqual([insideBox(box, 3, 2), insideBox(box, 6, 3), insideBox(box, 7, 3), insideBox(box, 3, 4)], [true, true, false, false]);
  assert.deepEqual([scrolledOffset(0, 3, 10, 4), scrolledOffset(5, 3, 10, 4), scrolledOffset(5, -Infinity, 10, 4), scrolledOffset(0, Infinity, 10, 4), scrolledOffset(2, 1, 3, 9)], [3, 6, 0, 6, 0]);
});

test("a live card stops once and clears its rows", () => {
  const seen: string[] = [];
  const target: LiveRowsTarget = { setLiveRows: (key, index, rows) => { seen.push(`${key}:${index}:${rows(20).join("|")}`); }, clearLiveRows: key => { seen.push("clear:" + key); } };
  class Card extends LiveCard {
    constructor() { super({ key: "k", index: 2, target, tickMs: 0 }); this.release = () => { seen.push("release"); }; this.tick(); this.paint(); }
    protected paint(): void { this.show(width => fitLiveRows(["riga"], width)); }
  }
  const card = new Card();
  card.stop(); card.stop();
  assert.deepEqual(seen, ["k:2:riga", "release", "clear:k"]);
});

test("a menu message shows its text in the reading view", async () => {
  let shown: Record<string, unknown> = {};
  await showMessage({ wide: true } as unknown as MenuFrame, "Titolo", "Testo", (async (options: Record<string, unknown>) => { shown = options; return null; }) as never);
  assert.deepEqual(shown, { wide: true, title: "Titolo", messageView: true, initialDetails: true, options: [{ label: "", detail: "Testo", value: "close" }] });
});

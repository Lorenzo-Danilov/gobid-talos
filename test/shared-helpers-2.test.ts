import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asString, clampFinite, clampScore, isString, round3 } from "../src/core/values.js";
import { baseName, escapeXml, hexMask, joinDotted, normalizeKey, quoteSlice, splitSentences, unquote } from "../src/core/text.js";
import { insideStrict, isInside } from "../src/core/path-inside.js";
import { isDirectory, isRealDir } from "../src/core/fs-checks.js";
import { globalConfigFile } from "../src/core/global-config-file.js";
import { toolError, toolFailure, toolOk } from "../src/tools/tool-result.js";
import { trimmedField } from "../src/tools/input-fields.js";
import { fgRgb, mixRgb } from "../src/tui/rgb.js";
import { flatPlain, hyperlink, padRight, printableText, spreadRow, terminalWidth } from "../src/tui/terminal-text.js";

test("numeric helpers keep the rounding and clamping of the removed copies", () => {
  assert.equal(round3(1.23456), 1.235);
  assert.equal(clampFinite(Number.NaN, 0.2, 0.8), 0.2);
  assert.equal(clampFinite(5, 0.2, 0.8), 0.8);
  assert.equal(clampScore(101.6), 100);
  assert.equal(clampScore(Number.POSITIVE_INFINITY), 0);
  assert.equal(asString(null), "");
  assert.equal(asString(42), "42");
  assert.equal(isString(""), true);
  assert.equal(isString(1), false);
});

test("text helpers keep the output of the removed copies", () => {
  assert.equal(quoteSlice('a "b" c', 4), "a 'b");
  assert.equal(unquote('"x"'), "x");
  assert.equal(unquote(" 'x' "), " 'x' ");
  assert.equal(baseName("a\\b//c.ts"), "c.ts");
  assert.equal(baseName(""), "");
  assert.equal(hexMask(10), "0x000a");
  assert.equal(joinDotted(["a", "", "b"]), "a · b");
  assert.equal(escapeXml(`<a href="x">&</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  assert.deepEqual(splitSentences("Uno. Due!\n\nTre"), ["Uno.", "Due!", "Tre"]);
  assert.equal(normalizeKey("  Usa  `pnpm`, non npm! "), "usa pnpm non npm");
});

test("isInside accepts names starting with two dots, insideStrict keeps rejecting them", () => {
  assert.equal(isInside("/r", "/r"), true);
  assert.equal(isInside("/r", "/r/a/b"), true);
  assert.equal(isInside("/r", "/x"), false);
  assert.equal(isInside("/r", "/r/..cache"), true);
  assert.equal(insideStrict("/r", "/r/a"), true);
  assert.equal(insideStrict("/r", "/r/..cache"), false);
  assert.equal(insideStrict("/r", "/x"), false);
});

test("directory checks distinguish files, directories and symlinks", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-fs-checks-"));
  const real = join(dir, "real");
  mkdirSync(real);
  writeFileSync(join(dir, "file"), "x");
  symlinkSync(real, join(dir, "link"));
  assert.equal(isDirectory(real), true);
  assert.equal(isDirectory(join(dir, "link")), true);
  assert.equal(isDirectory(join(dir, "file")), false);
  assert.equal(isDirectory(join(dir, "missing")), false);
  assert.equal(isRealDir(real), true);
  assert.equal(isRealDir(join(dir, "link")), false);
});

test("globalConfigFile refuses when the global configuration is disabled", () => {
  assert.throws(() => globalConfigFile({ TALOS_NO_GLOBAL_CONFIG: "1" }), /Configurazione globale disattivata/);
  assert.match(globalConfigFile({ ...process.env, TALOS_NO_GLOBAL_CONFIG: "" }), /config\.json$/);
});

test("tool results keep their structured shape", () => {
  assert.deepEqual(toolOk("ok", { n: 1 }), { output: "ok", structuredContent: { status: "ok", n: 1 } });
  assert.deepEqual(toolError("no", "busy"), { output: "no", isError: true, structuredContent: { status: "error", code: "busy" } });
  assert.deepEqual(toolError("no", "io", { path: "a" }), { output: "no", isError: true, structuredContent: { status: "error", code: "io", path: "a" } });
  assert.deepEqual(toolFailure("no"), { output: "no", isError: true });
  assert.equal(trimmedField({ a: "  x ", b: 1 }, "a"), "x");
  assert.equal(trimmedField({ a: "  x ", b: 1 }, "b"), "");
});

test("terminal helpers keep colors, links and widths", () => {
  assert.equal(fgRgb([1, 2, 3]), "\x1b[38;2;1;2;3m");
  assert.deepEqual(mixRgb([0, 0, 0], [10, 20, 30], 0.5), [5, 10, 15]);
  assert.equal(hyperlink("https://g.com", "g"), "\x1b]8;;https://g.com\x1b\\g\x1b]8;;\x1b\\");
  assert.equal(terminalWidth(spreadRow("ab", "c", 10)), 10);
  assert.equal(spreadRow("abcdef", "gh", 4), "abcdef gh");
  assert.equal(padRight("界", 4), "界  ");
  assert.equal(flatPlain(" a\n\tb  "), "a b");
  assert.equal(printableText("a\u0007b\nc"), "ab\nc");
  assert.equal(printableText(3), "");
});

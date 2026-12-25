import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { codePieces, type DiffToken } from "../src/tui/diff-code.js";
import { diffPalette, paintFileLine, themeDiff } from "../src/tui/diff-palette.js";
import { renderDiffParts } from "../src/tui/diff.js";
import { fileChangeDiff } from "../src/tui/file-change-rows.js";
import { reviewDetailLines } from "../src/tui/review-detail.js";
import type { ReviewEntry } from "../src/tui/review-store.js";
import type { Rgb } from "../src/tui/rgb.js";
import { plainText } from "../src/tui/terminal-text.js";
import { BUILTIN_THEMES, colorRgb, GOBIDGROUP_DARK, parseThemeFile, tokenAnsi, type ThemeSpec, type ThemeToken } from "../src/tui/theme.js";
import { contrastRatio, themeRecolor } from "../src/tui/theme-recolor.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const INKS: readonly ThemeToken[] = ["toolDiffKeyword", "toolDiffDeclaration", "toolDiffFunction", "toolDiffString", "toolDiffNumber", "toolDiffComment"];
const fg = (token: ThemeToken): string => tokenAnsi(GOBIDGROUP_DARK, token);
const color = (spec: ThemeSpec, token: ThemeToken): Rgb => colorRgb(spec, spec.colors[token])!;
const fills = (row: string): readonly string[] => row.match(/\x1b\[48;2;[\d;]+m/g) ?? [];
const fill = (text: string): Rgb => /\x1b\[48;2;(\d+);(\d+);(\d+)m/.exec(text)!.slice(1).map(Number) as unknown as Rgb;
const kinds = (line: string, language: string): Record<string, DiffToken> =>
  Object.fromEntries(codePieces(line, language).filter(piece => piece.text.trim()).map(piece => [piece.text, piece.kind]));
const drawn = (before: string, after: string, path = "a.ts"): readonly string[] =>
  renderDiffParts(before, after, theme, { path, columns: 90, wrapLines: true })!.body.trimEnd().split("\n");

test("added rows are blue with coloured code, removed rows are dark red with plain text", () => {
  const [context, removed, added] = drawn("const a = 1;\nawait run({ ...common });", "const a = 1;\nawait run({ ...common, quiet: true });");
  assert.deepEqual(fills(context!), []);
  assert.ok(context!.includes(fg("toolDiffDeclaration") + "const"));
  assert.ok(fills(removed!).includes("\x1b[48;2;61;1;0m"));
  assert.ok(removed!.includes(fg("toolDiffRemoved") + "  2 - "));
  for (const token of INKS) assert.ok(!removed!.includes(fg(token)), token);
  assert.ok(fills(added!).includes("\x1b[48;2;0;27;41m"));
  assert.ok(added!.includes(fg("toolDiffAdded") + "  2 + "));
  assert.ok(added!.includes(fg("toolDiffKeyword") + "await"));
  assert.ok(added!.includes(fg("toolDiffFunction") + "run"));
  assert.ok(added!.includes("\x1b[48;2;0;47;72m" + fg("toolDiffFunction") + "quiet"));
  assert.ok(added!.includes("\x1b[48;2;0;47;72m" + fg("toolDiffNumber") + "true"));
});

test("code words get the role they have in the line", () => {
  const first = kinds("const invoke = async (name: string, values?: Record<string, unknown>) => {", "ts");
  assert.deepEqual([first["const"], first["invoke"], first["async"], first["name"], first["values"], first["string"], first["Record"], first["unknown"]],
    ["declaration", "function", "keyword", "property", "property", "type", "type", "type"]);
  const second = kinds("const result = ready ? tr(\"si\") : other;", "ts");
  assert.deepEqual([second["result"], second["ready"], second["tr"], second["\"si\""], second["other"]], ["text", "text", "function", "string", "text"]);
  assert.equal(kinds("default: break;", "ts")["default"], "keyword");
  assert.equal(kinds("if ready: x", "py")["ready"], "text");
  assert.equal(kinds("std::move", "ts")["std"], "text");
});

test("a new file shows its code without a band, an addition to an existing one keeps it", () => {
  const write = (before: string | null, append = false) => fileChangeDiff(
    { name: "write_file", input: { path: "a.ts", content: "import { a } from \"b\";\n", append } }, before, append ? "accodato: a.ts" : "scritto: a.ts", theme, 80)!.body;
  for (const before of ["", null]) {
    assert.deepEqual(fills(write(before)), []);
    assert.match(plainText(write(before)), /^ {4}1 {3}import/);
    assert.ok(write(before).includes(fg("toolDiffKeyword") + "import"));
  }
  assert.match(plainText(write("vecchio\n")), /1 - vecchio[\s\S]*1 \+ import/);
  assert.match(plainText(write("vecchio\n", true)), /1 \+ import/);
  assert.ok(fills(write("vecchio\n", true)).length);
});

test("the file detail colours the comparison and both versions", () => {
  const entry = { id: "1", kind: "file", title: "Modifica", target: "a.ts", actor: "Talos", state: "ok",
    change: { before: "const a = 1;\n", after: "const a = 2;\n", scope: "file" } } as unknown as ReviewEntry;
  for (const tab of ["before", "after"] as const) {
    const rows = reviewDetailLines(entry, tab, 60, theme);
    assert.equal(rows.length, 1);
    assert.ok(rows[0]!.includes(fg("toolDiffDeclaration") + "const"), tab);
    assert.deepEqual(fills(rows[0]!), []);
  }
  const comparison = reviewDetailLines(entry, "diff", 60, theme).join("\n");
  assert.ok(fills(comparison).includes("\x1b[48;2;61;1;0m") && fills(comparison).includes("\x1b[48;2;0;27;41m"));
});

test("bands stand out and every ink stays readable in all themes", () => {
  for (const spec of BUILTIN_THEMES) {
    const background = color(spec, "background"), palette = diffPalette(spec);
    for (const token of ["toolDiffAddedBg", "toolDiffRemovedBg"] as const) {
      const band = color(spec, token);
      assert.ok(Math.hypot(...band.map((value, index) => value - background[index]!)) >= 24, `${spec.name} ${token}`);
      assert.ok(contrastRatio(color(spec, token === "toolDiffAddedBg" ? "toolDiffAdded" : "toolDiffRemoved"), band) >= 4.5, `${spec.name} ${token} sign`);
    }
    for (const token of INKS) {
      assert.ok(contrastRatio(color(spec, token), background) >= 4.5, `${spec.name} ${token} context`);
      assert.ok(contrastRatio(color(spec, token), color(spec, "toolDiffAddedBg")) >= 4.5, `${spec.name} ${token} added`);
      assert.ok(contrastRatio(color(spec, token), fill(palette.mark("add", "x"))) >= 3, `${spec.name} ${token} mark`);
    }
  }
});

test("changing theme turns old changes into the ones of the new theme", () => {
  const draw = (spec: ThemeSpec): string => renderDiffParts("const a = 1;\nrun({ b });", "const a = 1;\nrun({ b, c: \"d\" });", makeTheme(DEFAULT_UI, spec), { path: "a.ts", columns: 60 })!.body;
  for (const to of BUILTIN_THEMES) if (to !== GOBIDGROUP_DARK) {
    const changed = themeRecolor(GOBIDGROUP_DARK, to)(draw(GOBIDGROUP_DARK));
    assert.deepEqual(fills(changed), fills(draw(to)), to.name);
  }
});

test("a custom theme keeps its own code colours in the changes", () => {
  const file = join(mkdtempSync(join(tmpdir(), "talos-diff-theme-")), "mio.json");
  writeFileSync(file, JSON.stringify({ name: "mio", mode: "dark", colors: { syntaxKeyword: "#112233", syntaxString: "#445566", toolDiffString: "#778899" } }));
  const { colors } = parseThemeFile(file)!;
  assert.equal(colors.toolDiffKeyword, "#112233");
  assert.equal(colors.toolDiffString, "#778899");
  assert.equal(colors.toolDiffNumber, GOBIDGROUP_DARK.colors.toolDiffNumber);
});

test("a file being written has the same code colours as the finished change", () => {
  const line = "const a = \"b\"; // c", live = paintFileLine(line, "a.ts", theme);
  assert.equal(plainText(live), line);
  assert.ok(live.includes(fg("toolDiffDeclaration") + "const") && live.includes(fg("toolDiffString") + "\"b\"") && live.includes(fg("toolDiffComment") + "// c"));
  assert.equal(paintFileLine(line, "a.ts", { silver: text => `<${text}>` }), `<${line}>`);
  assert.equal(themeDiff({ diff: () => "" }), undefined);
});

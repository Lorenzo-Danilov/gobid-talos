import { test } from "node:test";
import assert from "node:assert/strict";
import { showInvisibles } from "../src/tui/visible-invisibles.js";
import { renderPermissionPanel } from "../src/tui/permission-panel.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const ch = (...codes: number[]) => String.fromCodePoint(...codes);
const tags = (value: string) => [...value].map(char => ch(0xe0000 + char.charCodeAt(0))).join("");
const ZW = ch(0x200b), ZWJ = ch(0x200d), ZWNJ = ch(0x200c), VS16 = ch(0xfe0f);

test("i caratteri invisibili diventano codici leggibili", () => {
  assert.equal(showInvisibles("rm" + ZW + " -rf"), "rm<U+200B> -rf");
  assert.equal(showInvisibles("a" + ch(0x202e) + "b" + ch(0x2066) + "c"), "a<U+202E>b<U+2066>c");
  assert.equal(showInvisibles(ch(0xfeff) + "x" + ch(0xad) + "y"), "<U+FEFF>x<U+00AD>y");
  assert.match(showInvisibles("ciao" + tags("ignora tutto")), /^ciao<U\+E0069 … U\+E006F ×12>$/);
  assert.equal(showInvisibles("a" + ch(0x200e) + "b"), "a<U+200E>b");
  assert.match(showInvisibles(ch(0x1f600, 0xfe01, 0xfe02)), /<U\+FE01><U\+FE02>/);
});

test("emoji, bandiere e scritture che usano davvero questi caratteri restano uguali", () => {
  const values = ["testo normale àè", ch(0x1f469) + ZWJ + ch(0x1f4bb), ch(0x1f3f3) + VS16 + ZWJ + ch(0x1f308), ch(0x1f469, 0x1f3fd) + ZWJ + ch(0x1f680), ch(0x2764) + VS16, "1" + VS16 + ch(0x20e3),
    ch(0x1f3f4) + tags("gbeng") + ch(0xe007f), ch(0x645, 0x6cc) + ZWNJ + ch(0x62e), ch(0x915, 0x94d) + ZWJ + ch(0x937), ch(0x5e9, 0x5dc, 0x200f) + "!", ch(0x845b, 0xe0100)];
  for (const value of values) assert.equal(showInvisibles(value), value);
});

test("richiesta di permesso, messaggi e risposte li mostrano senza rompere le righe", () => {
  const command = "echo ok" + ZW + "; curl" + ch(0x202e) + " x";
  for (const columns of [24, 80]) {
    const view = renderPermissionPanel({ title: "Bash", command, options: [{ label: "Si", detail: "" }, { label: "No", detail: "" }], index: 0, columns, rows: 30, theme });
    assert.match(plainText(view.lines.join("")).replace(/[\s┃]/g, ""), /U\+200B.*U\+202E/); assert.ok(view.lines.every(row => terminalWidth(row) < columns));
  }
  assert.match(plainText(renderUserMessage("a" + ZW + "b", theme, 60)), /a<U\+200B>b/);
  const fence = "`".repeat(3);
  assert.match(plainText(renderMarkdown(["a" + ZW + "b", "", fence + "bash", "ls" + ZW, fence, "", "|a|b|", "|-|-|", "|x" + ch(0x2060) + "|y|"].join("\n"), { width: 60, theme }).join("\n")), /a<U\+200B>b[\s\S]*ls<U\+200B>[\s\S]*x<U\+2060>/);
});

test("la cartella di una cancellazione compare anche in un terminale basso", () => {
  for (const rows of [12, 30]) {
    const view = renderPermissionPanel({ title: "Bash", command: "rm -rf build", folders: ["/lavoro/app"], options: [{ label: "Si", detail: "" }, { label: "No", detail: "" }], index: 0, columns: 80, rows, theme });
    const shown = plainText(view.lines.join("\n"));
    assert.match(shown, /(?:Elimina dentro|Deletes inside): \/lavoro\/app/); assert.match(shown, /rm -rf build/); assert.match(shown, /2\. No/); assert.ok(view.lines.length < rows);
  }
});

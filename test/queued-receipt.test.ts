import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("queued messages use a compact inline badge without an extra heading or side bar", () => {
  for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) for (const width of [16, 40, 100]) {
    const theme = makeTheme(DEFAULT_UI, spec);
    const rendered = renderUserMessage("ciao 日本語\nseconda riga del messaggio", theme, width, "Coda");
    const rows = rendered.split("\n").filter(Boolean);
    assert.ok(rows.length >= 2);
    assert.equal((plainText(rendered).match(/\[Coda\]/g)??[]).length,1);
    assert.doesNotMatch(plainText(rendered),/▌|↳|consegnato|delivered|From queue/);
    for (const row of rows) {
      assert.equal(terminalWidth(row), width - 1);
      assert.match(plainText(row), /^ (?:› |  )/);
      assert.match(row, /\x1b\[48;/);
    }
    assert.match(plainText(rendered), /ciao/);
    assert.match(plainText(rendered), /日本語/);
    assert.doesNotMatch(plainText(renderUserMessage("normale", theme, width)), /▌|consegnato/);
    const normal = renderUserMessage("normale", theme, width).split("\n").filter(Boolean);
    assert.equal(terminalWidth(normal[0]!), width - 1);
    assert.match(plainText(normal[0]!), /^ › normale/);
    const composerBackground = theme.composerText!("input").match(/\x1b\[48;[^m]*m/)![0];
    assert.ok(normal[0]!.includes(composerBackground));
    assert.ok(rows.every(row => row.includes(composerBackground)));
  }
});


test("a short queued message occupies one prompt row and keeps its badge at the right edge",()=>{
 const theme=makeTheme(DEFAULT_UI,GOBIDGROUP_DARK);
 const rows=renderUserMessage("i sponsor si trovano sopra alla tendina",theme,100,"Coda").split("\n").filter(Boolean);
 assert.equal(rows.length,1);
 assert.match(plainText(rows[0]!),/^ › i sponsor.*\[Coda\]$/);
 assert.equal(terminalWidth(rows[0]!),99);
});

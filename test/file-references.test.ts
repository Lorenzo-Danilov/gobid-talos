import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown } from "../src/tui/markdown.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { fileReferenceColor } from "../src/tui/file-references.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("file mentions preserve their paths and use foreground colors without buttons or links", () => {
  const text = "File toccati: src/proxy.ts, sessione.ts, MenuAvatar.tsx, Topbar.tsx, Cornice.tsx, icons.tsx e backend/app/routers/auth.py.";
  for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) {
    const theme = makeTheme(DEFAULT_UI, spec);
    const out = renderMarkdown(text, { width: 200, theme }).join("\n");
    assert.equal(plainText(out), text);
    assert.ok(out.includes(fileReferenceColor("src/proxy.ts", spec.mode)));
    assert.ok(out.includes(fileReferenceColor("auth.py", spec.mode)));
    assert.doesNotMatch(out, /\x1b\]8;|\x1b\[48;|\x1b\[(?:4|24)m/);
    assert.doesNotMatch(plainText(out), /\[ |╭|╰/);
    for (const width of [16, 32, 80]) assert.ok(renderMarkdown(text, { width, theme }).every(row => terminalWidth(row) <= width));
  }
});

test("explicit file links become plain file mentions, while web links and code remain intact", () => {
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  for (const input of ["[src/proxy.ts](src/proxy.ts)", "[auth.py](file:///project/auth.py#L12)", "`src/__init__.py`"]) {
    const out = renderMarkdown(input, { width: 100, theme }).join("\n");
    assert.doesNotMatch(out, /\x1b\]8;|\x1b\[48;/);
    assert.doesNotMatch(plainText(out), /\[ |╭|╰|file:\/\//);
  }
  const code = renderMarkdown("```sh\ngit diff src/proxy.ts\n```", { width: 80, theme }).join("\n");
  assert.match(plainText(code), /git diff src\/proxy.ts/);
  assert.ok(!code.includes(fileReferenceColor("proxy.ts")));
  const web = renderMarkdown("[API](https://example.com/api.ts)", { width: 80, theme }).join("\n");
  assert.match(web, /\x1b\]8;;https:\/\/example.com\/api.ts/);
});

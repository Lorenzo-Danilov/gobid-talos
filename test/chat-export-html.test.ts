import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { parseChatExport, parseChatExportRequest } from "../src/tui/chat-export.js";
import { runExportCommand } from "../src/tui/export-command.js";

const FAKE_TOKEN = "ghp_" + "a1B2c3D4e5F6".repeat(3);
const ATTACK = `</pre></details><script>alert(1)</script><img src=x onerror='alert(2)'>"`;

function exportedPage(): string {
  const cwd = mkdtempSync(join(tmpdir(), "export-html-")), session = Session.create(join(cwd, "sessions"));
  session.append({ role: "user", content: [{ type: "text", text: "user " + ATTACK }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "assistant " + ATTACK + FAKE_TOKEN },
    { type: "tool_call", id: "c1", name: "name" + ATTACK, input: { ["key" + ATTACK]: ATTACK, token: FAKE_TOKEN } }] } as never);
  session.append({ role: "tool", content: [{ type: "tool_result", callId: "c1", output: "output \x1b[31m" + ATTACK, isError: true }] } as never);
  session.setName("Title " + ATTACK);
  const outcome = runExportCommand("html", session, cwd);
  assert.equal(outcome.failed, false, outcome.text);
  const name = readdirSync(cwd).find(file => file.endsWith(".html"))!;
  if (process.platform !== "win32") assert.equal(statSync(join(cwd, name)).mode & 0o777, 0o600);
  return readFileSync(join(cwd, name), "utf8");
}

test("/export html never turns chat content into page elements", () => {
  const page = exportedPage();
  const tags = new Set([...page.matchAll(/<\/?([a-z][a-z0-9]*)/gi)].map(match => match[1]!.toLowerCase()));
  assert.deepEqual([...tags].sort(), ["body", "details", "div", "h1", "h2", "head", "html", "main", "meta", "p", "pre", "section", "style", "summary", "title"]);
  assert.equal(page.split("&lt;script&gt;").length - 1, 8);
  assert.doesNotMatch(page, /\x1b/);
  assert.ok(!page.includes(FAKE_TOKEN));
});

test("the exported page loads nothing from the network and runs no scripts", () => {
  const page = exportedPage();
  assert.match(page, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'/);
  assert.ok(page.indexOf("Content-Security-Policy") < page.indexOf("<title>"));
  assert.doesNotMatch(page, /https?:|url\(|@import|<link/i);
});

test("the HTML format is chosen by name or by file extension", () => {
  assert.deepEqual(parseChatExportRequest("html"), { format: "html" });
  assert.deepEqual(parseChatExportRequest("html 'my page.html'"), { format: "html", path: "my page.html" });
  assert.deepEqual(parseChatExportRequest("page.html"), { format: "html", path: "page.html" });
  assert.deepEqual(parseChatExportRequest("json page.html"), { format: "json", path: "page.html" });
  assert.deepEqual(parseChatExportRequest("notes.md"), { format: "markdown", path: "notes.md" });
  assert.deepEqual(parseChatExport("page.html"), { format: "markdown", path: "page.html" });
});

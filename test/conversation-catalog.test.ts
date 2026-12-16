import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, openSync, writeSync, ftruncateSync, closeSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ConversationCatalog } from "../src/core/conversation-catalog.js";
import { parseConversation, readConversationFile } from "../src/core/conversation-import.js";
import { renderSelector, filterOptions } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK, tokenAnsi } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { bgRgb, panelPalette } from "../src/tui/panel-kit.js";
import { fgRgb } from "../src/tui/rgb.js";
const lines = (...rows: unknown[]) => rows.map(row => JSON.stringify(row)).join("\n") + "\n";

test("catalog returns at most 50 titles per page with stable, non-overlapping cursors", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-catalog-pages-"));
  for (let index = 0; index < 123; index++) {
    const path = join(root, `${index}.jsonl`);
    writeFileSync(path, lines({ type: "user", message: { role: "user", content: "<local-command-caveat>Not a title</local-command-caveat>" } },
      { type: "ai-title", aiTitle: `Session ${index}` }));
    utimesSync(path, 1_700_000_000 + index, 1_700_000_000 + index);
  }
  const catalog = await ConversationCatalog.create("claude", [root]);
  const first = await catalog.page(undefined, 1000);
  assert.equal(first.conversations.length, 50); assert.equal(first.conversations[0]?.title, "Session 122");
  const second = await catalog.page(first.next);
  const third = await catalog.page(second.next);
  assert.equal(second.conversations.length, 50); assert.equal(third.conversations.length, 23); assert.equal(third.next, undefined);
  assert.equal(new Set([...first.conversations, ...second.conversations, ...third.conversations].map(c => c.path)).size, 123);
  assert.deepEqual((await catalog.page()).conversations, first.conversations);
});
test("a huge transcript is listed from bounded header/tail reads without loading message bodies", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-catalog-large-"));
  const path = join(root, "huge.jsonl");
  const fd = openSync(path, "w");
  writeSync(fd, lines({ type: "user", message: { role: "user", content: "Fallback prompt" } }));
  const length = 128 * 1024 * 1024;
  ftruncateSync(fd, length);
  const metadata = Buffer.from("\n" + lines({ type: "ai-title", aiTitle: "The saved Claude title" }));
  writeSync(fd, metadata, 0, metadata.length, length - metadata.length); closeSync(fd);
  const catalog = await ConversationCatalog.create("claude", [root]);
  assert.equal((await catalog.page()).conversations[0]?.title, "The saved Claude title");
  assert.throws(() => readConversationFile(path, "claude"), /64 MiB/, "the full transcript cannot have been used to populate this listing");
});
test("Claude custom titles outrank AI titles and summaries; technical prompts are not session names", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-catalog-title-"));
  const raw = lines(
    { type: "user", message: { role: "user", content: "This session is being continued from a previous conversation" } },
    { type: "user", message: { role: "user", content: "<system-reminder>internal</system-reminder>" } },
    { type: "user", message: { role: "user", content: "The actual user request" } },
    { type: "ai-title", aiTitle: "Initial generated name" }, { type: "ai-title", aiTitle: "Latest generated name" },
    { type: "custom-title", customTitle: "My renamed session" }, { type: "ai-title", aiTitle: "Should not override rename" });
  writeFileSync(join(root, "chat.jsonl"), raw);
  assert.equal((await (await ConversationCatalog.create("claude", [root])).page()).conversations[0]?.title, "My renamed session");
  assert.equal(parseConversation(raw, "claude", ".jsonl").title, "My renamed session");
  const fallback = lines({ type: "user", message: { role: "user", content: "<local-command-caveat>internal</local-command-caveat>" } },
    { type: "user", message: { role: "user", content: "[Image #1] Improve the dashboard" } });
  assert.equal(parseConversation(fallback, "claude", ".jsonl").title, "Improve the dashboard");
});
test("Codex and Claude use their source session indexes when available", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-catalog-index-"));
  const sessions = join(root, "sessions"); mkdirSync(sessions);
  const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  writeFileSync(join(sessions, `rollout-${id}.jsonl`), lines({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Fallback" }] } }));
  writeFileSync(join(root, "session_index.jsonl"), lines({ id, thread_name: "Actual Codex session name" }));
  assert.equal((await (await ConversationCatalog.create("codex", [sessions])).page()).conversations[0]?.title, "Actual Codex session name");
  const claude = join(root, "claude"); mkdirSync(claude);
  writeFileSync(join(claude, `${id}.jsonl`), lines({ type: "user", message: { role: "user", content: "Fallback" } }));
  writeFileSync(join(claude, "sessions-index.json"), JSON.stringify({ entries: [{ sessionId: id, summary: "Indexed Claude session" }] }));
  assert.equal((await (await ConversationCatalog.create("claude", [claude])).page()).conversations[0]?.title, "Indexed Claude session");
});
test("Cursor title pages do not return conversation bodies and paginate within a single database", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-catalog-cursor-"));
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const db = new DatabaseSync(join(root, "state.vscdb"));
  db.exec("CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT)");
  const insert = db.prepare("INSERT INTO cursorDiskKV VALUES (?, ?)");
  for (let i = 0; i < 111; i++) insert.run(`composerData:${String(i).padStart(3, "0")}`, JSON.stringify({ name: `Named chat ${i}`, conversation: [{ text: "DO-NOT-LOAD-BODY".repeat(2000) }] }));
  db.close();
  const catalog = await ConversationCatalog.create("cursor", [root]);
  const first = await catalog.page(); const second = await catalog.page(first.next); const third = await catalog.page(second.next);
  assert.deepEqual([first.conversations.length, second.conversations.length, third.conversations.length], [50, 50, 11]);
  assert.equal(third.next, undefined);
  assert.equal(new Set([...first.conversations, ...second.conversations, ...third.conversations].map(c => c.composerId)).size, 111);
  assert.doesNotMatch(JSON.stringify(first), /DO-NOT-LOAD-BODY/);
});
test("import picker has alternating full-width rows and keeps paging actions visible during search", () => {
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const options = [0, 1, 2].map(value => ({ label: `Named session ${value}`, detail: "11/5/2026", value }));
  const frame = renderSelector({ title: "Import / Claude Code", options, index: 1, pageSize: 3, columns: 100, striped: true, labelRatio: .75, theme });
  const rows = frame.filter(row => plainText(row).includes("Named session"));
  assert.equal(rows.length, 3);
  const palette = panelPalette(GOBIDGROUP_DARK);
  assert.ok(rows[1]!.includes(bgRgb(palette.focus)), "the focused row uses the panel focus colour of the theme");
  assert.ok(rows[1]!.includes(fgRgb(palette.text)));
  assert.ok(rows[0]!.includes(tokenAnsi(GOBIDGROUP_DARK, "background", true)));
  const alternate = renderSelector({ title: "Import", options, index: 0, pageSize: 3, columns: 100, striped: true, theme });
  assert.ok(alternate.find(row => plainText(row).includes("Named session 1"))!.includes(bgRgb(palette.base)), "alternate rows use the panel base colour");
  assert.ok(rows.every(row => terminalWidth(row) < 100));
  const action = { label: "Show more", detail: "", value: 10, alwaysVisible: true };
  assert.ok(filterOptions([...options, action], "no matches").includes(action));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { parseConversation, saveImportedConversation, readConversationFile } from "../src/core/conversation-import.js";
import { discoverConversations, readCandidate } from "../src/core/conversation-sources.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";
const lines = (...rows: unknown[]) => rows.map(row => JSON.stringify(row)).join("\n");
const texts = (conversation: ReturnType<typeof parseConversation>) => conversation.messages.map(m => m.content.filter(p => p.type === "text").map(p => p.text).join("\n"));

test("Codex imports authoritative messages without duplicating events, reasoning or replaying tool calls", () => {
  const chat = parseConversation(lines(
    { type: "session_meta", payload: { cwd: "/project" } },
    { type: "event_msg", payload: { type: "user_message", message: "hello" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] } },
    { type: "response_item", payload: { type: "function_call", name: "bash", arguments: "touch /tmp/never" } },
    { type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "private instructions" }] } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "world" }] } },
  ), "codex", ".jsonl");
  assert.deepEqual(texts(chat), ["hello", "world"]);
  assert.deepEqual(chat.messages.map(m => m.role), ["user", "assistant"]);
});
test("Claude Code imports visible text and excludes sidechains and tool-only messages", () => {
  const row = { type: "assistant", uuid: "a", message: { role: "assistant", content: [{ type: "thinking", thinking: "private" }, { type: "text", text: "answer" }] } };
  const chat = parseConversation(lines(
    { type: "user", message: { role: "user", content: "question" } }, row, row,
    { type: "assistant", isSidechain: true, message: { role: "assistant", content: "other branch" } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "output" }] } },
  ), "claude", ".jsonl");
  assert.deepEqual(texts(chat), ["question", "answer"]);
  assert.equal(chat.omitted, 2);
});
test("Claude Code request copies stored next to the transcript never become duplicate messages", () => {
  const chat = parseConversation(lines(
    { type: "user", uuid: "u1", parentUuid: null, message: { role: "user", content: "first question" } },
    { type: "api-request-blob", sessionId: "s", hash: "h1", message: { role: "user", content: [
      { type: "text", text: "<system-reminder>instructions</system-reminder>" }, { type: "text", text: "first question" }] } },
    { type: "assistant", uuid: "a1", parentUuid: "u1", message: { role: "assistant", content: [{ type: "text", text: "first answer" }] } },
    { type: "api-request-blob", sessionId: "s", hash: "h2", message: { role: "assistant", content: [{ type: "text", text: "first answer" }] } },
    { type: "attachment", uuid: "x1", parentUuid: "a1", message: { role: "user", content: "attached copy" } },
    { type: "user", uuid: "u2", parentUuid: "a1", message: { role: "user", content: "second question" } },
  ), "claude", ".jsonl");
  assert.deepEqual(texts(chat), ["first question", "first answer", "second question"]);
  assert.deepEqual(texts(parseConversation(lines({ role: "user", content: "plain" }, { role: "assistant", content: "reply" }), "claude", ".jsonl")), ["plain", "reply"]);
});
test("Antigravity JSON and Markdown preserve role boundaries, Unicode, code and repeated messages", () => {
  const chat = parseConversation(JSON.stringify({ title: "Project", messages: [
    { role: "user", parts: [{ text: "日本語" }] }, { role: "model", content: "ciao" }, { role: "user", content: "日本語" },
  ] }), "antigravity", ".json");
  assert.equal(chat.title, "Project"); assert.deepEqual(texts(chat), ["日本語", "ciao", "日本語"]);
  const markdown = parseConversation("# Export\n\n## User\nquestion\n## Assistant\n```md\n## User\ninside code\n```\nanswer", "antigravity", ".md");
  assert.equal(markdown.messages.length, 2); assert.match(texts(markdown)[1]!, /## User\ninside code/);
});
test("import creates an independent, reloadable Talos session atomically and leaves the source unchanged", () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-import-"));
  const source = join(directory, "export.json");
  const original = JSON.stringify({ messages: [{ role: "user", content: "question" }, { role: "assistant", content: "answer" }] });
  writeFileSync(source, original);
  const conversation = readConversationFile(source, "cursor");
  const imported = saveImportedConversation(join(directory, "sessions"), "cursor", conversation);
  assert.deepEqual(imported.history().map(m => m.role), ["user", "assistant"]);
  assert.match(imported.name!, /^\[Cursor\]/);
  assert.equal(readFileSync(source, "utf8"), original);
  assert.equal(readdirSync(join(directory, "sessions")).length, 1);
  const second = saveImportedConversation(join(directory, "sessions"), "cursor", conversation);
  assert.notEqual(second.id, imported.id);
  assert.equal(liveCommandAllowed("/import"), false, "an active turn cannot switch to an imported session");
});
test("unsupported, empty and corrupted imports fail before a new session is published", () => {
  for (const raw of ["{}", "[]", '{"messages":[{"role":"system","content":"not a chat"}]}'])
    assert.throws(() => parseConversation(raw, "cursor", ".json"), /No readable/);
  assert.throws(() => parseConversation('{"type":"user"}\ninvalid', "claude", ".jsonl"), /line 2/);
  assert.throws(() => parseConversation("unlabelled document", "antigravity", ".md"), /No readable/);
});
test("discovery reports binary Antigravity archives without interpreting them as messages", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-import-discover-"));
  writeFileSync(join(root, "chat.pb"), Buffer.from([0, 1, 2]));
  writeFileSync(join(root, "chat.json"), JSON.stringify({ messages: [{ role: "user", content: "test" }] }));
  const result = discoverConversations("antigravity", [root]);
  assert.equal(result.binary, 1); assert.equal(result.conversations.length, 1);
  assert.deepEqual(texts(readCandidate(result.conversations[0]!)), ["test"]);
});
test("Cursor database is read-only and messages follow composer header order", () => {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const root = mkdtempSync(join(tmpdir(), "talos-import-cursor-"));
  const path = join(root, "state.vscdb");
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT)");
  const insert = db.prepare("INSERT INTO cursorDiskKV VALUES (?, ?)");
  insert.run("composerData:test", JSON.stringify({ composerId: "test", name: "Cursor project", fullConversationHeadersOnly: [{ bubbleId: "first" }, { bubbleId: "second" }] }));
  insert.run("bubbleId:test:second", JSON.stringify({ type: 2, text: "answer" }));
  insert.run("bubbleId:test:first", JSON.stringify({ type: 1, text: "question" }));
  db.close();
  const before = readFileSync(path);
  const result = discoverConversations("cursor", [root]);
  assert.equal(result.conversations.length, 1);
  const chat = readCandidate(result.conversations[0]!);
  assert.equal(chat.title, "Cursor project"); assert.deepEqual(texts(chat), ["question", "answer"]);
  assert.deepEqual(readFileSync(path), before);
});

test("Claude follows the active parent chain after a rewind instead of importing abandoned replies", () => {
  const chat = parseConversation(lines(
    { type: "user", uuid: "u", parentUuid: null, message: { role: "user", content: "question" } },
    { type: "assistant", uuid: "abandoned", parentUuid: "u", message: { role: "assistant", content: "old reply" } },
    { type: "assistant", uuid: "current", parentUuid: "u", message: { role: "assistant", content: "new reply" } },
  ), "claude", ".jsonl");
  assert.deepEqual(texts(chat), ["question", "new reply"]);
});

test("large Codex JSONL imports stream past 64 MiB, preserve endpoints and suppress duplicate events", () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-large-import-"));
  const path = join(directory, "rollout.jsonl");
  try {
    writeFileSync(path, lines({ type: "event_msg", payload: { type: "user_message", message: "duplicate" } },
      { type: "response_item", payload: { role: "user", content: "Prima domanda 日本語" } }) + "\n");
    const output = JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: "x".repeat(1024 * 1024) } }) + "\n";
    for (let index = 0; index < 65; index++) appendFileSync(path, output);
    appendFileSync(path, JSON.stringify({ type: "response_item", payload: { role: "assistant", content: "Ultima risposta" } }));
    assert.deepEqual(texts(readConversationFile(path, "codex")), ["Prima domanda 日本語", "Ultima risposta"]);
    appendFileSync(path, "\ninvalid");
    assert.throws(() => readConversationFile(path, "codex"), /Invalid JSON at line 69/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test("streamed Codex event-only archives keep Unicode, blank lines and final records", () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-event-import-"));
  const path = join(directory, "rollout.jsonl");
  try {
    writeFileSync(path, "\n" + lines(
      { type: "event_msg", payload: { type: "user_message", message: "Domanda è 日本語" } },
      { type: "event_msg", payload: { type: "agent_message", message: "Risposta" } }));
    assert.deepEqual(texts(readConversationFile(path, "codex")), ["Domanda è 日本語", "Risposta"]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

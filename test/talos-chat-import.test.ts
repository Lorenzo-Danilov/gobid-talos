import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { readConversationFile, saveImportedConversation } from "../src/core/conversation-import.js";
import { savedTalosChat } from "../src/core/talos-chat-import.js";
import { runExportCommand } from "../src/tui/export-command.js";
import { importMenu } from "../src/tui/import-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const text = (value: string) => [{ type: "text" as const, text: value }];

function exported(): { directory: string; file: string } {
  const directory = mkdtempSync(join(tmpdir(), "talos-roundtrip-")), session = Session.create(join(directory, "sessions"));
  session.append({ role: "user", content: text("Fix the menu") });
  session.append({ role: "assistant", content: [...text("Looking."), { type: "tool_call", id: "c1", name: "bash", input: { command: "touch never" } }] } as never);
  session.append({ role: "tool", content: [{ type: "tool_result", callId: "c1", output: "done", isError: false }] } as never);
  session.append({ role: "assistant", content: text("Fixed.") });
  session.setName("Menu work");
  assert.equal(runExportCommand("json chat.json", session, directory).failed, false);
  return { directory, file: join(directory, "chat.json") };
}

test("a chat saved with /export json comes back with its text and without replaying operations", () => {
  const { directory, file } = exported(), chat = readConversationFile(file, "talos");
  assert.equal(chat.title, "Menu work");
  assert.equal(chat.omitted, 2);
  const saved = saveImportedConversation(join(directory, "sessions"), "talos", chat);
  assert.deepEqual(saved.history().map(message => [message.role, message.content.map(part => part.type === "text" ? part.text : part.type)]),
    [["user", ["Fix the menu"]], ["assistant", ["Looking.", "Fixed."]]]);
  assert.equal(saved.name, "[Talos] Menu work");
  assert.equal(runExportCommand("json again.json", saved, directory).failed, false);
  assert.equal(readConversationFile(join(directory, "again.json"), "talos").title, "Menu work");
});

test("other JSON files are refused as Talos chats", () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-roundtrip-"));
  for (const [name, content] of [["broken.json", "{"], ["other.json", "{\"messages\":[]}"], ["empty.json", JSON.stringify({ version: 1, exportedAt: "x", entries: [] })]] as const) {
    writeFileSync(join(directory, name), content);
    assert.throws(() => readConversationFile(join(directory, name), "talos"));
  }
  assert.equal(savedTalosChat(join(directory, "broken.json")), false);
  assert.equal(savedTalosChat(directory), false);
});

test("/import accepts the file alone and recognises it", async () => {
  const { directory } = exported(), output: string[] = [];
  const ctl = { write: (value: string) => { output.push(value); }, setStatus: () => {} } as never;
  const options = { ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 80, env: { HOME: directory }, cwd: directory, sessionDir: join(directory, "imported") };
  const imported = await importMenu("chat.json", options);
  assert.equal(imported?.history().length, 2);
  assert.equal(readdirSync(join(directory, "imported")).some(name => name.startsWith(imported!.id)), true);
  assert.equal(await importMenu("missing.json", options), undefined);
  assert.match(output.join(""), /claude\|talos/);
});

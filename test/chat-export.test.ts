import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseChatExport } from "../src/tui/chat-export.js";
import { Session } from "../src/core/session.js";
import { runExportCommand } from "../src/tui/export-command.js";

const FAKE_TOKEN = "ghp_" + "a1B2c3D4e5F6".repeat(3);

function chat(): Session {
  const session = Session.create(mkdtempSync(join(tmpdir(), "export-sessions-")));
  session.append({ role: "user", content: [{ type: "text", text: "Perché il test è rosso?" }] });
  session.append({ role: "assistant", content: [{ type: "tool_call", id: "c1", name: "bash", input: { command: `TOKEN=${FAKE_TOKEN} npm test` } }] } as never);
  session.append({ role: "tool", content: [{ type: "tool_result", callId: "c1", output: "x".repeat(9000) + "\n```\nfine", isError: true }] } as never);
  session.append({ role: "user", isMeta: true, content: [{ type: "text", text: "nota interna" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "Mancava un file." }] });
  session.setName("Test è rosso");
  return session;
}

test("parseChatExport riconosce formato e percorso", () => {
  assert.deepEqual(parseChatExport(""), { format: "markdown" });
  assert.deepEqual(parseChatExport("json"), { format: "json" });
  assert.deepEqual(parseChatExport("md note/chat uno.md"), { format: "markdown", path: "note/chat uno.md" });
  assert.deepEqual(parseChatExport("'out.json'"), { format: "json", path: "out.json" });
});

test("/export: testo completo, segreti mascherati, messaggi interni esclusi", () => {
  const cwd = mkdtempSync(join(tmpdir(), "export-")), session = chat();
  assert.equal(runExportCommand("", session, cwd).failed, false);
  assert.equal(runExportCommand("", session, cwd).failed, false);
  const files = readdirSync(cwd).sort();
  assert.equal(files.length, 2);
  assert.ok(files.every(name => /^talos-test-e-rosso-\d{4}-\d\d-\d\d(-2)?\.md$/.test(name)), files.join());
  const text = readFileSync(join(cwd, files[0]!), "utf8");
  assert.match(text, /Perché il test è rosso/);
  assert.match(text, /Mancava un file/);
  assert.match(text, /x{9000}/);
  assert.match(text, /\n````\nx/);
  assert.ok(!text.includes(FAKE_TOKEN));
  assert.doesNotMatch(text, /nota interna/);
});

test("/export json: struttura leggibile e file esistenti mai sovrascritti", () => {
  const cwd = mkdtempSync(join(tmpdir(), "export-")), session = chat();
  assert.equal(runExportCommand("json out/chat.json", session, cwd).failed, false);
  const data = JSON.parse(readFileSync(join(cwd, "out/chat.json"), "utf8"));
  assert.deepEqual(data.entries.map((entry: { kind: string }) => entry.kind), ["user", "tool_call", "tool_result", "assistant"]);
  assert.ok(!JSON.stringify(data).includes(FAKE_TOKEN));
  writeFileSync(join(cwd, "mio.md"), "originale");
  assert.equal(runExportCommand("mio.md", session, cwd).failed, true);
  assert.equal(readFileSync(join(cwd, "mio.md"), "utf8"), "originale");
});

test("/export su una chat vuota non crea file", () => {
  const cwd = mkdtempSync(join(tmpdir(), "export-"));
  assert.equal(runExportCommand("", Session.create(cwd + "-s"), cwd).failed, true);
  assert.deepEqual(readdirSync(cwd), []);
});

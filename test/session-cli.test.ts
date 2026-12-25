import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { fileUrl, fileLink } from "../src/tui/branding.js";
import type { Message, Tool } from "../src/core/types.js";
import { hyperlink } from "../src/tui/terminal-text.js";

function userMsg(text: string): Message {
  return { role: "user", content: [{ type: "text", text }] };
}

test("Session.setName: persistito e ricaricato (entry meta)", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-sn-`);
  const s = Session.create(dir, "named");
  assert.equal(s.name, null);
  s.setName("la mia sessione");
  assert.equal(s.name, "la mia sessione");
  const reloaded = Session.load(dir, "named");
  assert.equal(reloaded.name, "la mia sessione");
});

test("Session: round-trip completo node + meta + compaction", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-rt-`);
  const s = Session.create(dir, "rt");
  s.setName("demo");
  s.append(userMsg("uno"));
  const keep = s.append(userMsg("due"));
  s.append(userMsg("tre"));
  s.compact("RIASS", keep.id, 99);
  const r = Session.load(dir, "rt");
  assert.equal(r.name, "demo");
  assert.equal(r.lastCompaction?.summary, "RIASS");
  assert.equal(r.history().length, 3);
});

test("ToolRegistry.remove: --exclude-tools toglie lo strumento", () => {
  const reg = new ToolRegistry();
  const tool: Tool = {
    name: "bash",
    description: "",
    schema: {},
    handler: async () => "ok",
  };
  reg.register(tool);
  assert.ok(reg.get("bash"));
  assert.equal(reg.remove("bash"), true);
  assert.equal(reg.get("bash"), undefined);
  assert.equal(reg.remove("inesistente"), false);
});

test("osc8: sequenza hyperlink corretta", () => {
  assert.equal(hyperlink("file:///x", "etichetta"), "\x1b]8;;file:///x\x1b\\etichetta\x1b]8;;\x1b\\");
});

test("fileUrl: assoluto unix e windows", () => {
  assert.equal(fileUrl("/home/u/f.ts"), "file:///home/u/f.ts");
  assert.equal(fileUrl("C:\\a\\b.ts"), "file:///C:/a/b.ts");
});

test("fileLink: avvolge il path mantenendo l'etichetta", () => {
  const link = fileLink("/a/b.ts", "b.ts");
  assert.match(link, /b\.ts/);
  assert.match(link, /file:\/\/\/a\/b\.ts/);
  assert.match(link, /\x1b\[24mb\.ts\x1b\[24m/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryImportSources, memoryImportPage, prepareMemoryImport, importPreparedMemories } from "../src/core/memory-import.js";
import { listMemories, readMemoryIndex, saveMemory } from "../src/core/project-memory.js";

test("memory discovery finds Claude project memories, Codex Markdown and explicit instruction files", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-memory-sources-")), cwd = join(root, "project");
  const claude = join(root, ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), "memory");
  const codex = join(root, ".codex", "memories");
  mkdirSync(claude, { recursive: true }); mkdirSync(codex, { recursive: true }); mkdirSync(cwd);
  writeFileSync(join(cwd, "AGENTS.md"), "Project instructions");
  const sources = memoryImportSources({ HOME: root }, cwd);
  assert.ok(sources.some(source => source.path === claude && source.provider === "claude"));
  assert.ok(sources.some(source => source.path === codex && source.provider === "codex"));
  assert.ok(sources.some(source => source.path === join(cwd, "AGENTS.md")));
  assert.equal(new Set(sources.map(source => source.path)).size, sources.length);
});

test("Claude memory import pages at 50, preserves metadata and source, and never overwrites existing notes", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-memory-copy-")), source = join(root, "source"), destination = join(root, "talos");
  mkdirSync(source);
  writeFileSync(join(source, "MEMORY.md"), "Index only");
  const raw = "---\nname: User preference\ndescription: Keep responses concise\ntype: user\n---\nPrefer short responses.\n";
  for (let i = 0; i < 51; i++) writeFileSync(join(source, `note-${String(i).padStart(2, "0")}.md`), raw);
  const page = memoryImportPage({ path: source, provider: "claude", label: "Claude" });
  assert.equal(page.files.length, 50); assert.equal(page.next, 50);
  assert.ok(!page.files.some(file => file.endsWith("/MEMORY.md")));
  assert.equal(memoryImportPage({ path: source, provider: "claude", label: "Claude" }, 50).files.length, 1);
  const notes = prepareMemoryImport(page.files[0]!, "claude");
  assert.equal(notes[0]?.type, "user"); assert.equal(notes[0]?.description, "Keep responses concise");
  assert.deepEqual(importPreparedMemories(destination, notes), { imported: 1, skipped: 0, errors: 0 });
  assert.match(readMemoryIndex(destination), /Keep responses concise/);
  saveMemory(destination, { ...notes[0]!, createOnly: false, body: "Manually edited in Talos." });
  assert.deepEqual(importPreparedMemories(destination, notes), { imported: 0, skipped: 1, errors: 0 });
  assert.equal(listMemories(destination)[0]?.body, "Manually edited in Talos.");
  assert.equal(readFileSync(page.files[0]!, "utf8"), raw);
  assert.throws(() => saveMemory(destination, notes[0]!));
});

test("large Codex memories are split without losing content, and secrets are rejected by the normal memory gate", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-memory-chunks-")), file = join(root, "MEMORY.md");
  const body = "A reusable project fact.\n".repeat(2000);
  writeFileSync(file, body);
  const notes = prepareMemoryImport(file, "codex");
  assert.ok(notes.length > 1); assert.ok(notes.every(note => note.body.length <= 16000 && note.name.length <= 64));
  assert.equal(notes.map(note => note.body).join("").replace(/\s/g, ""), body.replace(/\s/g, ""));
  const secret = join(root, "private.md"); writeFileSync(secret, "chiave sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
  assert.deepEqual(importPreparedMemories(join(root, "talos"), prepareMemoryImport(secret, "file")), { imported: 0, skipped: 0, errors: 1 });
  assert.equal(listMemories(join(root, "talos")).length, 0);
});

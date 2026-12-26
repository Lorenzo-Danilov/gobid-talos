import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuleDecision } from "../src/core/permission-rules.js";
import type { ToolCallPart, ToolContext } from "../src/core/types.js";
import { builtinTools } from "../src/tools/builtin.js";

const read = builtinTools.find(tool => tool.name === "read_file")!;
const NARROW = String.fromCharCode(0x202f);

async function output(root: string, path: string, permissionDecision?: (call: ToolCallPart) => RuleDecision): Promise<string> {
  const ctx = { cwd: root, signal: new AbortController().signal, confirm: async () => true, ...(permissionDecision ? { permissionDecision } : {}) } as unknown as ToolContext;
  try { const result = await read.handler({ path }, ctx); return typeof result === "string" ? result : result.output; } catch (error) { return "errore: " + (error as Error).message; }
}

function folder(...names: readonly string[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-similar-")));
  for (const name of names) writeFileSync(join(root, name), "contenuto segreto");
  return root;
}

test("read_file trova il file con spazi speciali o accenti scomposti e lo dichiara", async () => {
  const shot = "Screenshot 10.30" + NARROW + "AM.txt", accented = "perche" + String.fromCharCode(0x301) + ".txt", root = folder(shot, accented);
  const spaced = await output(root, "Screenshot 10.30 AM.txt");
  assert.match(spaced, /contenuto segreto/);
  assert.match(spaced, /non esiste: letto/);
  assert.match(await output(root, accented.normalize("NFC")), /contenuto segreto/);
});

test("read_file accetta la chiocciola davanti al nome", async () => {
  assert.match(await output(folder("note.txt"), "@note.txt"), /contenuto segreto/);
});

test("due nomi equivalenti non vengono scelti a caso", async () => {
  const root = folder("a" + NARROW + "b.txt", "a" + String.fromCharCode(0xa0) + "b.txt");
  assert.doesNotMatch(await output(root, "a b.txt"), /contenuto segreto/);
});

test("il nome trovato ripassa dalle regole di permesso", async () => {
  const root = folder("a" + NARROW + "b.txt");
  for (const decision of ["deny", "ask"] as const) {
    const seen = await output(root, "a b.txt", call => String(call.input["path"]).includes(NARROW) ? decision : "none" as RuleDecision);
    assert.doesNotMatch(seen, /contenuto segreto/, decision);
  }
});

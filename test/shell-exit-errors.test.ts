import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ToolContext } from "../src/core/types.js";
import { bashTool, spawnFailure } from "../src/tools/builtin.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";

const run = async (command: string) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-exit-"));
  try {
    const ctx: ToolContext = { cwd, env: { ...process.env }, signal: new AbortController().signal, confirm: async () => true };
    return normalizeMcpToolResult(await bashTool.handler({ command }, ctx));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
};

test("un comando fallito mostra il codice di uscita anche quando stampa qualcosa", async () => {
  const failed = await run(`node -e "console.log('3 test falliti'); process.exit(3)"`);
  assert.equal(failed.isError, true);
  assert.match(textFromMcpToolResult(failed), /3 test falliti\n\(uscita 3\)/);

  const silent = await run(`node -e "process.exit(2)"`);
  assert.match(textFromMcpToolResult(silent), /^\(uscita 2\)$/);

  const ok = await run(`node -e "console.log('tutto bene')"`);
  assert.notEqual(ok.isError, true);
  assert.doesNotMatch(textFromMcpToolResult(ok), /uscita/);
});

test("una ricerca senza risultati dice nessun risultato invece di fallire", async () => {
  const empty = await run("printf 'uno\\ndue\\n' | grep zzz");
  assert.notEqual(empty.isError, true);
  assert.match(textFromMcpToolResult(empty), /nessun risultato: uscita 1/);

  const missing = await run("grep zzz file-che-non-esiste");
  assert.equal(missing.isError, true);
  assert.match(textFromMcpToolResult(missing), /\(uscita 2\)/);

  const other = await run("sh -c 'exit 1'");
  assert.equal(other.isError, true);
  assert.match(textFromMcpToolResult(other), /\(uscita 1\)$/);
});

test("gli errori di avvio dicono cosa e' successo invece di un messaggio generico", () => {
  const enoent = Object.assign(new Error("spawn zsh ENOENT"), { code: "ENOENT" });
  assert.match(spawnFailure(enoent, "zsh"), /shell non trovata \(zsh\)/);
  for (const code of ["EPERM", "EACCES"]) {
    const blocked = Object.assign(new Error(`spawn ${code}`), { code });
    assert.match(spawnFailure(blocked, "bash"), /il sistema ha bloccato l'avvio.*non cercare di aggirarla/s);
  }
  assert.equal(spawnFailure(new Error("altro"), "bash"), "errore esecuzione: altro");
});

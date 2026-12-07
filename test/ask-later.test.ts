import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bootstrap } from "../src/core/bootstrap.js";
import type { ToolContext } from "../src/core/types.js";
import { askUserTool } from "../src/tools/ask-user.js";

const base = (extra: Partial<ToolContext>): ToolContext => ({ cwd: ".", signal: new AbortController().signal, confirm: async () => true, ...extra });

test("con askLater ask_user non blocca: invia la domanda e torna subito", async () => {
  const sent: { question: string; options?: readonly string[] }[] = [];
  let blocking = 0;
  const result = await askUserTool.handler({ question: "Quale database usiamo?", options: ["Postgres", "SQLite"] }, base({
    askLater: (question, options) => { sent.push({ question, ...(options ? { options } : {}) }); },
    ask: async () => { blocking += 1; return "Postgres"; },
  })) as { output: string; structuredContent: Record<string, unknown> };
  assert.deepEqual(sent, [{ question: "Quale database usiamo?", options: ["Postgres", "SQLite"] }]);
  assert.equal(blocking, 0, "la domanda che blocca non viene usata");
  assert.match(result.output, /Domanda inviata[\s\S]*Non inventarla/);
  assert.equal(result.structuredContent["status"], "pending");
});

test("un sub agent resta sulla domanda che blocca anche se c'e' askLater", async () => {
  let later = 0;
  const result = await askUserTool.handler({ question: "Va bene la porta 3000?" }, base({
    kingdom: { id: "k1", self: "api" }, askLater: () => { later += 1; }, ask: async () => "si",
  })) as { output: string };
  assert.equal(later, 0);
  assert.match(result.output, /risposta utente: si/);
});


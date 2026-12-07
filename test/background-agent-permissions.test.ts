import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bootstrap } from "../src/core/bootstrap.js";
import { workerConfirmation } from "../src/core/worker-permissions.js";
import type { AgentEvent, ConfirmOrigin, ModelTurn, Provider } from "../src/core/types.js";

test("la richiesta di un sub agent porta l'origine strutturata, anche annidata", async () => {
  const seen: { action: string; origin?: ConfirmOrigin }[] = [];
  const parent = async (action: string, _detail: string, _signal?: AbortSignal, origin?: ConfirmOrigin) => { seen.push({ action, origin }); return true; };
  const outer = workerConfirmation({ mode: () => "default" as never, label: "esterno", signal: new AbortController().signal, parent });
  const inner = workerConfirmation({ mode: () => "default" as never, label: "interno", signal: new AbortController().signal, parent: outer });
  assert.equal(await inner("edit_file", "src/a.ts"), true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.action, "permission_rule_ask", "il marcatore che impone la domanda resta");
  assert.deepEqual(seen[0]!.origin, { agent: "interno", action: "edit_file" }, "l'host sa chi chiede e cosa");
});


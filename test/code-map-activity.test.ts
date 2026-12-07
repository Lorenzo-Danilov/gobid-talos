import { test } from "node:test";
import assert from "node:assert/strict";
import { codeActivityLabel, codeActivityTitle, emptyCodeActivity, recordCodeActivity } from "../src/tui/tool-activity.js";

test("code map: il titolo del gruppo conta le operazioni per azione", () => {
  let counts = emptyCodeActivity();
  counts = recordCodeActivity(counts, "code_map", { action: "build" });
  counts = recordCodeActivity(counts, "code_map", { action: "search" });
  counts = recordCodeActivity(counts, "code_map", { action: "note" });
  counts = recordCodeActivity(counts, "code_map", { action: "node" }, true);
  counts = recordCodeActivity(counts, "architecture_map", {});
  const title = codeActivityTitle(5, counts);
  assert.match(title, /^Code map/);
  assert.match(title, /5 (operazioni|operations)/);
  assert.match(title, /(mappe|maps): 2/);
  assert.match(title, /(errori|errors): 1/);
});

test("code map: l'etichetta mostra azione e oggetto, mai il corpo della nota", () => {
  const label = codeActivityLabel("code_map", { action: "note", title: "Flusso login", body: "testo lungo privato" });
  assert.equal(label, "note Flusso login");
  assert.equal(codeActivityLabel("code_map", { action: "status" }), "status");
});

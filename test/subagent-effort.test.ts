import { test } from "node:test";
import assert from "node:assert/strict";
import { subagentDefaultEffort } from "../src/tools/agent-tools.js";

test("TALOS_SUBAGENT_EFFORT da' l'effort predefinito dei sub agent e ignora valori non validi", () => {
  assert.equal(subagentDefaultEffort({}), "");
  assert.equal(subagentDefaultEffort({ TALOS_SUBAGENT_EFFORT: " Low " }), "low");
  assert.equal(subagentDefaultEffort({ TALOS_SUBAGENT_EFFORT: "turbo" }), "");
});

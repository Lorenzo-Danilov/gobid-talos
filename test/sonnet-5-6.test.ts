import { test } from "node:test";
import assert from "node:assert/strict";
import { environmentBlock, withModelName } from "../src/core/environment-block.js";
import { advisorAccepted, advisorFor, resolveAdvisorModel } from "../src/providers/advisor.js";
import { supportsConversationSystem } from "../src/providers/anthropic.js";
import { ANTHROPIC_MODELS } from "../src/providers/catalog.js";
import { modelEfforts } from "../src/providers/model-effort.js";

test("Sonnet 5.6 è nel catalogo con tutti i livelli di ragionamento", () => {
  assert.ok(ANTHROPIC_MODELS.includes("claude-sonnet-5-6"));
  for (const level of ["low", "medium", "high", "xhigh", "max"]) assert.ok(modelEfforts("anthropic/claude-sonnet-5-6", undefined).some(item => String(item) === level), level);
  assert.ok(supportsConversationSystem("claude-sonnet-5-6"));
});

test("Sonnet 5.6 accetta solo un consigliere della sua versione o migliore", () => {
  assert.equal(resolveAdvisorModel("sonnet"), "claude-sonnet-5-6");
  assert.ok(!advisorAccepted("claude-sonnet-5-6", "claude-sonnet-5-5"));
  assert.ok(advisorAccepted("claude-sonnet-5-6", "claude-sonnet-5-6"));
  assert.equal(advisorFor("claude-sonnet-5-6", "claude-sonnet-5-5"), null);
});

test("le istruzioni dicono quale modello è in uso e si aggiornano", () => {
  const block = environmentBlock({ cwd: process.cwd(), localShell: "/bin/sh", model: "claude-sonnet-5-6" });
  assert.match(block, /- Model: claude-sonnet-5-6/);
  assert.match(withModelName(block, "gpt-5.6-sol"), /- Model: gpt-5\.6-sol/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { maxOutputFor, resolveMaxTokens } from "../src/core/model-limits.js";

test("maxOutputFor: per famiglia di modello", () => {
  assert.equal(maxOutputFor("claude-fable-5"), 128000);
  assert.equal(maxOutputFor("claude-opus-5"), 128000);
  assert.equal(maxOutputFor("claude-sonnet-5"), 128000);
  assert.equal(maxOutputFor("claude-haiku-4-5-20251001"), 64000);
  assert.equal(maxOutputFor("claude-opus-4-8"), 32000);
  assert.equal(maxOutputFor("claude-sonnet-4-6"), 64000);
  assert.equal(maxOutputFor("claude-haiku-4-5"), 64000);
  assert.equal(maxOutputFor("gpt-5.6-sol"), 128000);
  assert.equal(maxOutputFor("gpt-5.6-terra"), 128000);
  assert.equal(maxOutputFor("gpt-5.6-luna"), 128000);
  assert.equal(maxOutputFor("gpt-5-codex"), 32000);
  assert.equal(maxOutputFor("modello-ignoto"), 16384);
});

test("resolveMaxTokens: 0 o assente = auto (max modello); >0 rispettato", () => {
  assert.equal(resolveMaxTokens(0, "claude-opus-4-8"), 32000);
  assert.equal(resolveMaxTokens(4096, "claude-opus-4-8"), 4096);
  assert.equal(resolveMaxTokens(0, "claude-sonnet-4-6"), 64000);
});

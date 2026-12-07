import { test } from "node:test";
import assert from "node:assert/strict";
import { isContextOverflowError } from "../src/core/context-overflow.js";

test("riconosce gli errori di richiesta oltre la finestra dei principali provider", () => {
  for (const text of [
    "provider Anthropic: errore HTTP 400 - prompt is too long: 215000 tokens > 200000 maximum",
    "This model's maximum context length is 128000 tokens. However, your messages resulted in 140000 tokens.",
    "{\"error\":{\"code\":\"context_length_exceeded\"}}",
    "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
    "Request too large for model gpt-x",
  ]) assert.equal(isContextOverflowError(text), true, text);
});

test("limiti di quota, frequenza e altri errori non sono overflow", () => {
  for (const text of [
    "Rate limit reached: too many tokens per minute (TPM)",
    "429 quota exceeded",
    "errore HTTP 500 - overloaded",
    "invalid x-api-key",
    "",
  ]) assert.equal(isContextOverflowError(text), false, text);
  assert.equal(isContextOverflowError(undefined), false);
});

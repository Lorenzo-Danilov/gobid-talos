import { test } from "node:test";
import assert from "node:assert/strict";
import type { Message } from "../src/core/types.js";
import { flattenMessage, joinedTextParts } from "../src/core/message-text.js";
import { asciiTerms } from "../src/gobidgroup/ascii-terms.js";

const message = { role: "assistant", content: [
  { type: "text", text: "prima" },
  { type: "tool_call", id: "c1", name: "bash", input: { command: "ls" } },
  { type: "text", text: "seconda " },
] } as unknown as Message;

test("message text helpers keep the separators of the copies they replace", () => {
  assert.equal(joinedTextParts(message), "prima\nseconda ");
  assert.equal(joinedTextParts(message, " ").trim(), "prima seconda");
  assert.equal(flattenMessage(message, ""), 'prima\nbash{"command":"ls"}\nseconda ');
  assert.equal(flattenMessage(message, " "), 'prima\nbash {"command":"ls"}\nseconda ');
});

test("asciiTerms applies the caller's stop words to the ASCII tokens", () => {
  const stop = new Set(["the", "per"]);
  assert.deepEqual(asciiTerms("The fix PER src/a.ts e città v1.2", stop), ["fix", "src/a.ts", "citt", "v1.2"]);
});

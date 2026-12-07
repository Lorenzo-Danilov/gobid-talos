import { test } from "node:test";
import assert from "node:assert/strict";
import { checkOutputSchema, outputSchemaError, extractStructuredOutput } from "../src/core/structured-output.js";

test("structured output rejects malformed constraints before asking an agent", () => {
  for (const schema of [{ minimum: "1" }, { maxItems: -1 }, { minLength: 1.5 }, { uniqueItems: "yes" },
    { enum: [] }, { enum: [{ a: 1, b: 2 }, { b: 2, a: 1 }] }, { type: [] }, { type: ["string", "string"] },
    { required: ["a", "a"] }, { $defs: [] }, { maximum: Infinity }, { pattern: "unsupported" }]) assert.throws(() => checkOutputSchema(schema), JSON.stringify(schema));
});

test("JSON equality respects nested object ordering and distinguishes arrays from objects", () => {
  assert.equal(outputSchemaError({ const: { nested: { a: 1, b: 2 } } }, { nested: { b: 2, a: 1 } }), null);
  assert.ok(outputSchemaError({ const: [] }, {}));
  assert.ok(outputSchemaError({ uniqueItems: true }, [{ a: 1, b: 2 }, { b: 2, a: 1 }]));
  assert.equal(outputSchemaError({ maxLength: 1 }, "𐐀"), null);
  assert.ok(outputSchemaError({ type: "number" }, NaN));
});

test("references retain sibling constraints and recursive schemas terminate", () => {
  const schema = { $defs: { number: { type: "number" } }, $ref: "#/$defs/number", minimum: 2 };
  checkOutputSchema(schema); assert.ok(outputSchemaError(schema, 1)); assert.equal(outputSchemaError(schema, 3), null);
  const recursive = { $defs: { self: { $ref: "#/$defs/self" } }, $ref: "#/$defs/self" };
  checkOutputSchema(recursive); assert.match(outputSchemaError(recursive, {}) ?? "", /limite/);
});

test("structured extraction rejects oversized JSON before parsing or accepting fences", () => {
  assert.deepEqual(extractStructuredOutput('Result: ```json\n{"ok":true}\n```'), { ok: true });
  assert.throws(() => extractStructuredOutput(JSON.stringify("a".repeat(256001))), /256/);
});

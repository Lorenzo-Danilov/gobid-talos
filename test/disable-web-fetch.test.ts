import { test } from "node:test";
import assert from "node:assert/strict";
import { createToolRegistry } from "../src/core/bootstrap.js";

test("TALOS_DISABLE_WEB_FETCH=1 toglie web_fetch dagli strumenti", () => {
  const base = { TALOS_TOOL_PROFILE: "standard", TALOS_DEFER_TOOLS: "0" };
  assert.ok(createToolRegistry(base).get("web_fetch"));
  assert.equal(createToolRegistry({ ...base, TALOS_DISABLE_WEB_FETCH: "1" }).get("web_fetch"), undefined);
  assert.ok(createToolRegistry({ ...base, TALOS_DISABLE_WEB_FETCH: "1" }).get("read_file"));
});

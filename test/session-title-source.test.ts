import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionTitle, titleSource } from "../src/core/session-title.js";

test("titleSource: con una skill o un comando il titolo nasce dalla richiesta, non dal corpo della skill", () => {
  assert.equal(titleSource("/skill:verify controlla il login"), "controlla il login");
  assert.equal(titleSource("/skill:deploy-gobidgroup"), "deploy gobidgroup");
  assert.equal(titleSource("/review src/a.ts"), "src/a.ts");
  assert.equal(titleSource("/plugin:audit"), "audit");
  assert.equal(titleSource("sistema il login"), "sistema il login");
  assert.equal(sessionTitle(titleSource("/skill:verify controlla il login")), "controlla il login");
});

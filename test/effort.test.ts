import { test } from "node:test";
import assert from "node:assert/strict";
import { routeEffort, isRoutineBatch, effectiveToolName, effortRoutingEnabled } from "../src/core/effort.js";

test("effectiveToolName: tool_invoke riporta il tool bersaglio", () => {
  assert.equal(effectiveToolName("read_file", { path: "a.ts" }), "read_file");
  assert.equal(effectiveToolName("tool_invoke", { name: "web_fetch" }), "web_fetch");
  assert.equal(effectiveToolName("tool_invoke", { name: "  recall  " }), "recall");
  assert.equal(effectiveToolName("tool_invoke", {}), "tool_invoke");
  assert.equal(effectiveToolName("tool_invoke", { name: 42 }), "tool_invoke");
  assert.equal(effectiveToolName("tool_invoke"), "tool_invoke");
});

test("un batch di letture mediate da tool_invoke resta di routine", () => {
  const calls = [
    { name: "tool_invoke", input: { name: "web_fetch" } },
    { name: "read_file", input: { path: "a.ts" } },
  ];
  const names = calls.map((c) => effectiveToolName(c.name, c.input));
  assert.equal(isRoutineBatch(names, false), true);
  assert.equal(isRoutineBatch([effectiveToolName("tool_invoke", { name: "write_file" })], false), false);
});

test("isRoutineBatch: solo read-only senza errori e' routine", () => {
  assert.equal(isRoutineBatch(["read_file", "grep"], false), true);
  assert.equal(isRoutineBatch(["read_file", "write_file"], false), false);
  assert.equal(isRoutineBatch(["read_file"], true), false);
  assert.equal(isRoutineBatch([], false), false);
  assert.equal(isRoutineBatch(["bash"], false), false);
});

test("routeEffort: turno 0 e turni non-routine tengono l'effort base", () => {
  assert.equal(routeEffort("high", 0, true, true), "high");
  assert.equal(routeEffort("high", 3, false, true), "high");
});

test("routeEffort: turni di routine abbassano (high/medium/max -> low)", () => {
  assert.equal(routeEffort("high", 2, true, true), "low");
  assert.equal(routeEffort("max", 2, true, true), "low");
  assert.equal(routeEffort("medium", 2, true, true), "low");
  assert.equal(routeEffort("low", 2, true, true), "low");
  assert.equal(routeEffort("", 2, true, true), "");
});

test("routeEffort: disabilitato non tocca nulla", () => {
  assert.equal(routeEffort("high", 5, true, false), "high");
});

test("effortRoutingEnabled: default on, off via env", () => {
  assert.equal(effortRoutingEnabled({} as NodeJS.ProcessEnv), true);
  assert.equal(effortRoutingEnabled({ TALOS_EFFORT_ROUTING: "off" } as NodeJS.ProcessEnv), false);
  assert.equal(effortRoutingEnabled({ TALOS_EFFORT_ROUTING: "0" } as NodeJS.ProcessEnv), false);
});

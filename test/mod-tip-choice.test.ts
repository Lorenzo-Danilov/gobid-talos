import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { ModTipChoice } from "../src/tui/mod-tip-choice.js";
import { waitingTip } from "../src/tui/waiting-tip.js";
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("ui.tip picks or hides the waiting tip and the default rotation stays without mods", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  let changes = 0;
  const choice = new ModTipChoice({ registry, lifetime: life.signal, changed: () => { changes++; } });
  const at = (slot: number) => 12_000 + slot * 30_000;
  assert.match(waitingTip(at(1), (slot, c) => choice.choose(slot, c))!, /\/theme/);
  const seen: unknown[] = [];
  registry.register("ui.tip", (e, next) => { seen.push(e); return (e.candidates as { id: string }[]).length ? { id: "resume" } : next(e); }, { plugin: "tips", signal: life.signal });
  assert.equal(waitingTip(at(1), (slot, c) => choice.choose(slot, c)), null);
  await tick();
  assert.equal(changes, 1);
  assert.match(waitingTip(at(1), (slot, c) => choice.choose(slot, c))!, /\/resume/);
  const first = (seen[0] as { candidates: { id: string; label: string; source: string }[] }).candidates;
  assert.equal(first.length, 7); assert.equal(first[0]!.source, "shipped"); assert.doesNotMatch(first[0]!.label, /\x1b/);
  registry.register("ui.tip", () => ({ id: null }), { plugin: "quiet", tier: "prepend", signal: life.signal });
  waitingTip(at(2), (slot, c) => choice.choose(slot, c)); await tick();
  assert.equal(waitingTip(at(2), (slot, c) => choice.choose(slot, c)), null);
});

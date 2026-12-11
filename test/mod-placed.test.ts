import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { ModPlacedRows } from "../src/tui/mod-placed.js";
import { resolveModUiElements } from "../src/plugins/mod-ui-tree.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
function rows(registry: MiddlewareRegistry, session = () => "s1") {
  const written: string[] = [];
  const placed = new ModPlacedRows({ registry, session, context: () => undefined, theme: () => theme, columns: () => 60, write: text => written.push(text) });
  return { placed, written };
}

test("ui.place draws the Placed site once and answers the standing row for the same id", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  let draws = 0;
  registry.register("ui.render", e => {
    draws++;
    const props = e.props as { id: string; plugin: string };
    const { Text } = resolveModUiElements(e as { surface: string; component: string });
    return Text!({ children: `build ${props.id} by ${props.plugin}` });
  }, { plugin: "ci", signal: life.signal, when: e => e.component === "Placed" });
  const { placed, written } = rows(registry);
  assert.deepEqual(await placed.place("ci", "build"), { isPlaced: true, requestId: "ci:build" });
  assert.deepEqual(await placed.place("ci", "build"), { isPlaced: true, requestId: "ci:build" });
  assert.equal(draws, 1);
  assert.equal(written.length, 1);
  assert.match(plainText(written[0]!), /build build by ci/);
});

test("ui.place without a Placed hook or with an empty drawing places nothing", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const { placed, written } = rows(registry);
  assert.deepEqual(await placed.place("ci", "x"), { isPlaced: false, requestId: "ci:x", reason: "no-hook" });
  registry.register("ui.render", (_e, next) => next(_e), { plugin: "ci", signal: life.signal, when: e => e.component === "Placed" });
  assert.deepEqual(await placed.place("ci", "y"), { isPlaced: false, requestId: "ci:y", reason: "no-drawing" });
  assert.deepEqual(written, []);
  await assert.rejects(placed.place("ci", "bad id!"), /id valido/);
});

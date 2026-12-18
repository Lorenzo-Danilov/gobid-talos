import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { promptSuggestionOffered } from "../src/core/prompt-suggestion.js";
import { ModAbovePromptHost, type AbovePromptArrangement } from "../src/tui/mod-above-prompt-host.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { maxConcurrentSubagents } from "../src/core/subagent-limit.js";
import type { ExtensionPane } from "../src/extensions/types.js";

test("ui.offer: la suggestion nel prompt si chiede prima di generarla e si puo' rifiutare", async t => {
  const life = new AbortController(); t.after(() => life.abort());
  const empty = new MiddlewareRegistry();
  assert.equal(await promptSuggestionOffered(empty, life.signal), true);
  const seen: unknown[] = [];
  const declining = new MiddlewareRegistry();
  declining.register("ui.offer", input => { seen.push(input); return { isShown: false }; }, { plugin: "quiet", signal: life.signal });
  assert.equal(await promptSuggestionOffered(declining, life.signal), false);
  assert.deepEqual(seen, [{ kind: "suggestion", place: "prompt", id: "prompt-suggestion" }]);
  const passing = new MiddlewareRegistry();
  passing.register("ui.offer", (input, next) => next(input), { plugin: "loud", signal: life.signal });
  assert.equal(await promptSuggestionOffered(passing, life.signal), true);
  const rewriting = new MiddlewareRegistry();
  rewriting.register("ui.offer", (input, next) => next({ ...input, place: "toast" }), { plugin: "bad", signal: life.signal });
  assert.equal(await promptSuggestionOffered(rewriting, life.signal), true);
});

test("AbovePromptList riceve isFocused e agent.limits usa il limite dei sub agent", async () => {
  const states: AbovePromptArrangement[] = [];
  const band = new ModAbovePromptHost(() => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => {}, (plugins, state) => { states.push(state); return plugins; });
  const controller = new AbortController();
  const pane: ExtensionPane = { id: "p:AbovePrompt", title: "", signal: controller.signal, render: async () => ({ type: "Text", props: { children: "ciao" } }),
    invoke: async () => undefined, subscribe: () => () => {}, close: () => controller.abort() } as unknown as ExtensionPane;
  band.set(pane);
  band.frame(40, 4, true, false); band.frame(40, 4, false, false);
  assert.deepEqual(states.map(state => state.isFocused), [true, false]);
  band.dispose();
  assert.equal(maxConcurrentSubagents({}, 8 * 1024 ** 3), 64);
  assert.equal(maxConcurrentSubagents({}, 4 * 1024 ** 3), 32);
});

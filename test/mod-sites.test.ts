import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { ModSiteCache } from "../src/tui/mod-site-cache.js";
import { createModSites } from "../src/tui/mod-sites.js";
import { resolveModUiElements } from "../src/plugins/mod-ui-tree.js";
import { invalidateAbovePrompt } from "../src/plugins/mod-above-prompt.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { AgentSession } from "../src/tui/agent-sessions.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
function setup(t: { after(fn: () => void): void }) {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  let changes = 0;
  const sites = createModSites(new ModSiteCache({ registry, lifetime: life.signal, context: () => undefined, theme: () => theme, changed: () => { changes++; } }));
  return { registry, life, sites, changes: () => changes };
}
const session = (id: string, running: boolean): AgentSession => ({ id, actor: "explore", goal: "Map the repo", activity: "", live: true, running,
  elapsedMs: 0, inputTokens: 0, outputTokens: 0, usageKnown: true, usageMissing: false, transcript: [] });

test("without hooks every site keeps the engine's drawing", t => {
  const { sites } = setup(t);
  assert.equal(sites.promptHint("? for shortcuts", false, false, 80), "? for shortcuts");
  assert.equal(sites.sessionMode(["edits"], 80), undefined);
  assert.equal(sites.turnDuration("Working", 3000, 80), undefined);
  assert.equal(sites.toolProgress("c1", "Ctrl+B", 80), undefined);
  assert.equal(sites.agentRow(session("a1", true), 80), undefined);
});

test("PromptHint and ToolProgress take a rewritten hint, and a tree replaces the line once drawn", async t => {
  const { registry, life, sites, changes } = setup(t);
  registry.register("ui.render", (e, next) => next({ ...e, props: { ...(e.props as object), hint: "esc to stop · /focus" } }), { plugin: "hints", signal: life.signal, when: e => e.component === "PromptHint" });
  registry.register("ui.render", e => { const { Text } = resolveModUiElements(e as { surface: string; component: string }); return Text!({ children: "B to background" }); },
    { plugin: "hints", signal: life.signal, when: e => e.component === "ToolProgress" });
  assert.equal(sites.promptHint("? for shortcuts", true, false, 80), "? for shortcuts");
  assert.equal(sites.toolProgress("c1", "Ctrl+B", 80), undefined);
  await settle();
  assert.equal(sites.promptHint("? for shortcuts", true, false, 80), "esc to stop · /focus");
  assert.equal(plainText(sites.toolProgress("c1", "Ctrl+B", 80) ?? ""), "B to background");
  assert.ok(changes() >= 2);
});

test("SessionMode rewrites modes, TurnDuration draws its own line and AgentRow hides idle rows", async t => {
  const { registry, life, sites } = setup(t);
  registry.register("ui.render", (e, next) => next({ ...e, props: { modes: [...((e.props as { modes: string[] }).modes), "focus"] } }), { plugin: "m", signal: life.signal, when: e => e.component === "SessionMode" });
  registry.register("ui.render", e => { const { Text } = resolveModUiElements(e as { surface: string; component: string }); return Text!({ children: "Cooking " + (e.props as { durationMs: number }).durationMs / 1000 + "s" }); },
    { plugin: "m", signal: life.signal, when: e => e.component === "TurnDuration" });
  registry.register("ui.render", (e, next) => next({ ...e, props: { ...(e.props as object), isHidden: (e.props as { status: string }).status === "idle" } }),
    { plugin: "m", signal: life.signal, when: e => e.component === "AgentRow" });
  sites.sessionMode(["edits"], 80); sites.turnDuration("Working", 4200, 80); sites.agentRow(session("idle", false), 80); sites.agentRow(session("busy", true), 80);
  await settle();
  assert.equal(sites.sessionMode(["edits"], 80), "edits & focus");
  assert.equal(plainText(sites.turnDuration("Working", 4900, 80) ?? ""), "Cooking 4s");
  assert.deepEqual(sites.agentRow(session("idle", false), 80), { hidden: true });
  assert.equal(sites.agentRow(session("busy", true), 80), undefined);
});

test("an invalidation redraws a site with the same props", async t => {
  const { registry, life, sites } = setup(t);
  let label = "one";
  registry.register("ui.render", (e, next) => next({ ...e, props: { ...(e.props as object), hint: label } }), { plugin: "h", signal: life.signal, when: e => e.component === "PromptHint" });
  sites.promptHint("x", false, false, 80); await settle();
  assert.equal(sites.promptHint("x", false, false, 80), "one");
  label = "two"; invalidateAbovePrompt(registry);
  sites.promptHint("x", false, false, 80); await settle();
  assert.equal(sites.promptHint("x", false, false, 80), "two");
});

test("BesidePrompt draws one cell per mod, each from its own hook, in BesidePromptList order", async t => {
  const { registry, life, sites } = setup(t);
  const cell = (plugin: string, text: string) => registry.register("ui.render", e => {
    const { Text } = resolveModUiElements(e as { surface: string; component: string }); return Text!({ children: text });
  }, { plugin, signal: life.signal, when: e => e.component === "BesidePrompt" });
  cell("clock", "12:00"); cell("ci", "[ok]");
  sites.besidePrompt(20, false, {}); await settle();
  assert.deepEqual(sites.besidePrompt(20, false, {}).map(plainText), ["12:00", "[ok]"]);
  registry.register("ui.render", (e, next) => next({ ...e, props: { plugins: ["ci"] } }), { plugin: "order", signal: life.signal, when: e => e.component === "BesidePromptList" });
  sites.besidePrompt(20, false, {}); await settle();
  assert.deepEqual(sites.besidePrompt(20, false, {}).map(plainText), ["[ok]"]);
  assert.deepEqual(sites.besidePrompt(0, false, {}), []);
});

test("Underlay draws a mod's Box background behind the frame, one layer per mod", async t => {
  const { registry, life, sites } = setup(t);
  assert.equal(sites.underlay(20, 4, false), undefined);
  registry.register("ui.render", e => {
    const { Box } = resolveModUiElements(e as { surface: string; component: string }); return Box!({ height: 2, backgroundColor: "#203040" });
  }, { plugin: "sky", signal: life.signal, when: e => e.component === "Underlay" });
  sites.underlay(20, 4, false); await settle();
  const rows = sites.underlay(20, 4, false)!;
  assert.equal(rows.length, 4);
  assert.ok(rows[0]!.filter(Boolean).length >= 18);
  assert.match(rows[0]!.find(Boolean)!.sgr, /48;2;32;48;64/);
  assert.equal(rows[2]!.filter(Boolean).length, 0);
});

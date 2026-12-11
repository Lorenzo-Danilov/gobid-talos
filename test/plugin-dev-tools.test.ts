import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { validatePlugin } from "../src/plugins/plugin-validate.js";
import { runPluginTests } from "../src/plugins/plugin-test-runner.js";
import { sessionPluginDirs } from "../src/plugins/session-plugin-dirs.js";
import { reloadPlugins } from "../src/tui/reload-plugins.js";
import { runPluginDevCommand } from "../src/tui/plugin-dev-command.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { expect } from "../src/plugins/plugin-test-expect.js";

const MODULE = `let count = 0;
export function register(on, options) {
  on('session.start', async ($, e, next) => { await $.store.set('greeting', options.greeting); return next(e); });
  on('ui.render', { component: 'Pane' }, ($, e, next) => {
    const { Box, Text, Button } = $.ui.resolve(e);
    return Box({ children: [Text({ key: 'count', children: count + ' notes on ' + e.surface }), Button({ key: 'add', label: 'Add', onPress: () => { count++; } })] });
  });
}
`;
const TESTS = `import { test, describe, expect, mock } from 'claude-code/testing';
describe('notes', () => {
  test('counts presses on every Talos surface', async ($) => {
    for (const surface of ['terminal', 'vscode']) {
      const ui = await $.ui.mount({ plugin: 'notes', surface, component: 'Pane', props: {} });
      const before = Number((await ui.find({ key: 'count' })).text.split(' ')[0]);
      await ui.press({ key: 'add' });
      expect((await ui.find({ key: 'count' })).text).toBe((before + 1) + ' notes on ' + surface);
      expect(await ui.findAll({ type: 'Button' })).toHaveLength(1);
      await ui.unmount();
    }
  });
  test('stores the configured greeting', { options: { greeting: 'yo' } }, async ($, on) => {
    const stored = new Map();
    on('store.set', (_$, e) => { stored.set(e.key, e.value); });
    await $.session.start({ sessionId: 's', source: 'startup' }).catch(() => {});
    expect(stored.get('greeting')).toBe('yo');
  });
  test('the bottom hook names an unanswered event', async ($) => {
    await expect($.tool.list()).rejects.toThrow(/tool.list/);
  });
  test('mock.session records appends', async ($, on) => {
    const session = mock.session(on);
    await $.session.append({ text: 'hi' });
    expect(session.appended()).toEqual([expect.objectContaining({ text: 'hi' })]);
  });
  test('a failing expectation fails the test', async () => { expect(1).toBe(2); });
});
`;

function plugin(t: { after(fn: () => void): void }, module = MODULE) {
  const root = mkdtempSync(join(tmpdir(), "plugin-dev-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks")); mkdirSync(join(root, "tests"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name: "notes", userConfig: { greeting: { type: "string", default: "hello" } } }));
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), module);
  writeFileSync(join(root, "tests/notes.test.mjs"), TESTS);
  return root;
}

test("validate reports hooks and calls as notes and refuses what the engine would refuse", t => {
  const good = validatePlugin(plugin(t));
  assert.equal(good.success, true, JSON.stringify(good, null, 1));
  const notes = good.contents.flatMap(entry => entry.notes).join("\n");
  assert.match(notes, /hook: session\.start, ui\.render/); assert.match(notes, /\$\.store\.set/);
  assert.ok(good.provides);
  const bad = validatePlugin(plugin(t, "import './missing.mjs';\nexport function register(on){ on('nope.event', () => {}); const x = import('./a.mjs'); require('fs'); }\n"));
  assert.equal(bad.success, false); assert.equal(bad.provides, null);
  const errors = bad.contents.flatMap(entry => entry.errors.map(error => error.message)).join("\n");
  assert.match(errors, /Evento sconosciuto: nope\.event/); assert.match(errors, /import\(\) dinamico/); assert.match(errors, /require/); assert.match(errors, /File importato mancante/);
  const empty = mkdtempSync(join(tmpdir(), "plugin-empty-")); t.after(() => rmSync(empty, { recursive: true, force: true }));
  assert.equal(validatePlugin(empty).success, false);
});

test("plugin test runs the kit against the real mod engine", { timeout: 60000 }, async t => {
  const results = await runPluginTests(plugin(t));
  const byName = Object.fromEntries(results.map(result => [result.name.replace("notes > ", ""), result]));
  assert.equal(byName["counts presses on every Talos surface"]?.ok, true, byName["counts presses on every Talos surface"]?.error);
  assert.equal(byName["stores the configured greeting"]?.ok, true, byName["stores the configured greeting"]?.error);
  assert.equal(byName["the bottom hook names an unanswered event"]?.ok, true, byName["the bottom hook names an unanswered event"]?.error);
  assert.equal(byName["mock.session records appends"]?.ok, true, byName["mock.session records appends"]?.error);
  assert.equal(byName["a failing expectation fails the test"]?.ok, false);
  assert.match(byName["a failing expectation fails the test"]?.error ?? "", /expected 1 to be 2/);
  const out: string[] = [];
  assert.equal(await runPluginDevCommand(["test", "--filter", "bottom", plugin(t)], text => out.push(text)), 0);
  assert.match(out.join("\n"), /1 (passed|superati)/);
});

test("expect covers matchers, negation, async and asymmetric matchers", async () => {
  expect({ a: 1, b: undefined }).toEqual({ a: 1 });
  assert.throws(() => expect({ a: 1, b: undefined }).toStrictEqual({ a: 1 }));
  expect([1, 2]).not.toContain(3);
  expect({ x: { y: 2 } }).toHaveProperty("x.y", 2);
  expect("abc").toMatch(/b/);
  expect(() => { throw new TypeError("boom"); }).toThrow(TypeError);
  await expect(Promise.resolve(3)).resolves.toBe(3);
  await expect(Promise.reject(new Error("no"))).rejects.toThrow("no");
  expect({ id: "x1", n: 4 }).toEqual({ id: expect.stringMatching(/^x/), n: expect.any(Number) });
  expect([{ a: 1 }, { b: 2 }]).toEqual(expect.arrayContaining([{ b: 2 }]));
});

test("--plugin-dir and --plugin-url become session plugin folders", async () => {
  const args = parseCliArgs(["--plugin-dir", "./a", "--plugin-dir", "/b", "--plugin-url", "https://example.com/p.git"]);
  assert.deepEqual(args.pluginDirs, ["./a", "/b"]); assert.deepEqual(args.pluginUrls, ["https://example.com/p.git"]);
  let cleaned = 0;
  const prepared = await sessionPluginDirs(args.pluginDirs, args.pluginUrls, "/work", { TALOS_PLUGIN_DIRS: "/existing" },
    async url => ({ path: "/clone/" + url.split("/").at(-1), cleanup: () => { cleaned++; } }));
  assert.equal(prepared.value, ["/existing", "/work/a", "/b", "/clone/p.git"].join(delimiter));
  prepared.cleanup(); assert.equal(cleaned, 1);
  await assert.rejects(sessionPluginDirs([], ["http://insecure/p.git"], "/w", {}), /HTTPS/);
});

test("/reload-plugins reports added, removed and failing plugins", async () => {
  let names = ["a", "b"]; let skills = 0;
  const errors = new Map<string, string>();
  const runtime = { errors, loadedNames: () => names, reload: async () => { names = ["b", "c"]; errors.set("d", "broken"); } };
  const outcome = await reloadPlugins(runtime, () => { skills++; });
  assert.equal(skills, 1); assert.equal(outcome.ok, false);
  assert.match(outcome.text, /\+ c/); assert.match(outcome.text, /- a/); assert.match(outcome.text, /! d: broken/);
  const failed = await reloadPlugins({ errors: new Map(), loadedNames: () => [], reload: async () => { throw new Error("locked"); } }, () => {});
  assert.equal(failed.ok, false); assert.match(failed.text, /locked/);
});

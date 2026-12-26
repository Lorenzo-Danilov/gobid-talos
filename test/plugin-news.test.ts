import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_UI } from "../src/core/config.js";
import type { Harness } from "../src/core/bootstrap.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { pluginNewsBetween, pluginNewsOf } from "../src/plugins/plugin-changelog.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { installedPlugins, installPlugin } from "../src/plugins/store.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerPluginTools } from "../src/tools/plugin-tools.js";
import { makeTheme } from "../src/tui/branding.js";
import { showPluginsMenu } from "../src/tui/plugins-menu.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const CHANGELOG = `# Changelog

## [Unreleased]
- futura

## [3.0.0] - 2026-02-01
- non ancora installata

## [2.0.0] - 2026-01-01
### Added
- nuova ricerca

## v1.1.0
- correzione

## 1.0.0
- prima uscita
`;

function folder(t: { after(run: () => void): void }): string {
  const root = mkdtempSync(join(tmpdir(), "plugin-news-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("only the versions after the old one and up to the new one are kept", t => {
  const root = folder(t); writeFileSync(join(root, "changelog.md"), CHANGELOG);
  const news = pluginNewsBetween(root, "1.0.0", "2.0.0");
  assert.deepEqual(news.map(item => item.version), ["2.0.0", "1.1.0"]);
  assert.match(news[0]!.text, /nuova ricerca/);
  assert.doesNotMatch(JSON.stringify(news), /futura|non ancora|prima uscita/);
  assert.deepEqual(pluginNewsOf(root, "1.1.0").map(item => item.text), ["- correzione"]);
  for (const [from, to] of [["2.0.0", "2.0.0"], ["2.0.0", "1.0.0"], ["main", "2.0.0"], ["1.0.0", "latest"]]) assert.deepEqual(pluginNewsBetween(root, from!, to!), []);
});

test("the text is cleaned, shortened and never read through a link", t => {
  const root = folder(t), secret = ["sk", "proj", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
  const hidden = String.fromCodePoint(0x202e);
  writeFileSync(join(root, "CHANGELOG.md"), `## 2.0.0\n<!-- nascosto -->\n<b>ciao</b> \x1b[31mrosso\x1b[0m ${hidden}![foto](https://example.com/a.png) [guida](https://example.com/x) ${secret}\n\n## 1.9.0\n${"riga lunga\n".repeat(5000)}\n## 1.8.0\n${"altra riga\n".repeat(5000)}\n`);
  const news = pluginNewsBetween(root, "1.0.0", "2.0.0"), all = news.map(item => item.text).join("");
  assert.equal(news[0]!.text.split("<segreto")[0], "ciao rosso  guida ");
  assert.doesNotMatch(all, /nascosto|example\.com|abcdefghij/);
  assert.ok(all.length <= 4000); assert.ok(news.every(item => item.text.length <= 1200)); assert.match(news[1]!.text, /…$/);
  const linked = folder(t); symlinkSync(join(root, "CHANGELOG.md"), join(linked, "CHANGELOG.md"));
  assert.deepEqual(pluginNewsBetween(linked, "1.0.0", "2.0.0"), []);
});

test("updating a plugin from the panel shows what changed", async t => {
  const controller = new AbortController(); t.after(() => controller.abort());
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 40], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  const cwd = folder(t), env = { HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") }, source = join(cwd, "source");
  const release = (version: string): void => {
    mkdirSync(join(source, ".claude-plugin"), { recursive: true }); mkdirSync(join(source, "skills/uso"), { recursive: true });
    writeFileSync(join(source, ".claude-plugin/plugin.json"), JSON.stringify({ name: "esempio", version }));
    writeFileSync(join(source, "skills/uso/SKILL.md"), "---\nname: uso\ndescription: Uso\n---\nTesto");
    writeFileSync(join(source, "CHANGELOG.md"), CHANGELOG);
  };
  release("1.0.0"); installPlugin(env, source, true, source); release("2.0.0");
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), plugins = new PluginRuntime(host, tools, env, cwd);
  t.after(() => plugins.close());
  registerPluginTools(tools, env, { runtime: plugins, refreshSkills() {} });
  const harness = { config: { cwd }, env, tools, host, plugins, reloadSkills() {} } as unknown as Harness;
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, refresh() {}, setStatus() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; }, promptInput: async () => null } as unknown as InputControl;
  const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
  const press = async (data: string): Promise<void> => { stdin.emit("data", data); await settle(); };
  const seen = (): string => plainText(frame.join("\n"));
  const menu = showPluginsMenu({ harness, ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 120, signal: controller.signal });
  await settle();
  for (let i = 0; i < 3; i++) await press("\x1b[B");
  await press("\r");
  for (let i = 0; i < 12 && !/[❯›>]\s*Aggiorna dalla sorgente/.test(seen()); i++) await press("\x1b[B");
  await press("\r");
  for (let i = 0; i < 100 && installedPlugins(env)[0]?.version !== "2.0.0" && !/2\.0\.0/.test(seen()); i++) await new Promise(resolve => setTimeout(resolve, 20));
  if (!/nuova ricerca/.test(seen())) await press("\r");
  for (let i = 0; i < 100 && !/nuova ricerca/.test(seen()); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(seen(), /1\.0\.0 → 2\.0\.0/); assert.match(seen(), /nuova ricerca/); assert.match(seen(), /autori del plugin/);
  assert.doesNotMatch(seen(), /prima uscita|non ancora/);
  await press("\x03"); await press("\x03"); controller.abort(); await menu;
});

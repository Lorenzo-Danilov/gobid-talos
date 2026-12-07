import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdtempSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { showPluginsMenu } from "../src/tui/plugins-menu.js";
import { scaffoldPlugin, installedPlugins } from "../src/plugins/store.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerPluginTools } from "../src/tools/plugin-tools.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";

test("plugin panels preview before importing, toggle runtime components and create a portable package", async t => {
  const controller = new AbortController(); t.after(() => controller.abort());
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  const cwd = mkdtempSync(join(tmpdir(), "talos-plugin-ui-")), env = { HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") };
  const source = join(cwd, "source"); scaffoldPlugin(source, "imported-plugin", "Description", "Instructions");
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd), plugins = new PluginRuntime(host, tools, env, cwd);
  registerPluginTools(tools, env, { runtime: plugins, refreshSkills() {} });
  const harness = { config: { cwd }, env, tools, host, plugins, reloadSkills() {} } as unknown as Harness;
  let frame: string[] = [];
  const answers: string[] = [];
  const ctl = { pause() {}, resume() {}, refresh() {}, setStatus() {}, write() { assert.fail("plugin management stays outside chat"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; }, promptInput: async () => answers.shift() ?? null,
  } as unknown as InputControl;
  const opts = { harness, ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal };
  const press = async (data: string) => { stdin.emit("data", data); await new Promise(resolve => setImmediate(resolve)); };
  const importing = showPluginsMenu({ ...opts, args: `install ${source}` });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(plainText(frame.join("\n")), /Anteprima compatibilità/);
  assert.equal(installedPlugins(env).length, 0);
  await press("\r"); await press("\r");
  assert.ok(host.commands.has("imported-plugin:workflow"));
  await press("\r"); await importing;
  const managing = showPluginsMenu(opts);
  await press("\x1b[B"); await press("\x1b[B"); await press("\x1b[B"); await press("\r");
  await press("\r");
  assert.equal(host.commands.has("imported-plugin:workflow"), false);
  assert.equal(installedPlugins(env)[0]?.enabled, false);
  await press("\x03"); await managing;
  answers.push("created-plugin", "My new workflow", "Custom workflow instructions");
  const creating = showPluginsMenu({ ...opts, args: "create" });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(plainText(frame.join("\n")), /Tipo di plugin/);
  await press("\r"); await press("\r");
  assert.ok(host.commands.has("created-plugin:workflow"));
  await press("\r"); await creating;
  assert.equal(installedPlugins(env).length, 2); plugins.close();
});

test("plugin_create uses the permission gate and does not install or execute the generated code", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-plugin-tool-")), env = { TALOS_CONFIG_DIR: join(cwd, "config") };
  const tools = new ToolRegistry(); registerPluginTools(tools, env);
  const create = tools.get("plugin_create")!;
  const input = { name: "my-plugin", description: "Description", instructions: "Instructions", native: true };
  const signal = new AbortController().signal;
  const denied = await create.handler(input, { cwd, signal, confirm: async () => false }) as { isError: boolean };
  assert.equal(denied.isError, true); assert.equal(existsSync(join(cwd, ".talos/plugin-dev/my-plugin")), false);
  const allowed = await create.handler(input, { cwd, signal, confirm: async action => { assert.equal(action, "write_file"); return true; } });
  assert.match(String(allowed), /my-plugin/);
  assert.ok(existsSync(join(cwd, ".talos/plugin-dev/my-plugin/extension.mjs")));
  assert.equal(installedPlugins(env).length, 0);
});

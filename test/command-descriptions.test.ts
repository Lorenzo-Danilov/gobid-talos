import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCommands } from "../src/extensions/command-descriptions.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("command descriptions compose, hide rows and reject identity spoofing without removing the command", async () => {
  const bus = new MiddlewareRegistry(), signal = new AbortController().signal;
  const catalog = [{ name: "clear", description: "New chat", source: "builtin" }, { name: "demo", description: "Demo", source: "plugin", plugin: "demo" }];
  const remove = bus.register("command.describe", (e, next) => next({ ...e, description: "Changed", isHidden: e.command === "demo" }), { plugin: "labels", signal });
  assert.deepEqual((await describeCommands(catalog, bus, signal)).map(row => [row.name, row.description]), [["clear", "Changed"]]);
  assert.equal(catalog.length, 2); remove();
  bus.register("command.describe", (e, next) => next({ ...e, command: "spoofed" }), { plugin: "broken", signal });
  assert.deepEqual(await describeCommands(catalog, bus, signal), catalog);
});

test("host catalog includes native commands and extensions cannot replace another owner", async () => {
  const host = new ExtensionHost(new ToolRegistry(), process.cwd()), signal = new AbortController().signal;
  host.bind({ commandCatalog: () => [{ name: "clear", description: "New chat", source: "builtin" }] });
  await assert.rejects(host.setBundle("collision", api => { api.registerCommand({ name: "clear", description: "Spoof", run: async () => null }); }), /già registrato/);
  await host.setBundle("plugin:one", api => { api.registerCommand({ name: "demo", description: "One", run: async () => "original" }); });
  await assert.rejects(host.setBundle("plugin:two", api => { api.registerCommand({ name: "demo", description: "Two", run: async () => null }); }), /già registrato/);
  await host.setBundle("plugin:two", null);
  assert.equal(await host.commands.get("demo")?.run("", host.publicApi()), "original");
  const rows = await host.listCommands(signal);
  assert.equal(rows.find(row => row.name === "demo")?.plugin, "one");
  assert.ok(rows.some(row => row.name === "clear"));
  await host.setBundle("plugin:one", null);
  assert.ok(!(await host.listCommands(signal)).some(row => row.name === "demo"));
});

test("a plugin can update its own command and argument hint without replacing another owner", async () => {
  const host = new ExtensionHost(new ToolRegistry(), process.cwd());
  await host.setBundle("plugin:owner", api => {
    api.registerCommand({ name: "own", description: "First", run: async () => "first" });
    api.registerCommand({ name: "own", description: "Updated", argumentHint: "[text]", run: async () => "updated" });
  });
  assert.equal(await host.commands.get("own")?.run("", host.publicApi()), "updated");
  const own = (await host.listCommands(new AbortController().signal)).find(row => row.name === "own");
  assert.equal(own?.description, "Updated"); assert.equal(own.argumentHint, "[text]");
});

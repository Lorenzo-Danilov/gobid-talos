import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pluginPolicy } from "../src/plugins/plugin-policy.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { PluginRuntime } from "../src/plugins/runtime.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "plugin-policy-")), config = join(root, "config");
  mkdirSync(config);
  return { root, config, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("user settings order plugins and fill pluginConfigs without managed settings", t => {
  const { root, config, cleanup } = fixture(); t.after(cleanup);
  writeFileSync(join(config, "config.json"), JSON.stringify({ prependPlugins: ["first@market"], appendPlugins: ["last"], allowManagedModsOnly: true,
    pluginConfigs: { "first@market": { options: { level: 3, on: true, tags: ["a"], skip: { x: 1 } } } } }));
  const policy = pluginPolicy({ TALOS_CONFIG_DIR: config, CLAUDE_CODE_PLUGIN_DIRS: ["./a", "/abs/b"].join(delimiter), TALOS_PLUGIN_DIRS: "./a" }, root);
  assert.equal(policy.tiers.get("first"), "prepend"); assert.equal(policy.tiers.get("last"), "append");
  assert.equal(policy.managedOnly, false); assert.equal(policy.safeMode, false);
  assert.deepEqual(policy.configs.get("first"), { level: "3", on: "true", tags: '["a"]' });
  assert.deepEqual(policy.dirs, [join(root, "a"), "/abs/b"]);
});

test("managed settings replace the user's lists, win on pluginConfigs and enable allowManagedModsOnly", t => {
  const { root, config, cleanup } = fixture(); t.after(cleanup);
  writeFileSync(join(config, "config.json"), JSON.stringify({ prependPlugins: ["mine"], pluginConfigs: { tool: { options: { a: "user", b: "user" } } } }));
  const managed = join(root, "managed.json");
  writeFileSync(managed, JSON.stringify({ allowManagedModsOnly: true, appendPlugins: ["org"], pluginConfigs: { tool: { options: { a: "org" } } } }));
  const policy = pluginPolicy({ TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed, TALOS_SAFE_MODE: "1" }, root);
  assert.equal(policy.tiers.has("mine"), false); assert.equal(policy.tiers.get("org"), "append");
  assert.equal(policy.managedOnly, true); assert.equal(policy.safeMode, true);
  assert.deepEqual(policy.configs.get("tool"), { a: "org", b: "user" });
  writeFileSync(managed, JSON.stringify({ prependPlugins: ["x"], appendPlugins: ["x"] }));
  assert.throws(() => pluginPolicy({ TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed }, root), /prependPlugins e appendPlugins/);
  writeFileSync(managed, JSON.stringify({ prependPlugins: ["../bad"] }));
  assert.throws(() => pluginPolicy({ TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed }, root), /non valido/);
});

test("session plugin dirs load without install, --safe-mode turns them off and pluginConfigs fill declared options", async t => {
  const { root, config, cleanup } = fixture(); t.after(cleanup);
  const plugin = join(root, "dev-plugin");
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true }); mkdirSync(join(plugin, "skills/hello"), { recursive: true });
  writeFileSync(join(plugin, ".claude-plugin/plugin.json"), JSON.stringify({ name: "devp", userConfig: { greet: { type: "string", required: true } } }));
  writeFileSync(join(plugin, "skills/hello/SKILL.md"), "---\nname: hello\ndescription: Hello\n---\n${user_config.greet}");
  writeFileSync(join(config, "config.json"), JSON.stringify({ pluginConfigs: { devp: { options: { greet: "ciao", unknown: "x" } } } }));
  const start = async (extra: NodeJS.ProcessEnv) => {
    const env = { HOME: root, TALOS_CONFIG_DIR: config, CLAUDE_CODE_PLUGIN_DIRS: "./dev-plugin", ...extra };
    const tools = new ToolRegistry(), runtime = new PluginRuntime(new ExtensionHost(tools, root), tools, env, root); t.after(() => runtime.close());
    await runtime.reload(); return runtime;
  };
  const normal = await start({});
  assert.equal(normal.errors.size, 0, JSON.stringify([...normal.errors]));
  assert.deepEqual(normal.skills().map(skill => [skill.name, skill.body.trim()]), [["devp:hello", "ciao"]]);
  const safe = await start({ TALOS_SAFE_MODE: "1" });
  assert.equal(safe.skills().length, 0); assert.match(safe.errors.get("devp") ?? "", /safe-mode/);
});

test("--safe-mode is a CLI flag", () => {
  assert.equal(parseCliArgs(["--safe-mode"]).safeMode, true);
  assert.equal(parseCliArgs([]).safeMode, undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { monitors } from "../src/core/monitors.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bashTool } from "../src/tools/builtin.js";

test("monitor commands use the real bash gate and deliver output without model polling", async () => {
  const tools = new ToolRegistry(); tools.register(bashTool);
  const sessionId = "monitor-test-" + Date.now(), signal = new AbortController().signal, cwd = mkdtempSync(join(tmpdir(), "monitor-test-"));
  let allowed = false;
  const ctx = { cwd, sessionId, signal, tools, confirm: async () => allowed };
  await assert.rejects(monitors.start({ command: "printf monitored", timeout_seconds: 5 }, ctx));
  allowed = true;
  try {
    const monitor = await monitors.start({ command: "printf monitored", timeout_seconds: 5 }, ctx);
    const until = Date.now() + 2000;
    while (!runtimeEvents.has(sessionId) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(JSON.stringify(runtimeEvents.drain(sessionId)), /monitored/);
    assert.throws(() => monitors.stop(monitor.id, "other"), /appartenente/);
  } finally { monitors.stopSession(sessionId); runtimeEvents.drain(sessionId); }
});

test("file monitors are session-scoped, emit actual changes and stop immediately", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "monitor-files-")), path = join(cwd, "log.txt"), sessionId = "monitor-file-" + Date.now(); writeFileSync(path, "first");
  const monitor = await monitors.start({ path, timeout_seconds: 5 }, { cwd, sessionId, signal: new AbortController().signal, confirm: async () => true });
  try {
    writeFileSync(path, "second"); const until = Date.now() + 1000;
    while (!runtimeEvents.has(sessionId) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(JSON.stringify(runtimeEvents.drain(sessionId)), /change/);
    monitors.stop(monitor.id, sessionId); assert.equal(monitors.list(sessionId).find(entry => entry.id === monitor.id)?.status, "stopped");
  } finally { monitors.stopSession(sessionId); }
});

test("plugin monitor manifests start real session shells once and honor skill triggers", async () => {
  const { mkdirSync } = await import("node:fs"), { installPlugin } = await import("../src/plugins/store.js"), { PluginRuntime } = await import("../src/plugins/runtime.js"), { ExtensionHost } = await import("../src/extensions/loader.js"), { backgroundManager } = await import("../src/core/background.js");
  const root = mkdtempSync(join(tmpdir(), "plugin-monitors-")), source = join(root, "source"), sessionId = "plugin-monitor-session";
  mkdirSync(join(source, ".claude-plugin"), { recursive: true }); mkdirSync(join(source, "monitors"));
  writeFileSync(join(source, ".claude-plugin/plugin.json"), '{"name":"watcher"}');
  writeFileSync(join(source, "monitors/monitors.json"), JSON.stringify([{ name: "startup", description: "Startup events", command: "printf startup; sleep 5" }, { name: "deploy", description: "Deploy events", command: "printf deployment; sleep 5", when: "on-skill-invoke:deploy" }]));
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }; installPlugin(env, source);
  const tools = new ToolRegistry(); tools.register(bashTool); const runtime = new PluginRuntime(new ExtensionHost(tools, root), tools, env, root);
  let confirmations = 0; const ctx = { cwd: root, env, tools, sessionId, signal: new AbortController().signal, confirm: async () => { confirmations++; return true; } };
  try {
    await runtime.reload(); await runtime.startMonitors(ctx); await runtime.startMonitors(ctx); assert.equal(confirmations, 1);
    assert.equal(monitors.list(sessionId)[0]?.deadline, 0); assert.equal(backgroundManager.get(monitors.list(sessionId)[0]!.shell!)?.backgroundTimeoutMs, 0);
    await runtime.startMonitors(ctx, "watcher:deploy"); assert.equal(confirmations, 2);
    const previous = monitors.list(sessionId).map(item => item.id); await runtime.reload(); assert.equal(monitors.list(sessionId).filter(item => previous.includes(item.id) && item.status === "running").length, 0);
    await runtime.startMonitors(ctx); assert.equal(confirmations, 3);
  } finally { monitors.stopSession(sessionId); runtime.close(); runtimeEvents.drain(sessionId); }
});

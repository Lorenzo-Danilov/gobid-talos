import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnvironmentAccess } from "../src/extensions/environment.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { workerExtensionFactory } from "../src/gobidgroup/worker-extension-context.js";

test("retained worker contexts write their own environment and real children observe unset without parent fallback", async t => {
  const root = mkdtempSync(join(tmpdir(), "worker-environment-")), lifetime = new AbortController();
  const key = "GOBIDGROUP_WORKER_ENV_TEST", previous = process.env[key]; process.env[key] = "global-parent";
  t.after(() => { lifetime.abort(); rmSync(root, { recursive: true, force: true }); if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  const env = { ...process.env, [key]: "parent", HOME: root, TALOS_NO_GLOBAL_CONFIG: "1", TALOS_SANDBOX: "0" }, tools = new ToolRegistry(), providers = new ProviderRegistry();
  const config = buildConfig({ cwd: root, env }), access = new EnvironmentAccess(tools.middleware, () => env, () => undefined);
  for (const tool of access.tools()) tools.register(tool); access.register("fixture", { get: [key], set: [key] });
  registerModServices(tools, () => providers, () => config);
  const factory = () => workerExtensionFactory({ config: () => config, roots: () => [], env, session: Session.create(config.sessionDir), tools,
    host: { emit: async () => [], hasHandlers: () => false }, signal: lifetime.signal, trusted: true,
    confirm: async () => true, guard: () => {}, commit: async () => {} });
  const first = factory(), sibling = factory();
  const invoke = (name: string, input: Record<string, unknown>) => tools.middleware.withOrigin({ plugin: "fixture", tier: "user" }, () =>
    invokeToolCall({ type: "tool_call", id: name, name, input }, first(lifetime.signal)));
  const changed = await invoke("environment_set", { name: key, value: "worker" }); assert.equal(changed.isError, false, changed.output);
  assert.equal(first(lifetime.signal).env?.[key], "worker"); assert.equal(sibling(lifetime.signal).env?.[key], "parent"); assert.equal(env[key], "parent");
  const run = () => invoke("process_run", { argv: [process.execPath, "-e", `process.stdout.write(process.env.${key}||'unset')`] });
  const child = await run(); assert.equal(child.isError, false, child.output); assert.equal(child.structuredContent?.stdout, "worker");
  const removed = await invoke("environment_set", { name: key }); assert.equal(removed.isError, false, removed.output);
  const unset = await run(); assert.equal(unset.isError, false, unset.output); assert.equal(unset.structuredContent?.stdout, "unset");
  assert.equal(env[key], "parent"); assert.equal(process.env[key], "global-parent"); assert.equal(sibling(lifetime.signal).env?.[key], "parent");
});

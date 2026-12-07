import { test } from "node:test";
import assert from "node:assert/strict";
import { registerPluginConfiguration } from "../src/plugins/configuration.js";
import { ConfigurationRegistry } from "../src/extensions/configuration.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import type { ExtensionApi } from "../src/extensions/types.js";

test("manifest settings retain types, bounds and private values across menu writes", async () => {
  const registry = new ConfigurationRegistry(new MiddlewareRegistry()), signal = new AbortController().signal;
  const values = { retries: "2", enabled: "false", token: "private-token", tags: '["a"]' };
  let saved: Record<string, string> | undefined;
  registerPluginConfiguration({ registerConfigRow: row => { registry.register(row); } } as ExtensionApi, "demo", {
    retries: { type: "number", min: 1, max: 5 }, enabled: { type: "boolean" },
    token: { type: "string", sensitive: true }, tags: { type: "string", multiple: true },
  }, values, next => { saved = next; });
  const rows = await registry.list(signal);
  assert.equal(rows.find(row => row.key === "demo.enabled")?.value, false);
  assert.deepEqual(rows.find(row => row.key === "demo.tags")?.value, ["a"]);
  assert.equal(rows.find(row => row.key === "demo.token")?.value, "");
  assert.equal(rows.find(row => row.key === "demo.token")?.isLocked, true);
  assert.ok(!JSON.stringify(rows).includes("private-token"));
  const options = { signal, origin: { kind: "composer" }, confirm: async () => true };
  await registry.set({ key: "demo.enabled", value: true }, options);
  assert.equal(values.enabled, "true"); assert.equal(saved?.token, "private-token");
  await assert.rejects(registry.set({ key: "demo.retries", value: 9 }, options), /limiti/);
  assert.equal(values.retries, "2");
  await assert.rejects(registry.set({ key: "demo.token", value: "replace" }, options), /bloccata/);
});

test("plugin settings preserve runtime values when persistence fails", async () => {
  const registry = new ConfigurationRegistry(new MiddlewareRegistry()), signal = new AbortController().signal;
  const values = { enabled: "false" };
  registerPluginConfiguration({ registerConfigRow: row => { registry.register(row); } } as ExtensionApi, "demo",
    { enabled: { type: "boolean" } }, values, () => { throw new Error("disk full"); });
  await assert.rejects(registry.set({ key: "demo.enabled", value: true }, { signal, origin: {}, confirm: async () => true }), /disk full/);
  assert.equal(values.enabled, "false");
});

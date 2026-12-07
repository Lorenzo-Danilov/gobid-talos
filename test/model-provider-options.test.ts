import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderRegistry } from "../src/providers/registry.js";
import { modelProviderOptions } from "../src/tui/model-provider-options.js";

test("model providers include Gemini account and API setup before connecting and explicitly identify the Antigravity gateway", t => {
  const cwd = mkdtempSync(join(tmpdir(), "model-providers-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const registry = new ProviderRegistry();
  const rows = modelProviderOptions({ TALOS_CONFIG_DIR: cwd }, registry, "");
  assert.ok(rows.some(row => row.id === "manage:gemini-cli"));
  assert.ok(rows.some(row => row.id === "manage:google"));
  assert.ok(rows.some(row => row.id === "access:providers"));
  assert.ok(rows.some(row => row.id === "access:custom"));
  assert.match(rows.find(row => row.id === "access:antigravity")!.label, /gateway/i);
  assert.equal(registry.list().length, 0, "listing setup entries must never activate a provider");
});

import test from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import type { Tool } from "../src/core/types.js";

const tool = (name: string, description = name): Tool => ({
  name, description, schema: { type: "object", properties: {} }, execution: "parallel", handler: async () => name,
});

test("registry: snapshot stabili, invalidati da tutte le mutazioni dell'inventario", () => {
  const registry = new ToolRegistry();
  registry.register(tool("read"));
  registry.register(tool("search"), true);
  const direct = registry.defs();
  const catalog = registry.catalog();
  assert.strictEqual(registry.defs(), direct);
  assert.strictEqual(registry.catalog(), catalog);
  assert.ok(Object.isFrozen(direct) && Object.isFrozen(direct[0]));
  assert.equal("execution" in direct[0]!, false);
  assert.equal("handler" in direct[0]!, false);
  assert.equal(registry.get("read")?.execution, "parallel");
  assert.equal(registry.promote("search"), true);
  assert.deepEqual(registry.defs().map((t) => t.name), ["read", "search"]);
  assert.deepEqual(registry.catalog(), []);
  assert.deepEqual(direct.map((t) => t.name), ["read"]);
  assert.deepEqual(catalog.map((t) => t.name), ["search"]);
  registry.setActive(["search"]);
  assert.deepEqual(registry.catalog().map((t) => t.name), ["read"]);
  registry.register(tool("search", "descrizione nuova"));
  assert.equal(registry.defs()[0]?.description, "descrizione nuova");
  const scope = registry.scoped({ allow: ["search"] });
  assert.equal(scope.get("search")?.execution, "parallel");
  registry.remove("search");
  assert.deepEqual(registry.defs(), []);
  assert.equal(scope.defs()[0]?.name, "search");
  registry.setActive(["read"]);
  const stable = registry.defs();
  registry.setActive(["read"]);
  registry.remove("missing");
  registry.promote("missing");
  assert.strictEqual(registry.defs(), stable);
});

test("isolated catalog mirrors preserve target scopes, updates and cleanup without mutating the source parent", () => {
  const parent = new ToolRegistry();
  const tool = (name: string) => ({ name, description: "fixture", schema: { type: "object" }, handler: async () => name });
  parent.register(tool("mcp__server__first"));
  const target = parent.scoped({ allow: ["mcp__server__first"] }), staging = parent.scoped({});
  const release = staging.mirrorTo(target, name => name.startsWith("mcp__server__"));
  const updated = { ...tool("mcp__server__first"), description: "updated" };
  staging.register(updated);
  assert.equal(target.get(updated.name)?.description, "updated");
  assert.equal(parent.get(updated.name)?.description, "fixture");
  staging.register(tool("mcp__server__second"));
  assert.equal(target.get("mcp__server__second"), undefined);
  staging.remove(updated.name);
  assert.equal(target.get(updated.name), undefined);
  assert.ok(parent.get(updated.name));
  release(); staging.register(updated);
  assert.equal(target.get(updated.name), undefined);
  assert.throws(() => staging.mirrorTo(staging, () => true), /stesso/);
});

import assert from "node:assert/strict";
import { ToolRegistry } from "../dist/tools/registry.js";
import { describeTools, invalidateToolDescriptions } from "../dist/extensions/tool-descriptions.js";
import { resolveTool } from "../dist/tools/resolve.js";

const tools = new ToolRegistry({ compact: true });
tools.register({ name: "mcp__smoke__fixture", description: "native", schema: { type: "object" }, handler: async () => "unused" });
const life = new AbortController();
let calls = 0;
tools.middleware.register("tool.describe", async (input, next) => {
  calls++;
  return { ...await next(input), description: input.description + " described" };
}, { plugin: "smoke", signal: life.signal });
const context = { cwd: process.cwd(), tools, sessionId: "smoke", signal: life.signal, confirm: async () => true };
const native = tools.get("mcp__smoke__fixture");
assert.equal((await describeTools(tools, tools.catalog(), life.signal, context))[0].description, "native described");
assert.equal((await describeTools(tools, tools.catalog(), life.signal, context))[0].description, "native described");
assert.equal(calls, 1);
const resolved = await resolveTool.handler({ names: ["mcp__smoke__fixture"] }, context);
assert.match(JSON.stringify(resolved), /native described/);
assert.equal(tools.get("mcp__smoke__fixture"), native);
assert.equal(native.description, "native");
invalidateToolDescriptions(tools.middleware);
await describeTools(tools, tools.catalog(), life.signal, context);
assert.equal(calls, 2);
life.abort();
assert.equal((await describeTools(tools, tools.catalog(), new AbortController().signal))[0].description, "native");
console.log("PASS compiled Node tool descriptions, cache, compact resolve, invalidation and unload");

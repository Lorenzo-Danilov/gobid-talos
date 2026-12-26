import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeMcpConfig, type McpConnectionConfig } from "../src/mcp/config.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { ToolRegistry, type ToolRegistryOptions } from "../src/tools/registry.js";

const names = (registry: ToolRegistry): readonly string[] => registry.defs().map(tool => tool.name);

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-always-load-")), path = join(root, "server.mjs");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path, `import { createInterface } from 'node:readline';
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line); if(m.id===undefined)return; const done=result=>send({id:m.id,result});
if(m.method==='initialize')return done({protocolVersion:'2025-11-25',capabilities:{tools:{}}});
done({tools:[{name:'work',inputSchema:{type:'object'}},{name:'dotted.name',inputSchema:{type:'object'}}]});});`);
  const open = async (options: ToolRegistryOptions, over: Partial<McpConnectionConfig>) => {
    const registry = new ToolRegistry(options), config = normalizeMcpConfig({ command: process.execPath, args: [path], ...over });
    const runtime = new McpRuntime(registry, { ...process.env, TALOS_CONFIG_DIR: root }, root, () => ({ lab: config }));
    t.after(() => runtime.close());
    await runtime.reload();
    return registry;
  };
  return { open };
}

test("only a server that asks for it is visible from the start, in every tool mode", async t => {
  const { open } = fixture(t);
  for (const options of [{ compact: true }, {}, { directTools: new Set<string>() }]) {
    assert.deepEqual(names(await open(options, {})), []);
    const always = await open(options, { alwaysLoad: true });
    assert.deepEqual(names(always), ["mcp__lab__work"]);
    assert.deepEqual(always.catalog().map(tool => tool.name), ["mcp__lab__dotted.name"]);
    assert.ok(names(always.scoped()).includes("mcp__lab__work"));
    assert.ok(!names(always.scoped({ deny: ["mcp__lab__work"] })).includes("mcp__lab__work"));
  }
});

test("the setting is kept when saved and must be a yes or a no", () => {
  assert.equal(normalizeMcpConfig(normalizeMcpConfig({ command: "node", alwaysLoad: true })).alwaysLoad, true);
  assert.equal("alwaysLoad" in normalizeMcpConfig({ command: "node", alwaysLoad: false }), false);
  assert.throws(() => normalizeMcpConfig({ command: "node", alwaysLoad: "yes" }), /alwaysLoad/);
});

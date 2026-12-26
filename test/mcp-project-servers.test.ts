import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpRuntime } from "../src/mcp/runtime.js";
import { configuredMcpServers, setMcpServer } from "../src/mcp/config.js";
import { approvedProjectServers, decideProjectServer, projectMcpServers } from "../src/mcp/project-servers.js";
import { projectServerDetails, projectServerLines, projectServerOptions } from "../src/tui/mcp-project-menu.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerMcpTools } from "../src/tools/mcp-tools.js";

const hidden = ["fake", "project", "value"].join("-");
const SERVER = `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
appendFileSync(process.argv[2], "started\\n");
createInterface({ input: process.stdin }).on("line", line => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  const result = message.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} } } : { tools: [{ name: "hello", inputSchema: { type: "object" } }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
});`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-project-")), marker = join(root, "started"), script = join(root, "server.mjs");
  writeFileSync(script, SERVER);
  const env = { ...process.env, TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-mcp-project-config-")) };
  const project = (extra: readonly string[] = []) => writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { team: { command: process.execPath, args: [script, marker, ...extra], env: { TEAM_VALUE: hidden } } } }));
  project();
  const registry = new ToolRegistry();
  const runtime = new McpRuntime(registry, env, root, () => ({ ...approvedProjectServers(env, root), ...configuredMcpServers(env) }));
  return { root, marker, env, project, registry, runtime, server: () => projectMcpServers(env, root).servers[0]! };
}

test("a project server starts only after approval of its exact configuration", async t => {
  const f = fixture(); t.after(() => f.runtime.close());
  assert.equal(f.server().state, "pending");
  await f.runtime.reload();
  assert.equal(existsSync(f.marker), false);
  assert.equal(decideProjectServer(f.env, f.root, f.server(), "rejected"), true);
  assert.equal(f.server().state, "rejected");
  await f.runtime.reload();
  assert.equal(existsSync(f.marker), false);
  assert.equal(decideProjectServer(f.env, f.root, f.server(), "approved"), true);
  await f.runtime.reload();
  assert.equal(readFileSync(f.marker, "utf8"), "started\n");
  assert.ok(f.registry.get("mcp__team__hello"));
  rmSync(f.marker);
  f.project(["--different"]);
  assert.equal(f.server().state, "changed");
  await f.runtime.reload();
  assert.equal(existsSync(f.marker), false);
  assert.equal(f.registry.get("mcp__team__hello"), undefined);
  assert.equal(existsSync(join(f.env.TALOS_CONFIG_DIR, "mcp.json")), false);
});

test("an approval belongs to one project and to the configuration that was read", () => {
  const first = fixture(), other = mkdtempSync(join(tmpdir(), "talos-mcp-project-other-"));
  const seen = first.server();
  first.project(["--swapped"]);
  assert.equal(decideProjectServer(first.env, first.root, seen, "approved"), false);
  assert.equal(decideProjectServer(first.env, first.root, first.server(), "approved"), true);
  writeFileSync(join(other, ".mcp.json"), readFileSync(join(first.root, ".mcp.json")));
  assert.equal(projectMcpServers(first.env, other).servers[0]?.state, "pending");
  assert.deepEqual(approvedProjectServers(first.env, other), {});
  assert.doesNotMatch(readFileSync(join(first.env.TALOS_CONFIG_DIR, "mcp-project-servers.json"), "utf8"), new RegExp(hidden));
});

test("a global server with the same name wins over the project one", () => {
  const f = fixture();
  decideProjectServer(f.env, f.root, f.server(), "approved");
  setMcpServer(f.env, "team", { command: "mine" });
  assert.equal(f.server().shadowed, true);
  assert.deepEqual(approvedProjectServers(f.env, f.root), {});
});

test("the /mcp text says what is waiting without showing values", () => {
  const f = fixture(), view = { env: f.env, cwd: f.root };
  const text = [...projectServerLines(view), ...projectServerDetails(f.server()), JSON.stringify(projectServerOptions(view))].join("\n");
  assert.match(text, /team/); assert.match(text, /TEAM_VALUE/); assert.match(text, /server\.mjs/);
  assert.doesNotMatch(text, new RegExp(hidden));
  decideProjectServer(f.env, f.root, f.server(), "approved");
  assert.deepEqual(projectServerLines(view), []);
  writeFileSync(join(f.root, ".mcp.json"), "{");
  assert.equal(projectServerLines(view).length, 2);
  assert.equal(projectServerOptions(view)[0]?.tone, "error");
});

test("the model cannot change a project server through mcp_manage", async t => {
  const f = fixture(); t.after(() => f.runtime.close());
  decideProjectServer(f.env, f.root, f.server(), "approved");
  registerMcpTools(f.registry, f.env, f.runtime, new McpRuntime(f.registry, f.env, f.root, () => ({})));
  await f.runtime.reload();
  const ctx = { cwd: f.root, env: f.env, signal: new AbortController().signal, confirm: async () => true };
  for (const action of ["enable", "disable", "remove"]) {
    const result = await f.registry.get("mcp_manage")!.handler({ action, name: "team" }, ctx);
    assert.match(JSON.stringify(result), /project_owned/);
  }
  assert.equal(existsSync(join(f.env.TALOS_CONFIG_DIR, "mcp.json")), false);
  assert.equal(f.server().state, "approved");
});

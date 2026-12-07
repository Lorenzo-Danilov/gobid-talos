import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/registry.js";
import { managedServerOption, mcpServers, mcpToolDetails, showMcpMenu } from "../src/tui/mcp-menu.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { builtinNames } from "../src/tui/commands.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";
import { stdin, stdout } from "node:process";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

function registry() {
  const tools = new ToolRegistry();
  for (const name of ["bash", "mcp__docs__search", "docs.read", "mcp__drive.example__list"]) tools.register({
    name, description: `Description ${name}`, schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    handler: async () => { throw new Error("Browsing MCP must never execute a tool"); },
  }, name.includes("__"));
  return tools;
}

test("empty MCP opens a full terminal panel without falling back to chat", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true],
    [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin], [stdout, "rows", 32], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => {
    if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key);
  }));
  let frame: string[] = [];
  const pending = showMcpMenu({ tools: new ToolRegistry(), theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK),
    signal: new AbortController().signal, terminalColumns: () => 100,
    ctl: { pause() {}, resume() {}, write() { assert.fail("must not write to chat"); },
      setOverlay(lines) { if (lines) frame = lines; } },
    show: async () => { assert.fail("must not use the compact fallback"); } });
  assert.equal(frame.length, 31);
  assert.match(frame.join("\n"), /MCP/);
  const text = plainText(frame.join("\n"));
  const title = plainText(frame[0]!).trim();
  assert.equal(text.split(title).length - 1, 1);
  assert.doesNotMatch(text, /Search commands|1\/1|Enter open|Tab details/);
  stdin.emit("data", "\x03");
  await pending;
  let imports = 0;
  const withImport = showMcpMenu({ tools: new ToolRegistry(), theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK),
    signal: new AbortController().signal, terminalColumns: () => 100,
    onImport: async () => { imports++; },
    ctl: { pause() {}, resume() {}, write() { assert.fail("must not write to chat"); },
      setOverlay(lines) { if (lines) frame = lines; } },
    show: async () => { assert.fail("must not use the compact fallback"); } });
  assert.equal(frame.length, 31);
  assert.match(plainText(frame.join("\n")), /Import.*MCP/i);
  stdin.emit("data", "\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(imports, 1);
  stdin.emit("data", "\x03");
  await withImport;
});

test("MCP navigation exposes direct and deferred tool schemas without modifying the runtime", () => {
  const tools = registry(), before = tools.revision;
  const servers = mcpServers(tools);
  assert.deepEqual(servers.map(server => server.name), ["docs", "drive.example"]);
  assert.equal(servers[0]!.tools.length, 2);
  const tool = servers[0]!.tools.find(item => item.fullName === "mcp__docs__search")!;
  assert.equal(tool.deferred, true);
  const details = mcpToolDetails("docs", tool);
  assert.match(details, /mcp__docs__search/);
  assert.match(details, /"required"/); assert.match(details, /"query"/);
  assert.equal(tools.revision, before);
  tools.remove("mcp__drive.example__list");
  assert.equal(mcpServers(tools).length, 1);
});

test("unknown and empty MCP servers produce local feedback without model or tool calls", async () => {
  const shown: string[] = [];
  const common = { theme: {} as TuiTheme, signal: new AbortController().signal, terminalColumns: () => 80,
    ctl: { pause() {}, resume() {}, write() {}, setOverlay() {} },
    show: async (title: string, lines: readonly string[]) => { shown.push(title + "\n" + lines.join("\n")); } };
  await showMcpMenu({ ...common, tools: registry(), server: "missing\x1b[2J" });
  assert.match(shown[0]!, /missing/); assert.doesNotMatch(shown[0]!, /\x1b/);
  await showMcpMenu({ ...common, tools: new ToolRegistry() });
  assert.match(shown[1]!, /MCP.*\(0\)/);
  assert.ok(builtinNames().includes("mcp"));
  assert.equal(liveCommandAllowed("/mcp docs"), true);
});

test("managed MCP servers show a connection mark and tone", () => {
  const connected = managedServerOption({ name: "docs", detail: "Connected", state: "connected" });
  const failed = managedServerOption({ name: "dokploy-gobid", detail: "timeout", state: "disconnected" });
  const disabled = managedServerOption({ name: "old", detail: "Disabled", state: "disabled" });
  assert.equal(connected.label, "✓ docs"); assert.equal(connected.tone, "success"); assert.equal(connected.value, "docs");
  assert.equal(failed.label, "× dokploy-gobid"); assert.equal(failed.tone, "error");
  assert.equal(disabled.label, "○ old"); assert.equal("tone" in disabled, false);
  assert.equal(managedServerOption({ name: "x", detail: "" }).label, "x");
});

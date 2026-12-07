import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import { setMcpServer, configuredMcpServers } from "../src/mcp/config.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { mcpManagement } from "../src/tui/mcp-auth-menu.js";
import { showMcpMenu } from "../src/tui/mcp-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { PanelInputOptions } from "../src/tui/input-panel.js";

test("MCP management includes servers needing OAuth once and creates HTTP servers in panels", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 32], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  const cwd = mkdtempSync(join(tmpdir(), "talos-mcp-ui-")), env = { TALOS_CONFIG_DIR: cwd }, tools = new ToolRegistry();
  const runtime = new McpRuntime(tools, env, cwd), controller = new AbortController(); t.after(() => { controller.abort(); runtime.close(); });
  setMcpServer(env, "corporate", { url: "https://example.invalid/mcp" });
  runtime.authRequired.set("corporate", 'Bearer scope="read"'); runtime.errors.set("corporate", "Sign-in required");
  let frame: string[] = []; const answers: string[] = []; const fields: PanelInputOptions[] = [];
  const ctl = { pause() {}, resume() {}, setStatus() {}, refresh() {}, write() { assert.fail("authentication must not enter the transcript"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; }, promptInput: async (_label: string, options: PanelInputOptions) => { fields.push(options); return answers.shift() ?? null; } } as unknown as InputControl;
  const opts = { harness: { mcp: runtime, tools, env, config: { cwd } } as unknown as Harness, ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal,
    tools: async () => assert.fail("browsing authentication must not call tools") };
  const management = mcpManagement(opts), press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const listing = showMcpMenu({ ...opts, tools, managedServers: management.servers, onManageServer: management.open, connectionErrors: runtime.errors,
    show: async () => assert.fail("must stay in panels") });
  assert.equal(frame.length, 31); assert.equal(plainText(frame.join("\n")).match(/corporate/g)?.length, 1);
  assert.match(plainText(frame.join("\n")), /Accesso richiesto/);
  await press("\r"); assert.match(plainText(frame.join("\n")), /Accedi con OAuth/);
  assert.match(plainText(frame.join("\n")), /Metodo di autenticazione/);
  await press("\x03"); await press("\x03"); await listing;
  let connected = "";
  runtime.reconnect = async name => { connected = name; };
  answers.push("new-http", "https://mcp.example/mcp");
  const adding = management.add(); await new Promise(resolve => setImmediate(resolve));
  assert.match(plainText(frame.join("\n")), /Aggiungi server MCP/);
  await press("\r"); assert.equal(configuredMcpServers(env)["new-http"], undefined);
  await press("\r"); await adding;
  assert.equal(configuredMcpServers(env)["new-http"]?.url, "https://mcp.example/mcp"); assert.equal(connected, "new-http");
  assert.equal(fields.length, 2);
  assert.ok(fields.every(field => field.placeholder && field.hint && field.initialValue === ""));
  assert.equal(fields[1]!.placeholder, "https://mcp.example.com/mcp");
});

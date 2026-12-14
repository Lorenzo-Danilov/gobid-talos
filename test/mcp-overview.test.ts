import { test } from "node:test";
import assert from "node:assert/strict";
import { McpOverviewScreen, mcpOverviewEntries, type McpOverviewEntry } from "../src/tui/mcp-overview.js";
import { sessionSidebarRows } from "../src/tui/session-sidebar.js";
import { makeTheme } from "../src/tui/branding.js";
import { buildConfig } from "../src/core/config.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui);
const names = ["github", "linear", "figma", "notion", "sentry", "slack"];

test("the sidebar shows at most 4 MCP servers, the label and the rest open the overview", () => {
  const data = { title: "s", mcp: names.map(name => ({ name, state: "connected" as const })), groups: [] };
  const rows = sessionSidebarRows(data, 40, theme);
  const text = rows.map(row => plainText(row).trim());
  assert.deepEqual(names.filter(name => text.includes("● " + name)), names.slice(0, 4));
  assert.ok(text.includes("+2 altri · mostra tutti") || text.includes("+2 more · show all"));
  assert.equal(rows.filter(row => row.includes("talos-mcp:open")).length, 2);
  assert.ok(rows.some(row => row.includes("talos-sidebar:toggle:mcp")), "the arrow still folds the section");
  const few = sessionSidebarRows({ ...data, mcp: data.mcp.slice(0, 2) }, 40, theme);
  assert.ok(!few.some(row => /altri|more/.test(plainText(row))));
});

test("overview entries read state, tool count and error of every configured server", () => {
  const runtime = {
    configurations: () => ({ github: {}, linear: {}, off: { enabled: false } }),
    connected: (name: string) => name === "github",
    errors: new Map([["linear", "timeout\nretry"]]),
    authRequired: new Set<string>(),
  };
  const entries = mcpOverviewEntries([runtime], ["mcp__github__a", "mcp__github__b", "read_file", "mcp__linear__x"]);
  assert.deepEqual(entries, [
    { name: "github", state: "connected", tools: 2 },
    { name: "linear", state: "failed", tools: 1, error: "timeout retry" },
    { name: "off", state: "disabled", tools: 0 },
  ]);
});

test("the overview lists every server and its buttons open the main MCP panel", () => {
  const servers: McpOverviewEntry[] = names.map((name, index) => ({ name, state: index === 1 ? "failed" : "connected", tools: index }));
  const managed: (string | undefined)[] = [];
  let closed = 0;
  const screen = new McpOverviewScreen({ servers: () => servers, manage: server => managed.push(server), close: () => { closed++; } });
  const rows = screen.render(100, 30), text = rows.map(row => plainText(row));
  for (const name of names) assert.ok(text.some(row => row.includes(name)), name);
  const buttonRow = text.findIndex(row => /Gestisci MCP|Manage MCP/.test(row));
  const column = text[buttonRow]!.search(/Gestisci MCP|Manage MCP/) + 2;
  assert.equal(screen.pointer(column, buttonRow + 1, true), true);
  assert.deepEqual(managed, [undefined]);
  const serverRow = text.findIndex(row => row.includes("figma"));
  screen.render(100, 30);
  screen.pointer(text[serverRow]!.indexOf("figma") + 1, serverRow + 1, true);
  assert.deepEqual(managed, [undefined, "figma"]);
  assert.equal(closed, 0);
  screen.pointer(1, 1, true);
  assert.equal(closed, 1, "a click outside closes");
  screen.key("", { name: "down" } as never);
  screen.key("", { name: "return" } as never);
  assert.deepEqual(managed, [undefined, "figma", "github"]);
  assert.equal(screen.key("", { name: "escape" } as never), "close");
});

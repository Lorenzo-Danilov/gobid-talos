import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpName, mcpPreview, mcpOutput } from "../src/tui/mcp-transcript.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("MCP names: prefix and dotted names, native tools unchanged", () => {
  assert.equal(mcpName("mcp__dokploy-gobidgroup__api_call"), "dokploy-gobidgroup.api_call");
  assert.equal(mcpName("dokploy-gobidgroup.api_call"), "dokploy-gobidgroup.api_call");
  assert.equal(mcpName("read_file"), undefined);
  assert.equal(mcpName("bash"), undefined);
});

test("MCP preview bounds Unicode and large results and strips terminal controls", () => {
  for (const columns of [20, 40, 80, 120]) {
    const call = { name: "mcp__server__tool", input: { text: "界".repeat(200) } };
    const input = mcpPreview(call, theme, columns, "ok");
    const output = mcpOutput("\x1b[31m" + "界".repeat(100000), false, theme, columns);
    assert.ok(input.length <= 5);
    assert.equal(output.length, 3);
    assert.match(plainText(output.at(-1)!), /Show more/);
    for (const row of [...input, ...output]) assert.ok(terminalWidth(row) < columns);
    assert.doesNotMatch(output.join("\n"), /\x1b\[31m/);
  }
});

test("MCP colors: green success, cyan name and dim payload", () => {
  const colors = { ...theme, green: (s: string) => `<green>${s}</green>`,
    bold: (s: string) => s, dim: (s: string) => `<dim>${s}</dim>`,
    markdownLink: (s: string) => `<cyan>${s}</cyan>` } as TuiTheme;
  const rows = mcpPreview({ name: "server.tool", input: { id: 1, page: "home" } }, colors, 120, "ok");
  assert.match(rows[0]!, /<green>● <\/green>Eseguito/);
  assert.match(rows[1]!, /<cyan>server.tool<\/cyan><dim> · home<\/dim>/);
});

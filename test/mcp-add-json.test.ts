import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { MAX_MCP_JSON_BYTES, readPipedText, runMcpAddCommand } from "../src/tui/mcp-add-command.js";
import { configuredMcpServers } from "../src/mcp/config.js";
import { tr } from "../src/tui/i18n.js";

const hidden = ["fake", "header", "value"].join("-");
function fixture() {
  const env = { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-mcp-add-")) };
  const lines: string[] = [];
  const run = (args: readonly string[], input: string | null) => runMcpAddCommand(args, { env, tr, write: text => { lines.push(text); }, read: async () => input });
  return { env, lines, run };
}

test("mcp add-json saves a remote server without printing its headers or address", async () => {
  const { env, lines, run } = fixture();
  assert.equal(await run(["team"], JSON.stringify({ type: "http", url: "https://mcp.example/private-path", headers: { Authorization: hidden } })), 0);
  assert.equal(configuredMcpServers(env)["team"]?.headers?.["Authorization"], hidden);
  assert.doesNotMatch(lines.join("\n"), new RegExp(hidden + "|private-path|mcp\\.example"));
  assert.match(lines.join("\n"), /team/);
});

test("mcp add-json accepts the mcpServers wrapper and local servers with variables", async () => {
  const { env, lines, run } = fixture();
  assert.equal(await run(["local"], JSON.stringify({ mcpServers: { local: { command: "server", args: ["--stdio"], env: { KEY: "${TEAM_KEY}" } } } })), 0);
  assert.equal(configuredMcpServers(env)["local"]?.command, "server");
  assert.deepEqual(configuredMcpServers(env)["local"]?.args, ["--stdio"]);
  assert.equal(lines.length, 2);
});

test("mcp add-json keeps an existing server unless --replace is given", async () => {
  const { env, lines, run } = fixture();
  await run(["team"], JSON.stringify({ command: "first" }));
  const before = readFileSync(join(env.TALOS_CONFIG_DIR, "mcp.json"), "utf8");
  assert.equal(await run(["team"], JSON.stringify({ command: "second", env: { KEY: hidden } })), 1);
  assert.equal(readFileSync(join(env.TALOS_CONFIG_DIR, "mcp.json"), "utf8"), before);
  assert.equal(await run(["team", "--replace"], JSON.stringify({ command: "second", env: { KEY: hidden } })), 0);
  assert.equal(configuredMcpServers(env)["team"]?.command, "second");
  assert.doesNotMatch(lines.join("\n"), new RegExp(hidden));
});

test("mcp add-json refuses invalid input without echoing it", async () => {
  const { env, lines, run } = fixture();
  for (const [args, input] of [
    [["team"], '{"url": "' + hidden], [["team"], JSON.stringify({ headers: { Authorization: hidden } })], [["team"], ""], [["team"], null],
    [[], "{}"], [["one", "two"], "{}"], [["team", "--force"], "{}"], [["bad name"], "{}"], [["__proto__"], '{"command":"x"}'],
  ] as const) assert.equal(await run(args, input), 2);
  assert.deepEqual(configuredMcpServers(env), {});
  assert.doesNotMatch(lines.join("\n"), new RegExp(hidden));
  writeFileSync(join(env.TALOS_CONFIG_DIR, "mcp.json"), "broken");
  assert.equal(await run(["team"], '{"command":"x"}'), 1);
  assert.equal(readFileSync(join(env.TALOS_CONFIG_DIR, "mcp.json"), "utf8"), "broken");
});

test("piped input is bounded and an interactive terminal is not read", async () => {
  assert.equal(await readPipedText(Readable.from([Buffer.from("{}")])), "{}");
  assert.equal(await readPipedText(Object.assign(Readable.from(["x"]), { isTTY: true })), null);
  await assert.rejects(readPipedText(Readable.from([Buffer.alloc(MAX_MCP_JSON_BYTES + 1)])), RangeError);
});

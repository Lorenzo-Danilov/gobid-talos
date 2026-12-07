import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile, access } from "node:fs/promises";
import { posixComputerTools, type DesktopRunner } from "../src/tools/computer-posix.js";
import { registerComputerUse } from "../src/tools/computer-use.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { normalizeMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext } from "../src/core/types.js";
const context = (extra: Partial<ToolContext> = {}): ToolContext => ({ cwd: process.cwd(), sessionId: "one", signal: new AbortController().signal, confirm: async () => true, ...extra });

for (const platform of ["darwin", "linux"] as const) {
  test(`${platform}: builtin discovery is inert; dedicated consent gates native commands`, async () => {
    const calls: string[] = [];
    const registry = new ToolRegistry();
    registerComputerUse(registry, { DISPLAY: ":1" }, { platform, runDesktop: async file => { calls.push(file); return ""; } });
    assert.ok(registry.get("computer_snapshot"));
    assert.equal(calls.length, 0);
    const denied = normalizeMcpToolResult(await registry.get("computer_processes")!.handler({}, context()));
    assert.equal(denied.isError, true); assert.equal(calls.length, 0);
    const allowed = normalizeMcpToolResult(await registry.get("computer_processes")!.handler({}, context({ ask: async () => "Consenti accesso al desktop" })));
    assert.notEqual(allowed.isError, true); assert.equal(calls.length, 1);
  });

  test(`${platform}: target is per session; remote and aborted calls never invoke backend`, async () => {
    const calls: string[] = [];
    const registry = new ToolRegistry();
    registerComputerUse(registry, { DISPLAY: ":1", TALOS_COMPUTER_USE_CONSENT: "session" }, { platform, runDesktop: async file => { calls.push(file); return ""; } });
    const invoke = async (name: string, args: Record<string, unknown>, ctx = context()) => normalizeMcpToolResult(await registry.get(name)!.handler(args, ctx));
    assert.notEqual((await invoke("computer_attach", { target: "123" })).isError, true);
    const before = calls.length;
    assert.equal((await invoke("computer_type", { text: "test" }, context({ sessionId: "two" }))).isError, true);
    assert.equal(calls.length, before);
    assert.equal((await invoke("computer_processes", {}, context({ executionTarget: { kind: "ssh", host: "example", platform: "linux" } }))).isError, true);
    assert.equal(calls.length, before);
    const controller = new AbortController(); controller.abort();
    assert.equal((await invoke("computer_type", { text: "test" }, context({ signal: controller.signal }))).isError, true);
    assert.equal(calls.length, before);
  });

  test(`${platform}: text stays data, invalid coordinates never focus or click`, async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const run: DesktopRunner = async (file, args) => { calls.push({ file, args }); return ""; };
    const tools = posixComputerTools(platform, { DISPLAY: ":1" }, run);
    const invoke = async (name: string, args: Record<string, unknown>) => normalizeMcpToolResult(await tools.find(t => t.name === name)!.handler(args, context()));
    assert.equal((await invoke("computer_click", { x: 1, y: 2 })).isError, true);
    assert.equal(calls.length, 0);
    await invoke("computer_attach", { target: "123" });
    const text = '-n; $(touch owned) " Unicode à';
    await invoke("computer_type", { text });
    const last = calls.at(-1)!;
    assert.equal(last.args.at(-1), platform === "darwin" ? `t:${text}` : text);
    await invoke("computer_scroll", { direction: "down", amount: 2 });
    assert.deepEqual(calls.at(-1)!.args, platform === "darwin" ? ["kp:page-down", "kp:page-down"] : ["click", "--repeat", "2", "--delay", "50", "5"]);
    const before = calls.length;
    assert.equal((await invoke("computer_scroll", { direction: "down", amount: 99 })).isError, true);
    assert.equal((await invoke("computer_click", { x: Number.NaN, y: 0 })).isError, true);
    assert.equal((await invoke("computer_key", { key: "__proto__" })).isError, true);
    assert.equal(calls.length, before);
  });

  test(`${platform}: screenshot is binary MCP image and temporary file is removed`, async () => {
    let screenshot = "";
    const run: DesktopRunner = async (_, args) => {
      screenshot = args.at(-1)!;
      const png = Buffer.alloc(24); Buffer.from("89504e470d0a1a0a", "hex").copy(png); png.writeUInt32BE(100, 16); png.writeUInt32BE(50, 20);
      await writeFile(screenshot, png); return "";
    };
    const tools = posixComputerTools(platform, { DISPLAY: ":1" }, run);
    const result = normalizeMcpToolResult(await tools.find(t => t.name === "computer_snapshot")!.handler({}, context()));
    assert.notEqual(result.isError, true);
    assert.ok(result.content.some(p => p.type === "image" && p.mimeType === "image/png"));
    await assert.rejects(access(screenshot));
  });
}

test("Wayland and headless Linux fail explicitly before executing commands", async () => {
  for (const env of [{}, { DISPLAY: ":1", WAYLAND_DISPLAY: "wayland-0" }, { DISPLAY: ":1", XDG_SESSION_TYPE: "wayland" }]) {
    let calls = 0;
    const tools = posixComputerTools("linux", env, async () => { calls++; return ""; });
    const result = normalizeMcpToolResult(await tools.find(t => t.name === "computer_processes")!.handler({}, context()));
    assert.equal(result.isError, true); assert.equal(calls, 0);
    const status = normalizeMcpToolResult(await tools.find(t => t.name === "computer_status")!.handler({}, context()));
    assert.match(JSON.stringify(status), /availableSession.*false/);
  }
});

test("missing dependencies and denied OS access produce actionable tool errors", async () => {
  const tools = posixComputerTools("darwin", {}, async () => { throw new Error("osascript: Accessibility denied"); });
  const result = normalizeMcpToolResult(await tools.find(t => t.name === "computer_attach")!.handler({ target: "123" }, context()));
  assert.equal(result.isError, true); assert.match(JSON.stringify(result), /Accessibility denied/);
});

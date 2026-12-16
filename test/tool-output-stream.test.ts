import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { bashTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { createToolExecutor } from "../src/core/tool-executor.js";

const base = (): ToolContext => ({ cwd: mkdtempSync(join(tmpdir(), "talos-stream-")), signal: new AbortController().signal, confirm: async () => true, env: { ...process.env, TALOS_SANDBOX: "off" } });

describe("output dei tool in tempo reale", () => {
  test("bash passa l'output al contesto mentre il comando gira", async () => {
    const chunks: string[] = [];
    await bashTool.handler({ command: "printf 'uno\\n'; sleep 0.3; printf 'due\\n'" }, { ...base(), onToolOutput: (chunk) => chunks.push(chunk) });
    expect(chunks.join("")).toContain("uno");
    expect(chunks.join("")).toContain("due");
    expect(chunks.length).toBeGreaterThanOrEqual(2);
  });

  test("l'esecutore etichetta l'output con la chiamata che lo produce", async () => {
    const tools = new ToolRegistry();
    tools.register(bashTool);
    const seen: { id: string; chunk: string }[] = [];
    const execute = createToolExecutor({ ...base(), tools }, { onOutput: (call, chunk) => seen.push({ id: call.id, chunk }) });
    await execute({ type: "tool_call", id: "call-x", name: "bash", input: { command: "echo ciao" } });
    expect(seen.map((s) => s.id)).toContain("call-x");
    expect(seen.map((s) => s.chunk).join("")).toContain("ciao");
  });

  test("senza hook nessun callback viene aggiunto al contesto", async () => {
    const tools = new ToolRegistry();
    let received: ToolContext | undefined;
    tools.register({ ...bashTool, handler: async (_input, ctx) => { received = ctx; return "ok"; } });
    await createToolExecutor({ ...base(), tools })({ type: "tool_call", id: "c", name: "bash", input: { command: "true" } });
    expect(received?.onToolOutput).toBeUndefined();
  });
});

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearWebFetchCache, outputPageTool, webFetchTool } from "../src/tools/builtin.js";
import { projectToolResult } from "../src/core/tool-artifacts.js";
import { toolCompressOptions } from "../src/core/tool-compress.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { WEB_PAGE_CHARS } from "../src/tools/pagination.js";
import type { ToolCallPart, ToolContext, ToolResultPart } from "../src/core/types.js";

const text = (result: unknown): string => typeof result === "string" ? result : (result as { output: string }).output;
const lines = (chars: number): string => Array.from({ length: Math.ceil(chars / 20) }, (_, n) => `riga ${String(n).padStart(13, "0")}\n`).join("");

async function setup(t: TestContext, body: string) {
  const dir = mkdtempSync(join(tmpdir(), "talos-whole-page-"));
  const server = createServer((_req, res) => { res.setHeader("content-type", "text/plain"); res.end(body); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); clearWebFetchCache(); rmSync(dir, { recursive: true, force: true }); });
  const ctx = (extra: Partial<ToolContext> = {}): ToolContext => ({ cwd: process.cwd(), sessionId: "whole-page", sessionDir: dir,
    signal: new AbortController().signal, confirm: async () => true, ...extra });
  return { dir, ctx, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

async function readAll(first: string, ctx: ToolContext): Promise<string> {
  const id = /output_page id="((?:tr|pg)\d+)" page=2/.exec(first)![1]!, total = Number(/pagina 1\/(\d+)/.exec(first)![1]);
  const pages = [first.slice(first.indexOf("\n") + 1)];
  for (let page = 2; page <= total; page++) pages.push(text(await outputPageTool.handler({ id, page }, ctx)));
  return pages.map(page => page.slice(0, page.lastIndexOf("\n[", page.indexOf("pagina ")))).join("");
}

test("a page that fits arrives whole and without markers", async t => {
  const f = await setup(t, lines(15_000) + "ULTIMA_RIGA");
  const output = text(await webFetchTool.handler({ url: f.url }, f.ctx()));
  assert.match(output, /ULTIMA_RIGA/); assert.doesNotMatch(output, /output_page/);
});

test("a long page is split in pages that rebuild the text without gaps", async t => {
  const body = lines(50_000) + "AGO_NEL_PAGLIAIO", f = await setup(t, body), ctx = f.ctx();
  const output = text(await webFetchTool.handler({ url: f.url }, ctx));
  assert.match(output, /pagina 1\/3/); assert.ok(output.length < WEB_PAGE_CHARS + 600);
  assert.equal(await readAll(output, ctx), body);
  const id = /output_page id="(tr\d+)" query=/.exec(output)![1];
  assert.match(text(await outputPageTool.handler({ id, query: "AGO_NEL_PAGLIAIO" }, ctx)), /"offset":\d+/);
});

test("the first page reaches the model without the generic preview cut", async t => {
  const f = await setup(t, lines(50_000)), ctx = f.ctx();
  const output = text(await webFetchTool.handler({ url: f.url }, ctx));
  const shown = projectToolResult({ type: "tool_result", callId: "w", output, isError: false }, "web_fetch",
    ToolOutputStore.open(f.dir, "whole-page"), 1000, toolCompressOptions({}));
  assert.equal(shown.output, output);
});

test("without a session the pages have the same size and no search hint", async t => {
  const body = lines(50_000), f = await setup(t, body), ctx = f.ctx({ sessionDir: undefined });
  const output = text(await webFetchTool.handler({ url: f.url }, ctx));
  assert.doesNotMatch(output, /query=/); assert.equal(await readAll(output, ctx), body);
});

test("the small model reads up to a hundred thousand characters", async t => {
  const f = await setup(t, lines(90_000) + "RISPOSTA_IN_FONDO");
  const calls: ToolCallPart[] = [];
  const ctx = f.ctx({ invokeTool: async (call: ToolCallPart) => { calls.push(call);
    return { type: "tool_result", callId: call.id, isError: false, output: JSON.stringify({ isAnswered: true, text: "trovata", model: "m" }) } as ToolResultPart; } });
  assert.match(text(await webFetchTool.handler({ url: f.url, prompt: "Cosa c'è in fondo?" }, ctx)), /trovata/);
  assert.match(String(calls[0]!.input["prompt"]), /RISPOSTA_IN_FONDO/);
});

test("a page above two megabytes downloads without extra options", async t => {
  const f = await setup(t, lines(3_000_000));
  const result = await webFetchTool.handler({ url: f.url }, f.ctx());
  assert.notEqual((result as { isError?: boolean }).isError, true); assert.match(text(result), /riga 0000000000000/);
});

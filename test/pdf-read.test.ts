import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { estimateMessagesTokens } from "../src/core/compaction.js";
import { acceptsDocuments, normalizedToolDocuments, projectToolDocuments, type ToolDocument } from "../src/core/tool-documents.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import type { Message, ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { toAnthropicMessages } from "../src/providers/anthropic.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { toResponsesInput } from "../src/providers/openai-oauth.js";
import { parsePages, readPdf, type PdfRunner } from "../src/tools/pdf-read.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { expandFileMentions, pdfMention } from "../src/tui/file-mentions.js";
import { listProjectPaths } from "../src/tui/file-suggestions.js";

const PDF = "%PDF-1.4\n1 0 obj <</Type /Pages /Count 2>> endobj\n2 0 obj <</Type /Page>> endobj\n3 0 obj <</Type/Page>> endobj\n\0";
const env = { TALOS_MODELS_DEV: "0", TALOS_NO_GLOBAL_CONFIG: "1", PATH: "/manca" };

function setup(t: TestContext, model = "anthropic/claude-opus-5-5") {
  const cwd = mkdtempSync(join(tmpdir(), "pdf-read-")), file = join(cwd, "relazione.pdf");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(file, PDF);
  const ctx = { cwd, env, signal: new AbortController().signal, confirm: async () => true, modelContext: { model, system: "", messages: [] } } as unknown as ToolContext;
  const calls: string[][] = [];
  const runner = (text: string | null): PdfRunner => async (command, args) => {
    if (command === "pdfinfo") return { missing: true, ok: false, stdout: "", stderr: "" };
    calls.push([...args]);
    return text === null ? { missing: true, ok: false, stdout: "", stderr: "" } : { missing: false, ok: true, stdout: text, stderr: "" };
  };
  const read = (input: Record<string, unknown>, text: string | null) => readPdf(file, "relazione.pdf", input, ctx, runner(text));
  return { cwd, file, ctx, calls, read };
}
const output = (value: unknown) => typeof value === "string" ? value : (value as ToolHandlerOutput).output ?? "";

test("a model that reads PDFs receives the whole file, the others the text", async t => {
  const h = setup(t), whole = await h.read({}, "mai") as ToolHandlerOutput;
  assert.equal(Buffer.from(whole.documents![0]!.data, "base64").toString(), PDF); assert.equal(whole.documents![0]!.pages, 2);
  assert.match(output(whole), /2 pagine.*allegato per intero/); assert.equal(h.calls.length, 0);
  const other = setup(t, "lmstudio/finto");
  assert.match(output(await other.read({}, "prima\fseconda")), /testo delle pagine 1-2:\n\nprima\n--- fine pagina ---\nseconda/);
  const failed = await other.read({}, null) as ToolHandlerOutput;
  assert.equal(failed.isError, true); assert.match(output(failed), /poppler-utils.*non riceve i PDF/);
});

test("pages reads only the pages asked for", async t => {
  const h = setup(t);
  assert.match(output(await h.read({ pages: "2" }, "due")), /pagine 2-2:\n\ndue/);
  assert.deepEqual(h.calls[0]!.slice(3, 7), ["-f", "2", "-l", "2"]);
  assert.match(output(await h.read({ pages: "3" }, "x")), /la pagina 3 non c'e'/);
  assert.match(output(await h.read({ pages: "1" }, null)), /allegato per intero.*serve pdftotext/);
  assert.match(output(await h.read({ pages: "1" }, "\f")), /non contengono testo/);
  assert.deepEqual(parsePages("1-5"), { first: 1, last: 5 }); assert.equal(parsePages(undefined), undefined);
  for (const wrong of ["0", "5-1", "a", "1-", "-f 2"]) assert.match(String(parsePages(wrong)), /non valido/);
  assert.match(String(parsePages("1-90")), /troppe pagine.*1-20/);
});

test("read_file attaches the PDF through the registry and runs the system reader without a shell", async t => {
  const h = setup(t), tools = new ToolRegistry();
  tools.register(builtinTools.find(tool => tool.name === "read_file")!);
  const call = (input: Record<string, unknown>, ctx: ToolContext) => invokeToolCall({ type: "tool_call", id: "c", name: "read_file", input }, { ...ctx, tools });
  assert.equal((await call({ path: "relazione.pdf" }, h.ctx)).documents?.length, 1);
  if (process.platform === "win32") return;
  const program = join(h.cwd, "pdftotext");
  writeFileSync(program, '#!/bin/sh\nprintf "argomenti %s" "$*"\n'); chmodSync(program, 0o755);
  const result = await call({ path: "relazione.pdf", pages: "1-2" }, { ...h.ctx, env: { ...env, PATH: h.cwd + ":/usr/bin:/bin" } });
  assert.match(result.output, /argomenti -layout -enc UTF-8 -f 1 -l 2 .*relazione\.pdf -/);
  writeFileSync(join(h.cwd, "a.txt"), "x");
  assert.match((await call({ path: "a.txt", pages: "1" }, h.ctx)).output, /solo per i PDF/);
});

const doc = (data = "JVBERi0="): ToolDocument => ({ type: "attachment", kind: "document", mime: "application/pdf", data, filename: "a.pdf", pages: 3 });
const history = (count: number): Message[] => Array.from({ length: count }, (_, index): Message[] => [
  { role: "assistant", content: [{ type: "tool_call", id: "c" + index, name: "read_file", input: {} }] },
  { role: "tool", content: [{ type: "tool_result", callId: "c" + index, output: "PDF " + index, isError: false, documents: [doc()] }] },
]).flat();
const request = (messages: readonly Message[]) => ({ model: "m", system: "", messages, tools: [], maxTokens: 10, signal: new AbortController().signal }) as never;

test("every provider sends the document next to the tool result", async () => {
  const messages = projectToolDocuments(history(1), true);
  const anthropic = toAnthropicMessages(request(messages)) as { role: string; content: Record<string, unknown>[] }[];
  assert.deepEqual(anthropic[1]!.content.map(block => block["type"]), ["tool_result", "document"]);
  const responses = JSON.stringify(toResponsesInput(request(messages)));
  assert.match(responses, /function_call_output.*"input_file","filename":"a.pdf"/); assert.doesNotMatch(responses, /pages/);
  const original = globalThis.fetch; let body = "";
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => { body = String(init.body); return new Response("no", { status: 400 }); }) as unknown as typeof fetch;
  try { await new OpenAICompatProvider("openai", "OpenAI", "http://127.0.0.1:9/v1", "x", ["m"]).complete(request(messages)).catch(() => {}); }
  finally { globalThis.fetch = original; }
  assert.match(body, /"role":"tool".*"type":"file","file":\{"filename":"a.pdf"/);
});

test("old documents and models without PDF get a note instead of the file", () => {
  const kept = projectToolDocuments(history(3), true), text = JSON.stringify(kept);
  assert.equal(text.match(/JVBERi0=/g)?.length, 2); assert.match(JSON.stringify(kept[1]), /non piu' allegato/);
  const none = JSON.stringify(projectToolDocuments(history(1), false));
  assert.doesNotMatch(none, /JVBERi0=/); assert.match(none, /il modello attuale non lo accetta/);
  assert.ok(estimateMessagesTokens(history(1)) > 6_000);
});

test("only known services receive PDFs and only valid ones pass", () => {
  for (const model of ["anthropic/x", "claude-code/x", "chatgpt/x", "openai/x"]) assert.equal(acceptsDocuments(model, env), true, model);
  for (const model of ["lmstudio/x", "openrouter/a/b", "mistral/x", undefined]) assert.equal(acceptsDocuments(model, env), false, String(model));
  assert.equal(normalizedToolDocuments([{ mime: "text/html", data: "aa" }]), undefined); assert.equal(normalizedToolDocuments([{ ...doc(), data: "no no" }]), undefined);
  assert.equal(normalizedToolDocuments([{ ...doc(), filename: "../x" }])![0]!.filename, ".._x");
});

test("PDFs can be mentioned with @, completed and dragged into the message", async t => {
  const h = setup(t);
  writeFileSync(join(h.cwd, "due parole.pdf"), PDF);
  assert.match(expandFileMentions("riassumi @relazione.pdf", h.cwd), /<file path="relazione.pdf" note="PDF: leggilo con read_file/);
  assert.ok((await listProjectPaths(h.cwd)).some(entry => entry.path === "relazione.pdf"));
  assert.equal(pdfMention(h.file, h.cwd), "@relazione.pdf");
  assert.equal(pdfMention(join(h.cwd, "due\\ parole.pdf"), h.cwd), '@"due parole.pdf"');
  assert.equal(pdfMention("'" + h.file + "'", "/"), "@" + h.file.slice(1));
  assert.equal(pdfMention("/manca.pdf", h.cwd), null); assert.equal(pdfMention("ciao", h.cwd), null);
});

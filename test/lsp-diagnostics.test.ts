import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeToolResults } from "../src/hooks/feedback.js";
import { PluginLsp } from "../src/plugins/lsp.js";
import { diagnosticsAfterEdit } from "../src/plugins/lsp-diagnostics.js";
import type { ToolResultPart } from "../src/core/types.js";

const SERVER = `import { connect } from "node:net";
const port = process.argv.find(item => item.startsWith("--socket="))?.slice(9), line = port ? connect(Number(port), "127.0.0.1") : null;
const input = line ?? process.stdin, output = line ?? process.stdout;
let data = Buffer.alloc(0);
const say = message => { const body = JSON.stringify({ jsonrpc: "2.0", ...message }); output.write("Content-Length: " + Buffer.byteLength(body) + "\\r\\n\\r\\n" + body); };
input.on("data", chunk => { data = Buffer.concat([data, chunk]); for (;;) { const at = data.indexOf("\\r\\n\\r\\n"); if (at < 0) return; const size = Number(/(\\d+)/.exec(data.subarray(0, at))[1]); if (data.length < at + 4 + size) return;
  const { id, method, params } = JSON.parse(data.subarray(at + 4, at + 4 + size)); data = data.subarray(at + 4 + size);
  if (method === "initialize") say({ id, result: { capabilities: {} } });
  if (method === "textDocument/didOpen" || method === "textDocument/didChange") { const text = params.textDocument.text ?? params.contentChanges[0].text;
    say({ method: "textDocument/publishDiagnostics", params: { uri: params.textDocument.uri, diagnostics: text.includes("sbagliato") ? [{ severity: 1, message: "nome\\nsconosciuto", range: { start: { line: 2, character: 4 } } }, { severity: 4, message: "consiglio" }] : [] } }); }
} });`;

const part = (output: string): ToolResultPart => ({ type: "tool_result", callId: "c", output });

for (const transport of ["stdio", "socket"]) test(`problems found by the language server follow an edit through ${transport}`, async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-linguaggio-")), lifetime = new AbortController(); t.after(() => { lifetime.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, "src")); writeFileSync(join(root, "server.mjs"), SERVER);
  const config = { command: process.execPath, args: [join(root, "server.mjs")], transport, extensionToLanguage: { ".py": "python" } }, client = new PluginLsp(config, root, process.env); t.after(() => client.close());
  const observe = diagnosticsAfterEdit("demo/py", client, config, root, lifetime.signal);
  const edit = async (path: string, text: string, toolName = "edit_file") => { writeFileSync(join(root, path), text); return (await observe({ toolName, input: { path }, result: part("modificato") }))?.result?.output; };
  assert.match(await edit("src/a.py", "sbagliato") ?? "", /^modificato\n\n\[LINGUAGGIO demo\/py\].*\n3:5 errore: nome sconosciuto$/);
  assert.equal(await edit("src/a.py", "sbagliato ancora"), undefined);
  assert.equal(await edit("src/a.py", "giusto"), undefined);
  assert.match(await edit("src/a.py", "sbagliato") ?? "", /3:5 errore/);
  assert.deepEqual([await edit("src/a.txt", "sbagliato"), await edit("src/a.py", "sbagliato", "read_file")], [undefined, undefined]);
});

test("a missing language server is explained once and never slows down the work", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-linguaggio-")), lifetime = new AbortController(), config = { command: "talos-server-assente", extensionToLanguage: { ".py": "python" } };
  try {
    writeFileSync(join(root, "a.py"), "x");
    const observe = diagnosticsAfterEdit("demo/py", new PluginLsp(config, root, process.env), config, root, lifetime.signal), run = async () => (await observe({ toolName: "write_file", input: { path: "a.py" }, result: part("scritto") }))?.result?.output;
    assert.match(await run() ?? "", /programma non trovato: talos-server-assente/);
    assert.equal(await run(), undefined);
    const slow = diagnosticsAfterEdit("demo/py", { connect: () => new Promise(() => {}), query: async () => null }, config, root, lifetime.signal, 30), start = Date.now();
    assert.equal(await slow({ toolName: "write_file", input: { path: "a.py" }, result: part("scritto") }), undefined);
    assert.ok(Date.now() - start < 2000);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("notes of several hooks on the same result are all kept", () => {
  const original = part("base"), merged = mergeToolResults(original, [{ result: part("base\n\nuno") }, {}, { result: part("base\n\ndue") }]);
  assert.equal(merged.output, "base\n\nuno\n\ndue");
  assert.equal(mergeToolResults(original, [{ result: part("base\n\nuno") }, { result: part("riscritto") }]).output, "riscritto");
  assert.equal(mergeToolResults(original, []), original);
});

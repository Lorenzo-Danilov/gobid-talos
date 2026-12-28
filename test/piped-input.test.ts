import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { readPipedInput, withPipedInput } from "../src/core/piped-input.js";

const CLI = fileURLToPath(new URL("../src/index.ts", import.meta.url));

async function printed(t: TestContext, request: string, piped: string, files: Readonly<Record<string, string>>) {
  const asked: string[] = [], root = mkdtempSync(join(tmpdir(), "talos-pipe-"));
  const model = createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; }).on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "prova" }] })); return; }
      asked.push(JSON.stringify(JSON.parse(body).messages));
      res.setHeader("content-type", "text/event-stream");
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "fatto" }, finish_reason: "stop" }], usage: { prompt_tokens: 20, completion_tokens: 4 } })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  t.after(() => { model.closeAllConnections(); model.close(); rmSync(root, { recursive: true, force: true }); });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const child = spawn(process.execPath, [CLI, "--print", request, "--model", "lmstudio/prova"], { cwd: root, env: { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"),
    LMSTUDIO_HOST: `http://127.0.0.1:${(model.address() as { port: number }).port}`, TALOS_MODELS_DEV: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_COMPLETENESS: "0", TALOS_AUTO_TITLE: "0" } });
  let output = "", problems = "";
  child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { problems += chunk; });
  child.stdin.end(piped);
  const code = await new Promise(resolve => child.once("close", resolve));
  assert.equal(code, 0, problems);
  assert.match(output, /fatto/);
  return asked.join("\n");
}

test("piped text goes with the request and a silent pipe does not hold it", async () => {
  const pipe = new PassThrough(); setTimeout(() => { pipe.write("riga uno\n"); pipe.end("riga due\n"); }, 5);
  const { text } = await readPipedInput(pipe);
  assert.equal(withPipedInput("spiega", text), "spiega\n\n<stdin>\nriga uno\nriga due\n</stdin>");
  assert.equal(withPipedInput("spiega", ""), "spiega");
  assert.deepEqual(await readPipedInput(new PassThrough(), 20), { text: "", problem: "slow" });
});

test("only the files named in the request are attached, never those named in the piped text", async t => {
  const asked = await printed(t, "spiega con @note.txt", "errore in @privato.txt\n", { "note.txt": "contenuto-note", "privato.txt": "contenuto-privato" });
  assert.match(asked, /<stdin>\\nerrore in @privato\.txt\\n<\/stdin>/);
  assert.match(asked, /contenuto-note/);
  assert.doesNotMatch(asked, /contenuto-privato/);
});

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import * as readline from "node:readline";
import { AcpClientError, AcpEditor, editorCapabilities, type AcpClientCall, type AcpEditorCapabilities } from "../src/acp/editor.js";
import { startAcpServer } from "../src/acp/server.js";
import type { AcpOpenRequest } from "../src/acp/session.js";
import type { EditorHost } from "../src/core/editor-host.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { bashTool, editTool, readTool, writeTool } from "../src/tools/builtin.js";
import { backgroundManager } from "../src/core/background.js";
import { newTerminalText } from "../src/tools/editor-process.js";
import { runTurn } from "../src/core/agent.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { Provider, Tool, ToolContext } from "../src/core/types.js";

type Json = Record<string, any>;
type Call = { readonly method: string; readonly params: Json };

const base = join(homedir(), ".cache", "tt");
mkdirSync(base, { recursive: true });
const root = realpathSync(mkdtempSync(join(base, "talos-editor-")));
after(() => rmSync(root, { recursive: true, force: true }));
let folders = 0;
const folder = (): string => { const path = join(root, `w${++folders}`); mkdirSync(path); return path; };
const ALL: AcpEditorCapabilities = { read: true, write: true, terminal: true };

function fakeEditor(options: { capabilities?: AcpEditorCapabilities; fail?: Readonly<Record<string, AcpClientError>>; saves?: boolean } = {}) {
  const calls: Call[] = [], buffers = new Map<string, string>(), shown: string[] = [];
  const terminals = new Map<string, { child: ChildProcess; output: string; exit: Promise<Json> }>();
  const call: AcpClientCall = async (method, params) => {
    calls.push({ method, params: params as Json });
    const failure = options.fail?.[method];
    if (failure) throw failure;
    const request = params as Json, terminal = terminals.get(request.terminalId);
    switch (method) {
      case "fs/read_text_file": return { content: buffers.get(request.path) ?? readFileSync(request.path, "utf8") };
      case "fs/write_text_file":
        buffers.set(request.path, request.content);
        if (options.saves !== false) writeFileSync(request.path, request.content);
        return null;
      case "terminal/create": {
        const child = spawn(request.command, request.args, { cwd: request.cwd, detached: true, env: { ...process.env, ...Object.fromEntries(request.env.map((item: Json) => [item.name, item.value])) } });
        const entry = { child, output: "", exit: new Promise<Json>(resolve => child.once("close", (exitCode, signal) => resolve({ exitCode, signal }))) };
        for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => { entry.output += String(chunk).replace(/\n/g, "\r\n"); });
        const terminalId = `t${terminals.size + 1}`;
        terminals.set(terminalId, entry);
        return { terminalId };
      }
      case "terminal/output": return { output: terminal!.output, truncated: false };
      case "terminal/wait_for_exit": return terminal!.exit;
      case "terminal/kill": try { process.kill(-terminal!.child.pid!, "SIGKILL"); } catch { } return {};
      case "terminal/release": return {};
      default: throw new AcpClientError(-32601, "sconosciuto");
    }
  };
  const editor = new AcpEditor(call, options.capabilities ?? ALL, { sessionId: () => "s1", showTerminal: (callId, id) => { shown.push(`${callId}:${id}`); } });
  return { editor, calls, buffers, shown, methods: () => calls.map(item => item.method) };
}

const context = (cwd: string, editor: EditorHost, extra: Partial<ToolContext> = {}): ToolContext => ({
  cwd, editor, signal: new AbortController().signal, confirm: async () => true,
  env: { ...process.env, HOME: root, TALOS_NO_GLOBAL_CONFIG: "1", TALOS_SANDBOX: "0", TALOS_BASH_CHANGED_FILES: "0" }, ...extra,
});

async function run(tool: Tool, input: Json, ctx: ToolContext): Promise<{ text: string; failed: boolean }> {
  const result = normalizeMcpToolResult(await tool.handler(input, ctx));
  return { text: textFromMcpToolResult(result), failed: result.isError === true };
}

test("la lettura mostra le modifiche non salvate e lo dice", async () => {
  const cwd = folder(), path = join(cwd, "a.txt"), { editor, buffers } = fakeEditor();
  writeFileSync(path, "vecchio\n");
  buffers.set(path, "nuovo non salvato\n");
  const read = await run(readTool, { path: "a.txt" }, context(cwd, editor));
  assert.match(read.text, /nuovo non salvato/);
  assert.match(read.text, /non ancora salvate/);
  assert.equal(readFileSync(path, "utf8"), "vecchio\n");
});

test("modifica, scrittura e accodamento partono dal testo aperto nell'editor", async () => {
  const cwd = folder(), path = join(cwd, "a.txt"), { editor, buffers } = fakeEditor(), ctx = context(cwd, editor);
  writeFileSync(path, "uno\r\ndue\r\n");
  buffers.set(path, "uno\ndue\ntre\n");
  assert.equal((await run(editTool, { path: "a.txt", old_string: "tre", new_string: "quattro" }, ctx)).failed, false);
  assert.equal(buffers.get(path), "uno\r\ndue\r\nquattro\r\n");
  await run(writeTool, { path: "a.txt", content: "cinque\n", append: true }, ctx);
  assert.equal(readFileSync(path, "utf8"), "uno\r\ndue\r\nquattro\r\ncinque\n");
  await run(writeTool, { path: "sub/b.txt", content: "creato\n" }, ctx);
  assert.equal(buffers.get(join(cwd, "sub", "b.txt")), "creato\n");
  assert.deepEqual(editor.takeEdit(join(cwd, "sub", "b.txt")), { after: "creato\n" });
});

test("se il testo cambia nell'editor durante la conferma non viene sovrascritto", async () => {
  const cwd = folder(), path = join(cwd, "a.txt"), { editor, buffers, methods } = fakeEditor();
  writeFileSync(path, "uno\n");
  const ctx = context(cwd, editor, { confirm: async () => { buffers.set(path, "uno dell'utente\n"); return true; } });
  for (const [tool, input] of [[editTool, { path: "a.txt", old_string: "uno", new_string: "due" }], [writeTool, { path: "a.txt", content: "due" }]] as const) {
    buffers.set(path, "uno\n");
    assert.match((await run(tool, input, ctx)).text, /conflitto file/);
  }
  assert.equal(methods().includes("fs/write_text_file"), false);
});

test("senza permesso l'editor non riceve ne' scritture ne' comandi", async () => {
  const cwd = folder(), { editor, methods } = fakeEditor(), ctx = context(cwd, editor, { confirm: async () => false });
  writeFileSync(join(cwd, "a.txt"), "uno\n");
  assert.equal((await run(writeTool, { path: "a.txt", content: "x" }, ctx)).failed, true);
  assert.equal((await run(editTool, { path: "a.txt", old_string: "uno", new_string: "due" }, ctx)).failed, true);
  assert.equal((await run(bashTool, { command: "touch creato" }, ctx)).failed, true);
  assert.deepEqual([...new Set(methods())], ["fs/read_text_file"]);
  assert.equal(existsSync(join(cwd, "creato")), false);
});

test("segreti, file fuori dal progetto, opzione spenta e capacita' mancanti restano sul disco", async () => {
  const cwd = folder(), outside = join(folder(), "fuori.txt");
  writeFileSync(join(cwd, ".env"), "TOKEN=abc\n");
  writeFileSync(join(cwd, "a.txt"), "disco\n");
  writeFileSync(outside, "fuori\n");
  const { editor, methods } = fakeEditor(), ctx = context(cwd, editor);
  await run(readTool, { path: ".env" }, ctx);
  await run(writeTool, { path: ".env", content: "TOKEN=nuovo\n" }, ctx);
  await run(readTool, { path: outside }, ctx);
  assert.match((await run(readTool, { path: "a.txt" }, context(cwd, editor, { env: { ...ctx.env, TALOS_ACP_EDITOR_FILES: "off" } }))).text, /disco/);
  assert.deepEqual(methods(), []);
  const onlyWrite = fakeEditor({ capabilities: { read: false, write: true, terminal: false } });
  await run(editTool, { path: "a.txt", old_string: "disco", new_string: "ancora disco" }, context(cwd, onlyWrite.editor));
  assert.deepEqual(onlyWrite.methods(), []);
  assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "ancora disco\n");
});

test("una lettura fallita usa il disco, una scrittura fallita non tocca il disco", async () => {
  const cwd = folder(), path = join(cwd, "a.txt");
  writeFileSync(path, "disco\n");
  const unreadable = fakeEditor({ fail: { "fs/read_text_file": new AcpClientError(-32603, "no") } });
  assert.match((await run(readTool, { path: "a.txt" }, context(cwd, unreadable.editor))).text, /disco/);
  const refused = fakeEditor({ fail: { "fs/write_text_file": new AcpClientError(-32603, "rifiutato") } });
  const written = await run(writeTool, { path: "a.txt", content: "nuovo\n" }, context(cwd, refused.editor));
  assert.equal(written.failed, true);
  assert.match(written.text, /rifiutato/);
  assert.equal(readFileSync(path, "utf8"), "disco\n");
});

test("se l'editor non salva il file lo segnala", async () => {
  const cwd = folder(), { editor } = fakeEditor({ saves: false });
  writeFileSync(join(cwd, "a.txt"), "disco\n");
  assert.match((await run(writeTool, { path: "a.txt", content: "nuovo\n" }, context(cwd, editor))).text, /sul disco e' diversa/);
});

test("il comando gira nel terminale dell'editor con cartella, esito e rilascio", async () => {
  const cwd = folder(), { editor, calls, methods } = fakeEditor();
  mkdirSync(join(cwd, "sub"));
  const ctx = context(cwd, editor, { sessionId: `editor-${cwd}`, env: { ...context(cwd, editor).env, MIA_OPZIONE: "visibile", MIO_TOKEN: "riservato" } });
  const first = await run(bashTool, { command: "cd sub; echo prima; echo \"$MIA_OPZIONE\"; cat; echo errore >&2; sh -c 'exit 3'" }, ctx);
  assert.match(first.text, /prima\nvisibile/);
  assert.match(first.text, /errore/);
  assert.match(first.text, /uscita 3/);
  assert.equal(first.failed, true);
  assert.match((await run(bashTool, { command: "pwd" }, ctx)).text, /sub/);
  assert.equal(methods().filter(method => method === "terminal/release").length, 2);
  assert.equal(JSON.stringify(calls).includes("riservato"), false);
});

test("con la sandbox attiva o imposta il comando non passa dall'editor", async () => {
  const cwd = folder(), policy = join(root, "regole.json"), { editor, methods } = fakeEditor();
  const env = context(cwd, editor).env!;
  await run(bashTool, { command: "true" }, context(cwd, editor, { env: { ...env, TALOS_SANDBOX: "1" } })).catch(() => {});
  assert.deepEqual(methods(), []);
  writeFileSync(policy, JSON.stringify({ sandbox: { enabled: true } }));
  await run(bashTool, { command: "true" }, context(cwd, editor, { env: { ...env, TALOS_MANAGED_PERMISSIONS: policy } })).catch(() => {});
  await run(bashTool, { command: "true", structured: true }, context(cwd, editor));
  await run(bashTool, { command: "true" }, context(cwd, editor, { env: { ...env, TALOS_ACP_EDITOR_TERMINAL: "0" } }));
  assert.deepEqual(methods(), []);
});

test("metodo assente: comando locale; altro errore: il comando non parte altrove", async () => {
  const cwd = folder();
  const missing = fakeEditor({ fail: { "terminal/create": new AcpClientError(-32601, "assente") } });
  assert.match((await run(bashTool, { command: "echo locale" }, context(cwd, missing.editor))).text, /locale/);
  await run(bashTool, { command: "true" }, context(cwd, missing.editor));
  assert.equal(missing.calls.length, 1);
  const refused = fakeEditor({ fail: { "terminal/create": new AcpClientError(-32603, "vietato") } });
  const result = await run(bashTool, { command: "touch creato" }, context(cwd, refused.editor));
  assert.equal(result.failed, true);
  assert.match(result.text, /vietato/);
  assert.equal(existsSync(join(cwd, "creato")), false);
});

test("l'interruzione ferma e rilascia il terminale", async () => {
  const cwd = folder(), { editor, methods } = fakeEditor(), stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  assert.match((await run(bashTool, { command: "sleep 20" }, context(cwd, editor, { signal: stop.signal }))).text, /interrotto/);
  for (let i = 0; i < 40 && !methods().includes("terminal/release"); i += 1) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(methods().includes("terminal/kill"), true);
  assert.equal(methods().includes("terminal/release"), true);
});

test("un comando lungo passa in background, finisce o si ferma e rilascia il terminale", async () => {
  const cwd = folder(), { editor, methods } = fakeEditor(), count = (method: string): number => methods().filter(item => item === method).length;
  const ctx = context(cwd, editor, { env: { ...context(cwd, editor).env, TALOS_BASH_AUTO_BACKGROUND_MS: "200" } });
  const taskOf = (text: string) => backgroundManager.get(/\[(shell\d+)\]/.exec(text)![1]!)!;
  const done = taskOf((await run(bashTool, { command: "sleep 1; echo fine" }, ctx)).text);
  assert.equal(done.detached, true);
  for (let i = 0; i < 80 && done.status === "running"; i += 1) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(done.status, "done");
  assert.match(backgroundManager.outputEnds(done.id), /^fine\n$/);
  assert.equal(count("terminal/release"), 1);
  const stopped = taskOf((await run(bashTool, { command: "sleep 20" }, ctx)).text);
  assert.equal(await backgroundManager.stop(stopped.id), "stopped");
  assert.equal(stopped.status, "killed");
  assert.equal(count("terminal/release"), 2);
  assert.equal(methods().includes("terminal/kill"), true);
});

test("l'output troncato dall'editor non viene ripetuto", () => {
  assert.equal(newTerminalText("a\nb\n", "a\nb\nc\n"), "c\n");
  assert.equal(newTerminalText("a\nb\n", "b\nc\n").endsWith("c\n"), true);
  const shown = Array.from({ length: 300 }, (_, i) => `riga ${i}\n`).join("");
  assert.equal(newTerminalText(shown, shown.slice(1000) + "ultima\n"), "ultima\n");
});

test("le capacita' valgono solo se dichiarate in modo esplicito", () => {
  assert.deepEqual(editorCapabilities({ clientCapabilities: { fs: { readTextFile: true, writeTextFile: "true" } } }), { read: true, write: false, terminal: false });
  assert.deepEqual(editorCapabilities(undefined), { read: false, write: false, terminal: false });
});

test("durante un turno vero gli strumenti usano l'editor passato al bootstrap", async t => {
  const cwd = folder(), home = folder(), { editor, buffers, shown } = fakeEditor();
  writeFileSync(join(cwd, "a.txt"), "disco\n");
  buffers.set(join(cwd, "a.txt"), "aperto\n");
  const env = { ...process.env, HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, "config"), TALOS_DEFAULT_TRUST: "deny",
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_SANDBOX: "0" };
  const harness = await bootstrap({ cwd, env, editor });
  t.after(() => harness.dispose?.());
  const tools = new ToolRegistry(), seen: string[] = [];
  for (const tool of [readTool, bashTool]) tools.register(tool);
  const steps = [{ name: "read_file", input: { path: "a.txt" } }, { name: "bash", input: { command: "echo dal-terminale" } }];
  const provider: Provider = { id: "test", models: ["test"], complete: async request => {
    const last = request.messages.at(-1)!.content[0]!;
    if (last.type === "tool_result") seen.push(last.output);
    const step = steps[seen.length];
    return step ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: `c${seen.length + 1}`, ...step }] } : { text: "Fatto.", stopReason: "end", toolCalls: [] };
  } };
  await runTurn({ ...harness.deps(async () => true), tools, provider }, "Leggi ed esegui", () => {}, new AbortController().signal);
  assert.match(seen[0]!, /aperto/);
  assert.match(seen[1]!, /dal-terminale/);
  assert.deepEqual(shown, ["c2:t1"]);
});

function connect(initialize: Json) {
  const input = new PassThrough(), sent: Json[] = [], requests: AcpOpenRequest[] = [];
  let emit: (id: string | null, event: Json) => void = () => {}, prompt = "";
  const server = startAcpServer({
    io: { input, write: line => {
      const message = JSON.parse(line) as Json;
      sent.push(message);
      if (message.method === "terminal/create") reply(message.id, { terminalId: "t1" });
      if (message.method === "fs/read_text_file") reply(message.id, { content: "aperto\n" });
      if (message.method === "fs/write_text_file") reply(message.id, null);
    } },
    open: async (request, io) => {
      requests.push(request);
      emit = (id, event) => io.write(JSON.stringify({ id, event }) + "\n");
      readline.createInterface({ input: io.input }).on("line", raw => {
        const message = JSON.parse(raw) as Json;
        if (message.type === "prompt") { prompt = message.id; return; }
        const answer = message.type === "configure" ? { type: "configured", permMode: "normal" } : message.type === "commands" ? { type: "commands", commands: [] } : { type: "model_state", state: { model: "m", models: [] } };
        emit(message.id, answer);
        emit(message.id, { type: "done" });
      });
      return { sessionId: "s1", close: () => {} };
    },
  });
  const reply = (id: number, result: unknown): void => { input.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); };
  const until = async <T>(find: () => T | undefined): Promise<T> => {
    for (let i = 0; i < 200; i += 1) { const found = find(); if (found) return found; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw new Error("attesa scaduta");
  };
  const ask = async (id: string, method: string, params: Json): Promise<Json> => {
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return until(() => sent.find(message => message.id === id && !message.method));
  };
  return { server, sent, requests, until, ask, input, emit: (event: Json) => emit(prompt, event), prompting: () => until(() => prompt || undefined),
    start: async (cwd: string) => { await ask("i", "initialize", initialize); await ask("n", "session/new", { cwd, mcpServers: [] }); } };
}

test("il server collega terminale e differenze alla scheda dello strumento", async () => {
  const cwd = folder(), path = join(cwd, "a.txt"), signal = new AbortController().signal;
  writeFileSync(path, "disco\n");
  const link = connect({ protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true } });
  await link.start(cwd);
  const editor = link.requests[0]!.editor!;
  link.input.write(JSON.stringify({ jsonrpc: "2.0", id: "p", method: "session/prompt", params: { sessionId: "s1", prompt: [{ type: "text", text: "vai" }] } }) + "\n");
  await link.prompting();
  link.emit({ type: "tool_call", call: { id: "c1", name: "bash", input: { command: "ls" } } });
  await editor.startCommand({ command: "/bin/sh", args: ["-c", "ls"], env: {}, cwd, callId: "c1" }, signal);
  link.emit({ type: "tool_output", callId: "c1", chunk: "doppione" });
  link.emit({ type: "tool_result", result: { callId: "c1", output: "doppione", isError: false } });
  link.emit({ type: "tool_call", call: { id: "c2", name: "edit_file", input: { path, old_string: "aperto", new_string: "cambiato" } } });
  await editor.readTextFile(path, signal);
  await editor.writeTextFile(path, "cambiato\n", signal);
  link.emit({ type: "tool_result", result: { callId: "c2", output: "modificato", isError: false } });
  const last = (id: string): Promise<Json> => link.until(() => link.sent.map(message => message.params?.update).find(update => update?.toolCallId === id && update.status === "completed"));
  assert.deepEqual((await last("c1")).content, [{ type: "terminal", terminalId: "t1" }]);
  assert.equal(JSON.stringify(link.sent).includes("doppione"), false);
  const [diff] = (await last("c2")).content;
  assert.equal(diff.oldText, "aperto\n");
  assert.equal(diff.newText, "cambiato\n");
  link.server.close();
  await assert.rejects(editor.readTextFile(path, signal), /connessione chiusa/);
});

test("senza capacita' o con ACP v2 la sessione non riceve l'editor", async () => {
  for (const initialize of [{ protocolVersion: 1 }, { protocolVersion: 2, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true }, capabilities: {}, info: { name: "x", version: "1" } }]) {
    const link = connect(initialize);
    await link.start(folder());
    assert.equal(link.requests[0]!.editor, undefined);
    link.server.close();
  }
});

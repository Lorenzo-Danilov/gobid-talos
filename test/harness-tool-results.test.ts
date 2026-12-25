import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { backgroundManager } from "../src/core/background.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { createToolExecutor, type ToolExecutionHooks } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { editDiff } from "../src/tools/edit-diff.js";
import { canonicalToolCall } from "../src/tools/input-aliases.js";
import { collapseProgress } from "../src/tools/progress-lines.js";

let calls = 0;
const stopping: NodeJS.ProcessEnv = { TALOS_BASH_AUTO_BACKGROUND_MS: "0" };
function workspace(hooks: ToolExecutionHooks = {}, extra: NodeJS.ProcessEnv = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-harness-"));
  const env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_SANDBOX: "0", ...extra };
  const tools = createToolRegistry(env);
  const ctx = { cwd, env, sessionId: "harness-" + cwd, signal: new AbortController().signal, tools, confirm: async () => true } as unknown as ToolContext;
  const execute = createToolExecutor(ctx, hooks);
  const run = (name: string, input: Record<string, unknown>) => execute({ type: "tool_call", id: "h" + ++calls, name, input });
  return { cwd, tools, run };
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return !/^State:\s*Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8")); } catch { return false; } };
const pidIn = (cwd: string, name: string): number => Number(readFileSync(join(cwd, name), "utf8"));
const linux = { skip: process.platform !== "linux" };

test("a command stopped at its time returns what it had already printed", { skip: process.platform === "win32" }, async () => {
  const result = await workspace({}, stopping).run("bash", { command: "echo prima; echo errore-utile >&2; sleep 30", timeout_seconds: 1 });
  assert.equal(result.isError, true);
  assert.match(result.output, /^errore: comando interrotto dopo 1s \(timeout\)\./);
  assert.match(result.output, /prima/); assert.match(result.output, /errore-utile/);
  assert.doesNotMatch(result.output, /Restano attivi/);
});

test("a timeout stops the main command and spares what it started in background", linux, async t => {
  const { cwd, run } = workspace({}, stopping);
  const result = await run("bash", { timeout_seconds: 1,
    command: "sleep 71 & echo $! > server; (sleep 72 & echo $! > nested; sleep 73); sh -c 'echo $$ > main; exec sleep 74' | cat; echo mai" });
  const server = pidIn(cwd, "server"), nested = pidIn(cwd, "nested");
  t.after(() => { for (const pid of [server, nested]) try { process.kill(pid, "SIGKILL"); } catch { } });
  assert.match(result.output, new RegExp(`sleep \\(PID ${server}\\)`));
  await delay(700);
  assert.equal(alive(server), true); assert.equal(alive(nested), true);
  assert.doesNotMatch(result.output, /mai/);
});

test("a timeout stops every member of the main pipeline and its children", linux, async t => {
  const { cwd, run } = workspace({}, stopping);
  await run("bash", { timeout_seconds: 1,
    command: "sleep 81 & echo $! > server; node -e 'const c=require(\"node:child_process\").spawn(\"sleep\",[\"82\"]);require(\"node:fs\").writeFileSync(\"child\",String(c.pid));require(\"node:fs\").writeFileSync(\"main\",String(process.pid));setInterval(()=>{},1000)' | cat" });
  const server = pidIn(cwd, "server");
  t.after(() => { try { process.kill(server, "SIGKILL"); } catch { } });
  await delay(900);
  assert.equal(alive(server), true); assert.equal(alive(pidIn(cwd, "main")), false); assert.equal(alive(pidIn(cwd, "child")), false);
});

test("a timeout stops the background jobs the command was waiting for", linux, async () => {
  const { cwd, run } = workspace({}, stopping);
  const result = await run("bash", { command: "sleep 61 & echo $! > a; sleep 62 & echo $! > b; wait", timeout_seconds: 1 });
  await delay(700);
  assert.equal(alive(pidIn(cwd, "a")), false); assert.equal(alive(pidIn(cwd, "b")), false);
  assert.doesNotMatch(result.output, /Restano attivi/);
});

test("the limit after the automatic move to background also spares background processes, a manual stop does not", linux, async t => {
  const previous = process.env["TALOS_BASH_AUTO_BACKGROUND_MS"];
  t.after(() => { if (previous === undefined) delete process.env["TALOS_BASH_AUTO_BACKGROUND_MS"]; else process.env["TALOS_BASH_AUTO_BACKGROUND_MS"] = previous; });
  process.env["TALOS_BASH_AUTO_BACKGROUND_MS"] = "200";
  const { cwd, run } = workspace();
  const id = async (seconds: number, name: string) => /\[(shell\d+)\]/.exec((await run("bash", { command: `sleep 91 & echo $! > ${name}; echo avviato; sleep 92`, background_timeout_seconds: seconds })).output)![1]!;
  const limited = await id(1, "spared");
  const read = await run("bash_output", { id: limited });
  const spared = pidIn(cwd, "spared");
  t.after(() => { try { process.kill(spared, "SIGKILL"); } catch { } });
  assert.match(read.output, /avviato/); assert.match(read.output, new RegExp("PID " + spared));
  assert.equal(alive(spared), true);
  const stopped = await id(60, "stopped");
  await backgroundManager.stop(stopped); await delay(700);
  assert.equal(alive(pidIn(cwd, "stopped")), false);
});

test("an edit answers with a short diff", async () => {
  const { cwd, run } = workspace();
  writeFileSync(join(cwd, "a.txt"), "uno\ndue\ntre\nquattro\ncinque\nsei\nsette\n");
  const result = await run("edit_file", { path: "a.txt", edits: [{ old_string: "sei", new_string: "SEI" }, { old_string: "uno", new_string: "zero\nuno" }] });
  assert.equal(result.output, "modificato: a.txt (2 modifiche)\n@@ -4,4 +5,4 @@\n quattro\n cinque\n-sei\n+SEI\n sette\n@@ -1,2 +1,3 @@\n+zero\n uno\n due");
  const long = editDiff([{ before: "", after: "riga\n".repeat(500) }]);
  assert.ok(long.split("\n").length < 65); assert.match(long, /righe di diff non mostrate/);
});

test("an edit to a secrets file never shows its values", async () => {
  const { cwd, run } = workspace(), value = ["valore", "da", "nascondere", "123"].join("-");
  writeFileSync(join(cwd, ".env"), `PORT=1\nAPI_KEY=${value}\n`);
  const result = await run("edit_file", { path: ".env", old_string: "PORT=1", new_string: "PORT=2" });
  assert.match(result.output, /^modificato: \.env/);
  assert.doesNotMatch(result.output, new RegExp(value)); assert.doesNotMatch(result.output, /@@/);
});

test("names used by other agents reach tools, hooks and permissions with the official name", async () => {
  const seen: Record<string, unknown>[] = [];
  const { cwd, run } = workspace({ before: async call => { seen.push(call.input); return undefined; } });
  writeFileSync(join(cwd, "a.txt"), "uno\n");
  assert.match((await run("bash", { cmd: "echo ok", timeout: 5000 })).output, /ok/);
  assert.match((await run("read_file", { file_path: "a.txt" })).output, /uno/);
  assert.match((await run("edit_file", { file_path: "a.txt", old_string: "uno", new_string: "UNO" })).output, /^modificato: a\.txt/);
  assert.deepEqual(seen, [{ command: "echo ok", timeout_seconds: 5 }, { path: "a.txt" }, { path: "a.txt", old_string: "uno", new_string: "UNO" }]);
});

test("alternative names never replace an official value and reach wrapped calls", () => {
  const tools = workspace().tools, schema = (name: string) => tools.get(name)?.inputSchema;
  const call = (name: string, input: Record<string, unknown>) => canonicalToolCall({ type: "tool_call", id: "x", name, input }, schema).input;
  assert.deepEqual(call("bash", { command: "ls", cmd: "rm" }), { command: "ls", cmd: "rm" });
  assert.deepEqual(call("bash", { cmd: "ls", timeout: 120 }), { command: "ls", timeout_seconds: 120 });
  assert.deepEqual(call("execute", { mode: "call", tool: "read_file", args: { file_path: "a" } }), { mode: "call", tool: "read_file", args: { path: "a" } });
  assert.deepEqual(call("mcp__altro__leggi", { file_path: "a" }), { file_path: "a" });
});

test("missing fields are answered with the expected ones", async () => {
  const { run } = workspace();
  assert.match((await run("read_file", { nome: "x" })).output, /campo 'path' mancante.*Chiavi ricevute: nome\. Campi attesi: path \(obbligatorio\).*offset/);
  assert.match((await run("edit_file", { path: "a", old: "x" })).output, /Chiavi ricevute: path, old\. Campi attesi: .*old_string, new_string/);
});

test("a progress bar keeps only its latest state", { skip: process.platform === "win32" }, async () => {
  const { run } = workspace();
  const result = await run("bash", { command: "echo inizio; for i in $(seq 1 200); do printf '\\rscarico %d%%' $i; done; echo; echo fine" });
  assert.equal(result.output.trim(), "inizio\nscarico 200%\nfine");
  assert.equal(collapseProgress("⠋ Installo\r⠙ Installo\r⠹ Installo\r\nok"), "⠹ Installo\r\nok");
  assert.equal(collapseProgress("riga 1\rriga 2\raltra"), "riga 1\rriga 2\raltra");
  assert.equal(collapseProgress("a\r\nb\r\n"), "a\r\nb\r\n");
});

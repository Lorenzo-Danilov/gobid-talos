import { existsSync, readFileSync, readdirSync, statSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { Script } from "node:vm";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { talosConfigDir, homeDirFromEnv } from "./env-paths.js";
import { sandboxProcess } from "./sandbox.js";
import type { ToolContext } from "./types.js";
import { activePlugins } from "../plugins/store.js";

export interface SavedWorkflow { readonly name: string; readonly description: string; readonly file: string; readonly body: string; readonly phases: readonly string[] }
export function parseWorkflow(source: string, file: string): SavedWorkflow {
  const head = /^\s*(?:(?:\/\/[^\n]*\n)|(?:\/\*[\s\S]*?\*\/\s*))*export\s+const\s+meta\s*=\s*/.exec(source);
  if (!head || source[head[0].length] !== "{") throw new Error("Workflow: export const meta deve essere il primo oggetto letterale");
  let end = head[0].length, depth = 0, quote = "", escaped = false;
  for (; end < source.length; end++) {
    const char = source[end]!;
    if (quote) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === quote) quote = ""; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === "{") depth++; else if (char === "}" && --depth === 0) { end++; break; }
  }
  const raw = source.slice(head[0].length, end);
  const tokens = raw.match(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[A-Za-z_$][\w$]*|[-+]?\d+(?:\.\d+)?|[{}\[\],:]|\S/g) ?? [];
  let index = 0;
  const value = (): unknown => {
    const token = tokens[index++];
    if (token === "{") { const result: Record<string, unknown> = Object.create(null); while (tokens[index] !== "}") { const key = tokens[index++]; if (!key || !/^(?:[A-Za-z_$][\w$]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")$/.test(key) || tokens[index++] !== ":") throw new Error("Meta non letterale"); const name = key.startsWith("'") || key.startsWith('"') ? decode(key) : key; if (Object.hasOwn(result, name)) throw new Error("Chiave meta duplicata"); result[name] = value(); if (tokens[index] !== ",") break; index++; } if (tokens[index++] !== "}") throw new Error("Meta non letterale"); return result; }
    if (token === "[") { const result: unknown[] = []; while (tokens[index] !== "]") { result.push(value()); if (tokens[index] !== ",") break; index++; } if (tokens[index++] !== "]") throw new Error("Meta non letterale"); return result; }
    if (token && /^(?:'|")/.test(token)) return decode(token);
    if (token === "true" || token === "false" || token === "null") return JSON.parse(token);
    if (token && /^[-+]?\d+(?:\.\d+)?$/.test(token)) return Number(token);
    throw new Error("Meta accetta solo valori letterali");
  };
  const decode = (text: string): string => text[0] === '"' ? JSON.parse(text) : text.slice(1, -1).replace(/\\(['\\])/g, "$1");
  const meta = value() as Record<string, unknown>;
  if (index !== tokens.length || typeof meta["name"] !== "string" || !/^[a-zA-Z0-9:_-]{1,100}$/.test(meta["name"]) || typeof meta["description"] !== "string") throw new Error("Nome o descrizione workflow non validi");
  const body = source.slice(end).replace(/^\s*;/, ""); new Script(`(async () => {${body}\n})()`);
  return { name: meta["name"], description: meta["description"], file, body, phases: Array.isArray(meta["phases"]) ? meta["phases"].map(String) : [] };
}
export function discoverWorkflows(cwd: string, env: NodeJS.ProcessEnv, trusted = false): { workflows: SavedWorkflow[]; errors: string[] } {
  const roots = [...(trusted ? [join(cwd, ".talos/workflows"), join(cwd, ".claude/workflows")] : []), ...(env["TALOS_NO_GLOBAL_CONFIG"] !== "1" ? [join(talosConfigDir(env), "workflows"), join(homeDirFromEnv(env), ".claude/workflows")] : [])];
  const files: { file: string; plugin?: string }[] = [];
  for (const root of roots) if (existsSync(root)) for (const entry of readdirSync(root).filter(name => /\.m?js$/.test(name)).slice(0, 200)) files.push({ file: join(root, entry) });
  for (const { plugin } of activePlugins(env)) for (const file of plugin.workflows ?? []) files.push({ file, plugin: plugin.name });
  const workflows: SavedWorkflow[] = [], errors: string[] = [];
  for (const { file, plugin } of files) {
    try {
      if (statSync(file).size > 256000) throw new Error("Script troppo grande");
      const workflow = parseWorkflow(readFileSync(file, "utf8"), file), name = plugin ? `${plugin}:${workflow.name}` : workflow.name;
      if (!workflows.some(item => item.name === name)) workflows.push({ ...workflow, name });
    } catch (error) { errors.push(`${file}: ${String(error)}`); }
  }
  return { workflows, errors };
}
interface CachedCall { key: string; result?: unknown; state: "running" | "completed" | "failed" | "stopped"; label?: string }
export interface WorkflowRun { id: string; sessionId: string; name: string; file: string; args: string; state: "running" | "completed" | "failed" | "paused"; calls: CachedCall[]; phase: string; logs: string[]; result?: unknown; error?: string }
export class WorkflowStore {
  constructor(private readonly env: NodeJS.ProcessEnv) {}
  private file(id: string): string { if (!/^[\w-]{1,100}$/.test(id)) throw new Error("ID workflow non valido"); return join(talosConfigDir(this.env), "workflow-runs", id + ".json"); }
  read(id: string, sessionId: string): WorkflowRun { const run = readConfigObject(this.file(id)) as unknown as WorkflowRun; if (run.sessionId !== sessionId) throw new Error("Workflow appartenente a un’altra sessione"); return run; }
  save(run: WorkflowRun): void { updateConfigObject(this.file(run.id), () => ({ ...run })); }
  list(sessionId: string): WorkflowRun[] { const root = join(talosConfigDir(this.env), "workflow-runs"); return existsSync(root) ? readdirSync(root).filter(file => file.endsWith(".json")).slice(-200).flatMap(file => { try { return [this.read(file.slice(0, -5), sessionId)]; } catch { return []; } }) : []; }
}
let runtime: { executable: string; flag: string } | undefined;
function nodeRuntime(): { executable: string; flag: string } {
  if (runtime) return runtime;
  const executable = ["/usr/local/bin/node", "/usr/bin/node", "/bin/node", ...(!process.versions["bun"] ? [process.execPath] : [])].find(path => existsSync(path) && statSync(path).isFile());
  if (!executable) throw new Error("Workflow: runtime Node >=20 richiesto anche quando Talos viene eseguito con Bun");
  const version = execFileSync(executable, ["--version"], { encoding: "utf8", timeout: 2000, env: { ...process.env, NODE_OPTIONS: "" } });
  const major = Number(/^v(\d+)/.exec(version)?.[1]); if (major < 20 || !Number.isFinite(major)) throw new Error("Workflow richiede Node >=20");
  return runtime = { executable, flag: major >= 23 ? "--permission" : "--experimental-permission" };
}
export async function runWorkflow(workflow: SavedWorkflow, args: string, ctx: ToolContext, executeAgent: (prompt: string, options: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>, options: { resumeId?: string; runId?: string; concurrency?: number; timeoutMs?: number; agents?: Map<number, AbortController> } = {}): Promise<WorkflowRun> {
  if (!ctx.sessionId) throw new Error("Workflow senza sessione");
  const store = new WorkflowStore(ctx.env ?? process.env), previous = options.resumeId ? store.read(options.resumeId, ctx.sessionId) : undefined;
  const run: WorkflowRun = { id: previous?.id ?? options.runId ?? randomUUID(), sessionId: ctx.sessionId, name: workflow.name, file: workflow.file, args, state: "running", calls: [], phase: "", logs: [] };
  const concurrency = options.concurrency ?? 16;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 256) throw new Error("Concorrenza workflow: 1–256");
  const controller = new AbortController(), signal = AbortSignal.any([ctx.signal, controller.signal]);
  const node = nodeRuntime();
  const embedded = nativeRuntime()?.resources["workflow-runner"], directory = embedded ? mkdtempSync(join(tmpdir(), "talos-workflow-runtime-")) : undefined;
  const runner = directory ? join(directory, "runner.cjs") : fileURLToPath(new URL("./workflow-runner.cjs", import.meta.url));
  if (embedded) writeFileSync(runner, embedded, { mode: 0o600 });
  let wrapper: ReturnType<typeof sandboxProcess>;
  try { wrapper = sandboxProcess(node.executable, [node.flag, `--allow-fs-read=${runner}`, runner], ctx, { force: true, readOnlyPaths: [runner] }); }
  catch (error) { if (directory) rmSync(directory, { recursive: true, force: true }); throw error; }
  const child = spawn(wrapper.command, wrapper.args, { cwd: ctx.cwd, env: wrapper.env, stdio: ["pipe", "pipe", "pipe"] });
  store.save(run);
  let active = 0, order = 0, reuse = !!previous && previous.args === args, settled = false, stderr = "", bytes = 0;
  const queue: Array<() => void> = [];
  const acquire = (own: AbortSignal) => new Promise<void>((done, reject) => {
    if (own.aborted) { reject(own.reason); return; }
    const leave = () => { const at = queue.indexOf(start); if (at >= 0) queue.splice(at, 1); reject(own.reason); };
    const start = () => { own.removeEventListener("abort", leave); active++; done(); };
    if (active < concurrency) start(); else { queue.push(start); own.addEventListener("abort", leave, { once: true }); }
  });
  const release = () => { active--; queue.shift()?.(); };
  return await new Promise<WorkflowRun>((done, reject) => {
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
      controller.abort(); child.kill("SIGKILL"); wrapper.cleanup();
      if (directory) rmSync(directory, { recursive: true, force: true });
      run.state = error ? ctx.signal.aborted ? "paused" : "failed" : "completed";
      if (error) run.error = error.message; else run.result = result;
      store.save(run); error ? reject(Object.assign(error, { runId: run.id })) : done(run);
    };
    const abort = () => finish(new Error("Workflow interrotto"));
    const timer = setTimeout(() => finish(new Error("Timeout workflow")), options.timeoutMs ?? 3600000);
    signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort();
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-4000); });
    child.on("error", finish); child.on("exit", code => { if (!settled) finish(new Error(`Runtime workflow terminato (${code}): ${stderr}`)); });
    const lines = createInterface({ input: child.stdout });
    child.stdout.on("data", chunk => { bytes += chunk.length; if (bytes > 16 * 1024 * 1024) finish(new Error("Output workflow oltre limite")); });
    const reply = (id: number, result: unknown, error?: string) => { if (!settled && !child.stdin.destroyed) child.stdin.write(JSON.stringify({ id, result, error }) + "\n"); };
    lines.on("line", line => { void (async () => {
      const message = JSON.parse(line) as { id: number; type: string; data: Record<string, unknown>; result?: unknown; error?: string };
      if (message.type === "done") { finish(undefined, message.result); return; }
      if (message.type === "failed") { finish(new Error(message.error)); return; }
      if (message.type === "phase" || message.type === "log") {
        const text = String(message.data[message.type === "phase" ? "title" : "message"] ?? "").slice(0, 4000);
        if (message.type === "phase") run.phase = text; else { run.logs.push(text); run.logs = run.logs.slice(-100); }
        store.save(run); reply(message.id, null); return;
      }
      if (message.type !== "agent") throw new Error("Operazione workflow sconosciuta");
      const index = order++; if (index >= 1000) throw new Error("Limite di 1000 agenti per workflow");
      const prompt = String(message.data["prompt"] ?? ""), settings = message.data["options"] as Record<string, unknown> ?? {};
      if (!prompt || prompt.length > 128000 || !settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("Chiamata agent non valida");
      const key = createHash("sha256").update(JSON.stringify({ prompt, settings })).digest("hex"), cached = previous?.calls[index];
      if (reuse && cached?.key === key && cached.state === "completed") { run.calls[index] = cached; store.save(run); reply(message.id, cached.result); return; }
      const label = String(settings["label"] ?? prompt).trim().split("\n")[0]!.slice(0, 100);
      reuse = false; run.calls[index] = { key, state: "running", label }; store.save(run);
      const own = new AbortController(), agentSignal = AbortSignal.any([signal, own.signal]);
      let held = false;
      options.agents?.set(index, own);
      try {
        await acquire(agentSignal); held = true;
        agentSignal.throwIfAborted(); const result = await executeAgent(prompt, settings, agentSignal); if (settled) return;
        agentSignal.throwIfAborted(); run.calls[index] = { key, result, state: "completed", label }; store.save(run); reply(message.id, result);
      } catch (error) {
        if (!settled) { const stopped = own.signal.aborted; run.calls[index] = { key, state: stopped ? "stopped" : "failed", label }; store.save(run); reply(message.id, null, stopped ? undefined : String(error)); }
      } finally { options.agents?.delete(index); if (held) release(); }
    })().catch(error => finish(error instanceof Error ? error : new Error(String(error)))); });
    child.stdin.write(JSON.stringify({ type: "start", body: workflow.body, args }) + "\n");
  });
}

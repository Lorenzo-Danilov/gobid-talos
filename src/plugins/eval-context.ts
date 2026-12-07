import { spawn } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, basename } from "node:path";
import type { Message, ContentPart } from "../core/types.js";
import { sandboxProcess } from "../core/sandbox.js";
import { terminateChildProcess } from "../core/background.js";
import { evalPath, type EvalCase } from "./evals.js";

export interface EvalContext { readonly scaffold_script?: string; readonly history_file?: string; readonly add_dirs?: readonly string[] }
export function normalizeEvalContext(raw: unknown): EvalContext {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("context eval non valido");
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some(key => !["scaffold_script", "history_file", "add_dirs"].includes(key))) throw new Error("Campo context eval non supportato");
  for (const key of ["scaffold_script", "history_file"]) if (value[key] !== undefined && (typeof value[key] !== "string" || !value[key] || value[key].includes("\0"))) throw new Error("Percorso context eval non valido");
  if (value["add_dirs"] !== undefined && (!Array.isArray(value["add_dirs"]) || value["add_dirs"].length > 20 || value["add_dirs"].some(path => typeof path !== "string" || !path || path.includes("\0")))) throw new Error("add_dirs eval non valido");
  return value as EvalContext;
}
export function evalHistory(file: string): Message[] {
  if (lstatSync(file).size > 256000) throw new Error("Cronologia eval oltre 256 KiB");
  const messages: Message[] = [], pending = new Set<string>();
  const aliases: Record<string, string> = { Read: "read_file", Write: "write_file", Edit: "edit_file", Bash: "bash", Glob: "glob", Grep: "grep", Skill: "skill_invoke" };
  for (const line of readFileSync(file, "utf8").split(/\r?\n/).filter(line => line.trim())) {
    const row = JSON.parse(line) as Record<string, unknown>, message = (row["message"] ?? row) as Record<string, unknown>;
    if (!["user", "assistant", "tool"].includes(String(message["role"]))) { if (row["type"] && !row["message"]) continue; throw new Error("Ruolo cronologia eval non valido"); }
    const content: ContentPart[] = [];
    const parts = typeof message["content"] === "string" ? [{ type: "text", text: message["content"] }] : message["content"];
    if (!Array.isArray(parts)) throw new Error("Contenuto cronologia eval non valido");
    for (const part of parts) {
      if (!part || typeof part !== "object") throw new Error("Parte cronologia eval non valida");
      if (part.type === "text" && typeof part.text === "string") content.push({ type: "text", text: part.text });
      else if (["thinking", "redacted_thinking"].includes(part.type)) continue;
      else if (["tool_use", "tool_call"].includes(part.type) && message["role"] === "assistant" && typeof part.id === "string" && typeof part.name === "string" && part.input && typeof part.input === "object" && !Array.isArray(part.input) && !pending.has(part.id)) {
        pending.add(part.id); content.push({ type: "tool_call", id: part.id, name: aliases[part.name] ?? part.name, input: part.input });
      } else if (part.type === "tool_result") {
        const id = part.tool_use_id ?? part.callId;
        if (typeof id !== "string" || !pending.delete(id)) throw new Error("Risultato tool cronologia senza chiamata");
        const output = part.output ?? part.content;
        const text = typeof output === "string" ? output : Array.isArray(output) && output.every(item => item.type === "text" && typeof item.text === "string") ? output.map(item => item.text).join("\n") : undefined;
        if (text === undefined) throw new Error("Risultato cronologia eval non testuale");
        content.push({ type: "tool_result", callId: id, output: text, isError: part.is_error === true || part.isError === true });
      } else throw new Error("Parte cronologia eval non supportata");
    }
    if (content.length) messages.push({ role: message["role"] as Message["role"], content });
    if (messages.length > 1000) throw new Error("Cronologia eval oltre 1000 messaggi");
  }
  if (pending.size) throw new Error("Cronologia eval con tool senza risultato");
  return messages;
}
export async function prepareEvalContext(test: EvalCase, root: string, workspace: string, signal: AbortSignal, scaffold: boolean): Promise<{ roots: string[]; history: Message[] }> {
  const context = test.context ?? {}, roots: string[] = [], history = context.history_file ? evalHistory(evalPath(test.directory, context.history_file)) : [];
  let files = 0, bytes = 0;
  const copy = (source: string, target: string) => {
    const stat = lstatSync(source); if (stat.isSymbolicLink()) throw new Error("Symlink nelle fixture eval non supportato");
    if (++files > 1000 || (bytes += stat.size) > 32 * 1024 * 1024) throw new Error("Fixture eval oltre il limite");
    if (stat.isDirectory()) { mkdirSync(target, { recursive: true }); for (const name of readdirSync(source)) copy(join(source, name), join(target, name)); }
    else if (stat.isFile()) copyFileSync(source, target); else throw new Error("Tipo fixture eval non supportato");
  };
  for (const [index, path] of (context.add_dirs ?? []).entries()) {
    const source = evalPath(test.directory, path); if (!lstatSync(source).isDirectory()) throw new Error("add_dirs richiede directory");
    const target = join(root, "fixtures", String(index) + "-" + basename(source)); copy(source, target); roots.push(target);
  }
  if (context.scaffold_script && scaffold) {
    const script = evalPath(test.directory, context.scaffold_script); if (!lstatSync(script).isFile()) throw new Error("Scaffold script non valido");
    const env = { PATH: process.env["PATH"], HOME: root, TMPDIR: join(root, "tmp"), TERM: "dumb", TALOS_NO_GLOBAL_CONFIG: "1" }; mkdirSync(env.TMPDIR, { recursive: true });
    const processSpec = sandboxProcess("/bin/bash", [script], { cwd: workspace, env, fsRoots: [], isolatedEnvironment: true }, { force: true, readOnlyPaths: [test.directory] });
    try {
      await new Promise<void>((resolve, reject) => {
        signal.throwIfAborted();
        const child = spawn(processSpec.command, processSpec.args, { cwd: workspace, env: processSpec.env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
        let output = "", settled = false;
        const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener("abort", abort); error ? reject(error) : resolve(); };
        const abort = () => { terminateChildProcess(child, process.platform !== "win32"); finish(new Error("scaffold failed: interrotto")); };
        const timer = setTimeout(() => { terminateChildProcess(child, process.platform !== "win32"); finish(new Error("scaffold failed: timeout")); }, 120000);
        child.stdout.on("data", chunk => { output = (output + chunk).slice(-16000); }); child.stderr.on("data", chunk => { output = (output + chunk).slice(-16000); });
        child.once("error", error => finish(error)); child.once("close", code => finish(code === 0 ? undefined : new Error("scaffold failed: " + output)));
        signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort();
      });
    } finally { processSpec.cleanup(); }
  }
  return { roots, history };
}

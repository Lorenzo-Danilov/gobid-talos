import { StringDecoder } from "node:string_decoder";
import { spawn } from "node:child_process";
import { cloneRuntimeEnvironment } from "../core/runtime-environment.js";
import { basename } from "node:path";
import { stat } from "node:fs/promises";
import { safeToolPath } from "./builtin.js";
import { prepareSandboxProcess } from "../core/sandbox-network.js";
import { backgroundManager, newProcessTree, PROCESS_TAG_ENV } from "../core/background.js";
import type { Tool, ToolHandlerOutput } from "../core/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { checkArguments } from "./command-checks.js";
import { requestProtectedReads } from "./sandbox-read-request.js";
import { quoteArguments } from "./shell-walk.js";
import { unattendedEnvironment } from "./unattended-env.js";

export const modProcessRun: Tool = {
  name: "process_run", execution: "serial", description: "Esegue argv senza shell, con consenso, sandbox, cwd confinata e output separato.",
  schema: { type: "object", properties: { argv: { type: "array", items: { type: "string" }, minItems: 1 }, cwd: { type: "string" },
    env: { type: "object", additionalProperties: { type: "string" } }, stdin: { type: "string" }, timeoutMs: { type: "integer", minimum: 1, maximum: 600000 } }, required: ["argv"] },
  async handler(input, ctx) {
    const argv = input.argv;
    if (!Array.isArray(argv) || !argv.length || argv.length > 1024 || argv.some(arg => typeof arg !== "string" || arg.includes("\0")) || JSON.stringify(argv).length > 128000) throw new Error("argv non valido");
    const timeout = Number(input.timeoutMs ?? (ctx.processStream ? 0 : 30000));
    if (!Number.isInteger(timeout) || timeout < (ctx.processStream ? 0 : 1) || timeout > 600000) throw new Error("Timeout processo non valido");
    if (input.stdin !== undefined && (typeof input.stdin !== "string" || Buffer.byteLength(input.stdin) > 1048576)) throw new Error("stdin non valido o troppo grande");
    const extra = input.env;
    if (extra !== undefined && (!extra || typeof extra !== "object" || Array.isArray(extra) || Object.entries(extra).some(([key, value]) =>
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /^(?:TALOS_|XDG_|HOME$|USERPROFILE$|NODE_OPTIONS$|BASH_ENV$|ENV$)/i.test(key) || typeof value !== "string" || value.includes("\0")))) throw new Error("Ambiente processo non valido o variabile riservata");
    const environment = cloneRuntimeEnvironment(ctx.env ?? process.env, extra as Record<string, string> | undefined);
    const cwd = input.cwd === undefined ? ctx.cwd : await safeToolPath(ctx, String(input.cwd));
    if (!(await stat(cwd)).isDirectory()) throw new Error("cwd deve essere una directory");
    const isGit = /^(?:git|git\.exe)$/i.test(basename(argv[0]));
    if (isGit && argv.slice(1).some(arg => /^-c|^--config-env(?:=|$)/.test(arg))) throw new Error("Override Git non consentito: gli hook del repository restano disattivati");
    if (isGit && ctx.kingdom && !ctx.kingdom.isolated && !["status", "diff", "log", "show", "rev-parse"].includes(argv[1])) throw new Error("Git mutante bloccato nel worker condiviso");
    const checked = checkArguments(argv, ctx, cwd);
    if (checked.refusal) throw new Error(checked.refusal);
    const detail = JSON.stringify({ argv, cwd, environmentNames: Object.keys(extra ?? {}), stdinBytes: Buffer.byteLength(String(input.stdin ?? "")) });
    if (!await ctx.confirm("bash", detail, ctx.signal, checked.origin)) throw new Error("Processo non autorizzato");
    const grantReadPaths = await requestProtectedReads(quoteArguments(argv), cwd, ctx);
    if (!grantReadPaths) throw new Error("Lettura dei percorsi protetti non autorizzata");
    ctx.signal.throwIfAborted();
    hookToolContext.getStore()?.revalidatePermissionCall?.();
    (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.({ type: "tool_call", id: "mod-process-start", name: "process_run", input });
    if (input.cwd !== undefined && await safeToolPath(ctx, String(input.cwd)) !== cwd) throw new Error("cwd cambiata durante la conferma");
    const args = isGit ? ["-c", "core.hooksPath=/dev/null", ...argv.slice(1)] : argv.slice(1);
    const sandbox = await prepareSandboxProcess(argv[0], args, { ...ctx, cwd, env: environment }, { grantReadPaths });
    try {
      ctx.signal.throwIfAborted();
      hookToolContext.getStore()?.revalidatePermissionCall?.();
      (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.({ type: "tool_call", id: "mod-process-start", name: "process_run", input });
      if (input.cwd !== undefined && await safeToolPath(ctx, String(input.cwd)) !== cwd) throw new Error("cwd cambiata durante la preparazione sandbox");
    } catch (error) { sandbox.cleanup(); throw error; }
    const task = backgroundManager.createTask(JSON.stringify(argv), { cwd, sessionId: ctx.sessionId }), tree = newProcessTree(sandbox.command);
    return await new Promise<ToolHandlerOutput>((resolve, reject) => {
      let child: ReturnType<typeof spawn>;
      try { child = spawn(sandbox.command, sandbox.args, { cwd, env: { ...(ctx.processStream?.interactive ? sandbox.env ?? environment : unattendedEnvironment(sandbox.env ?? environment)), [PROCESS_TAG_ENV]: tree.tag },
        stdio: ["pipe", "pipe", "pipe", ...sandbox.extraFds], detached: process.platform !== "win32", windowsHide: true }); }
      catch (error) { sandbox.cleanup(); backgroundManager.finishTask(task.id, "failed"); reject(error); return; }
      backgroundManager.setChild(task.id, child, process.platform !== "win32", tree);
      let stdout = "", stderr = "", truncated = false, failure: Error | undefined;
      const abort = () => { failure = new Error("Processo interrotto"); backgroundManager.kill(task.id, "aborted"); };
      const timer = timeout ? setTimeout(() => { failure = new Error("Timeout processo"); backgroundManager.kill(task.id, "timeout"); }, timeout) : undefined;
      const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
      const bytes = { stdout: 0, stderr: 0 };
      const capture = (value: Buffer, stream: "stdout" | "stderr") => {
        const available = ctx.processStream ? value.length : Math.max(0, 1048576 - bytes[stream]);
        const part = value.subarray(0, available);
        bytes[stream] += part.length;
        if (part.length < value.length) truncated = true;
        const text = decoders[stream].write(part);
        backgroundManager.appendOutput(task.id, text);
        if (ctx.processStream && text) {
          const source = stream === "stdout" ? child.stdout : child.stderr; source?.pause();
          void ctx.processStream.chunk(stream, text).then(() => source?.resume(), error => { failure = error instanceof Error ? error : new Error(String(error)); backgroundManager.kill(task.id, "aborted"); });
        } else if (stream === "stdout") stdout += text; else stderr += text;
      };
      child.once("spawn", () => ctx.processStream?.started());
      child.stdout?.on("data", data => capture(data, "stdout")); child.stderr?.on("data", data => capture(data, "stderr"));
      child.stdin?.on("error", () => {});
      if (ctx.processStream?.interactive) {
        if (input.stdin) child.stdin?.write(input.stdin);
        ctx.processStream.interactive({
          write: data => new Promise<void>((resolve, reject) => { if (!child.stdin || child.stdin.writableEnded) { reject(new Error("stdin chiuso")); return; } child.stdin.write(data, error => error ? reject(error) : resolve()); }),
          end: () => { child.stdin?.end(); },
          signal: (name, to) => { try { if (to === "group" && child.pid && process.platform !== "win32") process.kill(-child.pid, name); else child.kill(name); } catch { } },
        });
      } else child.stdin?.end(input.stdin ?? "");
      child.once("error", error => { failure = error; });
      child.once("close", (code, signal) => {
        if (bytes.stdout < 1048576) stdout += decoders.stdout.end();
        if (bytes.stderr < 1048576) stderr += decoders.stderr.end();
        if (timer) clearTimeout(timer); ctx.signal.removeEventListener("abort", abort); sandbox.cleanup();
        backgroundManager.finishTask(task.id, failure ? "failed" : code === 0 ? "done" : "failed", code ?? undefined);
        if (failure) reject(failure);
        else { const result = { exitCode: code ?? 1, stdout, stderr, signal, truncated }; resolve({ output: JSON.stringify(result), structuredContent: result }); }
      });
      ctx.signal.addEventListener("abort", abort, { once: true }); if (ctx.signal.aborted) abort();
    });
  },
};

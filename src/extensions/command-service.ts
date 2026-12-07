import { randomUUID } from "node:crypto";
import { runtimeEvents } from "../core/runtime-events.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { isDeepStrictEqual } from "node:util";
import type { Tool } from "../core/types.js";
import type { CommandQueue } from "./command-queue.js";
import type { MiddlewareRegistry } from "./middleware.js";
import { redactToolResult } from "../core/secrets.js";

export interface CommandResult { readonly text?: string; readonly context?: readonly string[] }
export interface CommandRunResult extends CommandResult { readonly ref?: number }
export interface CommandRequest {
  readonly command: string; readonly args: string; readonly origin: { readonly kind: "plugin"; readonly name: string };
  readonly presentation: { readonly isFullscreen: boolean; readonly columns: number };
}
export interface CommandClient { readonly queue: CommandQueue; readonly runner: CommandRunner }
export interface CommandRunner {
  ready?(): boolean;
  submit?(text: string | readonly import("../core/types.js").ContentPart[], origin: CommandRequest["origin"], signal: AbortSignal, accepted: (text: string) => void): Promise<void>;
  identity?(command: string): unknown;
  canonical?(command: string): string;
  sessionId(): string;
  available(command: string): boolean;
  presentation(): CommandRequest["presentation"];
  execute(request: CommandRequest, signal: AbortSignal, revalidate?: () => void): Promise<CommandResult>;
  publish?(result: CommandResult, origin: CommandRequest["origin"]): void | Promise<void>;
  recordContext?(context: readonly string[], origin: CommandRequest["origin"], signal: AbortSignal): void | Promise<void>;
}

export function commandRunTool(queue: CommandQueue, middleware: MiddlewareRegistry, runner: () => CommandRunner | undefined,
  revalidate: () => (() => void) | undefined): Tool {
  let nextReference = 0;
  return { name: "command_run", pinnedInputKeys: ["command"], description: "Accoda un comando locale con consenso; defer:true restituisce una ricevuta senza attendere il risultato.", execution: "serial",
    schema: { type: "object", properties: { command: { type: "string" }, args: { type: "string" }, defer: { type: "boolean" } }, required: ["command"] },
    handler: async (input, ctx) => {
      if (input.defer !== undefined && typeof input.defer !== "boolean") throw new Error("defer richiede un booleano");
      const deferred = input.defer === true;
      if (ctx.dependsOnTurn && !deferred) throw new Error("command.run non può attendere la fine del turno da cui dipende questa chiamata");
      if (typeof input.command !== "string" || !/^[\w:-]{1,128}$/.test(input.command) || input.args !== undefined && (typeof input.args !== "string" || input.args.length > 30000 || input.args.includes("\0"))) throw new Error("Richiesta comando non valida");
      const client = ctx.commandClient, currentRunner = () => client ? ctx.commandClient === client ? client.runner : undefined : runner();
      const targetQueue = client?.queue ?? queue;
      const host = currentRunner(); if (targetQueue.ownsCurrent && !deferred) throw new Error("command.run non può attendere la propria coda attiva");
      if (host?.ready?.() === false) throw new Error("Client comandi non attivo");
      if (!host) throw new Error("Il client corrente non supporta l’esecuzione accodata dei comandi");
      const command = host.canonical?.(input.command) ?? input.command, args = String(input.args ?? ""), sessionId = ctx.sessionId, origin = { kind: "plugin" as const, name: middleware.currentOrigin().plugin };
      const validatePermission = revalidate();
      let commandContext = ctx;
      if (deferred) validatePermission?.();
      if (!sessionId || host.sessionId() !== sessionId) throw new Error("Il comando appartiene a una conversazione diversa da quella del client");
      if (!host.available(command)) throw new Error("Comando locale non disponibile: " + command);
      const identity = host.identity?.(command);
      const check = (signal: AbortSignal, currentArgs = args) => {
        signal.throwIfAborted();
        if (commandContext.sessionId !== sessionId || client && commandContext.commandClient !== client) throw new Error("Contesto differito cambiato durante l’attesa");
        if (deferred && ctx.extensionContextFactory) commandContext.revalidatePermissionCall?.(); else validatePermission?.();
        if (host.ready?.() === false || currentRunner() !== host || host.sessionId() !== sessionId || !host.available(command)) throw new Error("Sessione o comando cambiati durante l’attesa");
        if (host.identity && !Object.is(identity, host.identity(command))) throw new Error("Definizione del comando cambiata durante l’attesa");
        (commandContext.guardNestedToolCall ?? commandContext.guardToolCall)?.({ type: "tool_call", id: "queued-command", name: "command_run", input: { command, args: currentArgs } });
        if (commandContext.permissionDecision?.({ type: "tool_call", id: "queued-command", name: "command_run", input: { command, args: currentArgs } }) === "deny") throw new Error("Comando negato dalle regole correnti");
      };
      const retainedSignal = deferred ? ctx.retainedSignal ?? ctx.signal : ctx.signal;
      const scheduled = targetQueue.schedule(async signal => {
        commandContext = deferred ? ctx.extensionContextFactory?.(signal) ?? ctx : ctx;
        return hookToolContext.run({ ...(ctx.extensionContextFactory?.(signal) ?? { ...ctx, signal }), commandClient: client ?? { queue: targetQueue, runner: host } }, async () => {
        check(signal);
        const request: CommandRequest = { command, args, origin, presentation: host.presentation() };
        let native: CommandResult | undefined, started = false;
        const runs = new Map<number, CommandResult>();
        const validateResult = (value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Risultato command.run non valido");
          const result = value as CommandRunResult & { deny?: unknown; drop?: unknown };
          if (typeof result.deny === "string" || typeof result.drop === "string") return;
          if (result.ref !== undefined) {
            if (!Number.isSafeInteger(result.ref) || !runs.has(result.ref)) throw new Error("Riferimento command.run estraneo o scaduto");
            return;
          }
          if (result.text !== undefined && typeof result.text !== "string" || result.context !== undefined && (!Array.isArray(result.context) || [...result.context].some(item => typeof item !== "string"))) throw new Error("Risultato command.run non valido");
        };
        try {
        const result = await middleware.withOrigin({ plugin: origin.name, tier: "user" }, () => middleware.dispatch("command.run", { ...request }, async (final, currentSignal) => {
          if (final.command !== command || !isDeepStrictEqual(final.origin, origin) || final.presentation !== undefined && !isDeepStrictEqual(final.presentation, request.presentation)) throw new Error("Identità command.run modificata");
          if (typeof final.args !== "string" || final.args.length > 30000 || final.args.includes("\0")) throw new Error("Argomenti comando non validi");
          check(currentSignal, final.args);
          if (!await commandContext.confirm("command_run", `/${command}${final.args ? " " + final.args : ""}`, currentSignal)) throw new Error("Comando non autorizzato");
          check(currentSignal, final.args);
          started = true;
          const output = await host.execute({ ...request, args: final.args }, currentSignal, () => check(currentSignal, final.args as string));
          validateResult(output);
          native = Object.freeze({ ...(output.text !== undefined ? { text: output.text } : {}),
            ...(output.context !== undefined ? { context: Object.freeze([...output.context]) } : {}) });
          if (nextReference >= Number.MAX_SAFE_INTEGER) throw new Error("Riferimenti command.run esauriti");
          const ref = ++nextReference; runs.set(ref, native);
          return { ...native, ref };
        }, { signal, validateResult }));
        let value = result as CommandRunResult;
        if (value && typeof value === "object" && (Object.hasOwn(value, "deny") || Object.hasOwn(value, "drop"))) throw new Error(String((value as Record<string, unknown>).deny ?? (value as Record<string, unknown>).drop));
        if (!value || typeof value !== "object" || value.text !== undefined && typeof value.text !== "string" || value.context !== undefined && (!Array.isArray(value.context) || value.context.some(item => typeof item !== "string"))) throw new Error("Risultato command.run non valido");
        const baseline = value.ref === undefined ? native : runs.get(value.ref);
        if (value.ref !== undefined) value = baseline!;
        if (value.context === undefined && baseline?.context?.length) value = { ...value, context: baseline.context };
        let cursor = 0;
        for (const entry of baseline?.context ?? []) {
          const next = value.context?.indexOf(entry, cursor) ?? -1;
          if (next < 0) throw new Error("Il middleware non può eliminare il contesto del comando"); cursor = next + 1;
        }
        const publicValue: CommandResult = { ...(value.text !== undefined ? { text: value.text } : {}), ...(value.context !== undefined ? { context: value.context } : {}) };
        value = JSON.parse(redactToolResult(ctx, { type: "tool_result", callId: "command", output: JSON.stringify(publicValue), isError: false }).output) as CommandResult;
        if (value.context?.length && !host.recordContext) throw new Error("Contesto nascosto dei comandi non supportato dal client");
        signal.throwIfAborted();
        if (value.context?.length) await host.recordContext!(value.context, origin, signal);
        await host.publish?.(value, origin);
        return value;
        } catch (error) {
          const message = String(error instanceof Error ? error.message : error);
          if (!started) throw error;
          const observation = native === undefined ? "" : "\nRisultato originale: " + JSON.stringify(native);
          const output = message + ". Il comando potrebbe essere già completato; verificarne l’esito prima di ripeterlo." + observation;
          throw new Error(redactToolResult(ctx, { type: "tool_result", callId: "command", output, isError: true }).output);
        }
      });
      }, retainedSignal);
      if (!deferred) return JSON.stringify(await scheduled.result);
      const id = randomUUID();
      const report = (status: string, reason?: unknown) => {
        const safe = reason === undefined ? undefined : redactToolResult(ctx, { type: "tool_result", callId: "deferred-command", output: String(reason), isError: true }).output.slice(0, 3000);
        runtimeEvents.publish(sessionId, "command", { id, command, plugin: origin.name, status, ...(safe ? { reason: safe } : {}) }, id);
      };
      void scheduled.result.then(() => report("completed"), error => report(retainedSignal.aborted ? "cancelled" : "failed", error)).catch(() => {});
      return JSON.stringify({ queued: true, id });
    } };
}
